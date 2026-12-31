#ifndef KON_V2_TEXT_H
#define KON_V2_TEXT_H
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

enum KonV2TextStatus {
    KON_V2_TEXT_OK = 0,
    KON_V2_TEXT_INVALID_UTF8 = 1,
    KON_V2_TEXT_INVALID_ARGUMENT = 2,
    KON_V2_TEXT_INVALID_POSITION = 3
};

typedef struct KonV2TextMeasure {
    uint64_t byte_length;
    uint64_t scalar_count;
    uint64_t grapheme_count;
    uint64_t error_offset;
} KonV2TextMeasure;

typedef struct KonV2TextLocation {
    uint64_t byte_offset;
    uint64_t line;
    uint64_t utf16_character;
} KonV2TextLocation;

/* The caller supplies a readable byte span and writable result storage.
   No allocation occurs. NUL is a valid scalar in this length-delimited API.
   On failure counts are zero; invalid UTF-8 reports its leading byte offset.
   UINT64_MAX means no encoding error. NULL bytes are valid only at length zero. */
int32_t kon_v2_text_measure(const uint8_t *bytes, uint64_t length,
                          KonV2TextMeasure *out);
int32_t kon_v2_text_validate(const uint8_t *bytes, uint64_t length);
const char *kon_v2_unicode_version(void);
/* Internal compiler ABI: input must already satisfy the String/str UTF-8 invariant.
   Counts using pinned UAX #29 data without validating the known-valid bytes again. */
uint64_t kon_v2_text_count(const uint8_t *bytes, uint64_t length, uint32_t graphemes);

/* Zero-based editor geometry over original bytes. LF, CRLF and lone CR end
   lines; the parser independently decides which source line endings it accepts.
   Reject interior UTF-8 bytes, UTF-16 surrogate halves, CRLF interiors and
   out-of-line positions. Validate the entire UTF-8 input before publishing.
   Output remains untouched on failure. No allocation, normalization or clamp. */
int32_t kon_v2_text_location(const uint8_t *bytes, uint64_t length,
                           uint64_t byte_offset, KonV2TextLocation *out);
int32_t kon_v2_text_byte_offset(const uint8_t *bytes, uint64_t length,
                              uint64_t line, uint64_t utf16_character,
                              uint64_t *out);

#ifdef __cplusplus
}
#endif
#endif
