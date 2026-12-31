#include "gl_device.h"
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <GL/gl.h>
#include <GL/glext.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define GL_PROCS(X) \
    X(PFNGLCREATESHADERPROC, glCreateShader) X(PFNGLSHADERSOURCEPROC, glShaderSource) X(PFNGLCOMPILESHADERPROC, glCompileShader) \
    X(PFNGLGETSHADERIVPROC, glGetShaderiv) X(PFNGLGETSHADERINFOLOGPROC, glGetShaderInfoLog) X(PFNGLCREATEPROGRAMPROC, glCreateProgram) \
    X(PFNGLATTACHSHADERPROC, glAttachShader) X(PFNGLLINKPROGRAMPROC, glLinkProgram) X(PFNGLGETPROGRAMIVPROC, glGetProgramiv) \
    X(PFNGLGETPROGRAMINFOLOGPROC, glGetProgramInfoLog) X(PFNGLUSEPROGRAMPROC, glUseProgram) X(PFNGLDELETESHADERPROC, glDeleteShader) \
    X(PFNGLGETUNIFORMLOCATIONPROC, glGetUniformLocation) X(PFNGLUNIFORM4FVPROC, glUniform4fv) X(PFNGLUNIFORMMATRIX4FVPROC, glUniformMatrix4fv) \
    X(PFNGLUNIFORM1IPROC, glUniform1i) X(PFNGLGENVERTEXARRAYSPROC, glGenVertexArrays) X(PFNGLBINDVERTEXARRAYPROC, glBindVertexArray) \
    X(PFNGLGENBUFFERSPROC, glGenBuffers) X(PFNGLBINDBUFFERPROC, glBindBuffer) X(PFNGLBUFFERDATAPROC, glBufferData) X(PFNGLBUFFERSUBDATAPROC, glBufferSubData) X(PFNGLCOPYBUFFERSUBDATAPROC, glCopyBufferSubData) \
    X(PFNGLENABLEVERTEXATTRIBARRAYPROC, glEnableVertexAttribArray) X(PFNGLVERTEXATTRIBPOINTERPROC, glVertexAttribPointer) \
    X(PFNGLACTIVETEXTUREPROC, glActiveTexture) X(PFNGLGENFRAMEBUFFERSPROC, glGenFramebuffers) X(PFNGLBINDFRAMEBUFFERPROC, glBindFramebuffer) \
    X(PFNGLFRAMEBUFFERTEXTURE2DPROC, glFramebufferTexture2D) X(PFNGLCHECKFRAMEBUFFERSTATUSPROC, glCheckFramebufferStatus) \
    X(PFNGLBLITFRAMEBUFFERPROC, glBlitFramebuffer) X(PFNGLDELETEFRAMEBUFFERSPROC, glDeleteFramebuffers) \
    X(PFNGLDELETEBUFFERSPROC, glDeleteBuffers) X(PFNGLDELETEVERTEXARRAYSPROC, glDeleteVertexArrays) X(PFNGLDELETEPROGRAMPROC, glDeleteProgram)
#define DECLARE(type, name) static type p_##name;
GL_PROCS(DECLARE)

enum { MAX_TEXTURES = 4096, MAX_TARGETS = 32, FLOATS = 20 };
typedef struct { GLuint fbo, colour, depth; int32_t width, height, kind; } Target;
static GLuint textures[MAX_TEXTURES + 1], mesh_vao, mesh_buffers[2], empty_vao;
/* Mesh pages: buffers of their own beside page 0 (mesh_vao), so that no single buffer grows into hundreds of megabytes
   that the driver has to handle whole, and so that adding a page never copies what is already there. A draw names its
   page in the five bits above the low 26 of its first index (kon_gl_draw); page 0 is mesh_vao. */
enum { MESH_PAGES = 32, PAGE_SHIFT = 26 };
static GLuint page_vao[MESH_PAGES], page_buffers[MESH_PAGES][2];
static Target targets[MAX_TARGETS + 1];
static int32_t texture_count, target_count;
static PFNGLCLIPCONTROLPROC clip_control;
static GLenum nearer = GL_LEQUAL;

int32_t kon_gl_reversed(void) { return clip_control != NULL; }

