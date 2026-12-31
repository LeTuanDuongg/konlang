/* Checks alloc.c: sizes around every boundary, alignment, contents kept across growth, reuse without overlap,
   and blocks freed on another thread. Build with alloc.c; exits 0, or the number of the failed check. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#include <windows.h>
#else
#include <pthread.h>
#endif

void *kon_v2_alloc(uint64_t bytes);
void *kon_v2_realloc(void *block, uint64_t bytes);
void kon_v2_free(void *block);

static void fill(uint8_t *p, size_t n, uint8_t seed) {
    for (size_t i = 0; i < n; i++) p[i] = (uint8_t)(seed + i * 31);
}

static int intact(const uint8_t *p, size_t n, uint8_t seed) {
    for (size_t i = 0; i < n; i++) if (p[i] != (uint8_t)(seed + i * 31)) return 0;
    return 1;
}

static uint64_t state = 88172645463325252ULL;
static uint64_t next(void) {
    state ^= state << 13;
    state ^= state >> 7;
    state ^= state << 17;
    return state;
}

static int sizes(void) {
    static const size_t list[] = {0, 1, 15, 16, 17, 31, 32, 33, 1023, 1024, 1025, 4096, 70000, 2000000};
    for (size_t i = 0; i < sizeof list / sizeof list[0]; i++) {
        uint8_t *p = kon_v2_alloc(list[i]);
        if (!p) return 1;
        if ((uintptr_t)p % 16 != 0) return 2;
        fill(p, list[i], (uint8_t)i);
        if (!intact(p, list[i], (uint8_t)i)) return 3;
        kon_v2_free(p);
    }
    kon_v2_free(NULL);
    if (kon_v2_alloc(UINT64_MAX) != NULL) return 4;
    return 0;
}

static int growth(void) {
    /* Doubling across the small and large ranges, and shrinking, must keep what fits. */
    size_t size = 8;
    uint8_t *p = kon_v2_realloc(NULL, size);
    if (!p) return 10;
    fill(p, size, 9);
    while (size < 4000000) {
        size_t bigger = size * 2;
        p = kon_v2_realloc(p, bigger);
        if (!p) return 11;
        if ((uintptr_t)p % 16 != 0) return 12;
        if (!intact(p, size, 9)) return 13;
        fill(p, bigger, 9);
        size = bigger;
    }
    p = kon_v2_realloc(p, 100);
    if (!p || !intact(p, 100, 9)) return 14;
    p = kon_v2_realloc(p, 40);
    if (!p || !intact(p, 40, 9)) return 15;
    kon_v2_free(p);
    if (kon_v2_realloc(p = kon_v2_alloc(8), UINT64_MAX) != NULL) return 16;
    kon_v2_free(p);
    return 0;
}

/* Random use with every live block's contents checked, so an overlap or a double hand-out shows up. */
#define LIVE 4000
static int churn(void) {
    static uint8_t *blocks[LIVE];
    static size_t lengths[LIVE];
    static uint8_t seeds[LIVE];
    memset(blocks, 0, sizeof blocks);
    for (int step = 0; step < 2000000; step++) {
        size_t at = (size_t)(next() % LIVE);
        if (blocks[at]) {
            if (!intact(blocks[at], lengths[at], seeds[at])) return 20;
            if (next() % 4 == 0) {
                size_t size = (size_t)(next() % 3000);
                uint8_t *moved = kon_v2_realloc(blocks[at], size);
                if (!moved) return 21;
                size_t kept = size < lengths[at] ? size : lengths[at];
                if (!intact(moved, kept, seeds[at])) return 22;
                fill(moved, size, seeds[at]);
                blocks[at] = moved;
                lengths[at] = size;
            } else {
                kon_v2_free(blocks[at]);
                blocks[at] = NULL;
            }
        } else {
            size_t size = (size_t)(next() % 3000);
            blocks[at] = kon_v2_alloc(size);
            if (!blocks[at]) return 23;
            lengths[at] = size;
            seeds[at] = (uint8_t)next();
            fill(blocks[at], size, seeds[at]);
        }
    }
    for (size_t i = 0; i < LIVE; i++) {
        if (blocks[i] && !intact(blocks[i], lengths[i], seeds[i])) return 24;
        kon_v2_free(blocks[i]);
    }
    return 0;
}

