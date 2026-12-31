// Monocypher behind functions that kon anything can call. Only the four files of library.json are compiled.
#include "monocypher.h"
#include "monocypher-ed25519.h"
#include <stdlib.h>
#include <string.h>

typedef uint8_t u8;
typedef uint16_t u16;
typedef uint32_t u32;
typedef uint64_t u64;

// Bytes for keys and nonces out of one number: all alike, all but one alike, or noise.
// material.kon has the same, and so have the shims beside this one.
static void material(u64 seed, u8 *out, u64 count) {
    u64 kind = seed & 7, state = seed;
    for (u64 i = 0; i < count; i++) {
        if (kind == 0) out[i] = (u8)(seed >> 8);
        else if (kind == 1) out[i] = i == (seed >> 16) % count ? (u8)(seed >> 8) : 0;
        else if (kind == 2) out[i] = i == (seed >> 16) % count ? (u8)(seed >> 8) : 255;
        else {
            state += 0x9e3779b97f4a7c15u;
            u64 z = (state ^ state >> 30) * 0xbf58476d1ce4e5b9u;
            z = (z ^ z >> 27) * 0x94d049bb133111ebu;
            out[i] = (u8)(z >> 56);
        }
    }
}

// Changes one bit, or nothing when `spoil` is a multiple of 4.
static void spoiled(u8 *data, u64 length, u16 spoil) {
    if (spoil & 3) data[(spoil >> 3) % length] ^= (u8)(1u << (spoil & 7));
}

int64_t shim_chacha20_ietf(u64 key, u64 nonce, u32 counter, const u8 *data, u64 length, u8 *out, u64 room) {
    u8 k[32], n[12];
    material(key, k, 32);
    material(nonce, n, 12);
    // Past the last block the original goes on in the nonce. std refuses that.
    if ((length + 63) / 64 > 0x100000000u - (u64)counter) return -1;
    if (length <= room) crypto_chacha20_ietf(out, data, length, k, n, counter);
    return (int64_t)length;
}

int64_t shim_poly1305(u64 key, const u8 *data, u64 length, u8 *out, u64 room) {
    u8 k[32];
    material(key, k, 32);
    if (room >= 16) crypto_poly1305(out, data, length, k);
    return 16;
}

// Sums at and around the modulus and carries through all of it, which other messages hardly ever meet: r is a few bits, and
// three bits of `kinds` say what is in each block.
int64_t shim_poly1305_edge(u8 r, u8 at, u16 kinds, u8 blocks, u8 less, u64 pad, u8 *out, u64 room) {
    static const u8 places[4] = {0, 5, 11, 15}, moved[4] = {0, 4, 0, 0};
    u8 k[32] = {0}, data[80];
    k[places[at & 3]] = (u8)(r << moved[at & 3]);
    material(pad, k + 16, 16);
    // Ones, zeros and 2^44 - 1 with r = 1 leave a carry for the very last step.
    if (kinds >> 15) kinds = 0 | 2 << 3 | 5 << 6, blocks = 3;
    for (u64 b = 0; b < 5; b++) {
        u8 *block = data + b * 16;
        int kind = kinds >> (b * 3) & 7;
        for (int i = 0; i < 16; i++) {
            block[i] = kind < 2 ? 255 : kind == 2 ? 0 : kind == 3 ? 1 : kind == 4 ? (i < 5 ? 0 : i == 5 ? 240 : 255)
                : kind == 5 ? (i < 5 ? 255 : i == 5 ? 15 : 0) : kind == 6 ? (i < 11 ? 0 : 255) : 254;
        }
        if (kind == 1) block[0] -= less;
    }
    if (room >= 16) crypto_poly1305(out, data, blocks * 16, k);
    return 16;
}

// 512 of these in one call, their tags mixed into one: few calls meet every edge. The multiplier spreads the numbers.
int64_t shim_poly1305_edges(u64 from, u64 pad, u8 *out, u64 room) {
    if (room < 16) return 16;
    memset(out, 0, 16);
    for (u64 n = 0; n < 512; n++) {
        u64 x = (from + n) * 0x9E3779B97F4A7C15u;
        u8 tag[16];
        x ^= x >> 32;
        shim_poly1305_edge((u8)((x & 255) % 6), (u8)(x >> 8 & 3), (u16)(x >> 16), (u8)(1 + (x >> 40 & 255) % 5), (u8)(x >> 48 & 7), pad, tag, 16);
        for (int i = 0; i < 16; i++) out[i] = (u8)(out[i] * 31 + tag[i]);
    }
    return 16;
}

// The text and its mac behind it, as std writes them.
int64_t shim_seal_ietf(u64 key, u64 nonce, const u8 *extra, u64 extras, const u8 *data, u64 length, u8 *out, u64 room) {
    u8 k[32], n[12];
    material(key, k, 32);
    material(nonce, n, 12);
    if (length + 16 <= room) {
        crypto_aead_ctx ctx;
        crypto_aead_init_ietf(&ctx, k, n);
        crypto_aead_write(&ctx, out, out + length, extra, extras, data, length);
    }
    return (int64_t)length + 16;
}