int32_t kon_gl_start(void) {
    if (!wglGetCurrentContext()) return 0;
#define LOAD(type, name) if (!(p_##name = (type)(void *)wglGetProcAddress(#name))) return 0;
    GL_PROCS(LOAD)
    if (empty_vao) {
        glDeleteTextures(texture_count, textures + 1);
        for (int32_t i = 1; i <= target_count; ++i) {
            p_glDeleteFramebuffers(1, &targets[i].fbo);
            glDeleteTextures(1, &targets[i].colour);
            glDeleteTextures(1, &targets[i].depth);
        }
        if (mesh_buffers[0]) p_glDeleteBuffers(2, mesh_buffers);
        for (int i = 1; i < MESH_PAGES; ++i) {
            if (page_buffers[i][0]) p_glDeleteBuffers(2, page_buffers[i]);
            if (page_vao[i]) p_glDeleteVertexArrays(1, &page_vao[i]);
            page_buffers[i][0] = page_buffers[i][1] = 0;
            page_vao[i] = 0;
        }
        memset(targets, 0, sizeof targets);
        texture_count = target_count = 0;
        return 1;
    }
    clip_control = (PFNGLCLIPCONTROLPROC)(void *)wglGetProcAddress("glClipControl");
    p_glGenVertexArrays(1, &empty_vao);
    glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
    glPixelStorei(GL_PACK_ALIGNMENT, 1);
    /* Unity's triangles are clockwise when seen from the front. */
    glFrontFace(GL_CW);
    return 1;
}

static GLuint compile(GLenum kind, const void *text, uint64_t bytes) {
    GLuint shader = p_glCreateShader(kind);
    const GLchar *source = text;
    GLint length = (GLint)bytes, good = 0;
    p_glShaderSource(shader, 1, &source, &length);
    p_glCompileShader(shader);
    p_glGetShaderiv(shader, GL_COMPILE_STATUS, &good);
    if (good) return shader;
    char log[2048];
    p_glGetShaderInfoLog(shader, sizeof log, NULL, log);
    fprintf(stderr, "shader: %s\n", log);
    p_glDeleteShader(shader);
    return 0;
}

int32_t kon_gl_program(const void *vertex, uint64_t vertex_bytes, const void *fragment, uint64_t fragment_bytes) {
    GLuint v = compile(GL_VERTEX_SHADER, vertex, vertex_bytes), f = compile(GL_FRAGMENT_SHADER, fragment, fragment_bytes);
    if (!v || !f) return 0;
    GLuint program = p_glCreateProgram();
    GLint good = 0;
    p_glAttachShader(program, v);
    p_glAttachShader(program, f);
    p_glLinkProgram(program);
    p_glDeleteShader(v);
    p_glDeleteShader(f);
    p_glGetProgramiv(program, GL_LINK_STATUS, &good);
    if (good) return (int32_t)program;
    char log[2048];
    p_glGetProgramInfoLog(program, sizeof log, NULL, log);
    fprintf(stderr, "program: %s\n", log);
    return 0;
}

int32_t kon_gl_uniform(int32_t program, const void *name, uint64_t bytes) {
    char text[64];
    if (bytes >= sizeof text) return -1;
    memcpy(text, name, (size_t)bytes);
    text[bytes] = 0;
    return p_glGetUniformLocation((GLuint)program, text);
}

#ifndef GL_HALF_FLOAT
#define GL_HALF_FLOAT 0x140B
#endif
#ifndef GL_INT_2_10_10_10_REV
#define GL_INT_2_10_10_10_REV 0x8D9F
#endif
/* The compact corner, 56 bytes instead of 80: place (3 floats), normal (10-10-10-2, signed, normalised), texture
   place (2 floats), outline way (4 halves), box middle (4 floats), colour (4 halves). The shaders read the same vec3
   and vec4 inputs either way. Off by default; the painter that packs corners this way turns it on. */
static int mesh_compact;
void kon_gl_mesh_compact(int32_t on) { mesh_compact = on != 0; }


