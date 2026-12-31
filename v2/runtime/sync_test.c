#ifndef _WIN32
#define _POSIX_C_SOURCE 200809L
#endif
#include <assert.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdatomic.h>

void *kon_v2_alloc(uint64_t bytes);
void kon_v2_free(void *pointer);
static _Atomic uint64_t allocations, live_blocks;
static int fail_allocation;
static void *tracked_alloc(uint64_t bytes) {
    if (fail_allocation) { fail_allocation = 0; return NULL; }
    void *value = kon_v2_alloc(bytes);
    if (value) { atomic_fetch_add(&allocations, 1); atomic_fetch_add(&live_blocks, 1); }
    return value;
}
static void tracked_free(void *value) {
    if (value) atomic_fetch_sub(&live_blocks, 1);
    kon_v2_free(value);
}
#define kon_v2_alloc tracked_alloc
#define kon_v2_free tracked_free
#include "sync.c"
#undef kon_v2_alloc
#undef kon_v2_free

typedef struct KonThread KonThread;
KonThread *kon_v2_thread_start(void (*entry)(void *), void *context);
int kon_v2_thread_join(KonThread *thread);

enum { WORKERS = 6, ITERATIONS = 10000 };
typedef struct Work {
    KonMutex *mutex;
    KonRwLock *rwlock;
    KonAtomic64 *atomic;
    uint64_t mutex_count, left, right;
} Work;

static void worker(void *context) {
    Work *work = context;
    for (size_t i = 0; i < ITERATIONS; i++) {
        assert(kon_v2_mutex_lock(work->mutex) == 1);
        work->mutex_count++;
        assert(kon_v2_mutex_unlock(work->mutex) == 1);
        assert(kon_v2_rwlock_write(work->rwlock) == 1);
        work->left++;
        work->right++;
        assert(kon_v2_rwlock_write_unlock(work->rwlock) == 1);
        assert(kon_v2_rwlock_read(work->rwlock) == 1);
        assert(work->left == work->right);
        assert(kon_v2_rwlock_read_unlock(work->rwlock) == 1);
        uint64_t previous;
        assert(kon_v2_atomic64_fetch_add(work->atomic, 1, KON_RELAXED, &previous) == 1);
        assert(previous < WORKERS * ITERATIONS);
    }
}

static int valid_order(int order) { return order >= KON_RELAXED && order <= KON_SEQ_CST; }
static int valid_cas(int success, int failure) {
    /* Explicit C11 ordering matrix, independent of the runtime decoder. */
    static const unsigned char allowed[4][4] = {
        {1, 0, 0, 0}, {1, 1, 0, 0}, {1, 0, 0, 0}, {1, 1, 0, 1}
    };
    return valid_order(success) && valid_order(failure) && allowed[success][failure];
}

