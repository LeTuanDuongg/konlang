#include <stdint.h>
float sum_bytes(const float *at, uint64_t bytes) { float s = 0; for (uint64_t i = 0; i < bytes / 4; i++) s += at[i]; return s; }