static void mesh_layout(void) {
    static const int widths[6] = {3, 3, 2, 4, 4, 4};
    static const int sizes[6] = {3, 4, 2, 4, 4, 4};
    static const GLenum types[6] = {GL_FLOAT, GL_INT_2_10_10_10_REV, GL_FLOAT, GL_HALF_FLOAT, GL_FLOAT, GL_HALF_FLOAT};
    static const int offsets[6] = {0, 12, 16, 24, 32, 48};
    size_t at = 0;
    for (GLuint i = 0; i < 6; ++i) {
        p_glEnableVertexAttribArray(i);
        if (mesh_compact) {
            p_glVertexAttribPointer(i, sizes[i], types[i], i == 1 ? GL_TRUE : GL_FALSE, 56, (const void *)(size_t)offsets[i]);
        } else {
            p_glVertexAttribPointer(i, widths[i], GL_FLOAT, GL_FALSE, FLOATS * 4, (const void *)at);
            at += (size_t)widths[i] * 4;
        }
    }
}

/* Makes page `page` (1 to 31) hold so many bytes of corners and of indices, empty. 1 when it was made. */
int32_t kon_gl_mesh_page(int32_t page, uint64_t vertex_bytes, uint64_t index_bytes) {
    if (page < 1 || page >= MESH_PAGES) return 0;
    if (!page_vao[page]) p_glGenVertexArrays(1, &page_vao[page]);
    p_glBindVertexArray(page_vao[page]);
    if (page_buffers[page][0]) p_glDeleteBuffers(2, page_buffers[page]);
    p_glGenBuffers(2, page_buffers[page]);
    p_glBindBuffer(GL_ARRAY_BUFFER, page_buffers[page][0]);
    p_glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)vertex_bytes, NULL, GL_STATIC_DRAW);
    p_glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, page_buffers[page][1]);
    p_glBufferData(GL_ELEMENT_ARRAY_BUFFER, (GLsizeiptr)index_bytes, NULL, GL_STATIC_DRAW);
    mesh_layout();
    return glGetError() == GL_NO_ERROR;
}

/* Writes corners and indices into page `page` at these byte offsets. */
int32_t kon_gl_mesh_page_part(int32_t page, const void *vertices, uint64_t vertex_bytes, uint64_t at, const void *indices, uint64_t index_bytes, uint64_t first) {
    if (page < 1 || page >= MESH_PAGES || !page_vao[page]) return 0;
    p_glBindVertexArray(page_vao[page]);
    p_glBindBuffer(GL_ARRAY_BUFFER, page_buffers[page][0]);
    p_glBufferSubData(GL_ARRAY_BUFFER, (GLintptr)at, (GLsizeiptr)vertex_bytes, vertices);
    p_glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, page_buffers[page][1]);
    p_glBufferSubData(GL_ELEMENT_ARRAY_BUFFER, (GLintptr)first, (GLsizeiptr)index_bytes, indices);
    return glGetError() == GL_NO_ERROR;
}

/* What the mesh's buffers hold, for kon_gl_mesh_room to keep. */
static uint64_t mesh_had[2];

int32_t kon_gl_mesh(const void *vertices, uint64_t vertex_bytes, const void *indices, uint64_t index_bytes) {
    if (!mesh_vao) p_glGenVertexArrays(1, &mesh_vao);
    p_glBindVertexArray(mesh_vao);
    if (mesh_buffers[0]) p_glDeleteBuffers(2, mesh_buffers);
    p_glGenBuffers(2, mesh_buffers);
    p_glBindBuffer(GL_ARRAY_BUFFER, mesh_buffers[0]);
    p_glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)vertex_bytes, vertices, GL_STATIC_DRAW);
    p_glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, mesh_buffers[1]);
    p_glBufferData(GL_ELEMENT_ARRAY_BUFFER, (GLsizeiptr)index_bytes, indices, GL_STATIC_DRAW);
    mesh_had[0] = vertex_bytes;
    mesh_had[1] = index_bytes;
    mesh_layout();
    return glGetError() == GL_NO_ERROR;
}

void kon_gl_mesh_room(uint64_t vertex_bytes, uint64_t index_bytes) {
    const uint64_t had[2] = {mesh_had[0], mesh_had[1]};
    GLuint old[2] = {mesh_buffers[0], mesh_buffers[1]};
    const uint64_t size[2] = {vertex_bytes, index_bytes};
    mesh_buffers[0] = mesh_buffers[1] = 0;
    kon_gl_mesh(NULL, vertex_bytes, NULL, index_bytes);
    for (int i = 0; i < 2; ++i) {
        if (old[i] && had[i]) {
            p_glBindBuffer(GL_COPY_READ_BUFFER, old[i]);
            p_glBindBuffer(GL_COPY_WRITE_BUFFER, mesh_buffers[i]);
            p_glCopyBufferSubData(GL_COPY_READ_BUFFER, GL_COPY_WRITE_BUFFER, 0, 0, (GLsizeiptr)(had[i] < size[i] ? had[i] : size[i]));
        }
    }
    if (old[0]) p_glDeleteBuffers(2, old);
}

