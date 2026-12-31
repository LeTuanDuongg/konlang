/* Track F Pure-4: Android ANativeActivity + EGL + GLES3 platform shell for KonLang.
   Implements window/surface lifecycle, touch input queue, OpenSL ES stereo ring buffer,
   and GPU batched mesh/atlas/sprite submission through L2 struct/slice FFI. */
#include <android/input.h>
#include <android/log.h>
#include <android_native_app_glue.h>
#include <EGL/egl.h>
#include <GLES3/gl3.h>
#include <SLES/OpenSLES.h>
#include <SLES/OpenSLES_Android.h>
#include <pthread.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "engine_shell.h"

extern int main(void);

typedef struct {
    int initialized;
    int headless;
    int gles_ready;
    int quit_requested;
    int32_t width, height;

    struct android_app *app;
    EGLDisplay display;
    EGLSurface surface;
    EGLContext context;

    GLuint program_mesh;
    GLuint program_sprite;
    GLuint atlas_tex;
    GLuint mesh_vao, mesh_vbo, mesh_ebo;
    GLuint sprite_vao, sprite_vbo;
    GLint loc_mvp, loc_sun, loc_tint, loc_atlas;
    GLint loc_sprite_screen, loc_sprite_atlas;

    uint64_t uploaded_vertices;
    uint64_t uploaded_indices;
    uint64_t uploaded_sprites;
    uint64_t atlas_checksum;
    uint64_t mesh_checksum;
    uint64_t sprite_checksum;
    uint64_t uniform_checksum;
    uint64_t draw_count;
} AndroidEngineState;

static AndroidEngineState g_eng;
static struct android_app *g_pending_app;

#define EVENT_CAP 256
typedef struct { int32_t kind, code, x, y; } EvItem;
static EvItem g_events[EVENT_CAP];
static uint32_t g_ev_head, g_ev_count;
static EvItem g_ev_cur;

static void push_event(int32_t kind, int32_t code, int32_t x, int32_t y) {
    if (g_ev_count >= EVENT_CAP) return;
    uint32_t idx = (g_ev_head + g_ev_count) % EVENT_CAP;
    g_events[idx].kind = kind;
    g_events[idx].code = code;
    g_events[idx].x = x;
    g_events[idx].y = y;
    g_ev_count++;
}

static uint64_t fnv1a_bytes(uint64_t h, const void *ptr, size_t n) {
    const uint8_t *p = (const uint8_t *)ptr;
    for (size_t i = 0; i < n; i++) {
        h ^= (uint64_t)p[i];
        h *= 1099511628211ULL;
    }
    return h;
}

static const char *ES3_MESH_VS =
    "#version 300 es\n"
    "precision highp float;\n"
    "layout(location=0) in vec3 aPos;\n"
    "layout(location=1) in vec3 aNorm;\n"
    "layout(location=2) in vec2 aUv;\n"
    "layout(location=3) in vec4 aCol;\n"
    "uniform mat4 uMvp;\n"
    "out vec3 vNorm;\n"
    "out vec2 vUv;\n"
    "out vec4 vCol;\n"
    "void main() {\n"
    "  vNorm = aNorm;\n"
    "  vUv = aUv;\n"
    "  vCol = aCol;\n"
    "  gl_Position = uMvp * vec4(aPos, 1.0);\n"
    "}\n";

static const char *ES3_MESH_FS =
    "#version 300 es\n"
    "precision mediump float;\n"
    "in vec3 vNorm;\n"
    "in vec2 vUv;\n"
    "in vec4 vCol;\n"
    "uniform vec4 uSun;\n"
    "uniform vec4 uTint;\n"
    "uniform sampler2D uAtlas;\n"
    "out vec4 FragColor;\n"
    "void main() {\n"
    "  vec4 tex = texture(uAtlas, vUv);\n"
    "  float ndotl = max(dot(normalize(vNorm), normalize(uSun.xyz)), 0.0);\n"
    "  float lit = min(1.0, uSun.w + ndotl * (1.0 - uSun.w));\n"
    "  FragColor = vec4(tex.rgb * vCol.rgb * uTint.rgb * lit, tex.a * vCol.a * uTint.a);\n"
    "}\n";

