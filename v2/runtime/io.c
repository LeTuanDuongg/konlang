/* Bootstrap ABI bridge: V2 cannot yet express C variadic stdio or access String
 * buffers as raw pointers. Migrate when those FFI operations compile through V2. */
#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>

/* A Windows console shows bytes in its own code page, not UTF-8, so text goes to it as UTF-16. Changing the code page
   instead would outlast the program and affect the shell. Anything else, a file or a pipe, gets the exact UTF-8 bytes.
   True if the console took the line. */
static int print_to_console(const void *bytes, uint64_t length) {
    HANDLE out = GetStdHandle(STD_OUTPUT_HANDLE);
    DWORD mode;
    if (out == INVALID_HANDLE_VALUE || !GetConsoleMode(out, &mode)) return 0;
    if (length > 0x7fffffff) return 0;
    int size = 0;
    if (length) {
        size = MultiByteToWideChar(CP_UTF8, 0, bytes, (int)length, NULL, 0);
        if (size <= 0) return 0;
    }
    wchar_t *wide = malloc(((size_t)size + 1) * sizeof(wchar_t));
    if (!wide) abort();
    if (length) MultiByteToWideChar(CP_UTF8, 0, bytes, (int)length, wide, size);
    wide[size] = L'\n';
    /* Numbers go through stdio, so what it holds comes first. */
    fflush(stdout);
    DWORD done = 0;
    int good = WriteConsoleW(out, wide, (DWORD)size + 1, &done, NULL) != 0;
    free(wide);
    return good;
}
#endif

void kon_v2_print_text(const void *bytes, uint64_t length) {
    if (length > SIZE_MAX || (!bytes && length)) abort();
#ifdef _WIN32
    if (print_to_console(bytes, length)) return;
#endif
    if (length && fwrite(bytes, 1, (size_t)length, stdout) != length) abort();
    if (fputc('\n', stdout) == EOF) abort();
}
void kon_v2_print_signed(int64_t value) {
    if (printf("%" PRId64 "\n", value) < 0) abort();
}
void kon_v2_print_unsigned(uint64_t value) {
    if (printf("%" PRIu64 "\n", value) < 0) abort();
}
static int float_reads_back(const char *text, double value, uint32_t width) {
    return width == 32 ? strtof(text, NULL) == (float)value : strtod(text, NULL) == value;
}
/* A real number as text, in the 40 bytes of `out`: the fewest digits that read back as the same number, in the form of
   C's %g (v2/lib/number.kon does the same). Gives the length. */
uint64_t kon_v2_float_text(char *out, double value, uint32_t width) {
    const char *word = value != value ? "nan" : value - value != 0 ? value < 0 ? "-inf" : "inf" : NULL;
    if (word) return strlen(strcpy(out, word));
    /* A text of 15 digits (6 for an f32) that is right is the only one, noughts and all, so there is no need to try fewer. The
       smallest numbers of all have fewer that count. */
    double least = width == 32 ? 1.17549435082228750797e-38 : 2.2250738585072014e-308;
    int most = width == 32 ? 9 : 17, digits = value < least && value > -least ? 1 : width == 32 ? 6 : 15;
    char tried[40];
    for (;; digits++) {
        snprintf(tried, sizeof tried, "%.*e", digits - 1, value);
        if (digits == most || float_reads_back(tried, value, width)) break;
        /* Above a power of two the numbers lie twice as far apart as below it, so the next text up may do where the nearest,
           which is below, does not. */
        int last = digits > 1 ? (tried[0] == '-') + digits : tried[0] == '-';
        if (tried[last] == '9') continue;
        tried[last]++;
        if (float_reads_back(tried, value, width)) break;
    }
    /* As %g writes it, but with noughts and not other digits behind those that are needed. */
    int power = atoi(strchr(tried, 'e') + 1), minus = tried[0] == '-', at = 0;
    char *figures = tried + minus;
    if (digits > 1) memmove(figures + 1, figures + 2, (size_t)digits - 1);
    while (digits > 1 && figures[digits - 1] == '0') digits--;
    if (minus) out[at++] = '-';
    if (power < -4 || power >= most) {
        out[at++] = figures[0];
        if (digits > 1) { out[at++] = '.'; memcpy(out + at, figures + 1, (size_t)digits - 1); at += digits - 1; }
        return (uint64_t)(at + snprintf(out + at, 8, "e%c%02d", power < 0 ? '-' : '+', abs(power)));
    }
    if (power < 0) {
        out[at++] = '0'; out[at++] = '.';
        for (int i = -1; i > power; i--) out[at++] = '0';
        memcpy(out + at, figures, (size_t)digits);
        return (uint64_t)(at + digits);
    }
    for (int i = 0; i <= power || i < digits; i++) {
        if (i == power + 1) out[at++] = '.';
        out[at++] = i < digits ? figures[i] : '0';
    }
    return (uint64_t)at;
}
void kon_v2_print_float(double value, uint32_t width) {
    char text[40];
    kon_v2_print_text(text, kon_v2_float_text(text, value, width));
}
void kon_v2_print_bool(uint32_t value) {
    kon_v2_print_text(value ? "true" : "false", value ? 4 : 5);
}

uint32_t kon_v2_text_equal(const void *left, uint64_t left_length,
                           const void *right, uint64_t right_length) {
    if (left_length != right_length) return 0;
    if (left_length > SIZE_MAX) abort();
    if (left_length && (!left || !right)) abort();
    return left_length == 0 || memcmp(left, right, (size_t)left_length) == 0;
}
