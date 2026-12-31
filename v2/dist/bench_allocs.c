/* kon bench --allocs links this in place of the runtime allocator: the same three entry points, over the C heap,
   counting the calls. When the program ends the totals go to the file named by KON_BENCH_ALLOCS as
   "allocations frees reallocations". Timed runs never use it, so counting costs them nothing. */
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#ifdef _WIN32
#include <wchar.h>
#endif

#define LIMIT ((uint64_t)PTRDIFF_MAX - 64)

static _Atomic uint64_t allocations, frees, reallocations;

void *kon_v2_alloc(uint64_t bytes) {
    if (bytes > LIMIT) return NULL;
    atomic_fetch_add_explicit(&allocations, 1, memory_order_relaxed);
    return malloc(bytes ? (size_t)bytes : 1);
}

void *kon_v2_realloc(void *block, uint64_t bytes) {
    if (bytes > LIMIT) return NULL;
    if (block) atomic_fetch_add_explicit(&reallocations, 1, memory_order_relaxed);
    else atomic_fetch_add_explicit(&allocations, 1, memory_order_relaxed);
    return realloc(block, bytes ? (size_t)bytes : 1);
}

void kon_v2_free(void *block) {
    if (block) atomic_fetch_add_explicit(&frees, 1, memory_order_relaxed);
    free(block);
}

__attribute__((destructor)) static void kon_bench_allocs_report(void) {
#ifdef _WIN32
    /* The wide calls, so a path with letters outside the ANSI code page still works. */
    const wchar_t *path = _wgetenv(L"KON_BENCH_ALLOCS");
    if (!path || !*path) return;
    FILE *file = _wfopen(path, L"wb");
#else
    const char *path = getenv("KON_BENCH_ALLOCS");
    if (!path || !*path) return;
    FILE *file = fopen(path, "wb");
#endif
    if (!file) return;
    fprintf(file, "%llu %llu %llu\n", (unsigned long long)atomic_load(&allocations),
        (unsigned long long)atomic_load(&frees), (unsigned long long)atomic_load(&reallocations));
    fclose(file);
}