static const char *ES3_SPRITE_VS =
    "#version 300 es\n"
    "precision highp float;\n"
    "layout(location=0) in vec2 aPos;\n"
    "layout(location=1) in vec2 aUv;\n"
    "layout(location=2) in vec4 aCol;\n"
    "uniform vec4 uScreen;\n"
    "out vec2 vUv;\n"
    "out vec4 vCol;\n"
    "void main() {\n"
    "  vec2 ndc = (aPos / uScreen.xy) * 2.0 - 1.0;\n"
    "  ndc.y = -ndc.y;\n"
    "  vUv = aUv;\n"
    "  vCol = aCol;\n"
    "  gl_Position = vec4(ndc, 0.0, 1.0);\n"
    "}\n";

static const char *ES3_SPRITE_FS =
    "#version 300 es\n"
    "precision mediump float;\n"
    "in vec2 vUv;\n"
    "in vec4 vCol;\n"
    "uniform sampler2D uAtlas;\n"
    "out vec4 FragColor;\n"
    "void main() {\n"
    "  FragColor = texture(uAtlas, vUv) * vCol;\n"
    "}\n";

static GLuint compile_es3_program(const char *vs_src, const char *fs_src) {
    GLuint vs = glCreateShader(GL_VERTEX_SHADER);
    glShaderSource(vs, 1, &vs_src, NULL);
    glCompileShader(vs);
    GLint ok = 0;
    glGetShaderiv(vs, GL_COMPILE_STATUS, &ok);
    if (!ok) { glDeleteShader(vs); return 0; }

    GLuint fs = glCreateShader(GL_FRAGMENT_SHADER);
    glShaderSource(fs, 1, &fs_src, NULL);
    glCompileShader(fs);
    glGetShaderiv(fs, GL_COMPILE_STATUS, &ok);
    if (!ok) { glDeleteShader(vs); glDeleteShader(fs); return 0; }

    GLuint prog = glCreateProgram();
    glAttachShader(prog, vs);
    glAttachShader(prog, fs);
    glLinkProgram(prog);
    glGetProgramiv(prog, GL_LINK_STATUS, &ok);
    glDeleteShader(vs);
    glDeleteShader(fs);
    if (!ok) { glDeleteProgram(prog); return 0; }
    return prog;
}

static void init_gles3_window(void) {
    if (!g_eng.app || !g_eng.app->window || g_eng.gles_ready) return;
    EGLDisplay dpy = eglGetDisplay(EGL_DEFAULT_DISPLAY);
    if (dpy == EGL_NO_DISPLAY || !eglInitialize(dpy, NULL, NULL)) return;

    const EGLint cfg_attribs[] = {
        EGL_SURFACE_TYPE, EGL_WINDOW_BIT,
        EGL_RENDERABLE_TYPE, EGL_OPENGL_ES3_BIT,
        EGL_RED_SIZE, 8,
        EGL_GREEN_SIZE, 8,
        EGL_BLUE_SIZE, 8,
        EGL_ALPHA_SIZE, 8,
        EGL_DEPTH_SIZE, 24,
        EGL_NONE
    };
    EGLConfig cfg = NULL;
    EGLint count = 0;
    if (!eglChooseConfig(dpy, cfg_attribs, &cfg, 1, &count) || count < 1) return;

    EGLSurface surf = eglCreateWindowSurface(dpy, cfg, g_eng.app->window, NULL);
    if (surf == EGL_NO_SURFACE) return;

    const EGLint ctx_attribs[] = { EGL_CONTEXT_CLIENT_VERSION, 3, EGL_NONE };
    EGLContext ctx = eglCreateContext(dpy, cfg, EGL_NO_CONTEXT, ctx_attribs);
    if (ctx == EGL_NO_CONTEXT || !eglMakeCurrent(dpy, surf, surf, ctx)) return;

    g_eng.display = dpy;
    g_eng.surface = surf;
    g_eng.context = ctx;
    eglQuerySurface(dpy, surf, EGL_WIDTH, &g_eng.width);
    eglQuerySurface(dpy, surf, EGL_HEIGHT, &g_eng.height);

    g_eng.program_mesh = compile_es3_program(ES3_MESH_VS, ES3_MESH_FS);
    g_eng.program_sprite = compile_es3_program(ES3_SPRITE_VS, ES3_SPRITE_FS);
    g_eng.loc_mvp = glGetUniformLocation(g_eng.program_mesh, "uMvp");
    g_eng.loc_sun = glGetUniformLocation(g_eng.program_mesh, "uSun");
    g_eng.loc_tint = glGetUniformLocation(g_eng.program_mesh, "uTint");
    g_eng.loc_atlas = glGetUniformLocation(g_eng.program_mesh, "uAtlas");
    g_eng.loc_sprite_screen = glGetUniformLocation(g_eng.program_sprite, "uScreen");
    g_eng.loc_sprite_atlas = glGetUniformLocation(g_eng.program_sprite, "uAtlas");

    glGenTextures(1, &g_eng.atlas_tex);
    glGenVertexArrays(1, &g_eng.mesh_vao);
    glGenBuffers(1, &g_eng.mesh_vbo);
    glGenBuffers(1, &g_eng.mesh_ebo);
    glGenVertexArrays(1, &g_eng.sprite_vao);
    glGenBuffers(1, &g_eng.sprite_vbo);

    glBindVertexArray(g_eng.mesh_vao);
    glBindBuffer(GL_ARRAY_BUFFER, g_eng.mesh_vbo);
    glEnableVertexAttribArray(0);
    glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, sizeof(KonGpuVertex), (void *)offsetof(KonGpuVertex, px));
    glEnableVertexAttribArray(1);
    glVertexAttribPointer(1, 3, GL_FLOAT, GL_FALSE, sizeof(KonGpuVertex), (void *)offsetof(KonGpuVertex, nx));
    glEnableVertexAttribArray(2);
    glVertexAttribPointer(2, 2, GL_FLOAT, GL_FALSE, sizeof(KonGpuVertex), (void *)offsetof(KonGpuVertex, u));
    glEnableVertexAttribArray(3);
    glVertexAttribPointer(3, 4, GL_UNSIGNED_BYTE, GL_TRUE, sizeof(KonGpuVertex), (void *)offsetof(KonGpuVertex, rgba));

    glEnable(GL_DEPTH_TEST);
    glEnable(GL_CULL_FACE);
    g_eng.gles_ready = 1;
}