int32_t kon_gl_mesh_part(const void *vertices, uint64_t vertex_bytes, uint64_t at, const void *indices, uint64_t index_bytes, uint64_t first) {
    if (!mesh_vao) return 0;
    p_glBindVertexArray(mesh_vao);
    p_glBindBuffer(GL_ARRAY_BUFFER, mesh_buffers[0]);
    p_glBufferSubData(GL_ARRAY_BUFFER, (GLintptr)at, (GLsizeiptr)vertex_bytes, vertices);
    p_glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, mesh_buffers[1]);
    p_glBufferSubData(GL_ELEMENT_ARRAY_BUFFER, (GLintptr)first, (GLsizeiptr)index_bytes, indices);
    return glGetError() == GL_NO_ERROR;
}

int32_t kon_gl_texture(const void *rgba, uint64_t bytes, int32_t width, int32_t height, int32_t nearest, int32_t clamp, int32_t srgb) {
    if (texture_count == MAX_TEXTURES || width <= 0 || height <= 0 || bytes != (uint64_t)width * (uint64_t)height * 4) return 0;
    GLuint *slot = &textures[++texture_count];
    glGenTextures(1, slot);
    glBindTexture(GL_TEXTURE_2D, *slot);
    glTexImage2D(GL_TEXTURE_2D, 0, srgb ? GL_SRGB8_ALPHA8 : GL_RGBA8, width, height, 0, GL_RGBA, GL_UNSIGNED_BYTE, rgba);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, nearest ? GL_NEAREST : GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, nearest ? GL_NEAREST : GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, clamp ? GL_CLAMP_TO_EDGE : GL_REPEAT);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, clamp ? GL_CLAMP_TO_EDGE : GL_REPEAT);
    return texture_count;
}

static GLuint surface(GLint format, int32_t width, int32_t height, GLenum layout, GLenum type, GLint filter) {
    GLuint id;
    glGenTextures(1, &id);
    glBindTexture(GL_TEXTURE_2D, id);
    glTexImage2D(GL_TEXTURE_2D, 0, format, width, height, 0, layout, type, NULL);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, filter);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, filter);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    return id;
}

int32_t kon_gl_target(int32_t width, int32_t height, int32_t kind) {
    if (target_count == MAX_TARGETS || width <= 0 || height <= 0) return 0;
    Target *t = &targets[target_count + 1];
    t->width = width; t->height = height; t->kind = kind;
    p_glGenFramebuffers(1, &t->fbo);
    p_glBindFramebuffer(GL_FRAMEBUFFER, t->fbo);
    if (kind < 2) t->depth = surface(GL_DEPTH_COMPONENT32F, width, height, GL_DEPTH_COMPONENT, GL_FLOAT, kind ? GL_LINEAR : GL_NEAREST);
    if (kind == 1) {
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_COMPARE_MODE, GL_COMPARE_REF_TO_TEXTURE);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_COMPARE_FUNC, GL_LEQUAL);
    }
    if (t->depth) p_glFramebufferTexture2D(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_TEXTURE_2D, t->depth, 0);
    if (kind != 1) {
        t->colour = surface(kind == 2 ? GL_R11F_G11F_B10F : kind == 3 ? GL_RGBA8 : GL_SRGB8_ALPHA8, width, height, GL_RGBA, GL_UNSIGNED_BYTE, GL_LINEAR);
        p_glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, t->colour, 0);
    } else {
        glDrawBuffer(GL_NONE);
        glReadBuffer(GL_NONE);
    }
    if (p_glCheckFramebufferStatus(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE) return 0;
    return ++target_count;
}

