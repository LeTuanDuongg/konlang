#include <stdint.h>
#include <stddef.h>
/* A checksum fed in parts: whole blocks of 16 bytes are mixed in as they fill. */
typedef struct { uint32_t state, seed; uint64_t total; uint8_t held[16]; size_t count; } blocks;
void blocks_start(blocks *b, uint32_t seed);
void blocks_add(blocks *b, const uint8_t *data, size_t length);
uint32_t blocks_end(const blocks *b);