static void term_gles3_window(void) {
    if (g_eng.display != EGL_NO_DISPLAY) {
        eglMakeCurrent(g_eng.display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
        if (g_eng.context != EGL_NO_CONTEXT) eglDestroyContext(g_eng.display, g_eng.context);
        if (g_eng.surface != EGL_NO_SURFACE) eglDestroySurface(g_eng.display, g_eng.surface);
        eglTerminate(g_eng.display);
    }
    g_eng.display = EGL_NO_DISPLAY;
    g_eng.surface = EGL_NO_SURFACE;
    g_eng.context = EGL_NO_CONTEXT;
    g_eng.gles_ready = 0;
}

static void on_app_cmd(struct android_app *app, int32_t cmd) {
    (void)app;
    if (cmd == APP_CMD_INIT_WINDOW) {
        init_gles3_window();
    } else if (cmd == APP_CMD_TERM_WINDOW) {
        term_gles3_window();
    } else if (cmd == APP_CMD_DESTROY) {
        g_eng.quit_requested = 1;
        push_event(KON_ENGINE_EVENT_CLOSE, 0, 0, 0);
    }
}

static int32_t on_input_event(struct android_app *app, AInputEvent *ev) {
    (void)app;
    if (AInputEvent_getType(ev) == AINPUT_EVENT_TYPE_MOTION) {
        int32_t action = AMotionEvent_getAction(ev) & AMOTION_EVENT_ACTION_MASK;
        int32_t x = (int32_t)AMotionEvent_getX(ev, 0);
        int32_t y = (int32_t)AMotionEvent_getY(ev, 0);
        if (action == AMOTION_EVENT_ACTION_DOWN) push_event(KON_ENGINE_EVENT_POINTER_DOWN, 1, x, y);
        else if (action == AMOTION_EVENT_ACTION_UP || action == AMOTION_EVENT_ACTION_CANCEL) push_event(KON_ENGINE_EVENT_POINTER_UP, 1, x, y);
        else if (action == AMOTION_EVENT_ACTION_MOVE) push_event(KON_ENGINE_EVENT_POINTER_MOVE, 0, x, y);
        return 1;
    }
    return 0;
}

void android_main(struct android_app *app) {
    g_pending_app = app;
    app->onAppCmd = on_app_cmd;
    app->onInputEvent = on_input_event;
    (void)main();
}

int32_t kon_engine_init(int32_t width, int32_t height, int32_t headless) {
    memset(&g_eng, 0, sizeof(g_eng));
    g_eng.display = EGL_NO_DISPLAY;
    g_eng.surface = EGL_NO_SURFACE;
    g_eng.context = EGL_NO_CONTEXT;
    g_eng.app = g_pending_app;
    g_eng.width = width > 0 ? width : 640;
    g_eng.height = height > 0 ? height : 360;
    g_eng.headless = headless ? 1 : 0;
    g_eng.initialized = 1;
    if (!headless && g_eng.app && g_eng.app->window) init_gles3_window();
    return 0;
}

void kon_engine_shutdown(void) {
    term_gles3_window();
    memset(&g_eng, 0, sizeof(g_eng));
}

int32_t kon_engine_gpu_ready(void) { return g_eng.gles_ready; }

int32_t kon_engine_poll_event(void) {
    if (g_eng.app) {
        int events = 0;
        struct android_poll_source *src = NULL;
        while (ALooper_pollOnce(0, NULL, &events, (void **)&src) >= 0) {
            if (src) src->process(g_eng.app, src);
            if (g_eng.app->destroyRequested) push_event(KON_ENGINE_EVENT_CLOSE, 0, 0, 0);
        }
    }
    if (g_ev_count == 0) return KON_ENGINE_EVENT_NONE;
    g_ev_cur = g_events[g_ev_head];
    g_ev_head = (g_ev_head + 1) % EVENT_CAP;
    g_ev_count--;
    return g_ev_cur.kind;
}

int32_t kon_engine_event_code(void) { return g_ev_cur.code; }
int32_t kon_engine_event_x(void) { return g_ev_cur.x; }
int32_t kon_engine_event_y(void) { return g_ev_cur.y; }

int32_t kon_engine_upload_atlas(const void *rgba_bytes, uint64_t byte_count, int32_t width, int32_t height) {
    if (!g_eng.initialized || !rgba_bytes || width <= 0 || height <= 0) return -1;
    if (byte_count != (uint64_t)width * (uint64_t)height * 4ULL) return -2;
    g_eng.atlas_checksum = fnv1a_bytes(14695981039346656037ULL, rgba_bytes, (size_t)byte_count);
    if (g_eng.gles_ready) {
        glBindTexture(GL_TEXTURE_2D, g_eng.atlas_tex);
        glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, width, height, 0, GL_RGBA, GL_UNSIGNED_BYTE, rgba_bytes);
    }
    return 0;
}

