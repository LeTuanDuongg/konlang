/* Track F Pure-4: Win32 + OpenGL 3.3 Core platform shell for KonLang.
   Handles window creation, input queue, stereo audio callback ring buffer,
   and GPU resource submission through L2 struct/slice FFI. */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <mmsystem.h>
#include <GL/gl.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "engine_shell.h"

#ifndef GL_ARRAY_BUFFER
#define GL_ARRAY_BUFFER 0x8892
#define GL_ELEMENT_ARRAY_BUFFER 0x8893
#define GL_STATIC_DRAW 0x88E4
#define GL_DYNAMIC_DRAW 0x88E8
#define GL_FRAGMENT_SHADER 0x8B30
#define GL_VERTEX_SHADER 0x8B31
#define GL_COMPILE_STATUS 0x8B81
#define GL_LINK_STATUS 0x8B82
#define GL_TEXTURE0 0x84C0
#define GL_CLAMP_TO_EDGE 0x812F
#endif

#ifndef WGL_CONTEXT_MAJOR_VERSION_ARB
#define WGL_CONTEXT_MAJOR_VERSION_ARB 0x2091
#define WGL_CONTEXT_MINOR_VERSION_ARB 0x2092
#define WGL_CONTEXT_PROFILE_MASK_ARB 0x9126
#define WGL_CONTEXT_CORE_PROFILE_BIT_ARB 0x00000001
#endif

typedef ptrdiff_t GLsizeiptr;
typedef char GLchar;

typedef HGLRC(WINAPI *PFNWGLCREATECONTEXTATTRIBSARBPROC)(HDC, HGLRC, const int *);
typedef void(APIENTRY *PFNGLGENVERTEXARRAYSPROC)(GLsizei, GLuint *);
typedef void(APIENTRY *PFNGLDELETEVERTEXARRAYSPROC)(GLsizei, const GLuint *);
typedef void(APIENTRY *PFNGLBINDVERTEXARRAYPROC)(GLuint);
typedef void(APIENTRY *PFNGLGENBUFFERSPROC)(GLsizei, GLuint *);
typedef void(APIENTRY *PFNGLDELETEBUFFERSPROC)(GLsizei, const GLuint *);
typedef void(APIENTRY *PFNGLBINDBUFFERPROC)(GLenum, GLuint);
typedef void(APIENTRY *PFNGLBUFFERDATAPROC)(GLenum, GLsizeiptr, const void *, GLenum);
typedef GLuint(APIENTRY *PFNGLCREATESHADERPROC)(GLenum);
typedef void(APIENTRY *PFNGLSHADERSOURCEPROC)(GLuint, GLsizei, const GLchar *const *, const GLint *);
typedef void(APIENTRY *PFNGLCOMPILESHADERPROC)(GLuint);
typedef void(APIENTRY *PFNGLGETSHADERIVPROC)(GLuint, GLenum, GLint *);
typedef void(APIENTRY *PFNGLDELETESHADERPROC)(GLuint);
typedef GLuint(APIENTRY *PFNGLCREATEPROGRAMPROC)(void);
typedef void(APIENTRY *PFNGLATTACHSHADERPROC)(GLuint, GLuint);
typedef void(APIENTRY *PFNGLLINKPROGRAMPROC)(GLuint);
typedef void(APIENTRY *PFNGLGETPROGRAMIVPROC)(GLuint, GLenum, GLint *);
typedef void(APIENTRY *PFNGLUSEPROGRAMPROC)(GLuint);
typedef void(APIENTRY *PFNGLDELETEPROGRAMPROC)(GLuint);
typedef GLint(APIENTRY *PFNGLGETUNIFORMLOCATIONPROC)(GLuint, const GLchar *);
typedef void(APIENTRY *PFNGLUNIFORMMATRIX4FVPROC)(GLint, GLsizei, GLboolean, const GLfloat *);
typedef void(APIENTRY *PFNGLUNIFORM4FPROC)(GLint, GLfloat, GLfloat, GLfloat, GLfloat);
typedef void(APIENTRY *PFNGLUNIFORM1IPROC)(GLint, GLint);
typedef void(APIENTRY *PFNGLENABLEVERTEXATTRIBARRAYPROC)(GLuint);
typedef void(APIENTRY *PFNGLVERTEXATTRIBPOINTERPROC)(GLuint, GLint, GLenum, GLboolean, GLsizei, const void *);
typedef void(APIENTRY *PFNGLACTIVETEXTUREPROC)(GLenum);