// `spoil` changes one bit of the sealed text or its mac, or nothing when it is a multiple of 4.
int64_t shim_open_ietf(u64 key, u64 nonce, const u8 *extra, u64 extras, const u8 *data, u64 length, uint16_t spoil, u8 *out, u64 room) {
    u8 k[32], n[12], *sealed = malloc(length + 16);
    material(key, k, 32);
    material(nonce, n, 12);
    shim_seal_ietf(key, nonce, extra, extras, data, length, sealed, length + 16);
    spoiled(sealed, length + 16, spoil);
    crypto_aead_ctx ctx;
    crypto_aead_init_ietf(&ctx, k, n);
    int64_t said = length > room ? (int64_t)length : crypto_aead_read(&ctx, out, sealed + length, extra, extras, sealed, length) ? -1 : (int64_t)length;
    free(sealed);
    return said;
}

int32_t shim_verify(u64 seed, uint16_t spoil, u8 size) {
    u8 a[64], b[64];
    u64 count = 16u << size;
    material(seed, a, count);
    memcpy(b, a, count);
    spoiled(b, count, spoil);
    return (size == 0 ? crypto_verify16(a, b) : size == 1 ? crypto_verify32(a, b) : crypto_verify64(a, b)) == 0;
}

// ---- crypto.kon with the long nonce, chacha.kon ----

int64_t shim_xchacha(u64 key, u64 nonce, u64 counter, const u8 *data, u64 length, u8 *out, u64 room) {
    u8 k[32], n[24];
    material(key, k, 32);
    material(nonce, n, 24);
    if (length <= room) crypto_chacha20_x(out, data, length, k, n, counter);
    return (int64_t)length;
}

int64_t shim_chacha_djb(u64 key, u64 nonce, u64 counter, const u8 *data, u64 length, u8 *out, u64 room) {
    u8 k[32], n[8];
    material(key, k, 32);
    material(nonce, n, 8);
    if (length <= room) crypto_chacha20_djb(out, data, length, k, n, counter);
    return (int64_t)length;
}

int64_t shim_hchacha(u64 key, u64 from, u8 *out, u64 room) {
    u8 k[32], n[16];
    material(key, k, 32);
    material(from, n, 16);
    if (room >= 32) crypto_chacha20_h(out, k, n);
    return 32;
}

int64_t shim_seal_x(u64 key, u64 nonce, const u8 *extra, u64 extras, const u8 *data, u64 length, u8 *out, u64 room) {
    u8 k[32], n[24];
    material(key, k, 32);
    material(nonce, n, 24);
    if (length + 16 <= room) crypto_aead_lock(out, out + length, k, n, extra, extras, data, length);
    return (int64_t)length + 16;
}

int64_t shim_open_x(u64 key, u64 nonce, const u8 *extra, u64 extras, const u8 *data, u64 length, uint16_t spoil, u8 *out, u64 room) {
    u8 k[32], n[24], *sealed = malloc(length + 16);
    material(key, k, 32);
    material(nonce, n, 24);
    crypto_aead_lock(sealed, sealed + length, k, n, extra, extras, data, length);
    spoiled(sealed, length + 16, spoil);
    int64_t said = length > room ? (int64_t)length : crypto_aead_unlock(out, sealed + length, k, n, extra, extras, sealed, length) ? -1 : (int64_t)length;
    free(sealed);
    return said;
}

// Keys, nonces and sealed texts of any length: std refuses the wrong ones, where the original would read past their end.
int64_t shim_open_any(const u8 *key, u64 keys, const u8 *nonce, u64 nonces, const u8 *sealed, u64 length, u8 *out, u64 room) {
    if (keys != 32 || nonces != 24 || length < 16) return -1;
    if (length - 16 > room) return (int64_t)length - 16;
    return crypto_aead_unlock(out, sealed + length - 16, key, nonce, NULL, 0, sealed, length - 16) ? -1 : (int64_t)length - 16;
}

// ---- blake2b.kon and sha512.kon ----

// The original takes sizes and keys that BLAKE2b does not have; std refuses them.
int64_t shim_blake2b(const u8 *data, u64 length, u8 size, const u8 *key, u64 keys, u8 *out, u64 room) {
    if (size == 0 || size > 64 || keys > 64) return -1;
    if (size <= room) crypto_blake2b_keyed(out, size, key, keys, data, length);
    return size;
}

int64_t shim_sha512(const u8 *data, u64 length, u8 *out, u64 room) {
    if (room >= 64) crypto_sha512(out, data, length);
    return 64;
}

int64_t shim_hmac(const u8 *key, u64 keys, const u8 *data, u64 length, u8 *out, u64 room) {
    if (room >= 64) crypto_sha512_hmac(out, key, keys, data, length);
    return 64;
}

int64_t shim_hkdf(const u8 *salt, u64 salts, const u8 *secret, u64 secrets, const u8 *info, u64 infos, uint16_t size, u8 *out, u64 room) {
    if (size > 255 * 64) return -1;
    if (size <= room) crypto_sha512_hkdf(out, size, secret, secrets, salt, salts, info, infos);
    return size;
}