void kon_gl_begin(int32_t target, int32_t x, int32_t y, int32_t width, int32_t height, int32_t clear) {
    if (target < 0 || target > target_count) return;
    p_glBindFramebuffer(GL_FRAMEBUFFER, target ? targets[target].fbo : 0);
    glEnable(GL_FRAMEBUFFER_SRGB);
    glViewport(x, y, width, height);
    int reversed = clip_control && target && targets[target].kind == 0;
    if (clip_control) clip_control(GL_LOWER_LEFT, reversed ? GL_ZERO_TO_ONE : GL_NEGATIVE_ONE_TO_ONE);
    nearer = reversed ? GL_GEQUAL : GL_LEQUAL;
    if (!clear) return;
    glDepthMask(GL_TRUE);
    glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
    glClearDepth(reversed ? 0.0 : 1.0);
    glClearColor(0, 0, 0, 1);
    glClear(GL_DEPTH_BUFFER_BIT | (target && targets[target].kind == 1 ? 0 : GL_COLOR_BUFFER_BIT));
}

void kon_gl_forget(int32_t program) { if (program > 0) p_glDeleteProgram((GLuint)program); }
void kon_gl_use(int32_t program) { p_glUseProgram((GLuint)program); }
void kon_gl_vec4(int32_t location, const void *values, uint64_t count) { if (location >= 0) p_glUniform4fv(location, (GLsizei)(count / 4), values); }
void kon_gl_mat4(int32_t location, const void *values, uint64_t count) { if (location >= 0) p_glUniformMatrix4fv(location, (GLsizei)(count / 16), GL_FALSE, values); }
void kon_gl_int(int32_t location, int32_t value) { if (location >= 0) p_glUniform1i(location, value); }
void kon_gl_bind(int32_t unit, int32_t texture) {
    if (texture < 1 || texture > texture_count) return;
    p_glActiveTexture(GL_TEXTURE0 + (GLenum)unit);
    glBindTexture(GL_TEXTURE_2D, textures[texture]);
}
void kon_gl_bind_depth(int32_t unit, int32_t target) {
    if (target < 1 || target > target_count) return;
    p_glActiveTexture(GL_TEXTURE0 + (GLenum)unit);
    glBindTexture(GL_TEXTURE_2D, targets[target].depth);
}
void kon_gl_bind_colour(int32_t unit, int32_t target) {
    if (target < 1 || target > target_count || targets[target].kind == 1) return;
    p_glActiveTexture(GL_TEXTURE0 + (GLenum)unit);
    glBindTexture(GL_TEXTURE_2D, targets[target].colour);
}
void kon_gl_state(int32_t cull, int32_t blend, int32_t depth_write, int32_t colour_write, int32_t depth_test) {
    if (cull) { glEnable(GL_CULL_FACE); glCullFace(cull == 2 ? GL_FRONT : GL_BACK); } else glDisable(GL_CULL_FACE);
    if (blend) {
        glEnable(GL_BLEND);
        glBlendFunc(blend == 3 ? GL_ONE : GL_SRC_ALPHA, blend == 2 ? GL_ONE : GL_ONE_MINUS_SRC_ALPHA);
    } else glDisable(GL_BLEND);
    glDepthMask(depth_write ? GL_TRUE : GL_FALSE);
    GLboolean colour = colour_write ? GL_TRUE : GL_FALSE;
    glColorMask(colour, colour, colour, colour);
    if (depth_test) { glEnable(GL_DEPTH_TEST); glDepthFunc(nearer); } else glDisable(GL_DEPTH_TEST);
}
void kon_gl_draw(int32_t first, int32_t count) {
    int32_t page = (int32_t)((uint32_t)first >> PAGE_SHIFT);
    p_glBindVertexArray(page > 0 && page < MESH_PAGES && page_vao[page] ? page_vao[page] : mesh_vao);
    size_t at = (size_t)((uint32_t)first & ((1u << PAGE_SHIFT) - 1));
    glDrawElements(GL_TRIANGLES, count, GL_UNSIGNED_INT, (const void *)(at * 4));
}
void kon_gl_triangle(void) { p_glBindVertexArray(empty_vao); glDrawArrays(GL_TRIANGLES, 0, 3); }