typedef struct {
    int initialized;
    int headless;
    int gl_ready;
    int32_t width, height;
    HWND hwnd;
    HDC hdc;
    HGLRC hglrc;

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

    /* GL 3.3 function pointers */
    PFNGLGENVERTEXARRAYSPROC glGenVertexArrays;
    PFNGLDELETEVERTEXARRAYSPROC glDeleteVertexArrays;
    PFNGLBINDVERTEXARRAYPROC glBindVertexArray;
    PFNGLGENBUFFERSPROC glGenBuffers;
    PFNGLDELETEBUFFERSPROC glDeleteBuffers;
    PFNGLBINDBUFFERPROC glBindBuffer;
    PFNGLBUFFERDATAPROC glBufferData;
    PFNGLCREATESHADERPROC glCreateShader;
    PFNGLSHADERSOURCEPROC glShaderSource;
    PFNGLCOMPILESHADERPROC glCompileShader;
    PFNGLGETSHADERIVPROC glGetShaderiv;
    PFNGLDELETESHADERPROC glDeleteShader;
    PFNGLCREATEPROGRAMPROC glCreateProgram;
    PFNGLATTACHSHADERPROC glAttachShader;
    PFNGLLINKPROGRAMPROC glLinkProgram;
    PFNGLGETPROGRAMIVPROC glGetProgramiv;
    PFNGLUSEPROGRAMPROC glUseProgram;
    PFNGLDELETEPROGRAMPROC glDeleteProgram;
    PFNGLGETUNIFORMLOCATIONPROC glGetUniformLocation;
    PFNGLUNIFORMMATRIX4FVPROC glUniformMatrix4fv;
    PFNGLUNIFORM4FPROC glUniform4f;
    PFNGLUNIFORM1IPROC glUniform1i;
    PFNGLENABLEVERTEXATTRIBARRAYPROC glEnableVertexAttribArray;
    PFNGLVERTEXATTRIBPOINTERPROC glVertexAttribPointer;
    PFNGLACTIVETEXTUREPROC glActiveTexture;
} EngineState;

static EngineState g_eng;

/* Input ring */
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

/* FNV-1a 64-bit helper */
static uint64_t fnv1a_bytes(uint64_t h, const void *ptr, size_t n) {
    const uint8_t *p = (const uint8_t *)ptr;
    for (size_t i = 0; i < n; i++) {
        h ^= (uint64_t)p[i];
        h *= 1099511628211ULL;
    }
    return h;
}

static LRESULT CALLBACK wnd_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    switch (msg) {
    case WM_CLOSE:
        push_event(KON_ENGINE_EVENT_CLOSE, 0, 0, 0);
        return 0;
    case WM_SIZE:
        g_eng.width = (int32_t)LOWORD(lp);
        g_eng.height = (int32_t)HIWORD(lp);
        push_event(KON_ENGINE_EVENT_RESIZE, 0, g_eng.width, g_eng.height);
        return 0;
    case WM_KEYDOWN:
        push_event(KON_ENGINE_EVENT_KEY_DOWN, (int32_t)wp, 0, 0);
        return 0;
    case WM_KEYUP:
        push_event(KON_ENGINE_EVENT_KEY_UP, (int32_t)wp, 0, 0);
        return 0;
    case WM_MOUSEMOVE:
        push_event(KON_ENGINE_EVENT_POINTER_MOVE, 0, (int32_t)(int16_t)LOWORD(lp), (int32_t)(int16_t)HIWORD(lp));
        return 0;
    case WM_LBUTTONDOWN:
        push_event(KON_ENGINE_EVENT_POINTER_DOWN, 1, (int32_t)(int16_t)LOWORD(lp), (int32_t)(int16_t)HIWORD(lp));
        return 0;
    case WM_RBUTTONDOWN:
        push_event(KON_ENGINE_EVENT_POINTER_DOWN, 2, (int32_t)(int16_t)LOWORD(lp), (int32_t)(int16_t)HIWORD(lp));
        return 0;
    case WM_MBUTTONDOWN:
        push_event(KON_ENGINE_EVENT_POINTER_DOWN, 3, (int32_t)(int16_t)LOWORD(lp), (int32_t)(int16_t)HIWORD(lp));
        return 0;
    case WM_RBUTTONUP:
        push_event(KON_ENGINE_EVENT_POINTER_UP, 2, (int32_t)(int16_t)LOWORD(lp), (int32_t)(int16_t)HIWORD(lp));
        return 0;
    case WM_LBUTTONUP:
        push_event(KON_ENGINE_EVENT_POINTER_UP, 1, (int32_t)(int16_t)LOWORD(lp), (int32_t)(int16_t)HIWORD(lp));
        return 0;
    default:
        return DefWindowProcA(hwnd, msg, wp, lp);
    }
}

