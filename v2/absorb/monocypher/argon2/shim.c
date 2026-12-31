// Argon2 of Monocypher behind functions that kon anything can call.
#include "monocypher.h"
#include <stdlib.h>
#include <string.h>

typedef uint8_t u8;
typedef uint16_t u16;
typedef uint64_t u64;

// What the original asks its callers to keep to, and std refuses.
int64_t shim_argon2(const u8 *password, u64 passwords, const u8 *salt, u64 salts, const u8 *key, u64 keys, const u8 *extra,
                    u64 extras, u8 kind, u16 memory, u8 passes, u8 lanes, u16 size, u8 *out, u64 room) {
    if (size < 4 || passes == 0 || lanes == 0 || memory < 8 * lanes) return -1;
    if (size > room) return size;
    void *work = malloc((size_t)memory * 1024);
    crypto_argon2(out, size, work, (crypto_argon2_config){ kind, memory, passes, lanes },
                  (crypto_argon2_inputs){ password, salt, (uint32_t)passwords, (uint32_t)salts },
                  (crypto_argon2_extras){ key, extra, (uint32_t)keys, (uint32_t)extras });
    free(work);
    return size;
}

// Enough memory for more than 128 blocks in a segment.
int64_t shim_argon2_long(u64 seed, u8 kind, u16 memory, u8 passes, u8 lanes, u8 *out, u64 room) {
    u8 password[8], salt[16] = { 0 };
    memcpy(password, &seed, 8);
    return shim_argon2(password, 8, salt, 16, salt, 0, salt, 0, kind, memory, passes, lanes, 32, out, room);
}
