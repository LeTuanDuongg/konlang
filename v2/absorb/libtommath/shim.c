// LibTomMath behind functions that kon anything can call. Numbers come as a short recipe, so that long ones, long runs of equal bits and
// sizes on both sides of a limit come up often, and go out as a sign (0 or 1) and the bytes of their size.
#include "tommath_private.h"
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

// Bases for the prime test: the library would ask the system for random numbers. These are not random, and the same on every run.
mp_err s_mp_rand_platform(void *out, size_t size) {
    static uint64_t state = 0x9e3779b97f4a7c15ull;
    for (size_t i = 0; i < size; i++) {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        ((uint8_t *)out)[i] = (uint8_t)(state >> 32);
    }
    return MP_OKAY;
}

static uint64_t step(uint64_t x) {
    x ^= x << 13;
    x ^= x >> 7;
    return x ^ x << 17;
}

// The first byte gives the sign. After it each byte asks for a piece: 1 to 32 bytes, or limbs of 8, all ones, all zeros, of one value or
// of noise. The highest comes first.
static void number(mp_int *out, const uint8_t *data, uint64_t length) {
    uint8_t bytes[64 * 32 * 8];
    size_t used = 0;
    uint64_t state = 0x2545f4914f6cdd1dull + length;
    for (uint64_t i = 1; i < length && used + 256 <= sizeof bytes; i++) {
        unsigned op = data[i], count = (op >> 3) + 1;
        if (op & 4) count *= 8;
        uint8_t value = 0;
        if ((op & 3) == 0) value = i + 1 < length ? data[++i] : 0;
        for (unsigned k = 0; k < count; k++) {
            if ((op & 3) == 3) { state = step(state); value = (uint8_t)(state >> 24); }
            bytes[used++] = (op & 3) == 1 ? 255 : (op & 3) == 2 ? 0 : value;
        }
    }
    mp_init(out);
    mp_from_ubin(out, bytes, used);
    if (length && data[0] & 1) mp_neg(out, out);
}
// The library asks here only whether half of the modulus's digits are full, wherever they are, and then reduces by one bit a
// step when its highest ones are not: 5 s for one power modulo 1,886 bits. This one asks for the upper half to be full.
mp_bool mp_reduce_is_2k_l(const mp_int *a) {
    if (a->used <= 1) return a->used == 1 ? MP_YES : MP_NO;
    int bits = mp_count_bits(a);
    for (int i = bits / 2; i < bits; i++) if (!(a->dp[i / MP_DIGIT_BIT] >> (i % MP_DIGIT_BIT) & 1)) return MP_NO;
    return MP_YES;
}

// `n` limbs: noise, all ones, ones with a lowest or highest limb of noise, or one bit.
static void sized(mp_int *out, unsigned n, uint64_t seed) {
    uint8_t *bytes = calloc(n + 1, 8);
    unsigned kind = (unsigned)(seed % 8);
    uint64_t state = seed | 1;
    for (unsigned i = 0; i < n; i++) {
        state = step(state);
        uint64_t limb = kind == 0 || (kind == 1 && i == 0) || (kind == 2 && i + 1 == n) ? ~0ull : kind == 1 || kind == 2 ? state
            : kind == 3 ? (i ? 0 : 1ull << 63) : kind == 4 ? (state & 7 ? ~0ull : state) : kind == 5 ? (state & 7 ? 0 : state) : state;
        for (int k = 0; k < 8; k++) bytes[i * 8 + k] = (uint8_t)(limb >> (56 - k * 8));
    }
    mp_init(out);
    mp_from_ubin(out, bytes, n * 8);
    free(bytes);
}

static int64_t put(const mp_int *a, uint8_t *out, uint64_t room) {
    size_t size = mp_ubin_size(a), wrote;
    if (size + 1 > room) return (int64_t)size + 1;
    out[0] = a->sign == MP_NEG;
    mp_to_ubin(a, out + 1, size, &wrote);
    return (int64_t)size + 1;
}
// Several numbers, each after the four bytes of its length.
static int64_t add(const mp_int *a, uint8_t *out, uint64_t room, int64_t at) {
    int64_t need = (int64_t)mp_ubin_size(a) + 1;
    if ((uint64_t)(at + 4 + need) <= room) {
        uint32_t length = (uint32_t)need;
        memcpy(out + at, &length, 4);
        put(a, out + at + 4, room - (uint64_t)at - 4);
    }
    return at + 4 + need;
}

