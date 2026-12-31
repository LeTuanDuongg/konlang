#include <stdint.h>

int64_t guide_sum(const int32_t *samples, uint64_t count) {
    int64_t total = 0;
    for (uint64_t i = 0; i < count; ++i) total += samples[i];
    return total;
}
