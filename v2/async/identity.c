#include <stdatomic.h>
#include <stdint.h>

/* A delayed ticket must not match a slot in a different queue. */
uint64_t kon_async_queue_identity(void) {
    static atomic_uint_least64_t last;
    uint_least64_t found = atomic_load_explicit(&last, memory_order_relaxed);
    while (found < UINT64_MAX) {
        uint_least64_t next = found + 1;
        if (atomic_compare_exchange_weak_explicit(&last, &found, next,
                                                 memory_order_relaxed,
                                                 memory_order_relaxed))
            return (uint64_t)next;
    }
    return 0;
}
