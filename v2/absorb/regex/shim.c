// tiny-regex-c behind a function that kon anything can call. It is a small part of what std/regex_lite does, without groups
// and '|', so the calls name parts of a pattern that both know, and not a pattern: port.kon makes the same one of them.
//
// Left out, because the two differ on purpose: \n, \r and \t in a pattern, which the original reads as letters, and bytes
// over 127, which it gives to isdigit as negative numbers. The dot of std/regex_lite takes all but a line feed; the
// original's takes that too, or refuses a CR as well, so it is asked for the class that means the same.
// It finds the shortest or the longest piece as its search goes; std/regex_lite the longest that begins first. So it is
// asked here for one piece after another, with ^ and $ around the pattern.
#include "re.c"
#include <stdint.h>
#include <string.h>

static const char *const atoms[24] = {
    "a", "b", "[^\n]", "\\d", "\\w", "\\s", "\\D", "\\W", "\\S", "[ab]", "[^ab]", "[a-c]",
    "[^b-d]", "[\\d_]", "[^\\s]", "[\\Da]", "[\\W]", "[^\\S]", "\\.", "\\*", "[b-]", "[.]", "[\\]a]", "-",
};
static const char *const counts[4] = { "", "*", "+", "?" };
static const char letters[16] = "a\rbbcd1_ \n\v\f.-*]";

uint64_t shim_find(const uint8_t *parts, uint64_t many, const uint8_t *data, uint64_t length, uint32_t ends) {
    if (many > 6) many = 6;
    if (length > 14) length = 14;
    char pattern[80] = "^", text[16];
    for (uint64_t i = 0; i < many; i++) {
        strcat(pattern, atoms[parts[i] % 24]);
        strcat(pattern, counts[parts[i] / 24 % 4]);
    }
    strcat(pattern, "$");
    re_t made = re_compile(pattern);
    if (!made) return (uint64_t)-2;
    for (uint64_t start = 0; start <= length; start++) {
        if (start && ends & 1) break;
        for (uint64_t end = length + 1; end-- > start;) {
            if (end < length && ends & 2) break;
            for (uint64_t i = start; i < end; i++) text[i - start] = letters[data[i] % 16];
            text[end - start] = 0;
            int size;
            if (re_matchp(made, text, &size) == 0) return start << 32 | end;
        }
    }
    return (uint64_t)-1;
}
