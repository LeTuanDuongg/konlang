// The curve functions of Monocypher behind functions that kon anything can call.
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

// 32 bytes for a point or a number: also those that the curves treat in a way of their own. port.kon has the same.
static const u8 odd[16][32] = {
    { 0 },
    { 1 },
    // p - 1, p and p + 1
    { 0xec, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0x7f },
    { 0xed, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0x7f },
    { 0xee, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0x7f },
    // The points of order 8 for X25519, and of order 8 for signatures.
    { 0xe0, 0xeb, 0x7a, 0x7c, 0x3b, 0x41, 0xb8, 0xae, 0x16, 0x56, 0xe3, 0xfa, 0xf1, 0x9f, 0xc4, 0x6a, 0xda, 0x09, 0x8d, 0xeb, 0x9c, 0x32, 0xb1, 0xfd, 0x86, 0x62, 0x05, 0x16, 0x5f, 0x49, 0xb8, 0x00 },
    { 0x5f, 0x9c, 0x95, 0xbc, 0xa3, 0x50, 0x8c, 0x24, 0xb1, 0xd0, 0xb1, 0x55, 0x9c, 0x83, 0xef, 0x5b, 0x04, 0x44, 0x5c, 0xc4, 0x58, 0x1c, 0x8e, 0x86, 0xd8, 0x22, 0x4e, 0xdd, 0xd0, 0x9f, 0x11, 0x57 },
    { 0x26, 0xe8, 0x95, 0x8f, 0xc2, 0xb2, 0x27, 0xb0, 0x45, 0xc3, 0xf4, 0x89, 0xf2, 0xef, 0x98, 0xf0, 0xd5, 0xdf, 0xac, 0x05, 0xd3, 0xc6, 0x33, 0x39, 0xb1, 0x38, 0x02, 0x88, 0x6d, 0x53, 0xfc, 0x05 },
    { 0x26, 0xe8, 0x95, 0x8f, 0xc2, 0xb2, 0x27, 0xb0, 0x45, 0xc3, 0xf4, 0x89, 0xf2, 0xef, 0x98, 0xf0, 0xd5, 0xdf, 0xac, 0x05, 0xd3, 0xc6, 0x33, 0x39, 0xb1, 0x38, 0x02, 0x88, 0x6d, 0x53, 0xfc, 0x85 },
    { 0xc7, 0x17, 0x6a, 0x70, 0x3d, 0x4d, 0xd8, 0x4f, 0xba, 0x3c, 0x0b, 0x76, 0x0d, 0x10, 0x67, 0x0f, 0x2a, 0x20, 0x53, 0xfa, 0x2c, 0x39, 0xcc, 0xc6, 0x4e, 0xc7, 0xfd, 0x77, 0x92, 0xac, 0x03, 0x7a },
    { 0xc7, 0x17, 0x6a, 0x70, 0x3d, 0x4d, 0xd8, 0x4f, 0xba, 0x3c, 0x0b, 0x76, 0x0d, 0x10, 0x67, 0x0f, 0x2a, 0x20, 0x53, 0xfa, 0x2c, 0x39, 0xcc, 0xc6, 0x4e, 0xc7, 0xfd, 0x77, 0x92, 0xac, 0x03, 0xfa },
    // L - 1, L and L + 1
    { 0xec, 0xd3, 0xf5, 0x5c, 0x1a, 0x63, 0x12, 0x58, 0xd6, 0x9c, 0xf7, 0xa2, 0xde, 0xf9, 0xde, 0x14, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x10 },
    { 0xed, 0xd3, 0xf5, 0x5c, 0x1a, 0x63, 0x12, 0x58, 0xd6, 0x9c, 0xf7, 0xa2, 0xde, 0xf9, 0xde, 0x14, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x10 },
    { 0xee, 0xd3, 0xf5, 0x5c, 0x1a, 0x63, 0x12, 0x58, 0xd6, 0x9c, 0xf7, 0xa2, 0xde, 0xf9, 0xde, 0x14, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x10 },
    // -A, which Elligator cannot hide, and 2^256 - 1
    { 0xe7, 0x92, 0xf8, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0x7f },
    { 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255 },
};