#define ONE mp_int a, c; number(&a, x, n); mp_init(&c)
#define TWO mp_int a, b, c; number(&a, x, n); number(&b, y, m); mp_init(&c)
#define IN2 const uint8_t *x, uint64_t n, const uint8_t *y, uint64_t m
#define OUT uint8_t *out, uint64_t room
static int64_t end1(mp_err err, mp_int *a, mp_int *c, OUT) {
    int64_t size = err == MP_OKAY ? put(c, out, room) : -1;
    mp_clear_multi(a, c, NULL);
    return size;
}
static int64_t end2(mp_err err, mp_int *a, mp_int *b, mp_int *c, OUT) {
    int64_t size = err == MP_OKAY ? put(c, out, room) : -1;
    mp_clear_multi(a, b, c, NULL);
    return size;
}

int64_t shim_add(IN2, OUT) { TWO; return end2(mp_add(&a, &b, &c), &a, &b, &c, out, room); }
int64_t shim_sub(IN2, OUT) { TWO; return end2(mp_sub(&a, &b, &c), &a, &b, &c, out, room); }
int64_t shim_mul(IN2, OUT) { TWO; return end2(mp_mul(&a, &b, &c), &a, &b, &c, out, room); }
int64_t shim_square(const uint8_t *x, uint64_t n, OUT) { ONE; return end1(mp_sqr(&a, &c), &a, &c, out, room); }
int64_t shim_mul_sized(uint16_t n, uint16_t m, uint64_t seed, OUT) {
    mp_int a, b, c;
    sized(&a, n, seed);
    sized(&b, m, step(seed | 1));
    mp_init(&c);
    return end2(mp_mul(&a, &b, &c), &a, &b, &c, out, room);
}
int64_t shim_square_sized(uint16_t n, uint64_t seed, OUT) {
    mp_int a, c;
    sized(&a, n, seed);
    mp_init(&c);
    return end1(mp_sqr(&a, &c), &a, &c, out, room);
}
static int64_t parts(mp_int *a, mp_int *b, OUT) {
    mp_int q, r;
    mp_init_multi(&q, &r, NULL);
    int64_t at = -1;
    if (mp_div(a, b, &q, &r) == MP_OKAY) at = add(&r, out, room, add(&q, out, room, 0));
    mp_clear_multi(a, b, &q, &r, NULL);
    return at;
}
int64_t shim_divide(IN2, OUT) {
    mp_int a, b;
    number(&a, x, n);
    number(&b, y, m);
    return parts(&a, &b, out, room);
}
// The product of both, less a little: the guess for a limb of the quotient is one too many there.
int64_t shim_divide_near(IN2, uint8_t less, OUT) {
    TWO;
    mp_mul(&a, &b, &c);
    mp_sub_d(&c, less, &c);
    mp_clear(&a);
    return parts(&c, &b, out, room);
}
int64_t shim_divide_sized(uint16_t n, uint16_t m, uint64_t seed, OUT) {
    mp_int a, b;
    sized(&a, n, seed);
    sized(&b, m, step(seed | 1));
    return parts(&a, &b, out, room);
}
// One limb: a divisor and a quotient close to an end of their range, and often nothing left over, where the first guess is wrong.
int64_t shim_divide_limb(uint64_t d, uint64_t q, uint32_t how, OUT) {
    mp_int a, b, c;
    d = 1ull << 63 | d >> how % 64;
    mp_init(&c);
    mp_init(&a);
    mp_init(&b);
    mp_set_u64(&b, d);
    mp_set_u64(&a, ~(q >> (how >> 8) % 64));
    mp_mul(&a, &b, &a);
    mp_set_u64(&c, how >> 16 & 3 ? 0 : q % d);
    mp_add(&a, &c, &a);
    mp_clear(&c);
    return parts(&a, &b, out, room);
}
int64_t shim_mod(IN2, OUT) { TWO; return end2(mp_mod(&a, &b, &c), &a, &b, &c, out, room); }
int64_t shim_shift_left(const uint8_t *x, uint64_t n, uint16_t by, OUT) { ONE; return end1(mp_mul_2d(&a, by, &c), &a, &c, out, room); }
int64_t shim_shift_right(const uint8_t *x, uint64_t n, uint16_t by, OUT) { ONE; return end1(mp_signed_rsh(&a, by, &c), &a, &c, out, room); }
int64_t shim_bits(IN2, uint8_t what, OUT) {
    TWO;
    mp_err err = what == 0 ? mp_and(&a, &b, &c) : what == 1 ? mp_or(&a, &b, &c) : what == 2 ? mp_xor(&a, &b, &c) : mp_complement(&a, &c);
    return end2(err, &a, &b, &c, out, room);
}
int64_t shim_power(const uint8_t *x, uint64_t n, uint8_t by, OUT) { ONE; return end1(mp_expt_n(&a, by, &c), &a, &c, out, room); }
// Its root takes as many of Newton's steps as the root has bits, too few when the root's number is not small beside them,
// and then counts down by ones: for the root 121 of 6,288 bits from about 2^52. There the root is halved out with its power.
static mp_err slow_root(const mp_int *a, int by, mp_int *c) {
    if (a->sign == MP_NEG && by % 2 == 0) return MP_VAL;
    mp_int size, power;
    mp_init(&power);
    mp_init(&size);
    mp_abs(a, &size);
    mp_zero(c);
    for (int bit = mp_count_bits(a) / by; bit >= 0; bit--) {
        mp_int next;
        mp_init(&next);
        mp_2expt(&next, bit);
        mp_add(&next, c, &next);
        mp_expt_n(&next, by, &power);
        if (mp_cmp(&power, &size) != MP_GT) mp_exch(&next, c);
        mp_clear(&next);
    }
    if (a->sign == MP_NEG) mp_neg(c, c);
    mp_clear_multi(&size, &power, NULL);
    return MP_OKAY;
}
int64_t shim_power_small(int8_t x, uint8_t by, OUT) {
    mp_int a, c;
    mp_init_set(&a, (mp_digit)(x < 0 ? -x : x));
    if (x < 0) mp_neg(&a, &a);
    mp_init(&c);
    return end1(mp_expt_n(&a, by, &c), &a, &c, out, room);
}
// The library gives 1 for every root of 0, and divides by 0 for the root number 0.
int64_t shim_root(const uint8_t *x, uint64_t n, uint16_t by, OUT) {
    ONE;
    if (by == 0) return end1(MP_VAL, &a, &c, out, room);
    if (MP_IS_ZERO(&a)) return end1(MP_OKAY, &a, &c, out, room);
    int bits = mp_count_bits(&a) / by;
    mp_err err = bits > 8 && by * 2 > bits ? slow_root(&a, by, &c) : mp_root_n(&a, by, &c);
    // When its last step meets the root exactly, as it does for the root 1, the library says yes and writes nothing.
    if (err == MP_OKAY && MP_IS_ZERO(&c)) err = slow_root(&a, by, &c);
    return end1(err, &a, &c, out, room);
}
int64_t shim_gcd(IN2, OUT) { TWO; return end2(mp_gcd(&a, &b, &c), &a, &b, &c, out, room); }
// Its lcm divides by 0 when both are 0.
int64_t shim_lcm(IN2, OUT) {
    TWO;
    mp_err err = MP_IS_ZERO(&a) && MP_IS_ZERO(&b) ? MP_OKAY : mp_lcm(&a, &b, &c);
    return end2(err, &a, &b, &c, out, room);
}
static int64_t factors(mp_int *a, mp_int *b, OUT) {
    mp_int g, p, q;
    mp_init_multi(&g, &p, &q, NULL);
    int64_t at = -1;
    if (mp_exteuclid(a, b, &p, &q, &g) == MP_OKAY) at = add(&q, out, room, add(&p, out, room, add(&g, out, room, 0)));
    mp_clear_multi(a, b, &g, &p, &q, NULL);
    return at;
}
int64_t shim_factors(IN2, OUT) {
    mp_int a, b;
    number(&a, x, n);
    number(&b, y, m);
    return factors(&a, &b, out, room);
}
// Two numbers with a common divisor.
int64_t shim_factors_of(IN2, const uint8_t *z, uint64_t k, OUT) {
    TWO;
    mp_int d;
    number(&d, z, k);
    mp_mul(&a, &d, &a);
    mp_mul(&b, &d, &b);
    mp_clear_multi(&c, &d, NULL);
    return factors(&a, &b, out, room);
}
// For an odd modulus the library's inverse of a negative number has the wrong sign (-2 for -3 modulo 7, where 2 is right):
// it turns the number positive by adding the modulus and then the inverse negative all the same. So it is given 4 for -3.
static void positive(mp_int *a, const mp_int *modulus) {
    if (a->sign == MP_NEG && modulus->sign == MP_ZPOS && !MP_IS_ZERO(modulus)) mp_mod(a, modulus, a);
}
int64_t shim_inverse(IN2, OUT) { TWO; positive(&a, &b); return end2(mp_invmod(&a, &b, &c), &a, &b, &c, out, room); }
int64_t shim_power_mod(IN2, const uint8_t *z, uint64_t k, OUT) {
    TWO;
    mp_int d;
    number(&d, z, k);
    if (b.sign == MP_NEG) positive(&a, &d);
    mp_err err = MP_IS_ZERO(&d) ? MP_VAL : mp_exptmod(&a, &b, &d, &c);
    // Modulo 1 everything is 0; the library gives 1 for the power 0.
    if (err == MP_OKAY && mp_cmp_d(&d, 1) == MP_EQ) mp_zero(&c);
    mp_clear(&d);
    return end2(err, &a, &b, &c, out, room);
}

