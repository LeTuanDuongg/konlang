// Writes what utf8proc knows of every scalar, for from_utf8proc.js: "C scalar category class", then the full canonical
// and compatible decompositions and the full case folding where they differ from the scalar, then every composition.
#define UTF8PROC_STATIC
#include "utf8proc.c"
#include <stdio.h>

static void mapping(char kind, int32_t scalar, unsigned options) {
    int32_t to[32];
    int state = 0;
    utf8proc_ssize_t count = utf8proc_decompose_char(scalar, to, 32, options, &state);
    if (count < 1 || count > 32) { fprintf(stderr, "%x has %d scalars\n", scalar, (int)count); exit(1); }
    if (count == 1 && to[0] == scalar) return;
    printf("%c %d", kind, scalar);
    for (int i = 0; i < count; i++) printf(" %d", to[i]);
    printf("\n");
}

int main(void) {
    printf("V %s %s\n", utf8proc_version(), utf8proc_unicode_version());
    for (int32_t scalar = 0; scalar < 0x110000; scalar++) {
        const utf8proc_property_t *p = utf8proc_get_property(scalar);
        if (p->category) printf("C %d %d %d\n", scalar, p->category, p->combining_class);
        // Hangul is arithmetic, not data.
        if (scalar < 0xac00 || scalar > 0xd7a3) {
            mapping('D', scalar, UTF8PROC_DECOMPOSE);
            mapping('K', scalar, UTF8PROC_DECOMPOSE | UTF8PROC_COMPAT);
        }
        mapping('F', scalar, UTF8PROC_CASEFOLD);
        if (p->comb_index < 0x3ff) {
            for (int i = 0; i < p->comb_length; i++) {
                printf("P %d %d %d\n", scalar, (int)utf8proc_combinations_second[p->comb_index + i],
                       (int)utf8proc_combinations_combined[p->comb_index + i]);
            }
        }
    }
    return 0;
}
