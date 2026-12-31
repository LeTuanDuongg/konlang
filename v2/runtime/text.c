#include "text.h"
#include "../unicode/generated/unicode_tables.h"
#include <stddef.h>
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>

static uint8_t property(const struct k2_unicode_range *ranges, size_t count,
                        uint32_t scalar) {
    size_t low = 0, high = count;
    while (low < high) {
        size_t middle = low + (high - low) / 2;
        if (scalar < ranges[middle].first) high = middle;
        else if (scalar > ranges[middle].last) low = middle + 1;
        else return ranges[middle].value;
    }
    return 0;
}

static uint64_t decode(const uint8_t *bytes, uint64_t remaining, uint32_t *scalar) {
    uint8_t first = bytes[0];
    if (first < 0x80) { *scalar = first; return 1; }
    if (first < 0xc2 || first > 0xf4) return 0;
    uint64_t width = first < 0xe0 ? 2 : first < 0xf0 ? 3 : 4;
    if (width > remaining) return 0;
    uint8_t second = bytes[1];
    if (second < 0x80 || second > 0xbf) return 0;
    if ((first == 0xe0 && second < 0xa0) ||
        (first == 0xed && second > 0x9f) ||
        (first == 0xf0 && second < 0x90) ||
        (first == 0xf4 && second > 0x8f)) return 0;
    uint32_t value = first & (width == 2 ? 0x1f : width == 3 ? 0x0f : 0x07);
    for (uint64_t i = 1; i < width; ++i) {
        if (bytes[i] < 0x80 || bytes[i] > 0xbf) return 0;
        value = value * 64 + (bytes[i] & 0x3f);
    }
    *scalar = value;
    return width;
}

int32_t kon_v2_text_validate(const uint8_t *bytes, uint64_t length) {
    if ((!bytes && length) || length > SIZE_MAX) return KON_V2_TEXT_INVALID_ARGUMENT;
    uint64_t offset = 0;
    while (offset < length) {
        uint32_t scalar;
        if (bytes[offset] < 0x80) {
            /* Most text is ASCII, and eight bytes of it are known by one test. */
            offset++;
            for (uint64_t word; length - offset >= 8; offset += 8) {
                memcpy(&word, bytes + (size_t)offset, 8);
                if (word & 0x8080808080808080u) break;
            }
            continue;
        }
        uint64_t width = decode(bytes + (size_t)offset, length - offset, &scalar);
        if (!width) return KON_V2_TEXT_INVALID_UTF8;
        offset += width;
    }
    return KON_V2_TEXT_OK;
}

static bool control(uint8_t kind) {
    return kind == K2_GCB_CR || kind == K2_GCB_LF || kind == K2_GCB_CONTROL;
}

static bool boundary(uint8_t previous, uint8_t current, uint8_t indic,
                     uint8_t indic_state, bool pictographic,
                     bool previous_zwj_after_pictographic, bool odd_ri) {
    if (previous == K2_GCB_CR && current == K2_GCB_LF) return false; /* GB3 */
    if (control(previous) || control(current)) return true; /* GB4/5 */
    if (previous == K2_GCB_L && (current == K2_GCB_L || current == K2_GCB_V ||
        current == K2_GCB_LV || current == K2_GCB_LVT)) return false; /* GB6 */
    if ((previous == K2_GCB_LV || previous == K2_GCB_V) &&
        (current == K2_GCB_V || current == K2_GCB_T)) return false; /* GB7 */
    if ((previous == K2_GCB_LVT || previous == K2_GCB_T) && current == K2_GCB_T)
        return false; /* GB8 */
    if (current == K2_GCB_EXTEND || current == K2_GCB_ZWJ ||
        current == K2_GCB_SPACINGMARK || previous == K2_GCB_PREPEND)
        return false; /* GB9/9a/9b */
    if (indic == K2_INCB_CONSONANT && indic_state == 2) return false; /* GB9c */
    if (previous == K2_GCB_ZWJ && previous_zwj_after_pictographic && pictographic)
        return false; /* GB11 */
    if (previous == K2_GCB_REGIONAL_INDICATOR && current == K2_GCB_REGIONAL_INDICATOR && odd_ri)
        return false; /* GB12/13 */
    return true; /* GB999 */
}