static int prime(const mp_int *a) {
    mp_bool yes = MP_NO;
    return a->sign == MP_ZPOS && mp_prime_is_prime(a, 1, &yes) == MP_OKAY && yes == MP_YES;
}
static int fermat(const mp_int *a, const mp_int *base) {
    mp_bool yes = MP_NO;
    if (a->sign == MP_NEG || MP_IS_EVEN(a) || mp_cmp_d(a, 3) == MP_LT) return 0;
    mp_int rest;
    mp_init(&rest);
    mp_mod(base, a, &rest);
    // The library refuses the base 1, about which every number passes.
    int passes = mp_cmp_d(&rest, 1) == MP_EQ || (mp_prime_miller_rabin(a, &rest, &yes) == MP_OKAY && yes == MP_YES);
    mp_clear(&rest);
    return passes;
}
static int lucas(const mp_int *a) {
    mp_bool yes = MP_NO, square = MP_NO;
    if (a->sign == MP_NEG || MP_IS_EVEN(a) || mp_cmp_d(a, 3) == MP_LT) return 0;
    // The library looks for the first number of its row without end when there is none.
    if (mp_is_square(a, &square) != MP_OKAY || square == MP_YES) return 0;
    return mp_prime_strong_lucas_selfridge(a, &yes) == MP_OKAY && yes == MP_YES;
}
// An odd number of at most `most` bits, the highest ones of a recipe's: the tests take long.
static void odd(mp_int *a, const uint8_t *x, uint64_t n, int most) {
    number(a, x, n);
    int bits = mp_count_bits(a);
    if (bits > most) mp_div_2d(a, bits - most, a, NULL);
    if (MP_IS_EVEN(a)) mp_add_d(a, 1, a);
}
// One bit for each of the 32 odd numbers from this one on.
uint32_t shim_primes(const uint8_t *x, uint64_t n) {
    mp_int a;
    odd(&a, x, n, 512);
    uint32_t all = 0;
    for (int i = 0; i < 32; i++) {
        all |= (uint32_t)prime(&a) << i;
        mp_add_d(&a, 2, &a);
    }
    mp_clear(&a);
    return all;
}
uint64_t shim_small_primes(uint32_t from) {
    mp_int a;
    mp_init_set(&a, from);
    uint64_t all = 0;
    for (int i = 0; i < 64; i++) {
        all |= (uint64_t)prime(&a) << i;
        mp_add_d(&a, 1, &a);
    }
    mp_clear(&a);
    return all;
}
uint64_t shim_fermat(uint32_t from, uint32_t base) {
    mp_int a, b;
    mp_init_set(&a, from | 1);
    mp_init_set(&b, base);
    uint64_t all = 0;
    for (int i = 0; i < 64; i++) {
        all |= (uint64_t)fermat(&a, &b) << i;
        mp_add_d(&a, 2, &a);
    }
    mp_clear_multi(&a, &b, NULL);
    return all;
}
uint64_t shim_lucas(uint32_t from) {
    mp_int a;
    mp_init_set(&a, from | 1);
    uint64_t all = 0;
    for (int i = 0; i < 64; i++) {
        all |= (uint64_t)lucas(&a) << i;
        mp_add_d(&a, 2, &a);
    }
    mp_clear(&a);
    return all;
}
uint32_t shim_large_tests(const uint8_t *x, uint64_t n, uint32_t base) {
    mp_int a, b;
    odd(&a, x, n, 768);
    mp_init_set(&b, base);
    uint32_t all = 0;
    for (int i = 0; i < 2; i++) {
        all |= (uint32_t)fermat(&a, &b) << i | (uint32_t)lucas(&a) << (i + 8);
        mp_add_d(&a, 2, &a);
    }
    mp_clear_multi(&a, &b, NULL);
    return all;
}