static void *load_gl(const char *name) {
    void *p = (void *)wglGetProcAddress(name);
    if (!p || p == (void *)0x1 || p == (void *)0x2 || p == (void *)0x3 || p == (void *)-1) {
        HMODULE mod = GetModuleHandleA("opengl32.dll");
        if (mod) p = (void *)GetProcAddress(mod, name);
    }
    return p;
}

static int load_gl33_procs(void) {
    g_eng.glGenVertexArrays = (PFNGLGENVERTEXARRAYSPROC)load_gl("glGenVertexArrays");
    g_eng.glDeleteVertexArrays = (PFNGLDELETEVERTEXARRAYSPROC)load_gl("glDeleteVertexArrays");
    g_eng.glBindVertexArray = (PFNGLBINDVERTEXARRAYPROC)load_gl("glBindVertexArray");
    g_eng.glGenBuffers = (PFNGLGENBUFFERSPROC)load_gl("glGenBuffers");
    g_eng.glDeleteBuffers = (PFNGLDELETEBUFFERSPROC)load_gl("glDeleteBuffers");
    g_eng.glBindBuffer = (PFNGLBINDBUFFERPROC)load_gl("glBindBuffer");
    g_eng.glBufferData = (PFNGLBUFFERDATAPROC)load_gl("glBufferData");
    g_eng.glCreateShader = (PFNGLCREATESHADERPROC)load_gl("glCreateShader");
    g_eng.glShaderSource = (PFNGLSHADERSOURCEPROC)load_gl("glShaderSource");
    g_eng.glCompileShader = (PFNGLCOMPILESHADERPROC)load_gl("glCompileShader");
    g_eng.glGetShaderiv = (PFNGLGETSHADERIVPROC)load_gl("glGetShaderiv");
    g_eng.glDeleteShader = (PFNGLDELETESHADERPROC)load_gl("glDeleteShader");
    g_eng.glCreateProgram = (PFNGLCREATEPROGRAMPROC)load_gl("glCreateProgram");
    g_eng.glAttachShader = (PFNGLATTACHSHADERPROC)load_gl("glAttachShader");
    g_eng.glLinkProgram = (PFNGLLINKPROGRAMPROC)load_gl("glLinkProgram");
    g_eng.glGetProgramiv = (PFNGLGETPROGRAMIVPROC)load_gl("glGetProgramiv");
    g_eng.glUseProgram = (PFNGLUSEPROGRAMPROC)load_gl("glUseProgram");
    g_eng.glDeleteProgram = (PFNGLDELETEPROGRAMPROC)load_gl("glDeleteProgram");
    g_eng.glGetUniformLocation = (PFNGLGETUNIFORMLOCATIONPROC)load_gl("glGetUniformLocation");
    g_eng.glUniformMatrix4fv = (PFNGLUNIFORMMATRIX4FVPROC)load_gl("glUniformMatrix4fv");
    g_eng.glUniform4f = (PFNGLUNIFORM4FPROC)load_gl("glUniform4f");
    g_eng.glUniform1i = (PFNGLUNIFORM1IPROC)load_gl("glUniform1i");
    g_eng.glEnableVertexAttribArray = (PFNGLENABLEVERTEXATTRIBARRAYPROC)load_gl("glEnableVertexAttribArray");
    g_eng.glVertexAttribPointer = (PFNGLVERTEXATTRIBPOINTERPROC)load_gl("glVertexAttribPointer");
    g_eng.glActiveTexture = (PFNGLACTIVETEXTUREPROC)load_gl("glActiveTexture");

    return g_eng.glGenVertexArrays && g_eng.glGenBuffers && g_eng.glCreateShader &&
           g_eng.glCreateProgram && g_eng.glBufferData && g_eng.glUniformMatrix4fv &&
           g_eng.glVertexAttribPointer && g_eng.glActiveTexture;
}

static GLuint compile_program(const char *vs_src, const char *fs_src) {
    GLuint vs = g_eng.glCreateShader(GL_VERTEX_SHADER);
    g_eng.glShaderSource(vs, 1, &vs_src, NULL);
    g_eng.glCompileShader(vs);
    GLint ok = 0;
    g_eng.glGetShaderiv(vs, GL_COMPILE_STATUS, &ok);
    if (!ok) { g_eng.glDeleteShader(vs); return 0; }

    GLuint fs = g_eng.glCreateShader(GL_FRAGMENT_SHADER);
    g_eng.glShaderSource(fs, 1, &fs_src, NULL);
    g_eng.glCompileShader(fs);
    g_eng.glGetShaderiv(fs, GL_COMPILE_STATUS, &ok);
    if (!ok) { g_eng.glDeleteShader(vs); g_eng.glDeleteShader(fs); return 0; }

    GLuint prog = g_eng.glCreateProgram();
    g_eng.glAttachShader(prog, vs);
    g_eng.glAttachShader(prog, fs);
    g_eng.glLinkProgram(prog);
    g_eng.glGetProgramiv(prog, GL_LINK_STATUS, &ok);
    g_eng.glDeleteShader(vs);
    g_eng.glDeleteShader(fs);
    if (!ok) { g_eng.glDeleteProgram(prog); return 0; }
    return prog;
}

