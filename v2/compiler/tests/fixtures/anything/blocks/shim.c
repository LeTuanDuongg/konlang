#include "inc/blocks.h"
#include <stdlib.h>
/* The calls of a session, over the library's own. */
void *shim_open(uint32_t seed, int32_t room) {
    if (room < 0) return NULL;
    blocks *b = malloc(sizeof *b);
    if (b) blocks_start(b, seed);
    return b;
}
void shim_close(void *handle) { free(handle); }
void shim_add(void *handle, const uint8_t *data, uint64_t length) { blocks_add(handle, data, length); }
uint32_t shim_end(void *handle) { return blocks_end(handle); }
/* No value before the first byte. */
int32_t shim_average(void *handle, uint64_t *out) {
    blocks *b = handle;
    if (!b->total) return 0;
    *out = blocks_end(b) / b->total;
    return 1;
}
/* What is held of a block that is not full. */
int64_t shim_held(void *handle, uint8_t *out, uint64_t room) {
    blocks *b = handle;
    for (size_t i = 0; i < b->count && i < room; i++) out[i] = b->held[i];
    return b->count ? (int64_t)b->count : -1;
}
void shim_reset(void *handle) { blocks *b = handle; blocks_start(b, b->seed); }
