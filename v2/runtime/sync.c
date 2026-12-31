#ifndef _WIN32
#ifndef _POSIX_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif
#endif

#include "sync.h"
#include <stddef.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
struct KonMutex { SRWLOCK native; _Atomic uintptr_t owner; };
struct KonRwLock { SRWLOCK native; _Atomic uintptr_t writer; };
#else
#include <errno.h>
#include <pthread.h>
struct KonMutex { pthread_mutex_t native; _Atomic uintptr_t owner; };
struct KonRwLock { pthread_rwlock_t native; _Atomic uintptr_t writer; };
#endif
struct KonAtomic64 { _Atomic uint64_t bits; };

void *kon_v2_alloc(uint64_t bytes);
void kon_v2_free(void *pointer);

/* A thread that waits for a lock it already holds waits forever. Instead of hanging silently, the program stops
   with the reason (attack finding L). The address of a thread-local byte names the calling thread; a thread also
   remembers the RwLocks it holds for reading, up to READ_HELD of them (more are not checked). */
static _Thread_local char this_thread;
#define SELF ((uintptr_t)&this_thread)
#define READ_HELD 16
static _Thread_local KonRwLock *read_held[READ_HELD];
static _Thread_local unsigned read_count;

static void same_thread(const char *what) {
    fputs("Kon runtime: ", stderr);
    fputs(what, stderr);
    fputs(": this thread already holds it, so it would wait forever\n", stderr);
    fflush(stderr);
    abort();
}

static int reading(KonRwLock *lock) {
    for (unsigned i = 0; i < read_count; i++) if (read_held[i] == lock) return 1;
    return 0;
}

static void read_begin(KonRwLock *lock) {
    if (read_count < READ_HELD) read_held[read_count++] = lock;
}

static void read_end(KonRwLock *lock) {
    for (unsigned i = read_count; i > 0; i--) {
        if (read_held[i - 1] == lock) {
            read_held[i - 1] = read_held[--read_count];
            return;
        }
    }
}

KonMutex *kon_v2_mutex_new(void) {
    KonMutex *mutex = kon_v2_alloc(sizeof *mutex);
    if (!mutex) return NULL;
    atomic_init(&mutex->owner, 0);
#ifdef _WIN32
    InitializeSRWLock(&mutex->native);
#else
    if (pthread_mutex_init(&mutex->native, NULL) != 0) {
        kon_v2_free(mutex);
        return NULL;
    }
#endif
    return mutex;
}

int kon_v2_mutex_lock(KonMutex *mutex) {
    if (!mutex) return -1;
    if (atomic_load_explicit(&mutex->owner, memory_order_relaxed) == SELF) same_thread("Mutex locked twice by the same thread");
#ifdef _WIN32
    AcquireSRWLockExclusive(&mutex->native);
#else
    if (pthread_mutex_lock(&mutex->native) != 0) return -1;
#endif
    atomic_store_explicit(&mutex->owner, SELF, memory_order_relaxed);
    return 1;
}

int kon_v2_mutex_try_lock(KonMutex *mutex) {
    if (!mutex) return -1;
#ifdef _WIN32
    if (!TryAcquireSRWLockExclusive(&mutex->native)) return 0;
#else
    int result = pthread_mutex_trylock(&mutex->native);
    if (result != 0) return result == EBUSY ? 0 : -1;
#endif
    atomic_store_explicit(&mutex->owner, SELF, memory_order_relaxed);
    return 1;
}

int kon_v2_mutex_unlock(KonMutex *mutex) {
    if (!mutex) return -1;
    atomic_store_explicit(&mutex->owner, 0, memory_order_relaxed);
#ifdef _WIN32
    ReleaseSRWLockExclusive(&mutex->native);
    return 1;
#else
    return pthread_mutex_unlock(&mutex->native) == 0 ? 1 : -1;
#endif
}

void kon_v2_mutex_delete(KonMutex *mutex) {
    if (!mutex) return;
#ifndef _WIN32
    pthread_mutex_destroy(&mutex->native);
#endif
    kon_v2_free(mutex);
}

KonRwLock *kon_v2_rwlock_new(void) {
    KonRwLock *lock = kon_v2_alloc(sizeof *lock);
    if (!lock) return NULL;
    atomic_init(&lock->writer, 0);
#ifdef _WIN32
    InitializeSRWLock(&lock->native);
#else
    if (pthread_rwlock_init(&lock->native, NULL) != 0) {
        kon_v2_free(lock);
        return NULL;
    }
#endif
    return lock;
}

