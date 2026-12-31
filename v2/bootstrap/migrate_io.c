/* Bootstrap I/O and internal ABI adapter; all rewriting runs in V2 migrate.kon.
 * Replace this adapter when V2 has native file/argv APIs and aggregate C ABI. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <inttypes.h>
typedef struct { void *data; uint64_t length, capacity; } List;
typedef struct { uint64_t kind, start, end; } Token;
typedef struct { uint64_t kind, start, end, a, b, c, d; } Fact;
typedef struct { uint64_t start, end, output_start, output_end; } Site;
typedef struct { uint64_t code, start, end; } Issue;
typedef struct { List bytes, sites, issues; } Output;
extern void kon_migrate(const List *, const List *, const List *, Output *);
extern void kon_migrate_drop(Output *);
static int read_source(const char *path, List *out) {
    FILE *f = fopen(path, "rb");
    if (!f) return 0;
    int ok = !fseek(f, 0, SEEK_END);
    long size = ok ? ftell(f) : -1;
    ok = size >= 0 && size <= 8388608 && !fseek(f, 0, SEEK_SET);
    if (ok) {
        out->data = malloc((size_t)size + 1);
        out->length = out->capacity = (uint64_t)size;
        ok = out->data && fread(out->data, 1, (size_t)size, f) == (size_t)size;
    }
    if (fclose(f)) ok = 0;
    return ok;
}
int kon_migrate_io(int argc, char **argv) {
    if (argc != 5) return 2;
    List source = {0}, tokens = {0}, types = {0};
    int status = 3;
    if (!read_source(argv[1], &source)) goto done;
    FILE *facts = fopen(argv[2], "rb");
    if (!facts) goto done;
    uint64_t count = 0;
    int ok = fscanf(facts, "KON-MIGRATE-2 %" SCNu64, &count) == 1 && count <= 262144;
    if (ok) {
        tokens.data = calloc(count ? (size_t)count : 1, sizeof(Token));
        tokens.length = tokens.capacity = count;
        ok = tokens.data != NULL;
    }
    for (uint64_t i = 0; ok && i < count; ++i) {
        Token *t = &((Token *)tokens.data)[i];
        ok = fscanf(facts, "%" SCNu64 " %" SCNu64 " %" SCNu64, &t->kind, &t->start, &t->end) == 3;
    }
    count = 0;
    if (ok) ok = fscanf(facts, "%" SCNu64, &count) == 1 && count <= 262144;
    if (ok) {
        types.data = calloc(count ? (size_t)count : 1, sizeof(Fact));
        types.length = types.capacity = count;
        ok = types.data != NULL;
    }
    for (uint64_t i = 0; ok && i < count; ++i) {
        Fact *t = &((Fact *)types.data)[i];
        ok = fscanf(facts, "%" SCNu64 " %" SCNu64 " %" SCNu64 " %" SCNu64 " %" SCNu64 " %" SCNu64 " %" SCNu64,
                    &t->kind, &t->start, &t->end, &t->a, &t->b, &t->c, &t->d) == 7;
    }
    int trailing;
    do { trailing = fgetc(facts); } while (trailing == ' ' || trailing == '\n' || trailing == '\r' || trailing == '\t');
    if (trailing != EOF || ferror(facts)) ok = 0;
    if (fclose(facts)) ok = 0;
    if (!ok) goto done;
    Output output;
    kon_migrate(&source, &tokens, &types, &output);
    FILE *report = fopen(argv[4], "wb");
    ok = report != NULL;
    if (report) {
        for (uint64_t i = 0; ok && i < output.sites.length; ++i) {
            Site s = ((Site *)output.sites.data)[i];
            ok = fprintf(report, "change %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 "\n", s.start, s.end, s.output_start, s.output_end) >= 0;
        }
        for (uint64_t i = 0; ok && i < output.issues.length; ++i) {
            Issue e = ((Issue *)output.issues.data)[i];
            ok = fprintf(report, "manual %" PRIu64 " %" PRIu64 " %" PRIu64 "\n", e.code, e.start, e.end) >= 0;
        }
        if (fclose(report)) ok = 0;
    }
    if (ok) {
        FILE *candidate = fopen(argv[3], "wb");
        ok = candidate != NULL;
        if (candidate) {
            if (output.bytes.length && fwrite(output.bytes.data, 1, (size_t)output.bytes.length, candidate) != output.bytes.length) ok = 0;
            if (fclose(candidate)) ok = 0;
        }
    }
    status = ok ? (output.issues.length ? 4 : 0) : 3;
    kon_migrate_drop(&output);
done:
    free(source.data);
    free(tokens.data);
    free(types.data);
    return status;
}