int64_t shim_text_in(const uint8_t *x, uint64_t n, uint8_t base, OUT) {
    mp_int a;
    int size;
    size_t wrote = 0;
    number(&a, x, n);
    if (base > 36 || mp_radix_size(&a, base, &size) != MP_OKAY) { mp_clear(&a); return -1; }
    if ((uint64_t)size <= room) {
        mp_to_radix(&a, (char *)out, size, &wrote, base);
        // Its letters are large.
        for (int i = 0; i < size; i++) if (out[i] >= 'A' && out[i] <= 'Z') out[i] += 32;
    }
    mp_clear(&a);
    return size - 1;
}
// Any bytes as a text. The library takes a line's end for the end, and no digits for 0.
int64_t shim_from_text(const uint8_t *text, uint64_t n, uint8_t base, OUT) {
    uint64_t sign = n && text[0] == '-';
    if (base > 36 || n == sign || memchr(text, 0, n) || memchr(text, '\n', n) || memchr(text, '\r', n)) return -1;
    char *line = malloc(n + 1);
    memcpy(line, text, n);
    line[n] = 0;
    mp_int a;
    mp_init(&a);
    int64_t size = mp_read_radix(&a, line, base) == MP_OKAY ? put(&a, out, room) : -1;
    mp_clear(&a);
    free(line);
    return size;
}
// Digits made from bytes, so that most of these texts are numbers.
int64_t shim_from_digits(const uint8_t *data, uint64_t n, uint8_t base, OUT) {
    char *line = malloc(n * 4 + 1);
    uint64_t used = 0;
    if (base < 2 || base > 36) { free(line); return -1; }
    for (uint64_t i = 0; i < n; i++) {
        if (i == 0 && data[i] & 1) { line[used++] = '-'; continue; }
        // A few digits at a time are the largest ones or zeros.
        unsigned digit = data[i] >= 192 ? base - 1u : data[i] >= 160 ? 0 : data[i] % base, times = data[i] >= 160 ? data[i] % 4 + 1 : 1;
        while (times--) line[used++] = (char)(digit < 10 ? digit + '0' : digit - 10 + (data[i] & 1 ? 'a' : 'A'));
    }
    line[used] = 0;
    int64_t size = shim_from_text((uint8_t *)line, used, base, out, room);
    free(line);
    return size;
}
int32_t shim_compare(IN2) {
    mp_int a, b;
    number(&a, x, n);
    number(&b, y, m);
    int32_t all = mp_cmp(&a, &b) * 3 + mp_cmp_mag(&a, &b);
    mp_clear_multi(&a, &b, NULL);
    return all;
}
uint32_t shim_bit_length(const uint8_t *x, uint64_t n) {
    mp_int a;
    number(&a, x, n);
    uint32_t all = (uint32_t)mp_count_bits(&a);
    mp_clear(&a);
    return all;
}
// Several steps into the same numbers, which grow and shrink.
int64_t shim_again(IN2, const uint8_t *z, uint64_t k, OUT) {
    TWO;
    mp_int d, q, r;
    number(&d, z, k);
    mp_init_multi(&q, &r, NULL);
    int64_t at = 0;
    const mp_int *all[3] = { &a, &b, &d };
    for (int i = 0; i < 3; i++) {
        const mp_int *one = all[i], *two = all[(i + 1) % 3];
        mp_mul(one, two, &c);
        at = add(&c, out, room, at);
        mp_sub(one, two, &c);
        at = add(&c, out, room, at);
        mp_sqr(two, &c);
        at = add(&c, out, room, at);
        mp_add(one, two, &c);
        at = add(&c, out, room, at);
        if (mp_div(one, two, &q, &r) == MP_OKAY) at = add(&r, out, room, add(&q, out, room, at));
    }
    mp_clear_multi(&a, &b, &c, &d, &q, &r, NULL);
    return at;
}
