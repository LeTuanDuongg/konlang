// utf8proc's normal forms, case folding and clusters behind functions that kon anything can call.
#define UTF8PROC_STATIC
#include "utf8proc.c"
#include <stdint.h>
#include <string.h>

// Scalars that do something: letters with marks, marks of many classes, the parts of syllables, compatible forms, pictures.
// port.kon has the same.
static const int32_t picks[146] = {
    0x61, 0x65, 0x6f, 0x41, 0x49, 0x20, 0x0a, 0x0d, 0x2e, 0x3d, 0x3c, 0xdf, 0xa0, 0xbd, 0xe2, 0xea,
    0xf4, 0x103, 0x1a1, 0x1b0, 0x1ea5, 0x1ebf, 0x1ed9, 0x1ef1, 0x1ea0, 0x1ea1, 0x300, 0x301, 0x302, 0x303, 0x306, 0x308,
    0x309, 0x30a, 0x323, 0x31b, 0x327, 0x328, 0x331, 0x338, 0x344, 0x340, 0x343, 0x34f, 0x335, 0x345, 0x5b0, 0x5bc,
    0x64b, 0x651, 0x3099, 0x309a, 0x93c, 0x94d, 0xf71, 0xf72, 0xf73, 0xf74, 0xf75, 0xf81, 0x1d165, 0x1d16d, 0x1d157, 0x20d0,
    0x212b, 0x2126, 0x2260, 0x958, 0x928, 0x929, 0x915, 0x937, 0x9c7, 0x9be, 0x9d7, 0x9cb, 0x995, 0x9cd, 0x1100, 0x1112,
    0x1161, 0x1175, 0x11a7, 0x11a8, 0x11c2, 0xac00, 0xac01, 0xac1c, 0xd7a3, 0x1113, 0x1176, 0xfb01, 0xfb03, 0x2460, 0xff21, 0xff76,
    0xff9e, 0xff9f, 0xfdfa, 0x1e9b, 0x17f, 0x132, 0x3231, 0x2f800, 0xf900, 0xfb1d, 0x304b, 0x11099, 0x110ba, 0x1109b, 0x11131, 0x11127,
    0x200d, 0x200c, 0x1f468, 0x1f469, 0x1f3fb, 0x2764, 0xfe0f, 0x1f1fb, 0x1f1f3, 0xe33, 0x903, 0x600, 0x110bd, 0xe0061, 0x1f600, 0x130,
    0x149, 0x1f0, 0x390, 0x1e9e, 0x3a3, 0x3c2, 0x13a0, 0xab70, 0x13f8, 0x10400, 0x1fb3, 0x1fbc, 0x1fb7, 0x587, 0xfb13, 0x3b1,
    0x64, 0x4b
};

// `which`: NFC, NFD, NFKC, NFKD, case folding.
static int64_t form(const uint8_t *text, uint64_t length, uint32_t which, uint8_t *out, uint64_t room) {
    static const int options[5] = { UTF8PROC_COMPOSE, UTF8PROC_DECOMPOSE, UTF8PROC_COMPOSE | UTF8PROC_COMPAT,
        UTF8PROC_DECOMPOSE | UTF8PROC_COMPAT, UTF8PROC_CASEFOLD };
    utf8proc_uint8_t *made;
    utf8proc_ssize_t size = utf8proc_map(text, (utf8proc_ssize_t)length, &made, UTF8PROC_STABLE | options[which % 5]);
    if (size < 0) return -1;
    if ((uint64_t)size > room) abort();
    memcpy(out, made, (size_t)size);
    free(made);
    return size;
}

// The length of each cluster, four bytes each.
static int64_t lengths(const uint8_t *text, uint64_t length, uint8_t *out, uint64_t room) {
    int32_t before = -1, state = 0, consonant = 0;
    uint64_t start = 0, count = 0;
    for (uint64_t at = 0; at <= length;) {
        int32_t scalar = -1;
        utf8proc_ssize_t width = 1;
        if (at < length) {
            width = utf8proc_iterate(text + at, (utf8proc_ssize_t)(length - at), &scalar);
            if (width < 0) return -1;
        }
        int joining = at < length ? (int)utf8proc_get_property(scalar)->indic_conjunct_break : 0;
        if (before >= 0) {
            int ends = at == length || utf8proc_grapheme_break_stateful(before, scalar, &state);
            // Rule GB9c holds a consonant after a linker only when a consonant came before the linker. utf8proc does not ask.
            if (!ends && joining == UTF8PROC_INDIC_CONJUNCT_BREAK_CONSONANT && !consonant && utf8proc_grapheme_break(before, scalar)) ends = 1;
            if (ends) {
                if (count * 4 + 4 > room) abort();
                uint32_t size = (uint32_t)(at - start);
                memcpy(out + count++ * 4, &size, 4);
                start = at;
                consonant = 0;
            }
        }
        if (joining == UTF8PROC_INDIC_CONJUNCT_BREAK_CONSONANT) consonant = 1;
        if (joining == UTF8PROC_INDIC_CONJUNCT_BREAK_NONE) consonant = 0;
        before = scalar;
        at += (uint64_t)width;
    }
    return (int64_t)count * 4;
}

static uint64_t write(const uint8_t *chosen, uint64_t count, uint8_t *text) {
    uint64_t length = 0;
    for (uint64_t i = 0; i < count && i < 64; i++) length += (uint64_t)utf8proc_encode_char(picks[chosen[i] % 146], text + length);
    return length;
}

int64_t shim_form(const uint8_t *text, uint64_t length, uint32_t which, uint8_t *out, uint64_t room) { return form(text, length, which, out, room); }
int64_t shim_clusters(const uint8_t *text, uint64_t length, uint8_t *out, uint64_t room) { return lengths(text, length, out, room); }
int64_t shim_picked_form(const uint8_t *chosen, uint64_t count, uint32_t which, uint8_t *out, uint64_t room) {
    uint8_t text[256];
    return form(text, write(chosen, count, text), which, out, room);
}
int64_t shim_picked_clusters(const uint8_t *chosen, uint64_t count, uint8_t *out, uint64_t room) {
    uint8_t text[256];
    return lengths(text, write(chosen, count, text), out, room);
}
