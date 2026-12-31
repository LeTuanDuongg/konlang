#ifndef KON_V2_MEMORY_H
#define KON_V2_MEMORY_H

#include <stdint.h>

typedef enum KonV2MemoryStatus {
    KON_V2_MEMORY_OK = 0,
    KON_V2_MEMORY_OUT_OF_MEMORY = 1,
    KON_V2_MEMORY_INVALID_ALIGNMENT = 2,
    KON_V2_MEMORY_LAYOUT_OVERFLOW = 3,
    KON_V2_MEMORY_INVALID_ARGUMENT = 4,
    KON_V2_MEMORY_INVALID_PROVENANCE = 5,
    KON_V2_MEMORY_LIVE_ALLOCATIONS = 6,
    KON_V2_MEMORY_UNSUPPORTED_LAYOUT = 7
} KonV2MemoryStatus;

/* Private source-language token, not a safe C ownership boundary. */
typedef struct KonV2RawBlock {
    uint8_t *data;
    uint64_t size;
    uint64_t alignment;
} KonV2RawBlock;

typedef struct KonV2Arena KonV2Arena;
typedef struct KonV2Pool KonV2Pool;
typedef struct KonV2SharedAllocator KonV2SharedAllocator;

/* Private 64-bit AllocList<T,Arena> storage; generated code drops T before release.
   The allocator remains a distinct affine owner, including after reserve fails. */
typedef struct KonV2ArenaList {
    uint8_t *data;
    uint64_t length;
    uint64_t capacity;
    KonV2Arena *allocator;
} KonV2ArenaList;
KonV2MemoryStatus kon_v2_arena_list_reserve(KonV2ArenaList *list, uint64_t additional,
                                         uint64_t element_size, uint64_t alignment);
KonV2MemoryStatus kon_v2_arena_list_release(KonV2ArenaList *list, uint64_t element_size,
                                         uint64_t alignment);

/* Same collection layout, with a statically selected Pool owner. */
typedef struct KonV2PoolList {
    uint8_t *data;
    uint64_t length;
    uint64_t capacity;
    KonV2Pool *allocator;
} KonV2PoolList;
KonV2MemoryStatus kon_v2_pool_list_reserve(KonV2PoolList *list, uint64_t additional,
                                        uint64_t element_size, uint64_t alignment);
KonV2MemoryStatus kon_v2_pool_list_release(KonV2PoolList *list, uint64_t element_size,
                                        uint64_t alignment);

/* Output storage must be valid and non-owning; failures leave it untouched.
   A successful release consumes and zeros the token. C callers must not copy
   tokens, race a token's lifetime, or access payload after release. */
KonV2MemoryStatus kon_v2_heap_allocate(uint64_t size, uint64_t alignment,
                                     KonV2RawBlock *output);
KonV2MemoryStatus kon_v2_heap_deallocate(KonV2RawBlock *block);
/* Exclusive resize replaces one token, preserving min(old_size, size) bytes.
   Failure leaves token and bytes unchanged; success invalidates old pointers. */
KonV2MemoryStatus kon_v2_heap_resize(KonV2RawBlock *block, uint64_t size,
                                   uint64_t alignment);

/* Arena handles are affine. Only the caller with exclusive access may use one.
   Capacity includes block metadata and padding. No heap work occurs per block.
   Destroy/reset fail without changing the arena while any allocation is live. */
KonV2MemoryStatus kon_v2_arena_create(uint64_t capacity, KonV2Arena **output);
/* Internal cache-aligned arena used by packed component storage. */
KonV2MemoryStatus kon_v2_arena_create_cache_aligned(uint64_t capacity, KonV2Arena **output);
KonV2MemoryStatus kon_v2_arena_allocate(KonV2Arena *arena, uint64_t size,
                                      uint64_t alignment, KonV2RawBlock *output);
KonV2MemoryStatus kon_v2_arena_deallocate(KonV2Arena *arena, KonV2RawBlock *block);
KonV2MemoryStatus kon_v2_arena_reset(KonV2Arena *arena);
KonV2MemoryStatus kon_v2_arena_destroy(KonV2Arena **arena);

/* Fixed-size bounded pool. Slots are reused after deallocation. Requests above
   block_size/block_alignment return UNSUPPORTED_LAYOUT, not silent fallback. */
KonV2MemoryStatus kon_v2_pool_create(uint64_t block_size, uint64_t block_alignment,
                                   uint64_t block_count, KonV2Pool **output);
KonV2MemoryStatus kon_v2_pool_allocate(KonV2Pool *pool, uint64_t size,
                                     uint64_t alignment, KonV2RawBlock *output);
KonV2MemoryStatus kon_v2_pool_deallocate(KonV2Pool *pool, KonV2RawBlock *block);
KonV2MemoryStatus kon_v2_pool_destroy(KonV2Pool **pool);

/* Shared state owns aligned storage for one statically known A. Native code
   manages storage/refcounts/serialization only; monomorphized Kon wrappers
   initialize A and call/drop that exact A directly, with no erased vtable.
   payload() is only for initialization before publishing the first handle.
   Every successful begin_allocation/deallocation must reach its matching end.
   begin_release consumes one reference: a NULL final_payload means another
   reference owns the state; otherwise its lock stays held for the caller to
   drop A exactly once and call finish_release. These are private unsafe ABI
   protocols; source users only see checked affine SharedAllocator<A> methods. */
KonV2MemoryStatus kon_v2_shared_allocator_create(uint64_t payload_size,
                                               uint64_t payload_alignment,
                                               KonV2SharedAllocator **output);
void *kon_v2_shared_allocator_payload(KonV2SharedAllocator *allocator);
KonV2MemoryStatus kon_v2_shared_allocator_clone(KonV2SharedAllocator *allocator,
                                              KonV2SharedAllocator **output);
KonV2MemoryStatus kon_v2_shared_allocator_begin_allocation(KonV2SharedAllocator *allocator,
                                                          uint64_t size, uint64_t alignment,
                                                          void **payload);
void kon_v2_shared_allocator_end_allocation(KonV2SharedAllocator *allocator, int success);
KonV2MemoryStatus kon_v2_shared_allocator_begin_deallocation(KonV2SharedAllocator *allocator,
                                                            void **payload);
void kon_v2_shared_allocator_end_deallocation(KonV2SharedAllocator *allocator, int success);
KonV2MemoryStatus kon_v2_shared_allocator_begin_release(KonV2SharedAllocator *allocator,
                                                       void **final_payload);
KonV2MemoryStatus kon_v2_shared_allocator_finish_release(KonV2SharedAllocator **allocator);

/* Concrete adapters are selected at compile time; no erased allocator callbacks. */
typedef struct KonV2SharedList {
    uint8_t *data;
    uint64_t length;
    uint64_t capacity;
    KonV2SharedAllocator *allocator;
} KonV2SharedList;
#define KON_DECLARE_SHARED_REGION(name, type) \
KonV2MemoryStatus kon_v2_shared_##name##_create(type *, KonV2SharedAllocator **); \
KonV2MemoryStatus kon_v2_shared_##name##_destroy(KonV2SharedAllocator **); \
KonV2MemoryStatus kon_v2_shared_##name##_list_reserve(KonV2SharedList *, uint64_t, uint64_t, uint64_t); \
KonV2MemoryStatus kon_v2_shared_##name##_list_release(KonV2SharedList *, uint64_t, uint64_t);
KON_DECLARE_SHARED_REGION(arena, KonV2Arena)
KON_DECLARE_SHARED_REGION(pool, KonV2Pool)
#undef KON_DECLARE_SHARED_REGION

#endif
