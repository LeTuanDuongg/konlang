// fast_float behind functions that kon anything can call. std/number takes a plus sign and no words, so `inf` and `nan` are
// refused here, and a number too small for its type is zero, not an error.
#include "fast_float.h"
#include <cstdio>
#include <cstring>

using namespace fast_float;

template <class T> static const char *read(const char *from, const char *end, T *value) {
    const char *digits = from + (from != end && (*from == '-' || *from == '+'));
    if (digits == end || ((*digits < '0' || *digits > '9') && *digits != '.')) return nullptr;
    from_chars_result found = from_chars(from, end, *value, chars_format::general | chars_format::allow_leading_plus);
    if (found.ec == std::errc::invalid_argument) return nullptr;
    if (found.ec == std::errc::result_out_of_range && *value != 0) return nullptr;
    return found.ptr;
}

static uint8_t *put(uint8_t *out, uint64_t bits, uint64_t at) {
    memcpy(out, &bits, 8);
    memcpy(out + 8, &at, 8);
    return out + 16;
}

// For the text from `from` to `end`: the bits of the number and where it ends, as f64 and as f32.
static uint8_t *both(const char *from, const char *end, uint8_t *out) {
    double wide = 0;
    float narrow = 0;
    const char *at = read(from, end, &wide), *at2 = read(from, end, &narrow);
    uint64_t bits = 0;
    uint32_t bits2 = 0;
    memcpy(&bits, &wide, 8);
    memcpy(&bits2, &narrow, 4);
    out = at ? put(out, bits, at - from) : put(out, 0, 0);
    return at2 ? put(out, bits2, at2 - from) : put(out, 0, 0);
}

extern "C" int64_t shim_lines(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    const char *text = (const char *)data;
    uint8_t *to = out;
    for (uint64_t at = 0; at <= length;) {
        if ((uint64_t)(to - out) + 32 > room) return -1;
        to = both(text + at, text + length, to);
        const void *next = memchr(text + at, '\n', length - at);
        if (!next) break;
        at = (const char *)next - text + 1;
    }
    return to - out;
}

// Digits with a point somewhere among them and a power of ten.
static int form(char *text, uint64_t digits, int32_t power, uint32_t how) {
    char plain[32];
    int count = sprintf(plain, "%llu", (unsigned long long)digits), size = 0;
    int point = (int)(how % 32);
    for (int i = 0; i < count; i++) {
        if (i == point) text[size++] = '.';
        text[size++] = plain[i];
    }
    return size + (how >= 32 ? 0 : sprintf(text + size, "e%d", power));
}

extern "C" int64_t shim_made(uint64_t digits, int32_t power, uint32_t how, uint8_t *out, uint64_t room) {
    char text[64];
    int size = form(text, digits, power, how);
    return both(text, text + size, out) - out;
}

extern "C" int64_t shim_text(uint64_t digits, int32_t power, uint32_t how, uint8_t *out, uint64_t room) {
    char text[64];
    int size = form(text, digits, power, how);
    double value = 0;
    if (read(text, text + size, &value) != text + size) return -1;
    memcpy(out, &value, 8);
    return 8;
}

template <class T> static int32_t integer(const char *text, uint64_t length, T *out) {
    const char *end = text + length;
    if (text != end && *text == '+' && T(-1) < 0) {
        text++;
        if (text != end && *text == '-') return 0;
    }
    from_chars_result found = from_chars(text, end, *out);
    return found.ec == std::errc() && found.ptr == end;
}

extern "C" int32_t shim_whole(const uint8_t *text, uint64_t length, int64_t *out) { return integer((const char *)text, length, out); }
extern "C" int32_t shim_natural(const uint8_t *text, uint64_t length, uint64_t *out) { return integer((const char *)text, length, out); }