static void atomic_cases(KonAtomic64 *value) {
    uint64_t output, actual;
    for (int order = -1; order <= 4; order++) {
        assert(kon_v2_atomic64_store(value, 9, KON_SEQ_CST) == 1);
        output = 123;
        int load_ok = valid_order(order) && order != KON_RELEASE;
        assert(kon_v2_atomic64_load(value, order, &output) == (load_ok ? 1 : -1));
        assert(output == (load_ok ? 9 : 123));
        int store_ok = valid_order(order) && order != KON_ACQUIRE;
        assert(kon_v2_atomic64_store(value, 17, order) == (store_ok ? 1 : -1));
        assert(kon_v2_atomic64_load(value, KON_SEQ_CST, &actual) == 1);
        assert(actual == (store_ok ? 17 : 9));
        output = 123;
        assert(kon_v2_atomic64_exchange(value, 23, order, &output) == (valid_order(order) ? 1 : -1));
        assert(output == (valid_order(order) ? actual : 123));
        assert(kon_v2_atomic64_load(value, KON_SEQ_CST, &actual) == 1);
        assert(actual == (valid_order(order) ? 23 : 9));
        output = 123;
        assert(kon_v2_atomic64_fetch_add(value, 3, order, &output) == (valid_order(order) ? 1 : -1));
        assert(output == (valid_order(order) ? 23 : 123));
        assert(kon_v2_atomic64_load(value, KON_SEQ_CST, &actual) == 1);
        assert(actual == (valid_order(order) ? 26 : 9));
    }
    for (int success = -1; success <= 4; success++) {
        for (int failure = -1; failure <= 4; failure++) {
            assert(kon_v2_atomic64_store(value, 9, KON_SEQ_CST) == 1);
            uint64_t expected = 9;
            int allowed = valid_cas(success, failure);
            assert(kon_v2_atomic64_compare_exchange(value, &expected, 17, success, failure) == (allowed ? 1 : -1));
            assert(expected == 9);
            assert(kon_v2_atomic64_load(value, KON_SEQ_CST, &actual) == 1);
            assert(actual == (allowed ? 17 : 9));
            if (allowed) {
                assert(kon_v2_atomic64_compare_exchange(value, &expected, 23, success, failure) == 0);
                assert(expected == 17);
                assert(kon_v2_atomic64_load(value, KON_SEQ_CST, &actual) == 1 && actual == 17);
            }
        }
    }
    assert(kon_v2_atomic64_store(value, UINT64_MAX, KON_RELEASE) == 1);
    assert(kon_v2_atomic64_fetch_add(value, 2, KON_RELAXED, &output) == 1 && output == UINT64_MAX);
    assert(kon_v2_atomic64_load(value, KON_ACQUIRE, &actual) == 1 && actual == 1);
    output = 123;
    assert(kon_v2_atomic64_load(NULL, KON_RELAXED, &output) == -1 && output == 123);
    assert(kon_v2_atomic64_load(value, KON_RELAXED, NULL) == -1);
    assert(kon_v2_atomic64_store(NULL, 7, KON_RELAXED) == -1);
    assert(kon_v2_atomic64_exchange(value, 7, KON_RELAXED, NULL) == -1);
    assert(kon_v2_atomic64_fetch_add(value, 7, KON_RELAXED, NULL) == -1);
    assert(kon_v2_atomic64_compare_exchange(value, NULL, 7, KON_RELAXED, KON_RELAXED) == -1);
    assert(kon_v2_atomic64_compare_exchange(NULL, &output, 7, KON_RELAXED, KON_RELAXED) == -1 && output == 123);
    assert(kon_v2_atomic64_load(value, KON_SEQ_CST, &actual) == 1 && actual == 1);
}

typedef struct Publication { KonAtomic64 *ready; uint64_t payload; } Publication;
static void reader(void *context) {
    Publication *message = context;
    uint64_t ready = 0;
    while (!ready) assert(kon_v2_atomic64_load(message->ready, KON_ACQUIRE, &ready) == 1);
    assert(message->payload == UINT64_C(0x123456789abcdef0));
}

/* Threads that sleep until a value changes: three wait for the start, and are then woken one by one, each for one step. */
typedef struct Sleepy { KonAtomic64 *start, *step; _Atomic uint64_t awake; } Sleepy;
static void sleeper(void *context) {
    Sleepy *shared = context;
    kon_v2_atomic64_wait(shared->start, 0);
    kon_v2_atomic64_wait(shared->step, 0);
    atomic_fetch_add(&shared->awake, 1);
}
static void sleep_cases(void) {
    Sleepy shared = { .start = kon_v2_atomic64_new(0), .step = kon_v2_atomic64_new(0) };
    kon_v2_atomic64_wait(shared.start, 5); /* another value: returns at once */
    kon_v2_atomic64_wake(shared.start, 4); /* nobody sleeps */
    KonThread *threads[3];
    for (size_t i = 0; i < 3; i++) { threads[i] = kon_v2_thread_start(sleeper, &shared); assert(threads[i]); }
    assert(kon_v2_atomic64_store(shared.start, 1, KON_SEQ_CST) == 1);
    kon_v2_atomic64_wake(shared.start, UINT64_MAX);
    /* A wake without a change wakes nobody for good. */
    for (int i = 0; i < 1000; i++) kon_v2_atomic64_wake(shared.step, 3);
    assert(atomic_load(&shared.awake) == 0);
    assert(kon_v2_atomic64_store(shared.step, 1, KON_SEQ_CST) == 1);
    for (int i = 0; i < 3; i++) kon_v2_atomic64_wake(shared.step, 1);
    for (size_t i = 0; i < 3; i++) assert(kon_v2_thread_join(threads[i]));
    assert(atomic_load(&shared.awake) == 3);
    kon_v2_atomic64_delete(shared.start); kon_v2_atomic64_delete(shared.step);
}