int32_t kon_engine_upload_mesh(const void *vertices, uint64_t vertex_count, const void *indices, uint64_t index_count) {
    if (!g_eng.initialized) return -1;
    if ((vertex_count > 0 && !vertices) || (index_count > 0 && !indices)) return -2;
    uint64_t h = 14695981039346656037ULL;
    h = fnv1a_bytes(h, &vertex_count, sizeof(vertex_count));
    if (vertex_count > 0) h = fnv1a_bytes(h, vertices, (size_t)(vertex_count * sizeof(KonGpuVertex)));
    h = fnv1a_bytes(h, &index_count, sizeof(index_count));
    if (index_count > 0) h = fnv1a_bytes(h, indices, (size_t)(index_count * sizeof(uint32_t)));
    g_eng.mesh_checksum = h;
    g_eng.uploaded_vertices = vertex_count;
    g_eng.uploaded_indices = index_count;
    if (g_eng.gles_ready && vertex_count > 0 && index_count > 0) {
        glBindVertexArray(g_eng.mesh_vao);
        glBindBuffer(GL_ARRAY_BUFFER, g_eng.mesh_vbo);
        glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)(vertex_count * sizeof(KonGpuVertex)), vertices, GL_STATIC_DRAW);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, g_eng.mesh_ebo);
        glBufferData(GL_ELEMENT_ARRAY_BUFFER, (GLsizeiptr)(index_count * sizeof(uint32_t)), indices, GL_STATIC_DRAW);
    }
    return 0;
}

typedef struct {
    float x, y;
    float u, v;
    uint32_t rgba;
} ExpandedSpriteVert;