int kon_v2_rwlock_read(KonRwLock *lock) {
    if (!lock) return -1;
    if (atomic_load_explicit(&lock->writer, memory_order_relaxed) == SELF) same_thread("RwLock read while the same thread holds its write guard");
#ifdef _WIN32
    AcquireSRWLockShared(&lock->native);
#else
    if (pthread_rwlock_rdlock(&lock->native) != 0) return -1;
#endif
    read_begin(lock);
    return 1;
}

int kon_v2_rwlock_write(KonRwLock *lock) {
    if (!lock) return -1;
    if (atomic_load_explicit(&lock->writer, memory_order_relaxed) == SELF) same_thread("RwLock write-locked twice by the same thread");
    if (reading(lock)) same_thread("RwLock write-locked while the same thread holds a read guard");
#ifdef _WIN32
    AcquireSRWLockExclusive(&lock->native);
#else
    if (pthread_rwlock_wrlock(&lock->native) != 0) return -1;
#endif
    atomic_store_explicit(&lock->writer, SELF, memory_order_relaxed);
    return 1;
}

int kon_v2_rwlock_try_read(KonRwLock *lock) {
    if (!lock) return -1;
#ifdef _WIN32
    if (!TryAcquireSRWLockShared(&lock->native)) return 0;
#else
    int result = pthread_rwlock_tryrdlock(&lock->native);
    if (result != 0) return result == EBUSY ? 0 : -1;
#endif
    read_begin(lock);
    return 1;
}

int kon_v2_rwlock_try_write(KonRwLock *lock) {
    if (!lock) return -1;
#ifdef _WIN32
    if (!TryAcquireSRWLockExclusive(&lock->native)) return 0;
#else
    int result = pthread_rwlock_trywrlock(&lock->native);
    if (result != 0) return result == EBUSY ? 0 : -1;
#endif
    atomic_store_explicit(&lock->writer, SELF, memory_order_relaxed);
    return 1;
}

int kon_v2_rwlock_read_unlock(KonRwLock *lock) {
    if (!lock) return -1;
    read_end(lock);
#ifdef _WIN32
    ReleaseSRWLockShared(&lock->native);
    return 1;
#else
    return pthread_rwlock_unlock(&lock->native) == 0 ? 1 : -1;
#endif
}

int kon_v2_rwlock_write_unlock(KonRwLock *lock) {
    if (!lock) return -1;
    atomic_store_explicit(&lock->writer, 0, memory_order_relaxed);
#ifdef _WIN32
    ReleaseSRWLockExclusive(&lock->native);
    return 1;
#else
    return pthread_rwlock_unlock(&lock->native) == 0 ? 1 : -1;
#endif
}

void kon_v2_rwlock_delete(KonRwLock *lock) {
    if (!lock) return;
#ifndef _WIN32
    pthread_rwlock_destroy(&lock->native);
#endif
    kon_v2_free(lock);
}

static int decode_order(int value, memory_order *order) {
    switch (value) {
    case KON_RELAXED: *order = memory_order_relaxed; return 1;
    case KON_ACQUIRE: *order = memory_order_acquire; return 1;
    case KON_RELEASE: *order = memory_order_release; return 1;
    case KON_SEQ_CST: *order = memory_order_seq_cst; return 1;
    default: return 0;
    }
}

KonAtomic64 *kon_v2_atomic64_new(uint64_t value) {
    KonAtomic64 *storage = kon_v2_alloc(sizeof *storage);
    if (storage) atomic_init(&storage->bits, value);
    return storage;
}

void kon_v2_atomic64_delete(KonAtomic64 *value) { kon_v2_free(value); }

int kon_v2_atomic64_load(const KonAtomic64 *value, int order, uint64_t *output) {
    memory_order decoded;
    if (!value || !output || order == KON_RELEASE || !decode_order(order, &decoded)) return -1;
    *output = atomic_load_explicit(&value->bits, decoded);
    return 1;
}

int kon_v2_atomic64_store(KonAtomic64 *value, uint64_t input, int order) {
    memory_order decoded;
    if (!value || order == KON_ACQUIRE || !decode_order(order, &decoded)) return -1;
    atomic_store_explicit(&value->bits, input, decoded);
    return 1;
}

int kon_v2_atomic64_exchange(KonAtomic64 *value, uint64_t input, int order, uint64_t *previous) {
    memory_order decoded;
    if (!value || !previous || !decode_order(order, &decoded)) return -1;
    *previous = atomic_exchange_explicit(&value->bits, input, decoded);
    return 1;
}

