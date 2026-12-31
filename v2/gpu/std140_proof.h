#ifndef KON_STD140_PROOF_H
#define KON_STD140_PROOF_H

#include <stdint.h>

/* Track G2: Shared CPU/GPU std140 & vertex structs aligned with Track M4 / Pure-4 Engine. */

typedef struct {
    float pos_x, pos_y, pos_z, radius;
    float col_r, col_g, col_b, intensity;
} KonGpuPointLight;

typedef struct {
    float dir_x, dir_y, dir_z, ambient;
    float col_r, col_g, col_b, intensity;
} KonGpuDirectionalLight;

typedef struct {
    float base_r, base_g, base_b, base_a;
    float rim_r, rim_g, rim_b, rim_power;
    float roughness, metallic, toon_bands, outline_width;
} KonGpuMaterial;

typedef struct {
    float m00, m01, m02, m03;
    float m10, m11, m12, m13;
    float m20, m21, m22, m23;
    float m30, m31, m32, m33;
    float sun_x, sun_y, sun_z, ambient;
    float tint_r, tint_g, tint_b, tint_a;
    float view_w, view_h, time_sec;
    uint32_t flags;
} KonGpuUniformFrame;

typedef struct {
    float px, py, pz;
    float nx, ny, nz;
    float u, v;
    uint32_t rgba;
} KonGpuVertexPacked;

#endif