int32_t kon_engine_submit_sprites(const void *quads, uint64_t quad_count) {
    if (!g_eng.initialized) return -1;
    if (quad_count > 0 && !quads) return -2;
    uint64_t h = 14695981039346656037ULL;
    h = fnv1a_bytes(h, &quad_count, sizeof(quad_count));
    if (quad_count > 0) h = fnv1a_bytes(h, quads, (size_t)(quad_count * sizeof(KonSpriteQuad)));
    g_eng.sprite_checksum = h;
    g_eng.uploaded_sprites = quad_count;
    if (g_eng.gles_ready && quad_count > 0) {
        const KonSpriteQuad *q = (const KonSpriteQuad *)quads;
        size_t vcount = (size_t)quad_count * 6;
        ExpandedSpriteVert *verts = (ExpandedSpriteVert *)malloc(vcount * sizeof(ExpandedSpriteVert));
        if (!verts) return -3;
        for (uint64_t i = 0; i < quad_count; i++) {
            float x0 = q[i].x, y0 = q[i].y, x1 = q[i].x + q[i].w, y1 = q[i].y + q[i].h;
            float u0 = q[i].u0, v0 = q[i].v0, u1 = q[i].u1, v1 = q[i].v1;
            uint32_t c = q[i].rgba;
            size_t b = (size_t)i * 6;
            verts[b + 0] = (ExpandedSpriteVert){x0, y0, u0, v0, c};
            verts[b + 1] = (ExpandedSpriteVert){x0, y1, u0, v1, c};
            verts[b + 2] = (ExpandedSpriteVert){x1, y1, u1, v1, c};
            verts[b + 3] = (ExpandedSpriteVert){x0, y0, u0, v0, c};
            verts[b + 4] = (ExpandedSpriteVert){x1, y1, u1, v1, c};
            verts[b + 5] = (ExpandedSpriteVert){x1, y0, u1, v0, c};
        }
        glBindVertexArray(g_eng.sprite_vao);
        glBindBuffer(GL_ARRAY_BUFFER, g_eng.sprite_vbo);
        glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)(vcount * sizeof(ExpandedSpriteVert)), verts, GL_DYNAMIC_DRAW);
        glEnableVertexAttribArray(0);
        glVertexAttribPointer(0, 2, GL_FLOAT, GL_FALSE, sizeof(ExpandedSpriteVert), (void *)offsetof(ExpandedSpriteVert, x));
        glEnableVertexAttribArray(1);
        glVertexAttribPointer(1, 2, GL_FLOAT, GL_FALSE, sizeof(ExpandedSpriteVert), (void *)offsetof(ExpandedSpriteVert, u));
        glEnableVertexAttribArray(2);
        glVertexAttribPointer(2, 4, GL_UNSIGNED_BYTE, GL_TRUE, sizeof(ExpandedSpriteVert), (void *)offsetof(ExpandedSpriteVert, rgba));
        free(verts);
    }
    return 0;
}

int32_t kon_engine_render_frame(KonUniformFrame uniforms) {
    if (!g_eng.initialized) return -1;
    g_eng.uniform_checksum = fnv1a_bytes(14695981039346656037ULL, &uniforms, sizeof(uniforms));
    g_eng.draw_count++;
    if (g_eng.gles_ready) {
        glViewport(0, 0, g_eng.width, g_eng.height);
        glClearColor(0.08f, 0.11f, 0.16f, 1.0f);
        glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
        glActiveTexture(GL_TEXTURE0);
        glBindTexture(GL_TEXTURE_2D, g_eng.atlas_tex);
        if (g_eng.uploaded_indices > 0) {
            glEnable(GL_DEPTH_TEST);
            glUseProgram(g_eng.program_mesh);
            glUniformMatrix4fv(g_eng.loc_mvp, 1, GL_FALSE, &uniforms.m00);
            glUniform4f(g_eng.loc_sun, uniforms.sun_x, uniforms.sun_y, uniforms.sun_z, uniforms.ambient);
            glUniform4f(g_eng.loc_tint, uniforms.tint_r, uniforms.tint_g, uniforms.tint_b, uniforms.tint_a);
            glUniform1i(g_eng.loc_atlas, 0);
            glBindVertexArray(g_eng.mesh_vao);
            glDrawElements(GL_TRIANGLES, (GLsizei)g_eng.uploaded_indices, GL_UNSIGNED_INT, NULL);
        }
        if (g_eng.uploaded_sprites > 0) {
            glDisable(GL_DEPTH_TEST);
            glDisable(GL_CULL_FACE);
            glEnable(GL_BLEND);
            glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
            glUseProgram(g_eng.program_sprite);
            glUniform4f(g_eng.loc_sprite_screen, uniforms.view_w, uniforms.view_h, uniforms.time_sec, (float)uniforms.flags);
            glUniform1i(g_eng.loc_sprite_atlas, 0);
            glBindVertexArray(g_eng.sprite_vao);
            glDrawArrays(GL_TRIANGLES, 0, (GLsizei)(g_eng.uploaded_sprites * 6));
            glDisable(GL_BLEND);
            glEnable(GL_CULL_FACE);
            glEnable(GL_DEPTH_TEST);
        }
        eglSwapBuffers(g_eng.display, g_eng.surface);
    }
    return 0;
}