void kon_gl_target_size(int32_t target, int32_t width, int32_t height) {
    if (target < 1 || target > target_count || width <= 0 || height <= 0) return;
    Target *t = &targets[target];
    t->width = width;
    t->height = height;
    if (t->depth) {
        glBindTexture(GL_TEXTURE_2D, t->depth);
        glTexImage2D(GL_TEXTURE_2D, 0, GL_DEPTH_COMPONENT32F, width, height, 0, GL_DEPTH_COMPONENT, GL_FLOAT, NULL);
    }
    if (t->colour) {
        glBindTexture(GL_TEXTURE_2D, t->colour);
        glTexImage2D(GL_TEXTURE_2D, 0, t->kind == 2 ? GL_R11F_G11F_B10F : t->kind == 3 ? GL_RGBA8 : GL_SRGB8_ALPHA8, width, height, 0, GL_RGBA, GL_UNSIGNED_BYTE, NULL);
    }
}

void kon_gl_texture_update(int32_t id, const void *rgba, uint64_t bytes, int32_t width, int32_t height, int32_t srgb) {
    if (id < 1 || id > texture_count || bytes != (uint64_t)width * (uint64_t)height * 4) return;
    glBindTexture(GL_TEXTURE_2D, textures[id]);
    glTexImage2D(GL_TEXTURE_2D, 0, srgb ? GL_SRGB8_ALPHA8 : GL_RGBA8, width, height, 0, GL_RGBA, GL_UNSIGNED_BYTE, rgba);
}

void kon_gl_quads(int32_t target, const void *corners, uint64_t floats, int32_t texture) {
    static GLuint vao, buffer;
    static int32_t program;
    static const char vertex[] = "#version 330 core\nlayout(location = 0) in vec4 aAt; layout(location = 1) in vec4 aColour; out vec2 vUv; out vec4 vColour;\n"
        "void main() { gl_Position = vec4(aAt.xy, 0.0, 1.0); vUv = aAt.zw; vColour = aColour; }\n";
    static const char fragment[] = "#version 330 core\nuniform sampler2D uMap; in vec2 vUv; in vec4 vColour; out vec4 outColour;\n"
        "void main() { vec4 c = texture(uMap, vUv); c.rgb = mix(c.rgb * 12.92, 1.055 * pow(max(c.rgb, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c.rgb)); outColour = c * vColour; }\n";
    if (target < 1 || target > target_count || texture < 1 || texture > texture_count) return;
    if (!vao) {
        program = kon_gl_program(vertex, sizeof vertex - 1, fragment, sizeof fragment - 1);
        p_glGenVertexArrays(1, &vao);
        p_glGenBuffers(1, &buffer);
        p_glBindVertexArray(vao);
        p_glBindBuffer(GL_ARRAY_BUFFER, buffer);
        p_glEnableVertexAttribArray(0);
        p_glEnableVertexAttribArray(1);
        p_glVertexAttribPointer(0, 4, GL_FLOAT, GL_FALSE, 32, (const void *)0);
        p_glVertexAttribPointer(1, 4, GL_FLOAT, GL_FALSE, 32, (const void *)16);
    }
    if (!program) return;
    kon_gl_begin(target, 0, 0, targets[target].width, targets[target].height, 0);
    kon_gl_use(program);
    kon_gl_state(0, 1, 0, 1, 0);
    kon_gl_bind(0, texture);
    glDisable(GL_FRAMEBUFFER_SRGB);
    p_glBindVertexArray(vao);
    p_glBindBuffer(GL_ARRAY_BUFFER, buffer);
    p_glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)(floats * 4), corners, GL_STREAM_DRAW);
    glDrawArrays(GL_TRIANGLES, 0, (GLsizei)(floats / 8));
    glEnable(GL_FRAMEBUFFER_SRGB);
}

void kon_gl_ribbon(const void *corners, uint64_t floats, int32_t loose) {
    static GLuint vao, buffer;
    if (!vao) {
        p_glGenVertexArrays(1, &vao);
        p_glGenBuffers(1, &buffer);
        p_glBindVertexArray(vao);
        p_glBindBuffer(GL_ARRAY_BUFFER, buffer);
        p_glEnableVertexAttribArray(0);
        p_glEnableVertexAttribArray(2);
        p_glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 20, (const void *)0);
        p_glVertexAttribPointer(2, 2, GL_FLOAT, GL_FALSE, 20, (const void *)12);
    }
    p_glBindVertexArray(vao);
    p_glBindBuffer(GL_ARRAY_BUFFER, buffer);
    p_glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)(floats * 4), corners, GL_STREAM_DRAW);
    glDrawArrays(loose ? GL_TRIANGLES : GL_TRIANGLE_STRIP, 0, (GLsizei)(floats / 5));
}

