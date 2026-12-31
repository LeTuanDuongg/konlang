/* Runs a game through the real bridge with a counting allocator.
   host.exe LIVE A B DIFFERENT ROUNDS */
#include "../../../../lib/tweak.c"
/* Publish a replacement synchronously inside the real loader call.
   No sleeps or timing assumptions about the compiler process. */
static int replace_during_load;
static void republish(void);
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
static HMODULE load_and_publish(LPCWSTR name) {
    HMODULE result = LoadLibraryW(name);
    if (replace_during_load) republish();
    return result;
}
#define LoadLibraryW load_and_publish
#else
#include <dlfcn.h>
#include <fcntl.h>
static void *load_and_publish(const char *name, int flags) {
    void *result = dlopen(name, flags);
    if (replace_during_load) republish();
    return result;
}
#define dlopen load_and_publish
#endif
#include "../../../../lib/hot_reload.c"

#ifdef _WIN32
/* Tried again while another program has the old file open for a moment, as the compiler does (replace_file, win32.kon). */
static int moved_over(const char *from, const char *to) {
    for (DWORD pause = 1; pause <= 256; pause *= 2) {
        if (MoveFileExA(from, to, MOVEFILE_REPLACE_EXISTING)) return 1;
        Sleep(pause);
    }
    return 0;
}
#endif
static void republish(void) {
    Stamp before, after;
    if (!stamp(&before)) exit(32);
    char beside[4200];
    snprintf(beside, sizeof beside, "%s.republish", path);
    /* Preserve length and mtime to exercise file identity. */
#ifdef _WIN32
    if (!CopyFileA(path, beside, TRUE) ||
        !moved_over(beside, path)) exit(30);
#else
    struct stat original;
    if (stat(path, &original) || !copy_file(beside)) exit(30);
    struct timespec times[2] = {original.st_atim, original.st_mtim};
    if (utimensat(AT_FDCWD, beside, times, 0) || rename(beside, path)) exit(31);
#endif
    if (!stamp(&after) || before.size != after.size || before.modified != after.modified ||
        (before.id == after.id && before.device == after.device)) exit(33);
    replace_during_load = 0;
}

static int64_t blocks;
void *kon_v2_alloc(uint64_t n) { ++blocks; return malloc(n ? (size_t)n : 1); }
void *kon_v2_realloc(void *p, uint64_t n) { if (!p) ++blocks; return realloc(p, n ? (size_t)n : 1); }
void kon_v2_free(void *p) { if (p) --blocks; free(p); }

static int put(const char *from) {
    /* Replaces LIVE the way the compiler publishes: write beside it, then rename over it. */
    static unsigned turn;
    char beside[4200];
    FILE *in = fopen(from, "rb");
    snprintf(beside, sizeof beside, "%s.new", path);
    FILE *out = fopen(beside, "wb");
    if (!in || !out) return 0;
    char block[65536];
    size_t count;
    while ((count = fread(block, 1, sizeof block, in)) > 0) fwrite(block, 1, count, out);
    /* Sizes can match, so make each version's length differ. The loader ignores trailing bytes. */
    for (unsigned i = 0; i <= turn % 7; ++i) fputc(0, out);
    ++turn;
    fclose(in);
    fclose(out);
#ifdef _WIN32
    return moved_over(beside, path);
#else
    return rename(beside, path) == 0;
#endif
}
static int write_bad(void) {
    FILE *out = fopen(path, "wb");
    return out && fputs("not a library", out) >= 0 && !fclose(out);
}

int main(int argc, char **argv) {
    if (argc != 6) return 1;
    kon_hot_path_reset();
    for (const char *c = argv[1]; *c; ++c) kon_hot_path_byte((uint8_t)*c);
    if (kon_hot_load() != HOT_COPY || kon_hot_running()) return 2;
    kon_hot_step(1); /* Nothing runs before the first load. */
    if (!put(argv[2]) || !kon_hot_changed() || kon_hot_load() != HOT_OK || kon_hot_changed()) return 3;
    if (kon_tweak_count() != 1 || kon_tweak_read_whole(0, 3) != -1 ||
        kon_tweak_set_whole(0, 0, TWEAK_INTEGER)) return 15;
    if (!put(argv[3])) return 11;
    replace_during_load = 1;
    int status = kon_hot_load();
    if (replace_during_load || status != HOT_COPY || !kon_hot_changed()) return 12;
    kon_hot_step(1);
    kon_hot_render();
    if (kon_hot_load() != HOT_OK || kon_hot_changed()) return 13;
    kon_hot_step(1);
    kon_hot_render();
    kon_hot_close();
    if (blocks || !put(argv[2]) || kon_hot_load() != HOT_OK) return 14;
    if (kon_tweak_set_whole(0, 0, TWEAK_INTEGER)) return 16;
    int rounds = atoi(argv[5]);
    for (int i = 1; i <= rounds; ++i) {
        kon_hot_step(1);
        if (i % 25 == 0) kon_hot_render();
        if (i % 10 == 0) {
            /* Refused builds leave the running code and state alone, and are not retried. */
            uint64_t before = kon_hot_layout_word(0, 0);
            if (!put(argv[4]) || kon_hot_load() != HOT_LAYOUT || kon_hot_changed()) return 4;
            if (kon_hot_layout_word(0, 0) != before || kon_hot_layout_word(1, 0) == before) return 5;
            /* The rejected image has no table. The old cell remains writable. */
            if (kon_tweak_set_whole(0, 1, TWEAK_INTEGER) ||
                kon_tweak_set_whole(0, 0, TWEAK_INTEGER)) return 17;
            if (!write_bad() || kon_hot_load() != HOT_LOAD) return 6;
            kon_hot_step(1);
        }
        if (!put(i % 2 ? argv[3] : argv[2]) || !kon_hot_changed() || kon_hot_load() != HOT_OK) return 7;
    }
    kon_hot_step(1);
    kon_hot_render();
    kon_hot_close();
    if (blocks) { fprintf(stderr, "%lld live blocks\n", (long long)blocks); return 8; }
    /* Closing and loading again starts from init. */
    if (kon_hot_load() != HOT_OK) return 9;
    if (kon_tweak_read_whole(0, 3) != -1 || kon_tweak_set_whole(0, 0, TWEAK_INTEGER)) return 18;
    kon_hot_step(1);
    kon_hot_render();
    kon_hot_close();
    return blocks ? 10 : 0;
}
