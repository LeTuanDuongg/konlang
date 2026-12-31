// The streams of BLAKE3 as one handle that takes the data in parts and says the result so far.
#define BLAKE3_NO_SSE2
#define BLAKE3_NO_SSE41
#define BLAKE3_NO_AVX2
#define BLAKE3_NO_AVX512
#include "blake3.c"
#include "blake3_portable.c"
#include "blake3_dispatch.c"
#include <stdlib.h>

blake3_hasher *shim_open(uint8_t kind, uint64_t seed) {
    blake3_hasher *all = malloc(sizeof *all);
    uint64_t key[4] = { seed, seed + 1, seed + 2, seed + 3 };
    if (kind == 0) blake3_hasher_init(all);
    if (kind == 1) blake3_hasher_init_keyed(all, (const uint8_t *)key);
    if (kind == 2) blake3_hasher_init_derive_key(all, "kon 2026-12-24 streams of blake3");
    return all;
}

void shim_add(blake3_hasher *all, const uint8_t *data, uint64_t length) { blake3_hasher_update(all, data, length); }

// Long parts that need no long calls: bytes that count up from `first`.
void shim_repeat(blake3_hasher *all, uint8_t first, uint32_t count) {
    uint8_t *data = malloc(count + 1);
    for (uint32_t i = 0; i < count; i++) data[i] = (uint8_t)(first + i % 251);
    blake3_hasher_update(all, data, count);
    free(data);
}

int64_t shim_digest(blake3_hasher *all, uint8_t *out, uint64_t room) {
    if (room >= 32) blake3_hasher_finalize(all, out, 32);
    return 32;
}

int64_t shim_read(blake3_hasher *all, uint64_t from, uint16_t wanted, uint8_t *out, uint64_t room) {
    if (wanted > room) return wanted;
    blake3_hasher_finalize_seek(all, from, out, wanted);
    return wanted;
}

void shim_close(blake3_hasher *all) { free(all); }
