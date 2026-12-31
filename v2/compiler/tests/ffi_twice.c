#include <stdint.h>

static uint64_t total;

void kon_twice_status(int32_t status, const void *text, uint64_t count) {
    (void)text;
    total += (uint64_t)status * 10 + count;
}

uint64_t kon_twice_total(void) { return total; }
