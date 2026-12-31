// Ryu behind functions that kon anything can call. Its digits stay as they are; the shim only writes them the way Kon does:
// `inf` and `nan`, and `0.001` or `1.5e-07` where Ryu has `1E-3` and `1.5E-7`.
#include "ryu/ryu.h"
#include "ryu/ryu2.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int64_t word(uint8_t *out, const char *text) {
    memcpy(out, text, strlen(text));
    return (int64_t)strlen(text);
}

// What has no digits; 0 when `value` has some.
static int64_t special(double value, uint8_t *out) {
    if (value != value) return word(out, "nan");
    return isinf(value) ? word(out, value < 0 ? "-inf" : "inf") : 0;
}

// `text` is Ryu's `-1.2345E-7`. Plain when its power of ten is at least -4 and below `limit`.
static int64_t shaped(const char *text, int size, int limit, uint8_t *out) {
    uint8_t *to = out;
    char digits[32];
    int count = 0, at = 0, power = 0, below = 0;
    if (text[0] == '-') {
        *to++ = '-';
        at = 1;
    }
    for (; text[at] != 'E'; at++) if (text[at] != '.') digits[count++] = text[at];
    if (text[++at] == '-') {
        below = 1;
        at++;
    }
    for (; at < size; at++) power = power * 10 + text[at] - '0';
    if (below) power = -power;
    if (power >= -4 && power < limit) {
        if (power < 0) {
            *to++ = '0';
            *to++ = '.';
            for (int i = -1; i > power; i--) *to++ = '0';
            for (int i = 0; i < count; i++) *to++ = digits[i];
        } else {
            for (int i = 0; i < count || i <= power; i++) {
                if (i == power + 1) *to++ = '.';
                *to++ = i < count ? digits[i] : '0';
            }
        }
        return to - out;
    }
    for (int i = 0; i < count; i++) {
        if (i == 1) *to++ = '.';
        *to++ = digits[i];
    }
    *to++ = 'e';
    *to++ = power < 0 ? '-' : '+';
    if (power < 0) power = -power;
    if (power >= 100) *to++ = '0' + power / 100;
    *to++ = '0' + power / 10 % 10;
    *to++ = '0' + power % 10;
    return to - out;
}

static int64_t shortest(double value, int limit, uint8_t *out) {
    char text[32];
    int64_t none = special(value, out);
    return none ? none : shaped(text, d2s_buffered_n(value, text), limit, out);
}

int64_t shim_shortest(double value, uint8_t *out, uint64_t room) { return shortest(value, 17, out); }
int64_t shim_shortest32(float value, uint8_t *out, uint64_t room) {
    char text[32];
    int64_t none = special(value, out);
    return none ? none : shaped(text, f2s_buffered_n(value, text), 9, out);
}
int64_t shim_fixed(double value, uint32_t digits, uint8_t *out, uint64_t room) {
    int64_t none = special(value, out);
    return none ? none : d2fixed_buffered_n(value, digits, (char *)out);
}
int64_t shim_exponent(double value, uint32_t digits, uint8_t *out, uint64_t room) {
    int64_t none = special(value, out);
    return none ? none : d2exp_buffered_n(value, digits, (char *)out);
}
int64_t shim_two(int32_t power, uint8_t *out, uint64_t room) { return shortest(ldexp(1, power), 17, out); }
int64_t shim_two32(int32_t power, uint8_t *out, uint64_t room) { return shim_shortest32(ldexpf(1, power), out, room); }
int64_t shim_tied_fixed(uint32_t part, int32_t power, uint32_t digits, uint8_t *out, uint64_t room) { return shim_fixed(ldexp(part, power), digits, out, room); }
int64_t shim_tied_exponent(uint32_t part, int32_t power, uint32_t digits, uint8_t *out, uint64_t room) { return shim_exponent(ldexp(part, power), digits, out, room); }

// Any float, its power of two as likely as another; the last bit of `part` is the sign.
static double made(uint32_t lift, uint64_t part) {
    uint64_t bits = part << 63 | (uint64_t)lift << 52 | part >> 12;
    double value;
    memcpy(&value, &bits, 8);
    return value;
}
int64_t shim_made(uint32_t lift, uint64_t part, uint8_t *out, uint64_t room) { return shortest(made(lift, part), 17, out); }
int64_t shim_plain(uint32_t lift, uint64_t part, uint8_t *out, uint64_t room) { return shim_made(lift, part, out, room); }
int64_t shim_made_fixed(uint32_t lift, uint64_t part, uint32_t digits, uint8_t *out, uint64_t room) { return shim_fixed(made(lift, part), digits, out, room); }
int64_t shim_made_exponent(uint32_t lift, uint64_t part, uint32_t digits, uint8_t *out, uint64_t room) { return shim_exponent(made(lift, part), digits, out, room); }

int64_t shim_large32(uint32_t lift, uint32_t part, uint8_t *out, uint64_t room) {
    uint32_t bits = lift << 23 | part >> 9;
    float value;
    memcpy(&value, &bits, 4);
    return shim_shortest32(value, out, room);
}

// The float next to a short decimal number, or one `beside` it.
static double decimal(uint32_t whole, int32_t power, int32_t beside) {
    char text[32];
    snprintf(text, sizeof text, "%ue%d", whole, power);
    double value = strtod(text, 0);
    for (; beside > 0; beside--) value = nextafter(value, INFINITY);
    for (; beside < 0; beside++) value = nextafter(value, 0);
    return value;
}
int64_t shim_decimal(uint32_t whole, int32_t power, int32_t beside, uint8_t *out, uint64_t room) { return shortest(decimal(whole, power, beside), 17, out); }
int64_t shim_decimal_fixed(uint32_t whole, int32_t power, int32_t beside, uint32_t digits, uint8_t *out, uint64_t room) { return shim_fixed(decimal(whole, power, beside), digits, out, room); }
int64_t shim_decimal_exponent(uint32_t whole, int32_t power, int32_t beside, uint32_t digits, uint8_t *out, uint64_t room) { return shim_exponent(decimal(whole, power, beside), digits, out, room); }
int64_t shim_round_exponent(uint32_t whole, int32_t power, int32_t beside, uint32_t digits, uint8_t *out, uint64_t room) { return shim_decimal_exponent(whole, power, beside, digits, out, room); }