void kon_gl_copy(int32_t from, int32_t to) {
    if (from < 1 || from > target_count || to < 1 || to > target_count) return;
    const Target *a = &targets[from], *b = &targets[to];
    p_glBindFramebuffer(GL_READ_FRAMEBUFFER, a->fbo);
    p_glBindFramebuffer(GL_DRAW_FRAMEBUFFER, b->fbo);
    glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
    /* The pixels are already encoded, so copy them as they are. */
    glDisable(GL_FRAMEBUFFER_SRGB);
    p_glBlitFramebuffer(0, 0, a->width, a->height, 0, 0, b->width, b->height, GL_COLOR_BUFFER_BIT, GL_NEAREST);
    glEnable(GL_FRAMEBUFFER_SRGB);
}

static int32_t vp_enabled, vp_x, vp_y, vp_w, vp_h;
static int32_t mouse_capture_allowed = 1;
static int32_t studio_input_allowed = 1;
static int32_t studio_hero_req = -1;
static int32_t studio_skill_req = 0;
static int32_t studio_hud_ints[4];
static float studio_hud_floats[6];
static char studio_hero_names[16][48];

void kon_gl_present(int32_t target) {
    if (target < 1 || target > target_count) return;
    HDC device = wglGetCurrentDC();
    RECT client = {0};
    GetClientRect(WindowFromDC(device), &client);
    const Target *t = &targets[target];
    int bx = 0, by = 0, bw = client.right, bh = client.bottom;
    if (vp_enabled && vp_w > 0 && vp_h > 0) {
        bx = vp_x;
        /* OpenGL lower-left origin from top-left UI coordinates. */
        by = client.bottom - (vp_y + vp_h);
        if (by < 0) by = 0;
        bw = vp_w;
        bh = vp_h;
    }
    int w = bw, h = bw * t->height / t->width;
    if (h > bh) { h = bh; w = h * t->width / t->height; }
    int x = bx + (bw - w) / 2, y = by + (bh - h) / 2;
    if (!vp_enabled) kon_gl_begin(0, 0, 0, client.right, client.bottom, 1);
    else kon_gl_begin(0, bx, by, bw, bh, 0);
    /* The pixels are already encoded, so copy them as they are. */
    glDisable(GL_FRAMEBUFFER_SRGB);
    p_glBindFramebuffer(GL_READ_FRAMEBUFFER, t->fbo);
    p_glBlitFramebuffer(0, 0, t->width, t->height, x, y, x + w, y + h, GL_COLOR_BUFFER_BIT, GL_NEAREST);
    if (!vp_enabled) SwapBuffers(device);
}

int32_t kon_gl_mouse(int32_t free) {
    static int held;
    HWND window = WindowFromDC(wglGetCurrentDC());
    int want = !free && mouse_capture_allowed && window && GetForegroundWindow() == window;
    RECT client = {0};
    POINT middle, now;
    if (want != held) ShowCursor(!want);
    if (!want) { held = 0; return 0; }
    GetClientRect(window, &client);
    middle.x = client.right / 2; middle.y = client.bottom / 2;
    ClientToScreen(window, &middle);
    GetCursorPos(&now);
    SetCursorPos(middle.x, middle.y);
    /* The first move only brings the pointer to the middle. */
    if (!held) { held = 1; return 0; }
    return (int32_t)(((uint32_t)(uint16_t)(int16_t)(now.y - middle.y) << 16) | (uint16_t)(int16_t)(now.x - middle.x));
}

int32_t kon_gl_read(int32_t target, void *rgba, uint64_t bytes) {
    if (target < 1 || target > target_count || targets[target].kind) return 0;
    const Target *t = &targets[target];
    if (bytes != (uint64_t)t->width * (uint64_t)t->height * 4) return 0;
    p_glBindFramebuffer(GL_FRAMEBUFFER, t->fbo);
    glReadPixels(0, 0, t->width, t->height, GL_RGBA, GL_UNSIGNED_BYTE, rgba);
    return glGetError() == GL_NO_ERROR;
}
static int32_t leaving;
static int32_t hot_shader_requested;

void kon_gl_print_now(void) { setvbuf(stdout, NULL, _IONBF, 0); }
void kon_gl_leave(void) { leaving = 1; }
int32_t kon_gl_left(void) { return leaving; }
int32_t kon_gl_error(void) { return (int32_t)glGetError(); }

