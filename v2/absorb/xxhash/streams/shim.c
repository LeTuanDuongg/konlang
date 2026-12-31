// The streams of xxHash as one handle that takes the data in parts and says all the hashes so far.
#define XXH_STATIC_LINKING_ONLY
#define XXH_IMPLEMENTATION
#include "xxhash.h"
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
    XXH32_state_t small;
    XXH64_state_t middle;
    XXH3_state_t *large;
    uint8_t *secret;
} streams;

// With a secret, XXH3 has no seed; the two others always have it.
streams *shim_open(uint64_t seed, const uint8_t *secret, uint64_t size) {
    if (size && size < XXH3_SECRET_SIZE_MIN) return NULL;
    streams *all = malloc(sizeof *all);
    all->large = XXH3_createState();
    all->secret = NULL;
    XXH32_reset(&all->small, (uint32_t)seed);
    XXH64_reset(&all->middle, seed);
    if (size) {
        // The state keeps only the address of the secret.
        all->secret = malloc(size);
        memcpy(all->secret, secret, size);
        XXH3_64bits_reset_withSecret(all->large, all->secret, size);
    } else {
        XXH3_64bits_reset_withSeed(all->large, seed);
    }
    return all;
}

void shim_add(streams *all, const uint8_t *data, uint64_t length) {
    XXH32_update(&all->small, data, length);
    XXH64_update(&all->middle, data, length);
    XXH3_64bits_update(all->large, data, length);
}

uint32_t shim_digest32(streams *all) { return XXH32_digest(&all->small); }
uint64_t shim_digest64(streams *all) { return XXH64_digest(&all->middle); }
uint64_t shim_digest3(streams *all) { return XXH3_64bits_digest(all->large); }

int64_t shim_digest_wide(streams *all, uint8_t *out, uint64_t room) {
    XXH128_hash_t hash = XXH3_128bits_digest(all->large);
    if (room < 16) return 16;
    memcpy(out, &hash.low64, 8);
    memcpy(out + 8, &hash.high64, 8);
    return 16;
}

void shim_close(streams *all) {
    XXH3_freeState(all->large);
    free(all->secret);
    free(all);
}