static const char *MESH_VS =
    "#version 330 core\n"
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

static const char *MESH_FS =
    "#version 330 core\n"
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

static const char *SPRITE_VS =
    "#version 330 core\n"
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

static const char *SPRITE_FS =
    "#version 330 core\n"
    "in vec2 vUv;\n"
    "in vec4 vCol;\n"
    "uniform sampler2D uAtlas;\n"
    "out vec4 FragColor;\n"
    "void main() {\n"
    "  FragColor = texture(uAtlas, vUv) * vCol;\n"
    "}\n";

static int init_gl_win32(int32_t width, int32_t height, int visible) {
    WNDCLASSA wc = {0};
    wc.style = CS_OWNDC;
    wc.lpfnWndProc = wnd_proc;
    wc.hInstance = GetModuleHandleA(NULL);
    wc.lpszClassName = "KonEnginePure4Win";
    RegisterClassA(&wc);

    DWORD style = visible ? (WS_OVERLAPPEDWINDOW | WS_VISIBLE) : WS_OVERLAPPEDWINDOW;
    g_eng.hwnd = CreateWindowExA(0, wc.lpszClassName, "KonEngine Pure-4", style,
                                 CW_USEDEFAULT, CW_USEDEFAULT, width, height,
                                 NULL, NULL, wc.hInstance, NULL);
    if (!g_eng.hwnd) return -1;

    g_eng.hdc = GetDC(g_eng.hwnd);
    if (!g_eng.hdc) return -2;

    PIXELFORMATDESCRIPTOR pfd = {0};
    pfd.nSize = sizeof(pfd);
    pfd.nVersion = 1;
    pfd.dwFlags = PFD_DRAW_TO_WINDOW | PFD_SUPPORT_OPENGL | PFD_DOUBLEBUFFER;
    pfd.iPixelType = PFD_TYPE_RGBA;
    pfd.cColorBits = 32;
    pfd.cDepthBits = 24;
    pfd.iLayerType = PFD_MAIN_PLANE;
    int pf = ChoosePixelFormat(g_eng.hdc, &pfd);
    if (!pf || !SetPixelFormat(g_eng.hdc, pf, &pfd)) return -3;

    HGLRC legacy = wglCreateContext(g_eng.hdc);
    if (!legacy || !wglMakeCurrent(g_eng.hdc, legacy)) return -4;

    PFNWGLCREATECONTEXTATTRIBSARBPROC create_attribs =
        (PFNWGLCREATECONTEXTATTRIBSARBPROC)wglGetProcAddress("wglCreateContextAttribsARB");
    if (create_attribs) {
        int attribs[] = {
            WGL_CONTEXT_MAJOR_VERSION_ARB, 3,
            WGL_CONTEXT_MINOR_VERSION_ARB, 3,
            WGL_CONTEXT_PROFILE_MASK_ARB, WGL_CONTEXT_CORE_PROFILE_BIT_ARB,
            0
        };
        HGLRC core = create_attribs(g_eng.hdc, 0, attribs);
        if (core) {
            wglMakeCurrent(NULL, NULL);
            wglDeleteContext(legacy);
            wglMakeCurrent(g_eng.hdc, core);
            g_eng.hglrc = core;
        } else {
            g_eng.hglrc = legacy;
        }
    } else {
        g_eng.hglrc = legacy;
    }

    if (!load_gl33_procs()) return -5;
    g_eng.program_mesh = compile_program(MESH_VS, MESH_FS);
    g_eng.program_sprite = compile_program(SPRITE_VS, SPRITE_FS);
    if (!g_eng.program_mesh || !g_eng.program_sprite) return -6;

    g_eng.loc_mvp = g_eng.glGetUniformLocation(g_eng.program_mesh, "uMvp");
    g_eng.loc_sun = g_eng.glGetUniformLocation(g_eng.program_mesh, "uSun");
    g_eng.loc_tint = g_eng.glGetUniformLocation(g_eng.program_mesh, "uTint");
    g_eng.loc_atlas = g_eng.glGetUniformLocation(g_eng.program_mesh, "uAtlas");
    g_eng.loc_sprite_screen = g_eng.glGetUniformLocation(g_eng.program_sprite, "uScreen");
    g_eng.loc_sprite_atlas = g_eng.glGetUniformLocation(g_eng.program_sprite, "uAtlas");

    glGenTextures(1, &g_eng.atlas_tex);
    g_eng.glGenVertexArrays(1, &g_eng.mesh_vao);
    g_eng.glGenBuffers(1, &g_eng.mesh_vbo);
    g_eng.glGenBuffers(1, &g_eng.mesh_ebo);
    g_eng.glGenVertexArrays(1, &g_eng.sprite_vao);
    g_eng.glGenBuffers(1, &g_eng.sprite_vbo);

    g_eng.glBindVertexArray(g_eng.mesh_vao);
    g_eng.glBindBuffer(GL_ARRAY_BUFFER, g_eng.mesh_vbo);
    g_eng.glEnableVertexAttribArray(0);
    g_eng.glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, sizeof(KonGpuVertex), (void *)offsetof(KonGpuVertex, px));
    g_eng.glEnableVertexAttribArray(1);
    g_eng.glVertexAttribPointer(1, 3, GL_FLOAT, GL_FALSE, sizeof(KonGpuVertex), (void *)offsetof(KonGpuVertex, nx));
    g_eng.glEnableVertexAttribArray(2);
    g_eng.glVertexAttribPointer(2, 2, GL_FLOAT, GL_FALSE, sizeof(KonGpuVertex), (void *)offsetof(KonGpuVertex, u));
    g_eng.glEnableVertexAttribArray(3);
    g_eng.glVertexAttribPointer(3, 4, GL_UNSIGNED_BYTE, GL_TRUE, sizeof(KonGpuVertex), (void *)offsetof(KonGpuVertex, rgba));

    glEnable(GL_DEPTH_TEST);
    glEnable(GL_CULL_FACE);
    g_eng.gl_ready = 1;
    return 0;
}