static int32_t measure(const uint8_t *bytes, uint64_t length,
                       KonV2TextMeasure *out, bool trusted) {
    if (!out) return KON_V2_TEXT_INVALID_ARGUMENT;
    KonV2TextMeasure result = {0, 0, 0, UINT64_MAX};
    if ((!bytes && length) || length > SIZE_MAX) {
        *out = result;
        return KON_V2_TEXT_INVALID_ARGUMENT;
    }
    uint64_t offset = 0, scalars = 0, graphemes = 0;
    uint8_t previous = K2_GCB_OTHER, indic_state = 0;
    bool pictographic_extends = false, zwj_after_pictographic = false, odd_ri = false;
    while (offset < length) {
        uint32_t scalar;
        uint64_t width;
        if (trusted) {
            uint8_t first = bytes[offset];
            width = first < 0x80 ? 1 : first < 0xe0 ? 2 : first < 0xf0 ? 3 : 4;
            scalar = first & (width == 1 ? 0x7f : width == 2 ? 0x1f : width == 3 ? 0x0f : 0x07);
            for (uint64_t i = 1; i < width; ++i) scalar = scalar * 64 + (bytes[offset + i] & 0x3f);
        } else width = decode(bytes + (size_t)offset, length - offset, &scalar);
        if (!width) {
            result.error_offset = offset;
            *out = result;
            return KON_V2_TEXT_INVALID_UTF8;
        }
        uint8_t current = property(k2_gcb_ranges, K2_GCB_COUNT, scalar);
        uint8_t indic = property(k2_incb_ranges, K2_INCB_COUNT, scalar);
        bool pictographic = property(k2_ep_ranges, K2_EP_COUNT, scalar) != 0;
        if (!scalars || boundary(previous, current, indic, indic_state, pictographic,
                                  zwj_after_pictographic, odd_ri)) ++graphemes;

        /* GB9c remembers a consonant, then at least one linker, across InCB marks. */
        if (indic == K2_INCB_CONSONANT) indic_state = 1;
        else if (indic == K2_INCB_LINKER) indic_state = indic_state ? 2 : 0;
        else if (indic != K2_INCB_EXTEND) indic_state = 0;

        zwj_after_pictographic = current == K2_GCB_ZWJ && pictographic_extends;
        if (pictographic) pictographic_extends = true;
        else if (current != K2_GCB_EXTEND) pictographic_extends = false;
        odd_ri = current == K2_GCB_REGIONAL_INDICATOR ? !odd_ri : false;
        previous = current;
        offset += width;
        ++scalars;
    }
    result.byte_length = length;
    result.scalar_count = scalars;
    result.grapheme_count = graphemes;
    *out = result;
    return KON_V2_TEXT_OK;
}

int32_t kon_v2_text_measure(const uint8_t *bytes, uint64_t length,
                          KonV2TextMeasure *out) {
    return measure(bytes, length, out, false);
}

uint64_t kon_v2_text_count(const uint8_t *bytes, uint64_t length, uint32_t graphemes) {
    if (length > SIZE_MAX || (!bytes && length)) abort();
    if (!graphemes) {
        uint64_t count = 0;
        for (uint64_t i = 0; i < length; ++i) count += (bytes[i] & 0xc0) != 0x80;
        return count;
    }
    KonV2TextMeasure result;
    if (measure(bytes, length, &result, true) != KON_V2_TEXT_OK) abort();
    return graphemes ? result.grapheme_count : result.scalar_count;
}

const char *kon_v2_unicode_version(void) { return K2_UNICODE_VERSION; }

static int32_t locate(const uint8_t *bytes, uint64_t length, bool by_offset,
                      uint64_t wanted_offset, uint64_t wanted_line,
                      uint64_t wanted_character, KonV2TextLocation *out) {
    if ((!bytes && length) || length > SIZE_MAX) return KON_V2_TEXT_INVALID_ARGUMENT;
    if (by_offset && wanted_offset > length) return KON_V2_TEXT_INVALID_POSITION;
    uint64_t offset = 0, line = 0, character = 0;
    KonV2TextLocation match = {0, 0, 0};
    bool found = false;
    for (;;) {
        if ((by_offset && offset == wanted_offset) ||
            (!by_offset && line == wanted_line && character == wanted_character)) {
            match.byte_offset = offset;
            match.line = line;
            match.utf16_character = character;
            found = true;
        }
        if (offset == length) break;
        uint32_t scalar;
        uint64_t width = decode(bytes + (size_t)offset, length - offset, &scalar);
        if (width == 0) return KON_V2_TEXT_INVALID_UTF8;
        if (scalar == '\r' || scalar == '\n') {
            if (scalar == '\r' && length - offset > 1 && bytes[(size_t)offset + 1] == '\n') {
                width = 2;
            }
            ++line;
            character = 0;
        } else {
            character += scalar > 0xffff ? 2 : 1;
        }
        offset += width;
    }
    if (!found) return KON_V2_TEXT_INVALID_POSITION;
    *out = match;
    return KON_V2_TEXT_OK;
}

int32_t kon_v2_text_location(const uint8_t *bytes, uint64_t length,
                           uint64_t byte_offset, KonV2TextLocation *out) {
    if (!out) return KON_V2_TEXT_INVALID_ARGUMENT;
    return locate(bytes, length, true, byte_offset, 0, 0, out);
}

int32_t kon_v2_text_byte_offset(const uint8_t *bytes, uint64_t length,
                              uint64_t line, uint64_t utf16_character,
                              uint64_t *out) {
    if (!out) return KON_V2_TEXT_INVALID_ARGUMENT;
    KonV2TextLocation result;
    int32_t status = locate(bytes, length, false, 0, line, utf16_character, &result);
    if (status == KON_V2_TEXT_OK) *out = result.byte_offset;
    return status;
}
