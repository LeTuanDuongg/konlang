#include "../../runtime/text.h"

#include <assert.h>
#include <stddef.h>
#include <stdint.h>

#ifdef NDEBUG
#error "text position fixture requires active assertions"
#endif

int main(void) {
    static const uint8_t source[] = {'a', 0xf0, 0x9f, 0x98, 0x80, 0xc3, 0xa9, '\r', '\n', 'z', '\n'};
    static const KonV2TextLocation expected[] = {
        {0, 0, 0}, {1, 0, 1}, {5, 0, 3}, {7, 0, 4},
        {9, 1, 0}, {10, 1, 1}, {11, 2, 0}
    };
    for (size_t i = 0; i < sizeof(expected) / sizeof(expected[0]); ++i) {
        KonV2TextLocation actual = {999, 999, 999};
        assert(kon_v2_text_location(source, sizeof(source), expected[i].byte_offset, &actual) == KON_V2_TEXT_OK);
        assert(actual.byte_offset == expected[i].byte_offset);
        assert(actual.line == expected[i].line && actual.utf16_character == expected[i].utf16_character);
        uint64_t offset = 999;
        assert(kon_v2_text_byte_offset(source, sizeof(source), actual.line, actual.utf16_character, &offset) == KON_V2_TEXT_OK);
        assert(offset == actual.byte_offset);
    }
    static const uint64_t invalid_offsets[] = {2, 3, 4, 6, 8, 12};
    for (size_t i = 0; i < sizeof(invalid_offsets) / sizeof(invalid_offsets[0]); ++i) {
        KonV2TextLocation unchanged = {123, 456, 789};
        assert(kon_v2_text_location(source, sizeof(source), invalid_offsets[i], &unchanged) == KON_V2_TEXT_INVALID_POSITION);
        assert(unchanged.byte_offset == 123 && unchanged.line == 456 && unchanged.utf16_character == 789);
    }
    uint64_t unchanged = 999;
    assert(kon_v2_text_byte_offset(source, sizeof(source), 0, 2, &unchanged) == KON_V2_TEXT_INVALID_POSITION);
    assert(kon_v2_text_byte_offset(source, sizeof(source), 0, 5, &unchanged) == KON_V2_TEXT_INVALID_POSITION);
    assert(kon_v2_text_byte_offset(source, sizeof(source), 3, 0, &unchanged) == KON_V2_TEXT_INVALID_POSITION);
    assert(unchanged == 999);

    static const uint8_t malformed[] = {'o', 'k', 0xff};
    KonV2TextLocation location = {123, 456, 789};
    assert(kon_v2_text_location(malformed, sizeof(malformed), 0, &location) == KON_V2_TEXT_INVALID_UTF8);
    assert(location.byte_offset == 123 && location.line == 456 && location.utf16_character == 789);
    assert(kon_v2_text_byte_offset(malformed, sizeof(malformed), 0, 0, &unchanged) == KON_V2_TEXT_INVALID_UTF8);
    assert(unchanged == 999);
    assert(kon_v2_text_location(NULL, 0, 0, &location) == KON_V2_TEXT_OK);
    assert(location.byte_offset == 0 && location.line == 0 && location.utf16_character == 0);
    assert(kon_v2_text_byte_offset(NULL, 0, 0, 0, &unchanged) == KON_V2_TEXT_OK && unchanged == 0);
    assert(kon_v2_text_location(NULL, 1, 0, &location) == KON_V2_TEXT_INVALID_ARGUMENT);
    assert(kon_v2_text_location(source, sizeof(source), 0, NULL) == KON_V2_TEXT_INVALID_ARGUMENT);
    assert(kon_v2_text_byte_offset(source, sizeof(source), 0, 0, NULL) == KON_V2_TEXT_INVALID_ARGUMENT);

    static const uint8_t cr[] = {'x', '\r', 'y'};
    assert(kon_v2_text_byte_offset(cr, sizeof(cr), 1, 0, &unchanged) == KON_V2_TEXT_OK && unchanged == 2);
    return 0;
}
