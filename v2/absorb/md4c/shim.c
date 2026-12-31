// md4c behind functions that kon anything can call.
#include "md4c-html.h"
#include <stdint.h>
#include <stdio.h>
#include <string.h>

typedef struct { uint8_t *at, *end; int bad; } Out;
static void take(const MD_CHAR *text, MD_SIZE size, void *user) {
    Out *out = user;
    if ((size_t)(out->end - out->at) < size) { out->bad = 1; return; }
    if (size) memcpy(out->at, text, size);
    out->at += size;
}

static int isText(const uint8_t *s, const uint8_t *end) {
    while (s < end) {
        int more = *s < 0x80 ? 0 : *s < 0xc2 ? -1 : *s < 0xe0 ? 1 : *s < 0xf0 ? 2 : *s < 0xf5 ? 3 : -1;
        if (more < 0 || end - s <= more) return 0;
        if ((*s == 0xe0 && s[1] < 0xa0) || (*s == 0xed && s[1] > 0x9f) || (*s == 0xf0 && s[1] < 0x90) || (*s == 0xf4 && s[1] > 0x8f)) return 0;
        for (s++; more; more--, s++) if ((*s & 0xc0) != 0x80) return 0;
    }
    return 1;
}

// Texts that md4c reads otherwise than CommonMark and GitHub, which std/markdown follows. port.kon refuses the same ones.
// - More than 32 ` are never code, and `<!` begins HTML without a letter behind it.
// - A line of `=` or `-` can be the address of a definition, and HTML begins behind four blanks too.
// - An item that begins with indented code is not left where it should be, nor is its list loose.
// - Blanks before HTML in a quote are lost.
// - Behind code in a list a line of one or two ` or ~ can be lost.
// - A tab before the language of code hides it.
// - A name with white space before its `]` is not found.
// - In tables `|` in code, HTML and brackets divides no cells (nor are empty cells compared), and the head may have more or fewer cells than the line under it, and a heading, code or HTML
//   does not end one.
// - `~` has to stand at the edge of a word, or of a space.
static int isWord(int byte) { return (byte >= '0' && byte <= '9') || ((byte | 32) >= 'a' && (byte | 32) <= 'z'); }
static int isStrange(const uint8_t *s, const uint8_t *end, int hasMore) {
    long before = -1;
    int isNamed = 0, isTable = 0;
    const uint8_t *start = s;
    for (const uint8_t *at = s + 1; at < end; at++) {
        if (*at != ']') continue;
        if (at[-1] == 32 && at - s > 1 && at[-2] == '[') continue;
        if (at[-1] == 32 || (at[-1] >= 9 && at[-1] <= 13)) return 1;
        if (at - s > 1 && at[-2] == 0xc2 && at[-1] == 0xa0) return 1;
        if (at - s > 2 && ((at[-3] == 0xe2 && at[-2] < 0x82) || (at[-3] == 0xe3 && at[-2] == 0x80) || (at[-3] == 0xe1 && at[-2] == 0x9a))) return 1;
    }
    while (s < end) {
        long pipes = 0, cells = 0, ticks = 0;
        int isRule = 1, hasOther = 0, isOpen = 0, blanks = 0;
        const uint8_t *at = s;
        while (at < end && (*at == 32 || *at == 9 || *at == '>')) at++;
        int first = at < end ? *at : 10;
        if (isNamed && (first == '=' || first == '-')) return 1;
        if (isTable && (first == '`' || first == '~' || first == '<' || first == '#')) return 1;
        if (first == '<' && at - s > 1 && at[-2] <= 32) for (const uint8_t *one = s; one < at; one++) if (*one == '>') return 1;
        if (first == '`' || first == '~') {
            const uint8_t *last = at;
            while (last < end && *last == first) last++;
            if (last - at < 3 && (last == end || *last <= 32)) return 1;
        }
        if (first == 10 || first == 13) isTable = 0;
        isNamed = 0;
        for (; s < end && *s != 10 && *s != 13; s++) {
            ticks = *s == '`' ? ticks + 1 : 0;
            if (*s == '<' && blanks > 3) return 1;
            if (blanks == 5 && s - start > 5 && strchr("-+*.)", s[-6]) && s[-6]) return 1;
            if (*s == 9 && s > start && strchr("-+*.) ", s[-1])) return 1;
            if (*s == 9 && s > start && (s[-1] == '`' || s[-1] == '~')) return 1;
            blanks = *s == 9 ? 4 : *s == 32 ? blanks + 1 : 0;
            if (*s == ':' && s > start && s[-1] == ']') isNamed = 1; else if (*s != 32 && *s != 9) isNamed = 0;
            if (ticks > 32) return 1;
            if (*s == '`' || *s == '<' || *s == '[') hasOther = 1;
            if (*s == '<' && end - s > 1 && s[1] == '!' && !(end - s > 2 && isWord(s[2]) && s[2] > '9') && !(end - s > 3 && s[2] == '-' && s[3] == '-') && !(end - s > 8 && !memcmp(s, "<![CDATA[", 9))) return 1;
            if (hasMore && *s == '~' && (s == start || s[-1] != '~')) {
                const uint8_t *after = s;
                while (after < end && *after == '~') after++;
                int first = s == start ? 0 : s[-1], last = after == end ? 0 : *after;
                if (after - s < 3 && (first > 127 || last > 127 || isWord(first) == isWord(last))) return 1;
            }
            if (!strchr("|-: \t>", *s) || !*s) isRule = 0;
            if (*s == '|') { pipes++; if (!isOpen && pipes > 1) hasOther = 1; isOpen = 0; } else if (*s > 32) { if (!isOpen) cells++; isOpen = 1; }
            if (*s == '\\' && s + 1 < end && s[1] != 10 && s[1] != 13) s++;
        }
        if (end - s > 1 && *s == 13 && s[1] == 10) s++;
        if (s < end) s++;
        if (!hasMore) continue;
        if (pipes && hasOther) return 1;
        if (isRule && pipes && before != cells) return 1;
        if (isRule && pipes) isTable = 1;
        before = cells;
    }
    return 0;
}

