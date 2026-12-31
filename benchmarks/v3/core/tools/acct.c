/* Counting allocator shim: size-prefixed blocks; prints totals at exit. */
#include <stdint.h>
#include <stdio.h>
#include <stdatomic.h>
#include <stdlib.h>

typedef struct { uint64_t allocs, frees, live_blocks, live_bytes, peak_bytes, heap_calls; } Counts;
typedef struct { uint64_t size; uint64_t pad; } Header;

static Counts counts;
static int registered;
static atomic_flag counts_lock = ATOMIC_FLAG_INIT;

static void lock_counts(void) {
    while (atomic_flag_test_and_set_explicit(&counts_lock, memory_order_acquire)) {}
}

static void unlock_counts(void) {
    atomic_flag_clear_explicit(&counts_lock, memory_order_release);
}

static void report(void) {
    lock_counts();
    Counts total = counts;
    unlock_counts();
    fprintf(stderr, "ACCT allocs=%llu frees=%llu live_blocks=%llu live_bytes=%llu peak_bytes=%llu heap_calls=%llu\n",
        (unsigned long long)total.allocs, (unsigned long long)total.frees,
        (unsigned long long)total.live_blocks, (unsigned long long)total.live_bytes,
        (unsigned long long)total.peak_bytes, (unsigned long long)total.heap_calls);
}

void *kon_v2_alloc(uint64_t bytes) {
    Header *h = NULL;
    if (bytes <= (uint64_t)PTRDIFF_MAX - 64) h = malloc(sizeof(Header) + (bytes ? (size_t)bytes : 1));
    lock_counts();
    counts.heap_calls++;
    if (!registered) { registered = 1; atexit(report); }
    if (h) {
        h->size = bytes;
        counts.allocs++;
        counts.live_blocks++;
        counts.live_bytes += bytes;
        if (counts.live_bytes > counts.peak_bytes) counts.peak_bytes = counts.live_bytes;
    }
    unlock_counts();
    return h ? h + 1 : NULL;
}

void kon_v2_free(void *block) {
    if (!block) return;
    Header *h = (Header *)block - 1;
    lock_counts();
    counts.frees++;
    counts.live_blocks--;
    counts.live_bytes -= h->size;
    unlock_counts();
    free(h);
}

void *kon_v2_realloc(void *block, uint64_t bytes) {
    if (!block) return kon_v2_alloc(bytes);
    lock_counts();
    counts.heap_calls++;
    unlock_counts();
    if (bytes > (uint64_t)PTRDIFF_MAX - 64) return NULL;
    Header *h = (Header *)block - 1;
    Header *n = realloc(h, sizeof(Header) + (bytes ? (size_t)bytes : 1));
    if (!n) return NULL;
    lock_counts();
    counts.live_bytes = counts.live_bytes - n->size + bytes;
    n->size = bytes;
    if (counts.live_bytes > counts.peak_bytes) counts.peak_bytes = counts.live_bytes;
    unlock_counts();
    return n + 1;
}
