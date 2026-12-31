/* A small OpenGL 3.3 surface for renderers written in Kon. It owns objects and state, no drawing logic.
   It shares the context that kon_engine_init created. Ids start at 1; 0 means failure. */
#ifndef KON_GL_DEVICE_H
#define KON_GL_DEVICE_H
#include <stdint.h>
#if defined(_WIN32) && defined(KON_ENGINE_SHARED_BUILD)
#define KON_GL_API __declspec(dllexport)
#else
#define KON_GL_API
#endif

/* Starting again lets go of every texture, target and mesh made before. */
KON_GL_API int32_t kon_gl_start(void);
/* 1 when pictures (kind 0) keep near as depth 1 and far as 0, which keeps precision far away. */
KON_GL_API int32_t kon_gl_reversed(void);
KON_GL_API int32_t kon_gl_program(const void *vertex, uint64_t vertex_bytes, const void *fragment, uint64_t fragment_bytes);
KON_GL_API int32_t kon_gl_uniform(int32_t program, const void *name, uint64_t bytes);
/* Room for so many bytes, for kon_gl_mesh_part to fill. What was in the mesh stays at its place. */
KON_GL_API void kon_gl_mesh_room(uint64_t vertex_bytes, uint64_t index_bytes);
/* Puts new values into part of the mesh, places and sizes in bytes. */
KON_GL_API int32_t kon_gl_mesh_part(const void *vertices, uint64_t vertex_bytes, uint64_t at, const void *indices, uint64_t index_bytes, uint64_t first);
KON_GL_API int32_t kon_gl_mesh(const void *vertices, uint64_t vertex_bytes, const void *indices, uint64_t index_bytes);
KON_GL_API void kon_gl_mesh_compact(int32_t on);
KON_GL_API int32_t kon_gl_mesh_page(int32_t page, uint64_t vertex_bytes, uint64_t index_bytes);
KON_GL_API int32_t kon_gl_mesh_page_part(int32_t page, const void *vertices, uint64_t vertex_bytes, uint64_t at, const void *indices, uint64_t index_bytes, uint64_t first);
KON_GL_API int32_t kon_gl_texture(const void *rgba, uint64_t bytes, int32_t width, int32_t height, int32_t nearest, int32_t clamp, int32_t srgb);
/* kind 0: sRGB colour with depth. 1: depth only, read as a comparison texture. 2: small float colour. 3: 8-bit linear colour. */
KON_GL_API int32_t kon_gl_target(int32_t width, int32_t height, int32_t kind);
KON_GL_API void kon_gl_begin(int32_t target, int32_t x, int32_t y, int32_t width, int32_t height, int32_t clear);
KON_GL_API void kon_gl_forget(int32_t program);
KON_GL_API void kon_gl_use(int32_t program);
KON_GL_API void kon_gl_vec4(int32_t location, const void *values, uint64_t count);
KON_GL_API void kon_gl_mat4(int32_t location, const void *values, uint64_t count);
KON_GL_API void kon_gl_int(int32_t location, int32_t value);
KON_GL_API void kon_gl_bind(int32_t unit, int32_t texture);
KON_GL_API void kon_gl_bind_depth(int32_t unit, int32_t target);
KON_GL_API void kon_gl_bind_colour(int32_t unit, int32_t target);
/* cull 0 none, 1 back, 2 front. blend 0 off, 1 alpha, 2 add, 3 premultiplied. */
KON_GL_API void kon_gl_state(int32_t cull, int32_t blend, int32_t depth_write, int32_t colour_write, int32_t depth_test);
KON_GL_API void kon_gl_draw(int32_t first, int32_t count);
KON_GL_API void kon_gl_triangle(void);
/* Draws corners that change every time, 5 floats each: position and texture place. A strip, or loose triangles. */
/* New pixels for a texture of the same size. */
KON_GL_API void kon_gl_texture_update(int32_t id, const void *rgba, uint64_t bytes, int32_t width, int32_t height, int32_t srgb);
/* Triangles over a finished picture: 8 floats a corner, its place from -1 to 1, its place in the texture and its colour. They are
   blended as encoded, the way Unity blends an interface. */
KON_GL_API void kon_gl_quads(int32_t target, const void *corners, uint64_t floats, int32_t texture);
/* A target in another size; what was in it is gone. */
KON_GL_API void kon_gl_target_size(int32_t target, int32_t width, int32_t height);
KON_GL_API void kon_gl_ribbon(const void *corners, uint64_t floats, int32_t loose);
/* Lays one target over another of any size, without smoothing. */
KON_GL_API void kon_gl_copy(int32_t from, int32_t to);
/* Shows a target as large as the window allows, without smoothing. */
KON_GL_API void kon_gl_present(int32_t target);
/* How far the mouse moved since the last call, x in the low half and y in the high half. The pointer stays hidden in
   the middle of the window while the window is in front, unless free is set. */
KON_GL_API int32_t kon_gl_mouse(int32_t free);
KON_GL_API int32_t kon_gl_read(int32_t target, void *rgba, uint64_t bytes);
KON_GL_API int32_t kon_gl_error(void);
/* A game library asks its host to end. */
KON_GL_API void kon_gl_leave(void);
KON_GL_API int32_t kon_gl_left(void);
/* Messages reach whoever reads them at once, even through a pipe. */
KON_GL_API void kon_gl_print_now(void);
/* Signals the live scene to reload GLSL shader files on save without resetting the fight. */
KON_GL_API void kon_scene_hot_request_shaders(void);
KON_GL_API int32_t kon_scene_hot_take_shaders(void);
/* Studio viewport & live bridge (0 = standalone full-window mode, 1 = embedded inside KonEngine Studio). */
KON_GL_API void kon_gl_set_viewport_rect(int32_t enabled, int32_t x, int32_t y, int32_t w, int32_t h);
KON_GL_API void kon_gl_swap(void);
KON_GL_API int32_t kon_gl_window_width(void);
KON_GL_API int32_t kon_gl_window_height(void);
KON_GL_API void kon_gl_set_title(const void *utf8, uint64_t bytes);
KON_GL_API void kon_gl_set_mouse_capture(int32_t allowed);
KON_GL_API void kon_studio_set_input_gate(int32_t allowed);
KON_GL_API int32_t kon_studio_input_allowed(void);
KON_GL_API void kon_studio_request_hero(int32_t hero_id);
KON_GL_API int32_t kon_studio_take_hero_request(void);
KON_GL_API void kon_studio_request_skill(int32_t skill_slot);
KON_GL_API int32_t kon_studio_take_skill_request(void);
KON_GL_API void kon_studio_publish_hud(int32_t hero_id, int32_t roster_count, float hp, float max_hp,
                                       float cd0, float cd1, float cd2, float cd3, int32_t hits, int32_t enemies);
KON_GL_API int32_t kon_studio_hud_int(int32_t which);
KON_GL_API float kon_studio_hud_float(int32_t which);
KON_GL_API void kon_studio_publish_hero_name(int32_t index, const void *utf8, uint64_t bytes);
KON_GL_API int32_t kon_studio_hero_name_byte(int32_t index, int32_t pos);
#endif
