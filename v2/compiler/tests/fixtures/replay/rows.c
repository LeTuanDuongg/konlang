#include <stdint.h>
#include <stdlib.h>
#include <time.h>
int32_t rows_roll(int32_t sides) {
    static int seeded;
    if (!seeded) { seeded = 1; srand((unsigned)time(0) * 7919u + (unsigned)(uintptr_t)&sides); }
    return rand() % sides + 1;
}
int32_t kon_play_inspect_publish(const void *rows, uint64_t count) { return rows && count ? 1 : 0; }
