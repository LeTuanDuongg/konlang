// libunibreak behind functions that kon anything can call: for each scalar of a text what comes after it. Where it does not do what
// the standard says, that is set right here, and said.
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
// Its own test for wide opening brackets has three ranges that take in U+2768, U+FD3F and U+13258, which are not wide by its own
// table. Rule LB30 is asked with the table here.
#define ub_is_op_east_asian isWide
#include "linebreak.c"
#undef ub_is_op_east_asian
bool isWide(utf32_t scalar) { return is_east_asian(scalar); }
#include "wordbreak.c"

// One scalar for each set of properties the rules ask for. port.kon has the same.
static const utf32_t picks[123] = {
    0x0, 0x9, 0xa, 0xb, 0xd, 0x20, 0x21, 0x22, 0x23, 0x24, 0x25, 0x27, 0x28, 0x29, 0x2c, 0x2d,
    0x2e, 0x2f, 0x30, 0x3a, 0x41, 0x5f, 0x7d, 0x85, 0xa0, 0xa7, 0xa9, 0xaa, 0xab, 0xad, 0xb4, 0xb7,
    0xbb, 0x2c8, 0x300, 0x35c, 0x387, 0x58a, 0x5be, 0x5d0, 0x61c, 0x66c, 0xe01, 0xe31, 0xf7f, 0x1100, 0x1160, 0x11a8,
    0x1680, 0x17d6, 0x180e, 0x1b05, 0x1b44, 0x1b50, 0x1b5c, 0x1bc0, 0x1bf2, 0x200b, 0x200d, 0x2014, 0x2018, 0x2019, 0x2024, 0x2025,
    0x2027, 0x202f, 0x203c, 0x2060, 0x2061, 0x20a9, 0x2122, 0x2139, 0x231a, 0x2329, 0x232a, 0x23e9, 0x23f1, 0x24c2, 0x25cc, 0x261d,
    0x2630, 0x270a, 0x2757, 0x275b, 0x2763, 0x2e80, 0x3000, 0x3005, 0x301c, 0x302a, 0x3031, 0x3035, 0x3041, 0x309b, 0x30a1, 0x3105,
    0xa9cf, 0xac00, 0xac01, 0xfe13, 0xfe15, 0xfe19, 0xfe33, 0xfe50, 0xfe52, 0xfe54, 0xfe6a, 0xff07, 0xff10, 0xff9e, 0xfffc, 0x11003,
    0x113b7, 0x13258, 0x1325b, 0x13437, 0x13438, 0x16fe4, 0x1aff0, 0x1f02c, 0x1f1e6, 0x1f3fb, 0x1f80c
};

static int classOf(utf32_t scalar) {
    if (scalar < 65536) return lb_prop_bmp[scalar];
    for (const struct LineBreakProperties *row = lb_prop_supplementary; row->prop != LBP_Undefined; row++)
        if (scalar >= row->start && scalar <= row->end) return row->prop;
    return LBP_XX;
}

static int isAksara(utf32_t scalar) { return scalar == 0x25cc || classOf(scalar) == LBP_AK || classOf(scalar) == LBP_AS; }

// The place before `at` without the marks there.
static uint64_t before(const utf32_t *text, uint64_t at) {
    while (at > 0) {
        int kind = classOf(text[at - 1]);
        if (kind != LBP_CM && kind != LBP_ZWJ && !(kind == LBP_SA && is_sa_cm(text[at - 1]))) break;
        at--;
    }
    return at;
}

// Rule LB28a holds only AK and U+25CC after an aksara and a virama, as the comment in linebreak.c says too. Its code also holds AS,
// and it does not see a space between the first two.
static int isFreed(const utf32_t *text, uint64_t at) {
    if (!isAksara(text[at]) || classOf(text[at - 1]) == LBP_ZWJ) return 0;
    uint64_t virama = before(text, at);
    if (virama == 0 || classOf(text[virama - 1]) != LBP_VI) return 0;
    uint64_t first = virama - 1;
    while (first > 0 && classOf(text[first - 1]) == LBP_SP) first--;
    int apart = first < virama - 1;
    first = before(text, first);
    return first > 0 && isAksara(text[first - 1]) && (apart || classOf(text[at]) == LBP_AS);
}

