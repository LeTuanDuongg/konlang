#include "../../runtime/text.h"
#include <assert.h>
#include <string.h>

#ifdef NDEBUG
#error "This conformance fixture requires active assertions"
#endif

static void valid(const uint8_t *bytes, uint64_t length,
                  uint64_t scalars, uint64_t graphemes) {
    KonV2TextMeasure result;
    assert(kon_v2_text_measure(bytes, length, &result) == KON_V2_TEXT_OK);
    assert(result.byte_length == length);
    assert(result.scalar_count == scalars);
    assert(result.grapheme_count == graphemes);
    assert(result.error_offset == UINT64_MAX);
    assert(kon_v2_text_count(bytes, length, 0) == scalars);
    assert(kon_v2_text_count(bytes, length, 1) == graphemes);
}

static void invalid(const uint8_t *bytes, uint64_t length, uint64_t offset) {
    KonV2TextMeasure result = {99, 99, 99, 99};
    assert(kon_v2_text_measure(bytes, length, &result) == KON_V2_TEXT_INVALID_UTF8);
    assert(result.byte_length == 0 && result.scalar_count == 0);
    assert(result.grapheme_count == 0 && result.error_offset == offset);
}

int main(void) {
    assert(strcmp(kon_v2_unicode_version(), "17.0.0") == 0);
    valid(NULL, 0, 0, 0);
    valid((const uint8_t *)"Xin ch\xc3\xa0o", 9, 8, 8);
    valid((const uint8_t *)"a\xcc\x81", 3, 2, 1);
    valid((const uint8_t *)"\xf0\x9f\x87\xbb\xf0\x9f\x87\xb3", 8, 2, 1);
    valid((const uint8_t *)"\xf0\x9f\x91\xa9\xe2\x80\x8d\xf0\x9f\x92\xbb", 11, 3, 1);
    valid((const uint8_t *)"\xe0\xa4\x95\xe0\xa5\x8d\xe0\xa4\xb7", 9, 3, 1);
    valid((const uint8_t *)"\r\n", 2, 2, 1);
    const uint8_t nul[] = {0, 'a'};
    valid(nul, sizeof nul, 2, 2);
    const uint8_t ri[] = {0xf0,0x9f,0x87,0xa6,0xf0,0x9f,0x87,0xa7,0xf0,0x9f,0x87,0xa8};
    valid(ri, sizeof ri, 3, 2);
    const uint8_t overlong[] = {0xc0,0x80};
    const uint8_t surrogate[] = {0xed,0xa0,0x80};
    const uint8_t too_large[] = {0xf4,0x90,0x80,0x80};
    const uint8_t truncated[] = {0xe2,0x82};
    const uint8_t bad_tail[] = {'a',0xff};
    invalid(overlong, sizeof overlong, 0);
    invalid(surrogate, sizeof surrogate, 0);
    invalid(too_large, sizeof too_large, 0);
    invalid(truncated, sizeof truncated, 0);
    invalid(bad_tail, sizeof bad_tail, 1);
    KonV2TextMeasure result;
    assert(kon_v2_text_measure(NULL, 1, &result) == KON_V2_TEXT_INVALID_ARGUMENT);
    assert(kon_v2_text_measure(NULL, 0, NULL) == KON_V2_TEXT_INVALID_ARGUMENT);
    return 0;
}