static void busy_probe(void *context) {
    Work *work = context;
    assert(kon_v2_mutex_try_lock(work->mutex) == 0);
    assert(kon_v2_rwlock_try_write(work->rwlock) == 0);
    assert(kon_v2_rwlock_try_read(work->rwlock) == 1);
    assert(kon_v2_rwlock_read_unlock(work->rwlock) == 1);
}

int main(void) {
    fail_allocation = 1; assert(kon_v2_mutex_new() == NULL);
    fail_allocation = 1; assert(kon_v2_rwlock_new() == NULL);
    fail_allocation = 1; assert(kon_v2_atomic64_new(3) == NULL);
    assert(atomic_load(&live_blocks) == 0);
    assert(kon_v2_mutex_lock(NULL) == -1 && kon_v2_mutex_try_lock(NULL) == -1);
    assert(kon_v2_mutex_unlock(NULL) == -1);
    assert(kon_v2_rwlock_read(NULL) == -1 && kon_v2_rwlock_write(NULL) == -1);
    assert(kon_v2_rwlock_try_read(NULL) == -1 && kon_v2_rwlock_try_write(NULL) == -1);
    assert(kon_v2_rwlock_read_unlock(NULL) == -1 && kon_v2_rwlock_write_unlock(NULL) == -1);
    kon_v2_mutex_delete(NULL); kon_v2_rwlock_delete(NULL); kon_v2_atomic64_delete(NULL);

    Work work = { .mutex = kon_v2_mutex_new(), .rwlock = kon_v2_rwlock_new(), .atomic = kon_v2_atomic64_new(0) };
    assert(work.mutex && work.rwlock && work.atomic);
    assert(kon_v2_mutex_lock(work.mutex) == 1 && kon_v2_rwlock_read(work.rwlock) == 1);
    KonThread *probe = kon_v2_thread_start(busy_probe, &work);
    assert(probe && kon_v2_thread_join(probe));
    assert(kon_v2_mutex_unlock(work.mutex) == 1 && kon_v2_rwlock_read_unlock(work.rwlock) == 1);
    assert(kon_v2_mutex_try_lock(work.mutex) == 1 && kon_v2_mutex_unlock(work.mutex) == 1);
    assert(kon_v2_rwlock_try_write(work.rwlock) == 1);
    assert(kon_v2_rwlock_try_read(work.rwlock) == 0);
    assert(kon_v2_rwlock_write_unlock(work.rwlock) == 1);

    uint64_t setup_allocations = atomic_load(&allocations);
    KonThread *threads[WORKERS];
    for (size_t i = 0; i < WORKERS; i++) {
        threads[i] = kon_v2_thread_start(worker, &work);
        assert(threads[i]);
    }
    for (size_t i = 0; i < WORKERS; i++) assert(kon_v2_thread_join(threads[i]));
    uint64_t total;
    assert(kon_v2_atomic64_load(work.atomic, KON_SEQ_CST, &total) == 1);
    assert(total == WORKERS * ITERATIONS && work.mutex_count == total && work.left == total && work.right == total);
    atomic_cases(work.atomic);
    assert(atomic_load(&allocations) == setup_allocations);
    sleep_cases();

    assert(kon_v2_atomic64_store(work.atomic, 0, KON_RELAXED) == 1);
    Publication message = { .ready = work.atomic };
    KonThread *subscriber = kon_v2_thread_start(reader, &message);
    assert(subscriber);
    message.payload = UINT64_C(0x123456789abcdef0);
    assert(kon_v2_atomic64_store(work.atomic, 1, KON_RELEASE) == 1);
    assert(kon_v2_thread_join(subscriber));

    kon_v2_atomic64_delete(work.atomic);
    kon_v2_rwlock_delete(work.rwlock);
    kon_v2_mutex_delete(work.mutex);
    assert(atomic_load(&live_blocks) == 0);
    puts("I3 sync runtime: 60000 mutex/RwLock/atomic updates; acquire/release publication; ordering validation; OOM; zero retained handles");
    return 0;
}
