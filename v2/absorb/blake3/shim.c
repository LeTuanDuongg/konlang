// BLAKE3 behind functions that kon anything can call. Only its plain C is built: the versions for one processor say the same.
#define BLAKE3_NO_SSE2
#define BLAKE3_NO_SSE41
#define BLAKE3_NO_AVX2
#define BLAKE3_NO_AVX512
#include "blake3.c"
#include "blake3_portable.c"
#include "blake3_dispatch.c"

static int64_t end(blake3_hasher *all, uint8_t *out, uint64_t room) {
    if (room >= 32) blake3_hasher_finalize(all, out, 32);
    return 32;
}

int64_t shim_hash(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    blake3_hasher all;
    blake3_hasher_init(&all);
    blake3_hasher_update(&all, data, length);
    return end(&all, out, room);
}

int64_t shim_keyed(const uint8_t *key, uint64_t size, const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    blake3_hasher all;
    if (size != BLAKE3_KEY_LEN) return -1;
    blake3_hasher_init_keyed(&all, key);
    blake3_hasher_update(&all, data, length);
    return end(&all, out, room);
}

// Made-up keys seldom have 32 bytes; these always do.
int64_t shim_keyed_whole(uint64_t a, uint64_t b, const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    uint64_t key[4] = { a, b, ~a, a ^ b };
    return shim_keyed((const uint8_t *)key, 32, data, length, out, room);
}

int64_t shim_derived(const uint8_t *context, uint64_t size, const uint8_t *data, uint64_t length, uint16_t wanted, uint8_t *out, uint64_t room) {
    blake3_hasher all;
    if (wanted > room) return wanted;
    blake3_hasher_init_derive_key_raw(&all, context, size);
    blake3_hasher_update(&all, data, length);
    blake3_hasher_finalize(&all, out, wanted);
    return wanted;
}

int64_t shim_read(const uint8_t *data, uint64_t length, uint64_t from, uint16_t wanted, uint8_t *out, uint64_t room) {
    blake3_hasher all;
    if (wanted > room) return wanted;
    blake3_hasher_init(&all);
    blake3_hasher_update(&all, data, length);
    blake3_hasher_finalize_seek(&all, from, out, wanted);
    return wanted;
}