/* One thread allocates, the other frees. The new blocks cross back after the receiver exits. */
#define PASS 20000
static void *passed[PASS];
static volatile int thread_result;

static void receiver_work(void) {
    for (int i = 0; i < PASS; i++) {
        if (!intact(passed[i], 40, (uint8_t)i)) { thread_result = 30; return; }
        kon_v2_free(passed[i]);
    }
    for (int i = 0; i < PASS; i++) {
        uint8_t *p = kon_v2_alloc(40);
        if (!p) { thread_result = 31; return; }
        fill(p, 40, 7);
        passed[i] = p;
    }
    for (int i = 0; i < PASS; i++) {
        if (!intact(passed[i], 40, 7)) { thread_result = 32; return; }
    }
}

#ifdef _WIN32
static DWORD WINAPI receiver(LPVOID unused) { (void)unused; receiver_work(); return 0; }
#else
static void *receiver(void *unused) { (void)unused; receiver_work(); return NULL; }
#endif

static int threads(void) {
    for (int i = 0; i < PASS; i++) {
        uint8_t *p = kon_v2_alloc(40);
        if (!p) return 33;
        fill(p, 40, (uint8_t)i);
        passed[i] = p;
    }
#ifdef _WIN32
    HANDLE thread = CreateThread(NULL, 0, receiver, NULL, 0, NULL);
    if (!thread) return 34;
    WaitForSingleObject(thread, INFINITE);
    CloseHandle(thread);
#else
    pthread_t thread;
    if (pthread_create(&thread, NULL, receiver, NULL) != 0) return 34;
    pthread_join(thread, NULL);
#endif
    if (thread_result) return thread_result;
    /* Blocks made on the other thread can be freed here too. */
    for (int i = 0; i < PASS; i++) kon_v2_free(passed[i]);
    return 0;
}

#ifdef KON_V2_ALLOC_STATS
#include <stdatomic.h>
#ifndef _WIN32
#include <sched.h>
#endif

void kon_test_allocator_stats(uint64_t *retained, uint64_t *live);

enum { BURST = 131072, MIB = 1024 * 1024 };
static uint8_t *burst[BURST];
static atomic_int burst_phase;
static int burst_result;

static size_t burst_size(size_t index) { return index % 4 < 2 ? 16 : 80; }

static void yield_thread(void) {
#ifdef _WIN32
    SwitchToThread();
#else
    sched_yield();
#endif
}

static void burst_work(void) {
    for (size_t i = 0; i < BURST; i++) {
        size_t bytes = burst_size(i);
        burst[i] = kon_v2_alloc(bytes);
        if (!burst[i]) {
            while (i) kon_v2_free(burst[--i]);
            burst_result = 40;
            atomic_store(&burst_phase, -1);
            return;
        }
        fill(burst[i], bytes, (uint8_t)i);
    }
    uint64_t retained, live;
    kon_test_allocator_stats(&retained, &live);
    if (live != BURST / 2 * (32 + 96) || retained < live) burst_result = 41;
    atomic_store(&burst_phase, 1);

    /* Release odd blocks locally while the receiving thread releases even
       blocks from the same active and retired chunks. Leave two for late free. */
    for (size_t i = 1; i < BURST - 1; i += 2) kon_v2_free(burst[i]);
    while (atomic_load(&burst_phase) != 2) yield_thread();
    kon_test_allocator_stats(&retained, &live);
    if (live != 32 + 96 || retained > 4 * MIB) burst_result = 42;
}

#ifdef _WIN32
static DWORD WINAPI burst_worker(LPVOID unused) { (void)unused; burst_work(); return 0; }
#else
static void *burst_worker(void *unused) { (void)unused; burst_work(); return NULL; }
#endif