void kon_scene_hot_request_shaders(void) { hot_shader_requested = 1; }
int32_t kon_scene_hot_take_shaders(void) {
    int32_t was = hot_shader_requested;
    hot_shader_requested = 0;
    return was;
}

void kon_gl_set_viewport_rect(int32_t enabled, int32_t x, int32_t y, int32_t w, int32_t h) {
    vp_enabled = enabled ? 1 : 0;
    vp_x = x; vp_y = y; vp_w = w; vp_h = h;
}
void kon_gl_swap(void) {
    HDC dc = wglGetCurrentDC();
    if (dc) SwapBuffers(dc);
}
int32_t kon_gl_window_width(void) {
    HDC dc = wglGetCurrentDC();
    if (!dc) return 1280;
    RECT rc = {0};
    GetClientRect(WindowFromDC(dc), &rc);
    return rc.right > 0 ? rc.right : 1280;
}
int32_t kon_gl_window_height(void) {
    HDC dc = wglGetCurrentDC();
    if (!dc) return 759;
    RECT rc = {0};
    GetClientRect(WindowFromDC(dc), &rc);
    return rc.bottom > 0 ? rc.bottom : 759;
}
void kon_gl_set_title(const void *utf8, uint64_t bytes) {
    HDC dc = wglGetCurrentDC();
    if (!dc || !utf8 || bytes == 0) return;
    HWND hwnd = WindowFromDC(dc);
    if (!hwnd) return;
    char tmp[256];
    uint64_t n = bytes < sizeof(tmp) - 1 ? bytes : sizeof(tmp) - 1;
    memcpy(tmp, utf8, (size_t)n);
    tmp[n] = 0;
    WCHAR wide[256];
    if (MultiByteToWideChar(CP_UTF8, 0, tmp, -1, wide, 256) > 0) SetWindowTextW(hwnd, wide);
}
void kon_gl_set_mouse_capture(int32_t allowed) {
    mouse_capture_allowed = allowed ? 1 : 0;
    if (!mouse_capture_allowed) kon_gl_mouse(1);
}
void kon_studio_set_input_gate(int32_t allowed) { studio_input_allowed = allowed; }
int32_t kon_studio_input_allowed(void) { return studio_input_allowed; }
void kon_studio_request_hero(int32_t hero_id) { studio_hero_req = hero_id; }
int32_t kon_studio_take_hero_request(void) { int32_t r = studio_hero_req; studio_hero_req = -1; return r; }
void kon_studio_request_skill(int32_t skill_slot) { studio_skill_req = skill_slot; }
int32_t kon_studio_take_skill_request(void) { int32_t r = studio_skill_req; studio_skill_req = 0; return r; }
void kon_studio_publish_hud(int32_t hero_id, int32_t roster_count, float hp, float max_hp,
                            float cd0, float cd1, float cd2, float cd3, int32_t hits, int32_t enemies) {
    studio_hud_ints[0] = hero_id;
    studio_hud_ints[1] = roster_count;
    studio_hud_ints[2] = hits;
    studio_hud_ints[3] = enemies;
    studio_hud_floats[0] = hp;
    studio_hud_floats[1] = max_hp;
    studio_hud_floats[2] = cd0;
    studio_hud_floats[3] = cd1;
    studio_hud_floats[4] = cd2;
    studio_hud_floats[5] = cd3;
}
int32_t kon_studio_hud_int(int32_t which) { return (which >= 0 && which < 4) ? studio_hud_ints[which] : 0; }
float kon_studio_hud_float(int32_t which) { return (which >= 0 && which < 6) ? studio_hud_floats[which] : 0.0f; }
void kon_studio_publish_hero_name(int32_t index, const void *utf8, uint64_t bytes) {
    if (index < 0 || index >= 16) return;
    uint64_t n = bytes < 47 ? bytes : 47;
    if (utf8 && n > 0) memcpy(studio_hero_names[index], utf8, (size_t)n);
    studio_hero_names[index][n] = 0;
}
int32_t kon_studio_hero_name_byte(int32_t index, int32_t pos) {
    if (index < 0 || index >= 16 || pos < 0 || pos >= 48) return 0;
    return (int32_t)(uint8_t)studio_hero_names[index][pos];
}