// Rule LB19a lets go of a quote between wide scalars, and the rules around it still hold: nothing ends a line after GL (LB12) or BB,
// or before NS and its like (LB21). The code ends the line at once.
static int isHeld(const utf32_t *text, uint64_t at, uint64_t count) {
    int kind = classOf(text[at]);
    // Rule LB25 holds "$(.5" together as it does "$(5", which is all the code knows.
    if (kind == LBP_OP && at + 2 < count && classOf(text[at + 1]) == LBP_IS && classOf(text[at + 2]) == LBP_NU &&
        (classOf(text[at - 1]) == LBP_PR || classOf(text[at - 1]) == LBP_PO)) return 1;
    // Rules LB14 and LB15a hold what follows an opening bracket or quote and spaces, before LB15c lets go of the point in " .5".
    if (kind == LBP_IS && classOf(text[at - 1]) == LBP_SP) {
        while (at > 0 && classOf(text[at - 1]) == LBP_SP) at--;
        at = before(text, at);
        if (at == 0) return 0;
        if (classOf(text[at - 1]) == LBP_OP) return 1;
        if (classOf(text[at - 1]) != LBP_QU || !is_pi_qu(text[at - 1])) return 0;
        uint64_t open = before(text, at - 1);
        int last = open > 0 ? classOf(text[open - 1]) : LBP_SP;
        return last == LBP_OP || last == LBP_QU || last == LBP_GL || last == LBP_SP || last == LBP_ZW || last == LBP_BK || last == LBP_CR ||
            last == LBP_LF || last == LBP_NL;
    }
    if (kind == LBP_QU && is_pi_qu(text[at])) {
        uint64_t last = before(text, at);
        int held = last > 0 ? classOf(text[last - 1]) : LBP_XX;
        return held == LBP_GL || held == LBP_BB;
    }
    if (kind != LBP_NS && kind != LBP_CJ && kind != LBP_BA && kind != LBP_HY && kind != LBP_HH && kind != LBP_IN && kind != LBP_GL) return 0;
    uint64_t quote = before(text, at);
    if (quote == 0 || classOf(text[quote - 1]) != LBP_QU || !is_pf_qu(text[quote - 1])) return 0;
    uint64_t first = before(text, quote - 1);
    return first > 0 && is_east_asian(text[first - 1]) && is_east_asian(text[at]);
}

static bool isMark(utf32_t scalar) { return before(&scalar, 1) == 0; }

// It looks one scalar ahead for some rules, and takes a mark there for what comes next, where rule LB9 has marks not count. So lines
// are asked for texts without marks, and for texts with marks but nothing that looks ahead. port.kon does the same.
static utf32_t kept(utf32_t scalar, uint32_t marks) {
    if (!marks) return isMark(scalar) ? 'a' : scalar;
    int kind = classOf(scalar);
    return kind == LBP_QU || kind == LBP_IS || kind == LBP_PR || kind == LBP_PO || kind == LBP_OP || kind == LBP_VI || kind == LBP_VF ||
        kind == LBP_AP || isAksara(scalar) ? 'a' : scalar;
}

// One paragraph. It does not see that a number begins with the first scalar of a text, so such a text gets a letter before it.
static void paragraph(const utf32_t *text, uint64_t count, char *said) {
    static utf32_t led[4097];
    static char all[4097];
    int first = classOf(text[0]);
    int lead = first == LBP_PR || first == LBP_PO || first == LBP_NU;
    led[0] = 'a';
    memcpy(led + lead, text, count * sizeof *text);
    // No language, and small kana begin no line, as rule LB1 has it where nobody chose.
    set_linebreaks_utf32(led, count + lead, "zxx-strict", all);
    memcpy(said, all + lead, count);
}

