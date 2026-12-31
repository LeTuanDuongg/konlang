#ifndef KON_V2_SYNC_H
#define KON_V2_SYNC_H

#include <stdint.h>

/* Opaque storage: callers must never copy an initialized OS lock or access
   atomic storage through non-atomic loads. Destruction requires no live users. */
typedef struct KonMutex KonMutex;
typedef struct KonRwLock KonRwLock;
typedef struct KonAtomic64 KonAtomic64;

enum KonMemoryOrder {
    KON_RELAXED = 0,
    KON_ACQUIRE = 1,
    KON_RELEASE = 2,
    KON_SEQ_CST = 3
};

KonMutex *kon_v2_mutex_new(void);
/* Locks are non-recursive. Blocking acquire/unlock return 1 or -1 on error.
   A caller must hold the matching lock mode before unlocking. */
int kon_v2_mutex_lock(KonMutex *mutex);
/* Try operations return 1 on acquisition, 0 when busy, -1 on error. */
int kon_v2_mutex_try_lock(KonMutex *mutex);
int kon_v2_mutex_unlock(KonMutex *mutex);
void kon_v2_mutex_delete(KonMutex *mutex);

KonRwLock *kon_v2_rwlock_new(void);
int kon_v2_rwlock_read(KonRwLock *lock);
int kon_v2_rwlock_write(KonRwLock *lock);
int kon_v2_rwlock_try_read(KonRwLock *lock);
int kon_v2_rwlock_try_write(KonRwLock *lock);
int kon_v2_rwlock_read_unlock(KonRwLock *lock);
int kon_v2_rwlock_write_unlock(KonRwLock *lock);
void kon_v2_rwlock_delete(KonRwLock *lock);

KonAtomic64 *kon_v2_atomic64_new(uint64_t value);
void kon_v2_atomic64_delete(KonAtomic64 *value);
/* These return 1 on success or -1 for invalid pointers/orderings. Validation
   happens before touching storage, so rejected operations leave outputs alone.
   Loads allow Relaxed/Acquire/SeqCst; stores Relaxed/Release/SeqCst. */
int kon_v2_atomic64_load(const KonAtomic64 *value, int order, uint64_t *output);
int kon_v2_atomic64_store(KonAtomic64 *value, uint64_t input, int order);
int kon_v2_atomic64_exchange(KonAtomic64 *value, uint64_t input, int order, uint64_t *previous);
int kon_v2_atomic64_fetch_add(KonAtomic64 *value, uint64_t input, int order, uint64_t *previous);
/* Strong CAS: 1 exchanged, 0 mismatch (updates expected), -1 invalid.
   Failure cannot be Release or stronger than the success ordering. */
int kon_v2_atomic64_compare_exchange(KonAtomic64 *value, uint64_t *expected,
                                   uint64_t desired, int success, int failure);

/* Sleeps while the value is `expected`. A thread that changes it calls wake afterwards, for up to `count` of the
   threads that sleep there, the longest asleep first. Neither fails, and neither allocates. */
void kon_v2_atomic64_wait(const KonAtomic64 *value, uint64_t expected);
void kon_v2_atomic64_wake(const KonAtomic64 *value, uint64_t count);

#endif