static int reclamation(void) {
#ifdef _WIN32
    HANDLE thread = CreateThread(NULL, 0, burst_worker, NULL, 0, NULL);
    if (!thread) return 43;
#else
    pthread_t thread;
    if (pthread_create(&thread, NULL, burst_worker, NULL) != 0) return 43;
#endif
    int phase;
    while ((phase = atomic_load(&burst_phase)) == 0) yield_thread();
    int result = 0;
    if (phase == 1) {
        for (size_t i = 2; i < BURST; i += 2) {
            if (!intact(burst[i], burst_size(i), (uint8_t)i)) result = 44;
            kon_v2_free(burst[i]);
        }
        atomic_store(&burst_phase, 2);
    }
#ifdef _WIN32
    if (WaitForSingleObject(thread, INFINITE) != WAIT_OBJECT_0) return 45;
    CloseHandle(thread);
#else
    if (pthread_join(thread, NULL) != 0) return 45;
#endif
    if (burst_result) return burst_result;
    uint64_t retained, live;
    kon_test_allocator_stats(&retained, &live);
    if (retained != 2 * MIB || live != 32 + 96) return 46;
    if (!intact(burst[0], 16, 0) || !intact(burst[BURST - 1], 80, (uint8_t)(BURST - 1))) return 47;
    if (kon_v2_realloc(burst[0], UINT64_MAX) != NULL || !intact(burst[0], 16, 0)) return 48;
    uint8_t *moved = kon_v2_realloc(burst[0], 4096);
    if (!moved || !intact(moved, 16, 0)) return 49;
    kon_v2_free(moved);
    kon_v2_free(burst[BURST - 1]);
    kon_test_allocator_stats(&retained, &live);
    if (retained || live) return 50;
    return result;
}
#endif

/* Blocks of 1 MiB and more: growth keeps contents and the address while the reservation lasts, a freed
   block is handed out again for a request it fits, and one with more than twice the room is not. */
#define BIG_BYTES ((size_t)1 << 20)
static int big_blocks(void) {
    uint8_t *small = kon_v2_alloc(4000);
    if (!small) return 60;
    fill(small, 4000, 3);
    uint8_t *grown = kon_v2_realloc(small, BIG_BYTES + 10);
    if (!grown || !intact(grown, 4000, 3)) return 61;
    fill(grown, BIG_BYTES + 10, 4);
    uint8_t *same = kon_v2_realloc(grown, BIG_BYTES + BIG_BYTES / 5);
    if (same != grown || !intact(same, BIG_BYTES + 10, 4)) return 62;
    uint8_t *moved = kon_v2_realloc(same, 3 * BIG_BYTES);
    if (moved != same || !intact(moved, BIG_BYTES + 10, 4)) return 63;
    /* Doubling up to 64 MiB commits pages behind the block instead of copying it. */
    uint8_t *growing = kon_v2_alloc(2 * BIG_BYTES);
    if (!growing) return 69;
    fill(growing, 2 * BIG_BYTES, 8);
    for (size_t size = 4 * BIG_BYTES; size <= 64 * BIG_BYTES; size *= 2) {
        uint8_t *doubled = kon_v2_realloc(growing, size);
        if (doubled != growing || !intact(doubled, 2 * BIG_BYTES, 8)) return 70;
        doubled[size - 1] = 1;
    }
    kon_v2_free(growing);
    kon_v2_free(moved);
    uint8_t *again = kon_v2_alloc(3 * BIG_BYTES - 100);
    if (again != moved) return 64;
    fill(again, 3 * BIG_BYTES - 100, 5);
    kon_v2_free(again);
    /* A 3 MiB block is more than twice what 1 MiB needs. */
    uint8_t *other = kon_v2_alloc(BIG_BYTES);
    if (!other || other == again) return 65;
    fill(other, BIG_BYTES, 6);
    uint8_t *both = kon_v2_alloc(2 * BIG_BYTES);
    if (!both || both == other) return 66;
    fill(both, 2 * BIG_BYTES, 7);
    if (!intact(other, BIG_BYTES, 6)) return 67;
    kon_v2_free(both);
    kon_v2_free(other);
    if (kon_v2_realloc(kon_v2_alloc(BIG_BYTES), UINT64_MAX) != NULL) return 68;
    return 0;
}

int main(void) {
    int result = 0;
#ifdef KON_V2_ALLOC_STATS
    result = reclamation();
#endif
    if (!result) result = sizes();
    if (!result) result = growth();
    if (!result) result = churn();
    if (!result) result = threads();
    if (!result) result = big_blocks();
    printf("%s %d\n", result ? "failed" : "passed", result);
    return result;
}
