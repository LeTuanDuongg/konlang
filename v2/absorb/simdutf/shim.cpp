// The portable part of simdutf behind functions that kon anything can call.
#include "simdutf.h"
// It includes nothing itself.
#include "encoding_types.cpp"
#include <cstring>
#include <vector>

using namespace simdutf;

static uint8_t *put(uint8_t *out, const void *from, size_t size) {
    if (size) memcpy(out, from, size);
    return out + size;
}
static uint8_t *number(uint8_t *out, uint64_t value) { return put(out, &value, 8); }

template <class T> static T turned(T value) {
    uint8_t bytes[sizeof(T)], other[sizeof(T)];
    memcpy(bytes, &value, sizeof(T));
    for (size_t i = 0; i < sizeof(T); i++) other[i] = bytes[sizeof(T) - 1 - i];
    memcpy(&value, other, sizeof(T));
    return value;
}

// Well-formed UTF-16 as UTF-8, with its length before it.
static uint8_t *narrow(uint8_t *out, const std::vector<char16_t> &units, size_t count) {
    std::vector<char> text(count * 3 + 1);
    size_t size = scalar::utf16_to_utf8::convert<endianness::LITTLE>(units.data(), count, text.data());
    return put(number(out, size), text.data(), size);
}

// Where it is wrong, what it is with every fault replaced, and, when it is right, its units, scalars and Latin-1.
extern "C" int64_t shim_utf8(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    if (length * 20 + 64 > room) return -1;
    const char *text = (const char *)data;
    result found = scalar::utf8::validate_with_errors(data, length);
    uint64_t fault = found.error == SUCCESS ? length : found.count;
    uint8_t *to = number(out, fault);
    std::vector<char16_t> units(length + 1);
    size_t count = scalar::utf8_to_utf16::convert_with_replacement<endianness::LITTLE>(text, length, units.data());
    to = narrow(to, units, count);
    if (fault != length) return to - out;
    count = scalar::utf8_to_utf16::convert<endianness::LITTLE>(text, length, units.data());
    to = put(number(to, count), units.data(), count * 2);
    count = scalar::utf8_to_utf16::convert<endianness::BIG>(text, length, units.data());
    to = put(to, units.data(), count * 2);
    std::vector<char32_t> scalars(length + 1);
    count = scalar::utf8_to_utf32::convert(text, length, scalars.data());
    to = put(number(to, count), scalars.data(), count * 4);
    for (size_t i = 0; i < count; i++) scalars[i] = turned(scalars[i]);
    to = put(to, scalars.data(), count * 4);
    std::vector<char> small(length + 1);
    result last = scalar::utf8_to_latin1::convert_with_errors(text, length, small.data());
    if (last.error != SUCCESS) return number(to, ~0ull) - out;
    return put(number(to, last.count), small.data(), last.count) - out;
}

extern "C" int64_t shim_utf16(const uint8_t *data, uint64_t length, uint8_t big, uint8_t *out, uint64_t room) {
    if (length * 4 + 64 > room) return -1;
    size_t count = length / 2;
    std::vector<char16_t> units(count + 2);
    if (count) memcpy(units.data(), data, count * 2);
    result found = big ? scalar::utf16::validate_with_errors<endianness::BIG>(units.data(), count) : scalar::utf16::validate_with_errors<endianness::LITTLE>(units.data(), count);
    uint64_t fault = found.error == SUCCESS ? length / 2 * 2 : found.count * 2;
    uint8_t *to = number(out, fault);
    std::vector<char16_t> well(count + 2);
    if (big) {
        scalar::utf16::to_well_formed_utf16<endianness::BIG>(units.data(), count, well.data());
        for (size_t i = 0; i < count; i++) well[i] = turned(well[i]);
    } else scalar::utf16::to_well_formed_utf16<endianness::LITTLE>(units.data(), count, well.data());
    if (length % 2) well[count++] = 0xfffd;
    return narrow(to, well, count) - out;
}