int kon_v2_atomic64_fetch_add(KonAtomic64 *value, uint64_t input, int order, uint64_t *previous) {
    memory_order decoded;
    if (!value || !previous || !decode_order(order, &decoded)) return -1;
    *previous = atomic_fetch_add_explicit(&value->bits, input, decoded);
    return 1;
}

int kon_v2_atomic64_compare_exchange(KonAtomic64 *value, uint64_t *expected,
                                   uint64_t desired, int success, int failure) {
    memory_order decoded_success, decoded_failure;
    if (!value || !expected || !decode_order(success, &decoded_success) ||
        !decode_order(failure, &decoded_failure) || failure == KON_RELEASE) return -1;
    if (failure != KON_RELAXED && failure != success &&
        !(success == KON_SEQ_CST && failure == KON_ACQUIRE)) return -1;
    return atomic_compare_exchange_strong_explicit(&value->bits, expected, desired,
                                                   decoded_success, decoded_failure) ? 1 : 0;
}

/* Sleeping until an atomic changes: AtomicU64's `waitWhile` and `wake` (I3_SYNC_ATOMICS.md). The value stays in the program.
   The runtime keeps, for the address, the threads that sleep there: 64 lists by the address, each with a lock. A
   sleeper is on its thread's stack, so nothing is allocated.
   No wake is lost: the wait looks at the value and joins the list under the list's lock, and the wake takes that lock
   after the value was changed. So it finds the sleeper in the list, or the sleeper found the new value. */
#ifdef _WIN32
typedef SRWLOCK ListLock;
typedef CONDITION_VARIABLE Bell;
#define LIST_LOCK SRWLOCK_INIT
#define list_enter(lock) AcquireSRWLockExclusive(lock)
#define list_leave(lock) ReleaseSRWLockExclusive(lock)
#define bell_init(bell) InitializeConditionVariable(bell)
#define bell_wait(bell, lock) ((void)SleepConditionVariableSRW(bell, lock, INFINITE, 0))
#define bell_ring(bell) WakeConditionVariable(bell)
#define bell_end(bell) ((void)0)
#else
typedef pthread_mutex_t ListLock;
typedef pthread_cond_t Bell;
#define LIST_LOCK PTHREAD_MUTEX_INITIALIZER
#define list_enter(lock) ((void)pthread_mutex_lock(lock))
#define list_leave(lock) ((void)pthread_mutex_unlock(lock))
#define bell_init(bell) ((void)pthread_cond_init(bell, NULL))
#define bell_wait(bell, lock) ((void)pthread_cond_wait(bell, lock))
#define bell_ring(bell) ((void)pthread_cond_signal(bell))
#define bell_end(bell) ((void)pthread_cond_destroy(bell))
#endif
typedef struct Sleeper { const void *address; struct Sleeper *next; Bell bell; int awake; } Sleeper;
typedef struct SleepList { ListLock lock; Sleeper *first; } SleepList;
#define EMPTY { LIST_LOCK, NULL }
#define FOUR EMPTY, EMPTY, EMPTY, EMPTY
#define SIXTEEN FOUR, FOUR, FOUR, FOUR
static SleepList sleepers[64] = { SIXTEEN, SIXTEEN, SIXTEEN, SIXTEEN };

static SleepList *list_of(const void *value) {
    uintptr_t address = (uintptr_t)value;
    return &sleepers[(address >> 3 ^ address >> 9) & 63];
}

void kon_v2_atomic64_wait(const KonAtomic64 *value, uint64_t expected) {
    SleepList *list = list_of(value);
    list_enter(&list->lock);
    while (atomic_load_explicit(&value->bits, memory_order_seq_cst) == expected) {
        Sleeper me = { .address = value, .next = NULL, .awake = 0 };
        bell_init(&me.bell);
        /* At the end of the list: who came first is woken first. */
        Sleeper **last = &list->first;
        while (*last) last = &(*last)->next;
        *last = &me;
        while (!me.awake) bell_wait(&me.bell, &list->lock);
        bell_end(&me.bell);
    }
    list_leave(&list->lock);
}

void kon_v2_atomic64_wake(const KonAtomic64 *value, uint64_t count) {
    SleepList *list = list_of(value);
    list_enter(&list->lock);
    Sleeper **link = &list->first;
    while (count > 0 && *link) {
        Sleeper *one = *link;
        if (one->address != value) { link = &one->next; continue; }
        *link = one->next;
        one->awake = 1;
        /* Under the lock: once it is free the sleeper may be gone. */
        bell_ring(&one->bell);
        count--;
    }
    list_leave(&list->lock);
}