static void place(u64 seed, u8 out[32]) {
    if ((seed & 7) == 3) memcpy(out, odd[seed >> 8 & 15], 32);
    else material(seed, out, 32);
}

static int64_t give(u8 *out, u64 room, const u8 *from, u64 count) {
    if (count <= room) memcpy(out, from, count);
    return (int64_t)count;
}

// ---- X25519 ----

// The original gives zeros for a point of a small order; std refuses.
static int64_t secret(u8 *out, u64 room, const u8 made[32]) {
    static const u8 zeros[32];
    return memcmp(made, zeros, 32) ? give(out, room, made, 32) : -1;
}

int64_t shim_x25519(u64 key, u64 point, u8 *out, u64 room) {
    u8 k[32], p[32], made[32];
    place(key, k);
    place(point, p);
    crypto_x25519(made, k, p);
    return secret(out, room, made);
}

int64_t shim_x25519_public(u64 key, u8 *out, u64 room) {
    u8 k[32], made[32];
    place(key, k);
    crypto_x25519_public_key(made, k);
    return give(out, room, made, 32);
}

int64_t shim_x25519_inverse(u64 key, u64 point, u8 *out, u64 room) {
    u8 k[32], p[32], made[32];
    place(key, k);
    place(point, p);
    crypto_x25519_inverse(made, k, p);
    return secret(out, room, made);
}

int64_t shim_from_signing(u64 point, u8 *out, u64 room) {
    u8 p[32], made[32];
    place(point, p);
    crypto_eddsa_to_x25519(made, p);
    return give(out, room, made, 32);
}

int64_t shim_to_signing(u64 point, u8 *out, u64 room) {
    u8 p[32], made[32];
    place(point, p);
    crypto_x25519_to_eddsa(made, p);
    return give(out, room, made, 32);
}

// ---- The pieces of signatures ----

int64_t shim_reduce(u64 low, u64 high, u8 *out, u64 room) {
    u8 wide[64], made[32];
    place(low, wide);
    place(high, wide + 32);
    crypto_eddsa_reduce(made, wide);
    return give(out, room, made, 32);
}

int64_t shim_mul_add(u64 a, u64 b, u64 c, u8 *out, u64 room) {
    u8 x[32], y[32], z[32], made[32];
    place(a, x);
    place(b, y);
    place(c, z);
    crypto_eddsa_mul_add(made, x, y, z);
    return give(out, room, made, 32);
}

int64_t shim_base(u64 times, u8 *out, u64 room) {
    u8 k[32], made[32];
    place(times, k);
    crypto_eddsa_scalarbase(made, k);
    return give(out, room, made, 32);
}

// R = s * B, or another point, against a public key of a small order or any other, and s with L added `more` times.
int32_t shim_holds(u64 s, u64 a, u64 h, u8 more, u64 other) {
    static const u8 L[32] = { 0xed, 0xd3, 0xf5, 0x5c, 0x1a, 0x63, 0x12, 0x58, 0xd6, 0x9c, 0xf7, 0xa2, 0xde, 0xf9, 0xde, 0x14, [31] = 0x10 };
    u8 wide[64] = { 0 }, number[32], public[32], hash[32], signature[64];
    place(s, wide);
    crypto_eddsa_reduce(number, wide);
    crypto_eddsa_scalarbase(signature, number);
    if ((other & 7) == 3) place(other, signature);
    for (; more; more--) {
        unsigned carry = 0;
        for (int i = 0; i < 32; i++) {
            carry += number[i] + L[i];
            number[i] = (u8)carry;
            carry >>= 8;
        }
    }
    memcpy(signature + 32, number, 32);
    place(a, public);
    place(h, wide);
    crypto_eddsa_reduce(hash, wide);
    return crypto_eddsa_check_equation(signature, public, hash) == 0;
}

// ---- Signatures ----