// Replacing is not in simdutf here: the numbers that are none become U+FFFD before it sees them.
extern "C" int64_t shim_utf32(const uint8_t *data, uint64_t length, uint8_t big, uint8_t *out, uint64_t room) {
    if (length * 4 + 64 > room) return -1;
    size_t count = length / 4;
    std::vector<char32_t> units(count + 1);
    if (count) memcpy(units.data(), data, count * 4);
    if (big) for (size_t i = 0; i < count; i++) units[i] = turned(units[i]);
    result found = scalar::utf32::validate_with_errors(units.data(), count);
    uint8_t *to = number(out, found.error == SUCCESS ? length / 4 * 4 : found.count * 4);
    while (found.error != SUCCESS) {
        units[found.count] = 0xfffd;
        found = scalar::utf32::validate_with_errors(units.data(), count);
    }
    if (length % 4) units[count++] = 0xfffd;
    std::vector<char> text(count * 4 + 1);
    size_t size = scalar::utf32_to_utf8::convert(units.data(), count, text.data());
    return put(number(to, size), text.data(), size) - out;
}

// Two numbers as scalars and as units.
extern "C" int64_t shim_numbers(uint32_t first, uint32_t second, uint8_t *out, uint64_t room) {
    char32_t both[2] = { first, second };
    char text[16];
    result found = scalar::utf32_to_utf8::convert_with_errors(both, 2, text);
    uint8_t *to = number(out, found.error == SUCCESS ? found.count : ~0ull);
    if (found.error == SUCCESS) to = put(to, text, found.count);
    char16_t units[2] = { char16_t(first), char16_t(second) };
    size_t size = scalar::utf16_to_utf8::convert<endianness::LITTLE>(units, 2, text);
    return put(number(to, size ? size : ~0ull), text, size) - out;
}

// One of the few numbers past the last scalar whose lower bits would make a scalar again.
extern "C" int64_t shim_large(uint32_t which, uint8_t *out, uint64_t room) { return shim_numbers((which & 0xff) << 22 | 0x10000 | which >> 16, 97, out, room); }

extern "C" int64_t shim_latin1(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    if (length * 2 > room) return -1;
    return scalar::latin1_to_utf8::convert((const char *)data, length, (char *)out);
}

extern "C" int64_t shim_mark(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    encoding_type found = BOM::check_bom(data, length);
    if (found == encoding_type::unspecified) return -1;
    out[0] = found == encoding_type::UTF8 ? 0 : found == encoding_type::UTF16_LE ? 1 : found == encoding_type::UTF16_BE ? 2 : found == encoding_type::UTF32_LE ? 3 : 4;
    out[1] = (uint8_t)BOM::bom_byte_size(found);
    return 2;
}

static int64_t decoded(const char *text, uint64_t length, uint8_t *out) {
    // std/codec does not take a form feed for a space.
    if (length && memchr(text, 12, length)) return -1;
    full_result found = scalar::base64::base64_to_binary_details_impl(text, length, (char *)out, base64_default_or_url, last_chunk_handling_options::loose);
    return found.error == SUCCESS ? (int64_t)found.output_count : -1;
}

// The bytes in both alphabets, and what comes back after a space, a changed letter or a cut.
extern "C" int64_t shim_base64(const uint8_t *data, uint64_t length, uint32_t how, uint8_t *out, uint64_t room) {
    if (length * 8 + 256 > room) return -1;
    std::vector<char> plain(length * 2 + 8), url(length * 2 + 8);
    size_t size = scalar::base64::tail_encode_base64(plain.data(), (const char *)data, length, base64_default);
    size_t size2 = scalar::base64::tail_encode_base64(url.data(), (const char *)data, length, base64_url);
    uint8_t *to = put(number(out, size), plain.data(), size);
    to = put(number(to, size2), url.data(), size2);
    std::vector<char> text(plain.begin(), plain.begin() + size);
    const char *some = " \n=-_+/.A\t";
    text.insert(text.begin() + (how >> 8) % (size + 1), some[how % 10]);
    if (how & 128) text.resize(text.size() - (how >> 24) % 4 % (text.size() + 1));
    std::vector<uint8_t> back(length * 2 + 16);
    int64_t got = decoded(text.data(), text.size(), back.data());
    to = number(to, got);
    return (got > 0 ? put(to, back.data(), got) : to) - out;
}

extern "C" int64_t shim_base64_text(const uint8_t *text, uint64_t length, uint8_t *out, uint64_t room) { return decoded((const char *)text, length, out); }
