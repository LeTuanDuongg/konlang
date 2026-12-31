// The streams of Monocypher as one handle: two ends of a sealed stream, and three hashes that take data in parts.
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

typedef struct {
    crypto_aead_ctx sender, receiver;
    crypto_blake2b_ctx blake;
    u64 size;
    crypto_sha512_ctx sha;
    crypto_sha512_hmac_ctx hmac;
} streams;

// `kind` chooses the length of the nonce: 24, 12 or 8 bytes. The hashes take `secret` as their key.
streams *shim_open(u64 key, u64 nonce, u8 kind, u8 size, const u8 *secret, u64 length) {
    if (size == 0 || size > 64 || length > 64 * 2) return NULL;
    u8 k[32], n[24];
    streams *all = malloc(sizeof *all);
    material(key, k, 32);
    material(nonce, n, kind == 0 ? 24 : kind == 1 ? 12 : 8);
    if (kind == 0) crypto_aead_init_x(&all->sender, k, n);
    else if (kind == 1) crypto_aead_init_ietf(&all->sender, k, n);
    else crypto_aead_init_djb(&all->sender, k, n);
    all->receiver = all->sender;
    all->size = size;
    crypto_blake2b_keyed_init(&all->blake, size, secret, length > 64 ? 64 : length);
    crypto_sha512_init(&all->sha);
    crypto_sha512_hmac_init(&all->hmac, secret, length);
    return all;
}

// The sealed text and its mac, whether the receiver took it with one bit changed, and what it then opened.
int64_t shim_message(streams *all, const u8 *extra, u64 extras, const u8 *text, u64 length, u16 spoil, u8 *out, u64 room) {
    u64 count = length * 2 + 17;
    if (count > room) return (int64_t)count;
    crypto_aead_write(&all->sender, out, out + length, extra, extras, text, length);
    u8 *opened = out + length + 17, *bad = malloc(length + 16);
    memcpy(bad, out, length + 16);
    spoiled(bad, length + 16, spoil);
    out[length + 16] = spoil & 3 ? crypto_aead_read(&all->receiver, opened, bad + length, extra, extras, bad, length) == 0 : 0;
    if (crypto_aead_read(&all->receiver, opened, out + length, extra, extras, out, length)) memset(opened, 0xee, length);
    free(bad);
    return (int64_t)count;
}

void shim_add(streams *all, const u8 *data, u64 length) {
    crypto_blake2b_update(&all->blake, data, length);
    crypto_sha512_update(&all->sha, data, length);
    crypto_sha512_hmac_update(&all->hmac, data, length);
}

// A copy is finished, so that more may follow.
int64_t shim_blake2b(streams *all, u8 *out, u64 room) {
    crypto_blake2b_ctx copy = all->blake;
    if (room >= all->size) crypto_blake2b_final(&copy, out);
    return (int64_t)all->size;
}

int64_t shim_sha512(streams *all, u8 *out, u64 room) {
    crypto_sha512_ctx copy = all->sha;
    if (room >= 64) crypto_sha512_final(&copy, out);
    return 64;
}

int64_t shim_hmac(streams *all, u8 *out, u64 room) {
    crypto_sha512_hmac_ctx copy = all->hmac;
    if (room >= 64) crypto_sha512_hmac_final(&copy, out);
    return 64;
}

void shim_close(streams *all) { free(all); }