// For each scalar: "!" where the line must end after it, "/" where it may, "." elsewhere.
static int64_t lines(utf32_t *text, uint64_t count, uint32_t marks, uint8_t *out, uint64_t room) {
    static char said[4096], atSpaces[4096];
    static utf32_t plain[4096];
    if (count > 4096 || count > room) abort();
    if (count == 0) return 0;
    for (uint64_t i = 0; i < count; i++) {
        text[i] = kept(text[i], marks);
        // After a joiner and another mark it has forgotten what they stand on.
        if (i > 0 && classOf(text[i - 1]) == LBP_ZWJ && isMark(text[i])) text[i] = 'a';
    }
    // Each paragraph by itself, since some of what it knows of one leaks into the next.
    for (uint64_t start = 0, i = 0; i < count; i++) {
        int kind = classOf(text[i]);
        if (i + 1 < count && kind != LBP_BK && kind != LBP_LF && kind != LBP_NL && (kind != LBP_CR || classOf(text[i + 1]) == LBP_LF)) continue;
        paragraph(text + start, i + 1 - start, said + start);
        // Rule LB21a, for a hyphen after a Hebrew letter, ends at a space (LB18). It goes on over spaces, so what comes after one is
        // asked with other letters.
        for (uint64_t k = start; k <= i; k++) plain[k] = classOf(text[k]) == LBP_HL ? 'a' : text[k];
        paragraph(plain + start, i + 1 - start, atSpaces + start);
        for (uint64_t k = start; k <= i; k++) if (classOf(text[k]) == LBP_SP) said[k] = atSpaces[k];
        start = i + 1;
    }
    for (uint64_t i = 0; i < count; i++) {
        // It leaves open what comes after a text; std/breaks says that the last line ends there.
        out[i] = said[i] == LINEBREAK_MUSTBREAK || i + 1 == count ? '!' : said[i] == LINEBREAK_ALLOWBREAK ? '/' : '.';
        if (i + 1 < count && isFreed(text, i + 1)) out[i] = '/';
        if (i + 1 < count && isHeld(text, i + 1, count)) out[i] = '.';
    }
    return (int64_t)count;
}

// Rules WB6 and WB7 keep a Hebrew letter, an apostrophe and another letter together. Where the first two are held by WB7a, it forgets the
// rest.
static int isJoined(const utf32_t *text, uint64_t at) {
    int next = get_char_wb_class(text[at]);
    if (next != WBP_Hebrew_Letter && next != WBP_ALetter) return 0;
    int want = WBP_Single_Quote;
    while (at-- > 0) {
        int kind = get_char_wb_class(text[at]);
        if (kind == WBP_Extend || kind == WBP_ZWJ || kind == WBP_Format) continue;
        if (kind != want) return 0;
        if (want == WBP_Hebrew_Letter) return 1;
        want = WBP_Hebrew_Letter;
    }
    return 0;
}

// For each scalar: "/" where a word ends after it, "." elsewhere.
static int64_t words(const utf32_t *text, uint64_t count, uint8_t *out, uint64_t room) {
    static char said[4096];
    if (count > 4096 || count > room) abort();
    if (count == 0) return 0;
    set_wordbreaks_utf32(text, count, "", said);
    for (uint64_t i = 0; i < count; i++) out[i] = said[i] == WORDBREAK_BREAK && !(i + 1 < count && isJoined(text, i + 1)) ? '/' : '.';
    return (int64_t)count;
}

static uint64_t pick(const uint8_t *chosen, uint64_t length, utf32_t *text) {
    for (uint64_t i = 0; i < length && i < 4096; i++) text[i] = picks[chosen[i] % 123];
    return length;
}

// Two bytes for each scalar, from the planes that have any. Not "+" and "`", for which libunibreak has rules of its own.
static uint64_t take(const uint8_t *data, uint64_t length, utf32_t *text) {
    for (uint64_t i = 0; i < length / 2 && i < 4096; i++) {
        utf32_t scalar = (utf32_t)(data[i * 2] << 8 | data[i * 2 + 1]) * 4 + (utf32_t)(i & 3);
        text[i] = scalar == '+' || scalar == '`' || (scalar >= 0xd800 && scalar < 0xe000) ? 'a' : scalar;
    }
    return length / 2;
}

static utf32_t text[4096];

int64_t shim_picked_lines(const uint8_t *chosen, uint64_t length, uint32_t marks, uint8_t *out, uint64_t room) {
    return lines(text, pick(chosen, length, text), marks, out, room);
}
int64_t shim_picked_words(const uint8_t *chosen, uint64_t length, uint8_t *out, uint64_t room) { return words(text, pick(chosen, length, text), out, room); }
int64_t shim_any_lines(const uint8_t *data, uint64_t length, uint32_t marks, uint8_t *out, uint64_t room) {
    return lines(text, take(data, length, text), marks, out, room);
}
int64_t shim_any_words(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) { return words(text, take(data, length, text), out, room); }