int32_t kon_engine_init(int32_t width, int32_t height, int32_t headless) {
    memset(&g_eng, 0, sizeof(g_eng));
    g_eng.width = width > 0 ? width : 640;
    g_eng.height = height > 0 ? height : 360;
    g_eng.headless = headless ? 1 : 0;
    g_eng.initialized = 1;
    g_ev_head = 0;
    g_ev_count = 0;

    const char *force_gl = getenv("KON_ENGINE_GL");
    if (headless != 1 || (force_gl && force_gl[0] == '1')) {
        (void)init_gl_win32(g_eng.width, g_eng.height, headless ? 0 : 1);
    }
    return 0;
}

static void audio_stop_device(void);

void kon_engine_shutdown(void) {
    audio_stop_device();
    if (g_eng.gl_ready) {
        if (g_eng.atlas_tex) glDeleteTextures(1, &g_eng.atlas_tex);
        if (g_eng.mesh_vbo) g_eng.glDeleteBuffers(1, &g_eng.mesh_vbo);
        if (g_eng.mesh_ebo) g_eng.glDeleteBuffers(1, &g_eng.mesh_ebo);
        if (g_eng.mesh_vao) g_eng.glDeleteVertexArrays(1, &g_eng.mesh_vao);
        if (g_eng.sprite_vbo) g_eng.glDeleteBuffers(1, &g_eng.sprite_vbo);
        if (g_eng.sprite_vao) g_eng.glDeleteVertexArrays(1, &g_eng.sprite_vao);
        if (g_eng.program_mesh) g_eng.glDeleteProgram(g_eng.program_mesh);
        if (g_eng.program_sprite) g_eng.glDeleteProgram(g_eng.program_sprite);
        wglMakeCurrent(NULL, NULL);
    }
    if (g_eng.hglrc) wglDeleteContext(g_eng.hglrc);
    if (g_eng.hdc && g_eng.hwnd) ReleaseDC(g_eng.hwnd, g_eng.hdc);
    if (g_eng.hwnd) DestroyWindow(g_eng.hwnd);
    memset(&g_eng, 0, sizeof(g_eng));
}

int32_t kon_engine_gpu_ready(void) { return g_eng.gl_ready; }

