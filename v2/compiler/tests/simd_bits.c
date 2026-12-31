#include <stdint.h>
#include <string.h>

float kon_simd_from_bits(uint32_t bits) {
    float value;
    memcpy(&value, &bits, sizeof value);
    return value;
}

uint32_t kon_simd_to_bits(float value) {
    uint32_t bits;
    memcpy(&bits, &value, sizeof bits);
    return bits;
}

float fmaf(float, float, float);
float sqrtf(float);
float kon_simd_fma(float a, float b, float c) { return fmaf(a, b, c); }
float kon_simd_sqrt(float a) { return sqrtf(a); }

uint64_t kon_simd_address(const float *values, uint64_t count) { (void)count; return (uint64_t)(uintptr_t)values; }
