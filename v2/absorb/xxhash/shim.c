// xxHash behind functions that kon anything can call. xxhash.h is the only file of the project compiled here.
#define XXH_STATIC_LINKING_ONLY
#define XXH_IMPLEMENTATION
#include "xxhash.h"
#include <stdint.h>
#include <string.h>

static int64_t wide(XXH128_hash_t hash, uint8_t *out, uint64_t room) {
    if (room < 16) return 16;
    memcpy(out, &hash.low64, 8);
    memcpy(out + 8, &hash.high64, 8);
    return 16;
}

uint32_t shim_xxh32(const uint8_t *data, uint64_t length, uint32_t seed) { return XXH32(data, length, seed); }
uint64_t shim_xxh64(const uint8_t *data, uint64_t length, uint64_t seed) { return XXH64(data, length, seed); }
uint64_t shim_xxh3(const uint8_t *data, uint64_t length, uint64_t seed) { return XXH3_64bits_withSeed(data, length, seed); }

uint64_t shim_xxh3_near(const uint8_t *data, uint64_t length, uint8_t seed) {
    return XXH3_64bits_withSeed(data, length, seed) ^ XXH3_128bits_withSeed(data, length, seed).high64;
}

int64_t shim_xxh3_wide(const uint8_t *data, uint64_t length, uint64_t seed, uint8_t *out, uint64_t room) {
    return wide(XXH3_128bits_withSeed(data, length, seed), out, room);
}

// One shot with a secret, both sizes. Shorter secrets than XXH3 allows are undefined in the original: no value here.
int64_t shim_xxh3_keyed(const uint8_t *data, uint64_t length, const uint8_t *secret, uint64_t size, uint8_t *out, uint64_t room) {
    if (size < XXH3_SECRET_SIZE_MIN) return -1;
    if (room >= 24) {
        uint64_t narrow = XXH3_64bits_withSecret(data, length, secret, size);
        memcpy(out + 16, &narrow, 8);
        wide(XXH3_128bits_withSecret(data, length, secret, size), out, room);
    }
    return 24;
}

int64_t shim_make_secret(const uint8_t *from, uint64_t length, uint16_t size, uint8_t *out, uint64_t room) {
    if (size > room) return size;
    return XXH3_generateSecret(out, size, from, length) == XXH_OK ? size : -1;
}