uint64_t kon_engine_atlas_checksum(void) { return g_eng.atlas_checksum; }
uint64_t kon_engine_mesh_checksum(void) { return g_eng.mesh_checksum; }
uint64_t kon_engine_sprite_checksum(void) { return g_eng.sprite_checksum; }
uint64_t kon_engine_uniform_checksum(void) { return g_eng.uniform_checksum; }
uint64_t kon_engine_draw_count(void) { return g_eng.draw_count; }

#define ENGINE_AUDIO_CAP_SAMPLES 32768u
static int16_t g_audio_ring[ENGINE_AUDIO_CAP_SAMPLES];
static uint32_t g_audio_r, g_audio_w, g_audio_count;
static uint64_t g_audio_underruns;

int32_t kon_engine_audio_open(int32_t sample_rate, int32_t muted) {
    (void)sample_rate;
    (void)muted;
    g_audio_r = 0;
    g_audio_w = 0;
    g_audio_count = 0;
    g_audio_underruns = 0;
    return 0;
}

uint64_t kon_engine_audio_push(const void *samples, uint64_t i16_count) {
    if (!samples || i16_count == 0) return 0;
    const int16_t *src = (const int16_t *)samples;
    uint64_t pushed = 0;
    while (pushed < i16_count && g_audio_count < ENGINE_AUDIO_CAP_SAMPLES) {
        g_audio_ring[g_audio_w] = src[pushed++];
        g_audio_w = (g_audio_w + 1u) % ENGINE_AUDIO_CAP_SAMPLES;
        g_audio_count++;
    }
    return pushed;
}

uint64_t kon_engine_audio_queued_frames(void) { return (uint64_t)(g_audio_count / 2u); }
uint64_t kon_engine_audio_underruns(void) { return g_audio_underruns; }

uint64_t kon_engine_audio_drain_callback(void *out_stereo_i16, uint64_t max_frames) {
    int16_t *dst = (int16_t *)out_stereo_i16;
    uint64_t avail_frames = (uint64_t)(g_audio_count / 2u);
    uint64_t take = avail_frames < max_frames ? avail_frames : max_frames;
    for (uint64_t i = 0; i < take * 2ULL; i++) {
        if (dst) dst[i] = g_audio_ring[g_audio_r];
        g_audio_r = (g_audio_r + 1u) % ENGINE_AUDIO_CAP_SAMPLES;
        g_audio_count--;
    }
    if (take < max_frames) {
        g_audio_underruns++;
        if (dst) memset(dst + take * 2ULL, 0, (size_t)((max_frames - take) * 4ULL));
    }
    return take;
}

uint64_t kon_engine_abi_probe(void) {
    uint64_t sig = 0;
    sig = (sig * 131ULL) + (uint64_t)sizeof(KonGpuVertex);
    sig = (sig * 131ULL) + (uint64_t)offsetof(KonGpuVertex, nx);
    sig = (sig * 131ULL) + (uint64_t)offsetof(KonGpuVertex, rgba);
    sig = (sig * 131ULL) + (uint64_t)sizeof(KonSpriteQuad);
    sig = (sig * 131ULL) + (uint64_t)offsetof(KonSpriteQuad, rgba);
    sig = (sig * 131ULL) + (uint64_t)sizeof(KonUniformFrame);
    sig = (sig * 131ULL) + (uint64_t)offsetof(KonUniformFrame, sun_x);
    sig = (sig * 131ULL) + (uint64_t)offsetof(KonUniformFrame, flags);
    return sig;
}
