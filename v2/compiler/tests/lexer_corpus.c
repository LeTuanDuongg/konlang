/* Test ABI adapter: layouts match llvm_native's internal x86_64 contract. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <inttypes.h>
typedef struct { uint64_t kind, start, end; } Item;
typedef struct { Item *data; uint64_t length, capacity; } Items;
typedef struct { Items tokens, errors; } Output;
extern void kon_lexer_test(const uint8_t *, uint64_t, Output *);
extern void kon_lexer_drop(Output *);
int lexer_corpus_main(int argc, char **argv) {
    if (argc != 2) return 2;
    FILE *input = fopen(argv[1], "rb");
    if (!input || fseek(input, 0, SEEK_END)) return 3;
    long size = ftell(input);
    if (size < 0 || fseek(input, 0, SEEK_SET)) return 3;
    uint8_t *bytes = malloc((size_t)size + 1);
    if (!bytes || fread(bytes, 1, (size_t)size, input) != (size_t)size || fclose(input)) return 3;
    Output output;
    kon_lexer_test(bytes, (uint64_t)size, &output);
    for (unsigned table = 0; table < 2; ++table) {
        Items items = table ? output.errors : output.tokens;
        for (uint64_t i = 0; i < items.length; ++i)
            printf("%c %" PRIu64 " %" PRIu64 " %" PRIu64 "\n", table ? 'E' : 'T', items.data[i].kind, items.data[i].start, items.data[i].end);
    }
    kon_lexer_drop(&output);
    free(bytes);
    return 0;
}