int32_t kon_engine_poll_event(void) {
    if (g_eng.hwnd) {
        MSG msg;
        while (PeekMessageA(&msg, NULL, 0, 0, PM_REMOVE)) {
            TranslateMessage(&msg);
            DispatchMessageA(&msg);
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
    if (g_eng.gl_ready) {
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

    if (g_eng.gl_ready && vertex_count > 0 && index_count > 0) {
        g_eng.glBindVertexArray(g_eng.mesh_vao);
        g_eng.glBindBuffer(GL_ARRAY_BUFFER, g_eng.mesh_vbo);
        g_eng.glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)(vertex_count * sizeof(KonGpuVertex)), vertices, GL_STATIC_DRAW);
        g_eng.glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, g_eng.mesh_ebo);
        g_eng.glBufferData(GL_ELEMENT_ARRAY_BUFFER, (GLsizeiptr)(index_count * sizeof(uint32_t)), indices, GL_STATIC_DRAW);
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

    if (g_eng.gl_ready && quad_count > 0) {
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
        g_eng.glBindVertexArray(g_eng.sprite_vao);
        g_eng.glBindBuffer(GL_ARRAY_BUFFER, g_eng.sprite_vbo);
        g_eng.glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)(vcount * sizeof(ExpandedSpriteVert)), verts, GL_DYNAMIC_DRAW);
        g_eng.glEnableVertexAttribArray(0);
        g_eng.glVertexAttribPointer(0, 2, GL_FLOAT, GL_FALSE, sizeof(ExpandedSpriteVert), (void *)offsetof(ExpandedSpriteVert, x));
        g_eng.glEnableVertexAttribArray(1);
        g_eng.glVertexAttribPointer(1, 2, GL_FLOAT, GL_FALSE, sizeof(ExpandedSpriteVert), (void *)offsetof(ExpandedSpriteVert, u));
        g_eng.glEnableVertexAttribArray(2);
        g_eng.glVertexAttribPointer(2, 4, GL_UNSIGNED_BYTE, GL_TRUE, sizeof(ExpandedSpriteVert), (void *)offsetof(ExpandedSpriteVert, rgba));
        free(verts);
    }
    return 0;
}

int32_t kon_engine_render_frame(KonUniformFrame uniforms) {
    if (!g_eng.initialized) return -1;
    g_eng.uniform_checksum = fnv1a_bytes(14695981039346656037ULL, &uniforms, sizeof(uniforms));
    g_eng.draw_count++;

    if (g_eng.gl_ready) {
        if (g_eng.hwnd) {
            RECT rc;
            if (GetClientRect(g_eng.hwnd, &rc) && rc.right > rc.left && rc.bottom > rc.top) {
                g_eng.width = (int32_t)(rc.right - rc.left);
                g_eng.height = (int32_t)(rc.bottom - rc.top);
            }
        }
        glViewport(0, 0, g_eng.width, g_eng.height);
        glClearColor(0.08f, 0.11f, 0.16f, 1.0f);
        glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);

        g_eng.glActiveTexture(GL_TEXTURE0);
        glBindTexture(GL_TEXTURE_2D, g_eng.atlas_tex);

        if (g_eng.uploaded_indices > 0) {
            glEnable(GL_DEPTH_TEST);
            g_eng.glUseProgram(g_eng.program_mesh);
            g_eng.glUniformMatrix4fv(g_eng.loc_mvp, 1, GL_FALSE, &uniforms.m00);
            g_eng.glUniform4f(g_eng.loc_sun, uniforms.sun_x, uniforms.sun_y, uniforms.sun_z, uniforms.ambient);
            g_eng.glUniform4f(g_eng.loc_tint, uniforms.tint_r, uniforms.tint_g, uniforms.tint_b, uniforms.tint_a);
            g_eng.glUniform1i(g_eng.loc_atlas, 0);
            g_eng.glBindVertexArray(g_eng.mesh_vao);
            glDrawElements(GL_TRIANGLES, (GLsizei)g_eng.uploaded_indices, GL_UNSIGNED_INT, NULL);
        }

        if (g_eng.uploaded_sprites > 0) {
            glDisable(GL_DEPTH_TEST);
            glDisable(GL_CULL_FACE);
            glEnable(GL_BLEND);
            glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
            g_eng.glUseProgram(g_eng.program_sprite);
            g_eng.glUniform4f(g_eng.loc_sprite_screen, uniforms.view_w, uniforms.view_h, uniforms.time_sec, (float)uniforms.flags);
            g_eng.glUniform1i(g_eng.loc_sprite_atlas, 0);
            g_eng.glBindVertexArray(g_eng.sprite_vao);
            glDrawArrays(GL_TRIANGLES, 0, (GLsizei)(g_eng.uploaded_sprites * 6));
            glDisable(GL_BLEND);
            glEnable(GL_CULL_FACE);
            glEnable(GL_DEPTH_TEST);
        }

        if (!g_eng.headless && g_eng.hdc) SwapBuffers(g_eng.hdc);
        glFlush();
    }
    return 0;
}

