#ifndef KON_ENGINE_SHELL_H
#define KON_ENGINE_SHELL_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#if defined(_WIN32) && defined(KON_ENGINE_SHARED_BUILD)
#define KON_ENGINE_API __declspec(dllexport)
#else
#define KON_ENGINE_API
#endif

typedef struct {
    float px, py, pz;
    float nx, ny, nz;
    float u, v;
    uint32_t rgba;
} KonGpuVertex;

typedef struct {
    float x, y, w, h;
    float u0, v0, u1, v1;
    uint32_t rgba;
} KonSpriteQuad;

typedef struct {
    float m00, m01, m02, m03;
    float m10, m11, m12, m13;
    float m20, m21, m22, m23;
    float m30, m31, m32, m33;
    float sun_x, sun_y, sun_z, ambient;
    float tint_r, tint_g, tint_b, tint_a;
    float view_w, view_h, time_sec;
    uint32_t flags;
} KonUniformFrame;

enum {
    KON_ENGINE_EVENT_NONE = 0,
    KON_ENGINE_EVENT_CLOSE = 1,
    KON_ENGINE_EVENT_KEY_DOWN = 2,
    KON_ENGINE_EVENT_KEY_UP = 3,
    KON_ENGINE_EVENT_POINTER_MOVE = 4,
    KON_ENGINE_EVENT_POINTER_DOWN = 5,
    KON_ENGINE_EVENT_POINTER_UP = 6,
    KON_ENGINE_EVENT_RESIZE = 7,
    /* The wheel: code is how far, 120 for a notch (device.kon alone). */
    KON_ENGINE_EVENT_WHEEL = 8
};

/* Lifecycle and event pump. Returns 0 on success, <0 on error. headless: 0 a window on the screen, 1 none, 2 one that is not
   shown and draws all the same (as 1 with KON_ENGINE_GL=1 in the environment). */
KON_ENGINE_API int32_t kon_engine_init(int32_t width, int32_t height, int32_t headless);
KON_ENGINE_API void kon_engine_shutdown(void);
KON_ENGINE_API int32_t kon_engine_gpu_ready(void);

KON_ENGINE_API int32_t kon_engine_poll_event(void);
KON_ENGINE_API int32_t kon_engine_event_code(void);
KON_ENGINE_API int32_t kon_engine_event_x(void);
KON_ENGINE_API int32_t kon_engine_event_y(void);

/* GPU resource uploads via L2 ViewSlice FFI: (data, count). */
KON_ENGINE_API int32_t kon_engine_upload_atlas(const void *rgba_bytes, uint64_t byte_count, int32_t width, int32_t height);
KON_ENGINE_API int32_t kon_engine_upload_mesh(const void *vertices, uint64_t vertex_count, const void *indices, uint64_t index_count);
KON_ENGINE_API int32_t kon_engine_submit_sprites(const void *quads, uint64_t quad_count);
KON_ENGINE_API int32_t kon_engine_render_frame(KonUniformFrame uniforms);

/* Checksums and counts tracked inside the platform shell for parity verification. */
KON_ENGINE_API uint64_t kon_engine_atlas_checksum(void);
KON_ENGINE_API uint64_t kon_engine_mesh_checksum(void);
KON_ENGINE_API uint64_t kon_engine_sprite_checksum(void);
KON_ENGINE_API uint64_t kon_engine_uniform_checksum(void);
KON_ENGINE_API uint64_t kon_engine_draw_count(void);

/* Stereo i16 audio ring buffer (interleaved L, R samples). */
KON_ENGINE_API int32_t kon_engine_audio_open(int32_t sample_rate, int32_t muted);
KON_ENGINE_API uint64_t kon_engine_audio_push(const void *samples, uint64_t i16_count);
KON_ENGINE_API uint64_t kon_engine_audio_queued_frames(void);
KON_ENGINE_API uint64_t kon_engine_audio_underruns(void);
KON_ENGINE_API uint64_t kon_engine_audio_drain_callback(void *out_stereo_i16, uint64_t max_frames);

/* ABI layout probe for cross-checking Kon Copy struct sizes/offsets. */
KON_ENGINE_API uint64_t kon_engine_abi_probe(void);

#ifdef __cplusplus
}
#endif

#endif
