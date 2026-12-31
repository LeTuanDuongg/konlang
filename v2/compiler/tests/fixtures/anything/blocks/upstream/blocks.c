#include "inc/blocks.h"
#include <string.h>
static uint32_t mix(uint32_t state, const uint8_t *block) {
    for (int i = 0; i < 16; i++) state = (state ^ block[i]) * 16777619u + (uint32_t)i;
    return state ^ state >> 13;
}
void blocks_start(blocks *b, uint32_t seed) { memset(b, 0, sizeof *b); b->state = b->seed = seed; }
void blocks_add(blocks *b, const uint8_t *data, size_t length) {
    b->total += length;
    while (length--) {
        b->held[b->count++] = *data++;
        if (b->count == 16) { b->state = mix(b->state, b->held); b->count = 0; }
    }
}
uint32_t blocks_end(const blocks *b) {
    uint32_t state = b->state + (uint32_t)b->total;
    for (size_t i = 0; i < b->count; i++) state = (state ^ b->held[i]) * 16777619u;
    return state;
}