static int64_t html(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room, unsigned flags) {
    Out out = { to, to + room, 0 };
    if (!isText(data, data + length) || (length > 2 && data[0] == 0xef && data[1] == 0xbb && data[2] == 0xbf)) return -1;
    if (isStrange(data, data + length, flags != 0)) return -1;
    if (md_html(length ? (const char *)data : "", (MD_SIZE)length, take, &out, flags, 0)) return -1;
    if (out.bad) return -1;
    // It writes tabs before code as blanks, so blanks are not compared if there was one.
    if (!length || !memchr(data, 9, length)) return out.at - to;
    uint8_t *at = to;
    for (uint8_t *s = to; s < out.at; s++) if (*s != 32 && *s != 9) *at++ = *s;
    return at - to;
}
int64_t shim_plain(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room) { return html(data, length, to, room, 0); }
int64_t shim_more(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room) {
    return html(data, length, to, room, MD_FLAG_TABLES | MD_FLAG_STRIKETHROUGH | MD_FLAG_TASKLISTS);
}

// One character at each place where what it is matters. For each the size of the answer and a sum of it.
static int64_t places(uint32_t code, uint8_t *to, uint64_t room) {
    static const char *const forms[] = { "%s", "a%s", "a%sb", "*a%s*b", "a*%sb*", "_a%s_b", "a_%sb_", "a%s*b*", "*a*%s", "\\%s", "# a%s", "#%sa", "%s# a", "%s- a", "-%sa", "1.%sa", "a\n%sb", "a  %s\nb",
        "```%s\na\n```", "```a%sb\n```", "```\n%s```", "&%s;", "&a%s;", "<%s>", "<a%s>", "<a %s>", "<a b%s>", "<a b=%s>", "<a b='%s'>", "<a%s:b>", "<ab%s:b>", "<ab:%s>", "<%s@b>", "<a@%s>", "<a@b%s>",
        "[a](%s)", "[a](b%sc)", "[a](<b%s>)", "[a](b%s\"c\")", "[a](b \"%s\")", "[a%s]: b\n\n[a%s]", "[%s]: b\n\n[%s]", "[a]:%sb\n\n[a]", "[a]: b%s\"c\"\n\n[a]", "`%s`", "`%sa%s`", "<!--%s-->", "<!%s>", "<?%s?>", "<a>%s", "<div%s", "%s", "%s\n===",
        "a\n%s\n---", ">%sa", "- a\n%sb", "- a\n\n%s b", "**%s**", "~%s~", "**a%s**b", "%s***", "![%s](a)", "[a][%s]", "a%s\n\nb", "%s\n\nb", "&#%s;", "&#x%s;", "    a%s", "\t%s", "a\n\n%s" };
    char letter[5] = {0}, whole[128];
    static uint8_t answer[4096];
    Out out = { to, to + room, 0 };
    if (code == 0 || (code >= 0xd800 && code < 0xe000)) return -1;
    size_t n = 0;
    if (code < 0x80) letter[n++] = (char)code; else {
        if (code < 0x800) letter[n++] = (char)(0xc0 | code >> 6); else {
            if (code < 0x10000) letter[n++] = (char)(0xe0 | code >> 12); else {
                letter[n++] = (char)(0xf0 | code >> 18);
                letter[n++] = (char)(0x80 | (code >> 12 & 63));
            }
            letter[n++] = (char)(0x80 | (code >> 6 & 63));
        }
        letter[n++] = (char)(0x80 | (code & 63));
    }
    for (size_t i = 0; i < sizeof forms / sizeof *forms; i++) {
        snprintf(whole, sizeof whole, forms[i], letter, letter);
        int64_t size = html((const uint8_t *)whole, strlen(whole), answer, sizeof answer, 0);
        uint32_t sum = (uint32_t)size;
        for (int64_t j = 0; j < size; j++) sum = sum * 31 + answer[j];
        take((const char *)&sum, 4, &out);
    }
    return out.bad ? -1 : out.at - to;
}
int64_t shim_letter(uint32_t code, uint8_t *to, uint64_t room) { return places(code, to, room); }
int64_t shim_small(uint32_t code, uint8_t *to, uint64_t room) { return places(code, to, room); }