uint64_t kon_engine_atlas_checksum(void) { return g_eng.atlas_checksum; }
uint64_t kon_engine_mesh_checksum(void) { return g_eng.mesh_checksum; }
uint64_t kon_engine_sprite_checksum(void) { return g_eng.sprite_checksum; }
uint64_t kon_engine_uniform_checksum(void) { return g_eng.uniform_checksum; }
uint64_t kon_engine_draw_count(void) { return g_eng.draw_count; }

/* Stereo i16 audio callback ring buffer with optional Win32 waveOut speaker thread
   loaded dynamically from winmm.dll so no extra link flags are required. */
#define ENGINE_AUDIO_CAP_SAMPLES 32768u
#define ENGINE_AUDIO_BUFS 4
#define ENGINE_AUDIO_CHUNK_FRAMES 512
static int16_t g_audio_ring[ENGINE_AUDIO_CAP_SAMPLES];
static uint32_t g_audio_r, g_audio_w, g_audio_count;
static uint64_t g_audio_underruns;
static CRITICAL_SECTION g_audio_lock;
static int g_audio_lock_init;
static volatile LONG g_audio_run;
static HANDLE g_audio_thread;
static HWAVEOUT g_wave_out;
static HMODULE g_winmm;

typedef MMRESULT(WINAPI *PFNWAVEOUTOPEN)(LPHWAVEOUT, UINT, LPCWAVEFORMATEX, DWORD_PTR, DWORD_PTR, DWORD);
typedef MMRESULT(WINAPI *PFNWAVEOUTPREP)(HWAVEOUT, LPWAVEHDR, UINT);
typedef MMRESULT(WINAPI *PFNWAVEOUTWRITE)(HWAVEOUT, LPWAVEHDR, UINT);
typedef MMRESULT(WINAPI *PFNWAVEOUTUNPREP)(HWAVEOUT, LPWAVEHDR, UINT);
typedef MMRESULT(WINAPI *PFNWAVEOUTRESET)(HWAVEOUT);
typedef MMRESULT(WINAPI *PFNWAVEOUTCLOSE)(HWAVEOUT);

static PFNWAVEOUTOPEN p_waveOutOpen;
static PFNWAVEOUTPREP p_waveOutPrepareHeader;
static PFNWAVEOUTWRITE p_waveOutWrite;
static PFNWAVEOUTUNPREP p_waveOutUnprepareHeader;
static PFNWAVEOUTRESET p_waveOutReset;
static PFNWAVEOUTCLOSE p_waveOutClose;

static void ensure_audio_lock(void) {
    if (!g_audio_lock_init) {
        InitializeCriticalSection(&g_audio_lock);
        g_audio_lock_init = 1;
    }
}

static DWORD WINAPI audio_pump_thread(LPVOID param) {
    (void)param;
    WAVEHDR hdrs[ENGINE_AUDIO_BUFS];
    int16_t bufs[ENGINE_AUDIO_BUFS][ENGINE_AUDIO_CHUNK_FRAMES * 2];
    memset(hdrs, 0, sizeof(hdrs));
    memset(bufs, 0, sizeof(bufs));
    for (int i = 0; i < ENGINE_AUDIO_BUFS; i++) {
        hdrs[i].lpData = (LPSTR)bufs[i];
        hdrs[i].dwBufferLength = (DWORD)(ENGINE_AUDIO_CHUNK_FRAMES * 4);
        p_waveOutPrepareHeader(g_wave_out, &hdrs[i], sizeof(WAVEHDR));
        p_waveOutWrite(g_wave_out, &hdrs[i], sizeof(WAVEHDR));
    }
    while (InterlockedCompareExchange(&g_audio_run, 1, 1) == 1) {
        int submitted = 0;
        for (int i = 0; i < ENGINE_AUDIO_BUFS; i++) {
            if (hdrs[i].dwFlags & WHDR_DONE) {
                (void)kon_engine_audio_drain_callback(bufs[i], ENGINE_AUDIO_CHUNK_FRAMES);
                p_waveOutWrite(g_wave_out, &hdrs[i], sizeof(WAVEHDR));
                submitted = 1;
            }
        }
        if (!submitted) Sleep(4);
    }
    p_waveOutReset(g_wave_out);
    for (int i = 0; i < ENGINE_AUDIO_BUFS; i++) {
        p_waveOutUnprepareHeader(g_wave_out, &hdrs[i], sizeof(WAVEHDR));
    }
    return 0;
}