int64_t shim_eddsa_keys(u64 seed, u8 *out, u64 room) {
    u8 s[32], secret_key[64], public_key[32];
    place(seed, s);
    crypto_eddsa_key_pair(secret_key, public_key, s);
    return give(out, room, secret_key, 64);
}

int64_t shim_ed25519_keys(u64 seed, u8 *out, u64 room) {
    u8 s[32], secret_key[64], public_key[32];
    place(seed, s);
    crypto_ed25519_key_pair(secret_key, public_key, s);
    return give(out, room, secret_key, 64);
}

// Any 64 bytes are a secret here, also one whose public half does not belong to it.
int64_t shim_eddsa_sign(u64 key, const u8 *message, u64 length, u8 *out, u64 room) {
    u8 secret_key[64], made[64];
    material(key, secret_key, 64);
    crypto_eddsa_sign(made, secret_key, message, length);
    return give(out, room, made, 64);
}

int64_t shim_ed25519_sign(u64 key, const u8 *message, u64 length, u8 *out, u64 room) {
    u8 secret_key[64], made[64];
    material(key, secret_key, 64);
    crypto_ed25519_sign(made, secret_key, message, length);
    return give(out, room, made, 64);
}

int64_t shim_ed25519_sign_hash(u64 key, u64 hash, u8 *out, u64 room) {
    u8 secret_key[64], h[64], made[64];
    material(key, secret_key, 64);
    material(hash, h, 64);
    crypto_ed25519_ph_sign(made, secret_key, h);
    return give(out, room, made, 64);
}

// `spoil` changes one bit of the signature, the public key and the message, which stand behind each other.
static int32_t check(int kind, u64 seed, const u8 *message, u64 length, u16 spoil) {
    u8 s[32], secret_key[64], *all = malloc(96 + length);
    place(seed, s);
    memcpy(all + 96, message, length);
    if (kind == 0) crypto_eddsa_key_pair(secret_key, all + 64, s);
    else crypto_ed25519_key_pair(secret_key, all + 64, s);
    if (kind == 0) crypto_eddsa_sign(all, secret_key, message, length);
    else if (kind == 1) crypto_ed25519_sign(all, secret_key, message, length);
    else crypto_ed25519_ph_sign(all, secret_key, message);
    spoiled(all, 96 + length, spoil);
    int bad = kind == 0 ? crypto_eddsa_check(all, all + 64, all + 96, length)
            : kind == 1 ? crypto_ed25519_check(all, all + 64, all + 96, length)
            : crypto_ed25519_ph_check(all, all + 64, all + 96);
    free(all);
    return bad == 0;
}

int32_t shim_eddsa_check(u64 seed, const u8 *message, u64 length, u16 spoil) { return check(0, seed, message, length, spoil); }
int32_t shim_ed25519_check(u64 seed, const u8 *message, u64 length, u16 spoil) { return check(1, seed, message, length, spoil); }
int32_t shim_ed25519_check_hash(u64 seed, u64 hash, u16 spoil) {
    u8 h[64];
    material(hash, h, 64);
    return check(2, seed, h, 64, spoil);
}

// ---- Elligator ----

int64_t shim_revealed(u64 hidden, u8 *out, u64 room) {
    u8 h[32], made[32];
    place(hidden, h);
    crypto_elligator_map(made, h);
    return give(out, room, made, 32);
}

int64_t shim_hidden(u64 point, u8 tweak, u8 *out, u64 room) {
    u8 p[32], made[32];
    place(point, p);
    return crypto_elligator_rev(made, p, tweak) ? -1 : give(out, room, made, 32);
}

int64_t shim_dirty(u64 key, u8 *out, u64 room) {
    u8 k[32], made[32];
    place(key, k);
    crypto_x25519_dirty_fast(made, k);
    return give(out, room, made, 32);
}

int64_t shim_elligator_keys(u64 seed, u8 *out, u64 room) {
    u8 s[32], made[64];
    place(seed, s);
    crypto_elligator_key_pair(made, made + 32, s);
    return give(out, room, made, 64);
}