static void audio_stop_device(void) {
    if (g_audio_thread) {
        InterlockedExchange(&g_audio_run, 0);
        WaitForSingleObject(g_audio_thread, 1000);
        CloseHandle(g_audio_thread);
        g_audio_thread = NULL;
    }
    if (g_wave_out && p_waveOutClose) {
        p_waveOutClose(g_wave_out);
        g_wave_out = NULL;
    }
}

int32_t kon_engine_audio_open(int32_t sample_rate, int32_t muted) {
    ensure_audio_lock();
    audio_stop_device();
    EnterCriticalSection(&g_audio_lock);
    g_audio_r = 0;
    g_audio_w = 0;
    g_audio_count = 0;
    g_audio_underruns = 0;
    LeaveCriticalSection(&g_audio_lock);

    const char *env_mute = getenv("KON_ENGINE_MUTE");
    if (muted || (env_mute && env_mute[0] == '1')) return 0;

    if (!g_winmm) {
        g_winmm = LoadLibraryA("winmm.dll");
        if (g_winmm) {
            p_waveOutOpen = (PFNWAVEOUTOPEN)(void *)GetProcAddress(g_winmm, "waveOutOpen");
            p_waveOutPrepareHeader = (PFNWAVEOUTPREP)(void *)GetProcAddress(g_winmm, "waveOutPrepareHeader");
            p_waveOutWrite = (PFNWAVEOUTWRITE)(void *)GetProcAddress(g_winmm, "waveOutWrite");
            p_waveOutUnprepareHeader = (PFNWAVEOUTUNPREP)(void *)GetProcAddress(g_winmm, "waveOutUnprepareHeader");
            p_waveOutReset = (PFNWAVEOUTRESET)(void *)GetProcAddress(g_winmm, "waveOutReset");
            p_waveOutClose = (PFNWAVEOUTCLOSE)(void *)GetProcAddress(g_winmm, "waveOutClose");
        }
    }
    if (p_waveOutOpen && p_waveOutPrepareHeader && p_waveOutWrite &&
        p_waveOutUnprepareHeader && p_waveOutReset && p_waveOutClose) {
        WAVEFORMATEX fmt;
        memset(&fmt, 0, sizeof(fmt));
        fmt.wFormatTag = WAVE_FORMAT_PCM;
        fmt.nChannels = 2;
        fmt.nSamplesPerSec = (DWORD)(sample_rate > 0 ? sample_rate : 44100);
        fmt.wBitsPerSample = 16;
        fmt.nBlockAlign = 4;
        fmt.nAvgBytesPerSec = fmt.nSamplesPerSec * 4;
        if (p_waveOutOpen(&g_wave_out, WAVE_MAPPER, &fmt, 0, 0, CALLBACK_NULL) == MMSYSERR_NOERROR) {
            InterlockedExchange(&g_audio_run, 1);
            g_audio_thread = CreateThread(NULL, 0, audio_pump_thread, NULL, 0, NULL);
        }
    }
    return 0;
}

uint64_t kon_engine_audio_push(const void *samples, uint64_t i16_count) {
    if (!samples || i16_count == 0) return 0;
    ensure_audio_lock();
    const int16_t *src = (const int16_t *)samples;
    uint64_t pushed = 0;
    EnterCriticalSection(&g_audio_lock);
    while (pushed < i16_count && g_audio_count < ENGINE_AUDIO_CAP_SAMPLES) {
        g_audio_ring[g_audio_w] = src[pushed++];
        g_audio_w = (g_audio_w + 1u) % ENGINE_AUDIO_CAP_SAMPLES;
        g_audio_count++;
    }
    LeaveCriticalSection(&g_audio_lock);
    return pushed;
}

uint64_t kon_engine_audio_queued_frames(void) {
    ensure_audio_lock();
    EnterCriticalSection(&g_audio_lock);
    uint64_t q = (uint64_t)(g_audio_count / 2u);
    LeaveCriticalSection(&g_audio_lock);
    return q;
}

uint64_t kon_engine_audio_underruns(void) {
    ensure_audio_lock();
    EnterCriticalSection(&g_audio_lock);
    uint64_t u = g_audio_underruns;
    LeaveCriticalSection(&g_audio_lock);
    return u;
}

uint64_t kon_engine_audio_drain_callback(void *out_stereo_i16, uint64_t max_frames) {
    ensure_audio_lock();
    int16_t *dst = (int16_t *)out_stereo_i16;
    EnterCriticalSection(&g_audio_lock);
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
    LeaveCriticalSection(&g_audio_lock);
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
