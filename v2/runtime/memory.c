#include "memory.h"

#include <stddef.h>
#include <stdint.h>
/* The non-threaded WebAssembly targets have no concurrent callers. */
#if !defined(__wasm__) || defined(__wasm_atomics__)
#define KON_V2_MEMORY_LOCKS 1
#include <stdatomic.h>
#endif
#include <stdlib.h>
#include <string.h>

typedef struct Allocation {
    struct Allocation *next;
    KonV2RawBlock block;
} Allocation;

struct KonV2Arena {
    Allocation *live;
    size_t capacity;
    size_t cursor;
    /* Preserve the existing arena header size and metadata alignment. */
    union {
        max_align_t storage;
        size_t minimum;
    } alignment;
};

_Static_assert(sizeof(((KonV2Arena *)0)->alignment) == sizeof(max_align_t),
               "arena alignment policy must fit the existing header");

struct KonV2Pool {
    Allocation *live;
    Allocation *available;
    uint64_t block_size;
    uint64_t block_alignment;
    max_align_t alignment;
};

struct KonV2SharedAllocator {
    void *payload;
    size_t references;
    size_t live_allocations;
    int finalizing;
#ifdef KON_V2_MEMORY_LOCKS
    atomic_bool locked;
#endif
};

static Allocation *heap_live;
#ifdef KON_V2_MEMORY_LOCKS
static atomic_flag heap_lock = ATOMIC_FLAG_INIT;
#endif

KonV2MemoryStatus kon_v2_arena_list_release(KonV2ArenaList *list, uint64_t element_size,
                                         uint64_t alignment) {
    if (list == NULL || list->allocator == NULL || list->length > list->capacity) {
        return KON_V2_MEMORY_INVALID_ARGUMENT;
    }
    if (element_size != 0 && list->capacity > UINT64_MAX / element_size) {
        return KON_V2_MEMORY_LAYOUT_OVERFLOW;
    }
    if (list->data != NULL) {
        KonV2RawBlock old = {list->data, list->capacity * element_size, alignment};
        KonV2MemoryStatus status = kon_v2_arena_deallocate(list->allocator, &old);
        if (status != KON_V2_MEMORY_OK) return status;
    } else if (list->capacity != 0) {
        return KON_V2_MEMORY_INVALID_ARGUMENT;
    }
    list->data = NULL;
    list->length = 0;
    list->capacity = 0;
    return KON_V2_MEMORY_OK;
}

KonV2MemoryStatus kon_v2_arena_list_reserve(KonV2ArenaList *list, uint64_t additional,
                                         uint64_t element_size, uint64_t alignment) {
    if (list == NULL || list->allocator == NULL || list->length > list->capacity ||
        (list->capacity != 0 && list->data == NULL)) return KON_V2_MEMORY_INVALID_ARGUMENT;
    if (alignment == 0 || (alignment & (alignment - 1)) != 0) return KON_V2_MEMORY_INVALID_ALIGNMENT;
    if (additional > UINT64_MAX - list->length) return KON_V2_MEMORY_LAYOUT_OVERFLOW;
    uint64_t needed = list->length + additional;
    if (needed <= list->capacity) return KON_V2_MEMORY_OK;
    uint64_t capacity = needed;
    if (list->capacity <= UINT64_MAX / 2 && list->capacity * 2 > capacity) capacity = list->capacity * 2;
    if (element_size != 0 && capacity > UINT64_MAX / element_size) return KON_V2_MEMORY_LAYOUT_OVERFLOW;
    KonV2RawBlock next;
    KonV2MemoryStatus status = kon_v2_arena_allocate(list->allocator, capacity * element_size, alignment, &next);
    if (status != KON_V2_MEMORY_OK) return status;
    if (list->data != NULL) {
        if (element_size != 0) memcpy(next.data, list->data, (size_t)(list->length * element_size));
        KonV2RawBlock old = {list->data, list->capacity * element_size, alignment};
        status = kon_v2_arena_deallocate(list->allocator, &old);
        if (status != KON_V2_MEMORY_OK) {
            /* The private protocol is broken; do not publish duplicate owner bits. */
            kon_v2_arena_deallocate(list->allocator, &next);
            return status;
        }
    }
    list->data = next.data;
    list->capacity = capacity;
    return KON_V2_MEMORY_OK;
}

KonV2MemoryStatus kon_v2_pool_list_release(KonV2PoolList *list, uint64_t element_size,
                                        uint64_t alignment) {
    if (list == NULL || list->allocator == NULL || list->length > list->capacity) {
        return KON_V2_MEMORY_INVALID_ARGUMENT;
    }
    if (element_size != 0 && list->capacity > UINT64_MAX / element_size) {
        return KON_V2_MEMORY_LAYOUT_OVERFLOW;
    }
    if (list->data != NULL) {
        KonV2RawBlock old = {list->data, list->capacity * element_size, alignment};
        KonV2MemoryStatus status = kon_v2_pool_deallocate(list->allocator, &old);
        if (status != KON_V2_MEMORY_OK) return status;
    } else if (list->capacity != 0) {
        return KON_V2_MEMORY_INVALID_ARGUMENT;
    }
    list->data = NULL;
    list->length = 0;
    list->capacity = 0;
    return KON_V2_MEMORY_OK;
}

KonV2MemoryStatus kon_v2_pool_list_reserve(KonV2PoolList *list, uint64_t additional,
                                        uint64_t element_size, uint64_t alignment) {
    if (list == NULL || list->allocator == NULL || list->length > list->capacity ||
        (list->capacity != 0 && list->data == NULL)) return KON_V2_MEMORY_INVALID_ARGUMENT;
    if (alignment == 0 || (alignment & (alignment - 1)) != 0) return KON_V2_MEMORY_INVALID_ALIGNMENT;
    if (additional > UINT64_MAX - list->length) return KON_V2_MEMORY_LAYOUT_OVERFLOW;
    uint64_t needed = list->length + additional;
    if (needed <= list->capacity) return KON_V2_MEMORY_OK;
    uint64_t capacity = needed;
    if (list->capacity <= UINT64_MAX / 2 && list->capacity * 2 > capacity) capacity = list->capacity * 2;
    if (element_size != 0 && capacity > UINT64_MAX / element_size) return KON_V2_MEMORY_LAYOUT_OVERFLOW;
    KonV2RawBlock next;
    KonV2MemoryStatus status = kon_v2_pool_allocate(list->allocator, capacity * element_size, alignment, &next);
    /* Geometric spare capacity must not reject a layout the pool can satisfy. */
    if (status == KON_V2_MEMORY_UNSUPPORTED_LAYOUT && capacity > needed) {
        capacity = needed;
        status = kon_v2_pool_allocate(list->allocator, capacity * element_size, alignment, &next);
    }
    if (status != KON_V2_MEMORY_OK) return status;
    if (list->data != NULL) {
        if (element_size != 0) memcpy(next.data, list->data, (size_t)(list->length * element_size));
        KonV2RawBlock old = {list->data, list->capacity * element_size, alignment};
        status = kon_v2_pool_deallocate(list->allocator, &old);
        if (status != KON_V2_MEMORY_OK) {
            kon_v2_pool_deallocate(list->allocator, &next);
            return status;
        }
    }
    list->data = next.data;
    list->capacity = capacity;
    return KON_V2_MEMORY_OK;
}

static void lock_heap(void) {
#ifdef KON_V2_MEMORY_LOCKS
    while (atomic_flag_test_and_set_explicit(&heap_lock, memory_order_acquire)) { }
#endif
}

static void unlock_heap(void) {
#ifdef KON_V2_MEMORY_LOCKS
    atomic_flag_clear_explicit(&heap_lock, memory_order_release);
#endif
}

static KonV2MemoryStatus layout(uint64_t size, uint64_t alignment,
                                size_t metadata, size_t *total) {
    if (alignment == 0 || (alignment & (alignment - 1)) != 0) {
        return KON_V2_MEMORY_INVALID_ALIGNMENT;
    }
    if (size > SIZE_MAX || alignment > SIZE_MAX || alignment > UINTPTR_MAX) {
        return KON_V2_MEMORY_LAYOUT_OVERFLOW;
    }
    size_t padding = (size_t)alignment - 1;
    size_t payload = size == 0 ? 1 : (size_t)size;
    if (metadata > SIZE_MAX - padding || payload > SIZE_MAX - (metadata + padding)) {
        return KON_V2_MEMORY_LAYOUT_OVERFLOW;
    }
    *total = metadata + padding + payload;
    return KON_V2_MEMORY_OK;
}

static size_t padding_for(const uint8_t *address, size_t alignment) {
    uintptr_t low = (uintptr_t)address & (uintptr_t)(alignment - 1);
    return low == 0 ? 0 : alignment - (size_t)low;
}

static int same_block(KonV2RawBlock a, KonV2RawBlock b) {
    return a.data == b.data && a.size == b.size && a.alignment == b.alignment;
}

static Allocation **find_block(Allocation **head, const KonV2RawBlock *block) {
    Allocation **link = head;
    while (*link != NULL) {
        if (same_block((*link)->block, *block)) return link;
        link = &(*link)->next;
    }
    return NULL;
}

static void consume_block(KonV2RawBlock *block) {
    block->data = NULL;
    block->size = 0;
    block->alignment = 0;
}

KonV2MemoryStatus kon_v2_heap_allocate(uint64_t size, uint64_t alignment,
                                     KonV2RawBlock *output) {
    if (output == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT;
    size_t total;
    KonV2MemoryStatus status = layout(size, alignment, sizeof(Allocation), &total);
    if (status != KON_V2_MEMORY_OK) return status;
    Allocation *allocation = malloc(total);
    if (allocation == NULL) return KON_V2_MEMORY_OUT_OF_MEMORY;
    uint8_t *first = (uint8_t *)allocation + sizeof(Allocation);
    allocation->block.data = first + padding_for(first, (size_t)alignment);
    allocation->block.size = size;
    allocation->block.alignment = alignment;
    lock_heap();
    allocation->next = heap_live;
    heap_live = allocation;
    unlock_heap();
    *output = allocation->block;
    return KON_V2_MEMORY_OK;
}

KonV2MemoryStatus kon_v2_heap_deallocate(KonV2RawBlock *block) {
    if (block == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT;
    lock_heap();
    Allocation **link = find_block(&heap_live, block);
    if (link == NULL) {
        unlock_heap();
        return KON_V2_MEMORY_INVALID_PROVENANCE;
    }
    Allocation *allocation = *link;
    *link = allocation->next;
    unlock_heap();
    consume_block(block);
    free(allocation);
    return KON_V2_MEMORY_OK;
}

KonV2MemoryStatus kon_v2_heap_resize(KonV2RawBlock *block, uint64_t size,
                                   uint64_t alignment) {
    if (block == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT;
    lock_heap();
    int valid = find_block(&heap_live, block) != NULL;
    unlock_heap();
    if (!valid) return KON_V2_MEMORY_INVALID_PROVENANCE;

    KonV2RawBlock replacement;
    KonV2MemoryStatus status = kon_v2_heap_allocate(size, alignment, &replacement);
    if (status != KON_V2_MEMORY_OK) return status;
    uint64_t preserved = block->size < size ? block->size : size;
    if (preserved != 0) memcpy(replacement.data, block->data, (size_t)preserved);
    status = kon_v2_heap_deallocate(block);
    if (status != KON_V2_MEMORY_OK) {
        (void)kon_v2_heap_deallocate(&replacement);
        return status;
    }
    *block = replacement;
    return KON_V2_MEMORY_OK;
}

static KonV2MemoryStatus arena_create(uint64_t capacity, size_t alignment, KonV2Arena **output) {
    if (output == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT;
    if (capacity > SIZE_MAX || (size_t)capacity > SIZE_MAX - sizeof(KonV2Arena)) {
        return KON_V2_MEMORY_LAYOUT_OVERFLOW;
    }
    KonV2Arena *arena = malloc(sizeof(KonV2Arena) + (size_t)capacity);
    if (arena == NULL) return KON_V2_MEMORY_OUT_OF_MEMORY;
    arena->live = NULL;
    arena->capacity = (size_t)capacity;
    arena->cursor = 0;
    arena->alignment.minimum = alignment;
    *output = arena;
    return KON_V2_MEMORY_OK;
}

KonV2MemoryStatus kon_v2_arena_create(uint64_t capacity, KonV2Arena **output) {
    return arena_create(capacity, 1, output);
}

KonV2MemoryStatus kon_v2_arena_create_cache_aligned(uint64_t capacity, KonV2Arena **output) {
    return arena_create(capacity, 64, output);
}

KonV2MemoryStatus kon_v2_arena_allocate(KonV2Arena *arena, uint64_t size,
                                      uint64_t alignment, KonV2RawBlock *output) {
    if (arena == NULL || output == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT;
    size_t maximum_layout;
    KonV2MemoryStatus status = layout(size, alignment, sizeof(Allocation), &maximum_layout);
    if (status != KON_V2_MEMORY_OK) return status;
    uint8_t *region = (uint8_t *)(arena + 1);
    size_t offset = arena->cursor;
    size_t padding = padding_for(region + offset, _Alignof(Allocation));
    if (padding > arena->capacity - offset) return KON_V2_MEMORY_OUT_OF_MEMORY;
    offset += padding;
    if (sizeof(Allocation) > arena->capacity - offset) return KON_V2_MEMORY_OUT_OF_MEMORY;
    Allocation *allocation = (Allocation *)(region + offset);
    offset += sizeof(Allocation);
    size_t payload_alignment = (size_t)alignment;
    if (payload_alignment < arena->alignment.minimum) payload_alignment = arena->alignment.minimum;
    padding = padding_for(region + offset, payload_alignment);
    if (padding > arena->capacity - offset) return KON_V2_MEMORY_OUT_OF_MEMORY;
    offset += padding;
    size_t payload = size == 0 ? 1 : (size_t)size;
    if (payload > arena->capacity - offset) return KON_V2_MEMORY_OUT_OF_MEMORY;
    allocation->block.data = region + offset;
    allocation->block.size = size;
    allocation->block.alignment = alignment;
    allocation->next = arena->live;
    arena->live = allocation;
    arena->cursor = offset + payload;
    *output = allocation->block;
    return KON_V2_MEMORY_OK;
}

KonV2MemoryStatus kon_v2_arena_deallocate(KonV2Arena *arena, KonV2RawBlock *block) {
    if (arena == NULL || block == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT;
    Allocation **link = find_block(&arena->live, block);
    if (link == NULL) return KON_V2_MEMORY_INVALID_PROVENANCE;
    Allocation *allocation = *link;
    *link = allocation->next;
    consume_block(block);
    return KON_V2_MEMORY_OK;
}

KonV2MemoryStatus kon_v2_arena_reset(KonV2Arena *arena) {
    if (arena == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT;
    if (arena->live != NULL) return KON_V2_MEMORY_LIVE_ALLOCATIONS;
    arena->cursor = 0;
    return KON_V2_MEMORY_OK;
}

KonV2MemoryStatus kon_v2_arena_destroy(KonV2Arena **arena) {
    if (arena == NULL || *arena == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT;
    if ((*arena)->live != NULL) return KON_V2_MEMORY_LIVE_ALLOCATIONS;
    free(*arena);
    *arena = NULL;
    return KON_V2_MEMORY_OK;
}

KonV2MemoryStatus kon_v2_pool_create(uint64_t block_size, uint64_t block_alignment,
                                   uint64_t block_count, KonV2Pool **output) {
    if (output == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT;
    size_t stride;
    KonV2MemoryStatus status = layout(block_size, block_alignment, sizeof(Allocation), &stride);
    if (status != KON_V2_MEMORY_OK) return status;
    size_t mask = _Alignof(Allocation) - 1;
    if (stride > SIZE_MAX - mask || block_count > SIZE_MAX) {
        return KON_V2_MEMORY_LAYOUT_OVERFLOW;
    }
    stride = (stride + mask) & ~mask;
    if ((size_t)block_count > (SIZE_MAX - sizeof(KonV2Pool)) / stride) {
        return KON_V2_MEMORY_LAYOUT_OVERFLOW;
    }
    KonV2Pool *pool = malloc(sizeof(KonV2Pool) + (size_t)block_count * stride);
    if (pool == NULL) return KON_V2_MEMORY_OUT_OF_MEMORY;
    pool->live = NULL;
    pool->available = NULL;
    pool->block_size = block_size;
    pool->block_alignment = block_alignment;
    uint8_t *region = (uint8_t *)(pool + 1);
    for (size_t index = (size_t)block_count; index > 0; --index) {
        Allocation *slot = (Allocation *)(region + (index - 1) * stride);
        slot->next = pool->available;
        pool->available = slot;
    }
    *output = pool;
    return KON_V2_MEMORY_OK;
}

KonV2MemoryStatus kon_v2_pool_allocate(KonV2Pool *pool, uint64_t size,
                                     uint64_t alignment, KonV2RawBlock *output) {
    if (pool == NULL || output == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT;
    size_t checked;
    KonV2MemoryStatus status = layout(size, alignment, sizeof(Allocation), &checked);
    if (status != KON_V2_MEMORY_OK) return status;
    if (size > pool->block_size || alignment > pool->block_alignment) {
        return KON_V2_MEMORY_UNSUPPORTED_LAYOUT;
    }
    Allocation *allocation = pool->available;
    if (allocation == NULL) return KON_V2_MEMORY_OUT_OF_MEMORY;
    pool->available = allocation->next;
    uint8_t *first = (uint8_t *)allocation + sizeof(Allocation);
    allocation->block.data = first + padding_for(first, (size_t)pool->block_alignment);
    allocation->block.size = size;
    allocation->block.alignment = alignment;
    allocation->next = pool->live;
    pool->live = allocation;
    *output = allocation->block;
    return KON_V2_MEMORY_OK;
}

KonV2MemoryStatus kon_v2_pool_deallocate(KonV2Pool *pool, KonV2RawBlock *block) {
    if (pool == NULL || block == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT;
    Allocation **link = find_block(&pool->live, block);
    if (link == NULL) return KON_V2_MEMORY_INVALID_PROVENANCE;
    Allocation *allocation = *link;
    *link = allocation->next;
    allocation->next = pool->available;
    pool->available = allocation;
    consume_block(block);
    return KON_V2_MEMORY_OK;
}

KonV2MemoryStatus kon_v2_pool_destroy(KonV2Pool **pool) {
    if (pool == NULL || *pool == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT;
    if ((*pool)->live != NULL) return KON_V2_MEMORY_LIVE_ALLOCATIONS;
    free(*pool);
    *pool = NULL;
    return KON_V2_MEMORY_OK;
}

static void lock_shared(KonV2SharedAllocator *allocator) {
#ifdef KON_V2_MEMORY_LOCKS
    while (atomic_exchange_explicit(&allocator->locked, 1, memory_order_acquire)) { }
#else
    (void)allocator;
#endif
}

static void unlock_shared(KonV2SharedAllocator *allocator) {
#ifdef KON_V2_MEMORY_LOCKS
    atomic_store_explicit(&allocator->locked, 0, memory_order_release);
#else
    (void)allocator;
#endif
}

KonV2MemoryStatus kon_v2_shared_allocator_create(uint64_t payload_size,
                                               uint64_t payload_alignment,
                                               KonV2SharedAllocator **output) {
    if (output == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT;
    size_t total;
    KonV2MemoryStatus status = layout(payload_size, payload_alignment,
                                     sizeof(KonV2SharedAllocator), &total);
    if (status != KON_V2_MEMORY_OK) return status;
    KonV2SharedAllocator *allocator = malloc(total);
    if (allocator == NULL) return KON_V2_MEMORY_OUT_OF_MEMORY;
    uint8_t *first = (uint8_t *)allocator + sizeof(KonV2SharedAllocator);
    allocator->payload = first + padding_for(first, (size_t)payload_alignment);
    allocator->references = 1;
    allocator->live_allocations = 0;
    allocator->finalizing = 0;
#ifdef KON_V2_MEMORY_LOCKS
    atomic_init(&allocator->locked, 0);
#endif
    *output = allocator;
    return KON_V2_MEMORY_OK;
}

void *kon_v2_shared_allocator_payload(KonV2SharedAllocator *allocator) {
    return allocator == NULL ? NULL : allocator->payload;
}

KonV2MemoryStatus kon_v2_shared_allocator_clone(KonV2SharedAllocator *allocator,
                                              KonV2SharedAllocator **output) {
    if (allocator == NULL || output == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT;
    lock_shared(allocator);
    if (allocator->references == SIZE_MAX) {
        unlock_shared(allocator);
        return KON_V2_MEMORY_LAYOUT_OVERFLOW;
    }
    ++allocator->references;
    unlock_shared(allocator);
    *output = allocator;
    return KON_V2_MEMORY_OK;
}

KonV2MemoryStatus kon_v2_shared_allocator_begin_allocation(KonV2SharedAllocator *allocator,
                                                          uint64_t size, uint64_t alignment,
                                                          void **payload) {
    if (allocator == NULL || payload == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT;
    size_t checked;
    KonV2MemoryStatus status = layout(size, alignment, 0, &checked);
    if (status != KON_V2_MEMORY_OK) return status;
    lock_shared(allocator);
    if (allocator->live_allocations == SIZE_MAX) {
        unlock_shared(allocator);
        return KON_V2_MEMORY_LAYOUT_OVERFLOW;
    }
    *payload = allocator->payload;
    return KON_V2_MEMORY_OK;
}

void kon_v2_shared_allocator_end_allocation(KonV2SharedAllocator *allocator, int success) {
    if (success) ++allocator->live_allocations;
    unlock_shared(allocator);
}

KonV2MemoryStatus kon_v2_shared_allocator_begin_deallocation(KonV2SharedAllocator *allocator,
                                                            void **payload) {
    if (allocator == NULL || payload == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT;
    lock_shared(allocator);
    if (allocator->live_allocations == 0) {
        unlock_shared(allocator);
        return KON_V2_MEMORY_INVALID_PROVENANCE;
    }
    *payload = allocator->payload;
    return KON_V2_MEMORY_OK;
}

void kon_v2_shared_allocator_end_deallocation(KonV2SharedAllocator *allocator, int success) {
    if (success) --allocator->live_allocations;
    unlock_shared(allocator);
}

KonV2MemoryStatus kon_v2_shared_allocator_begin_release(KonV2SharedAllocator *allocator,
                                                       void **final_payload) {
    if (allocator == NULL || final_payload == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT;
    lock_shared(allocator);
    if (allocator->references > 1) {
        --allocator->references;
        unlock_shared(allocator);
        *final_payload = NULL;
        return KON_V2_MEMORY_OK;
    }
    if (allocator->live_allocations != 0) {
        unlock_shared(allocator);
        return KON_V2_MEMORY_LIVE_ALLOCATIONS;
    }
    allocator->finalizing = 1;
    *final_payload = allocator->payload;
    return KON_V2_MEMORY_OK;
}

KonV2MemoryStatus kon_v2_shared_allocator_finish_release(KonV2SharedAllocator **allocator) {
    if (allocator == NULL || *allocator == NULL || !(*allocator)->finalizing) {
        return KON_V2_MEMORY_INVALID_ARGUMENT;
    }
    /* The final reference owns the held lock and has already dropped A. */
    free(*allocator);
    *allocator = NULL;
    return KON_V2_MEMORY_OK;
}

/* Keep the lock across relocation and old-buffer release. Count live buffers,
   not reserve calls, so failed/no-op reserves never extend the region lifetime. */
#define KON_SHARED_REGION(name, type, list_type) \
KonV2MemoryStatus kon_v2_shared_##name##_create(type *inner, KonV2SharedAllocator **output) { \
    if (inner == NULL || output == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT; \
    KonV2SharedAllocator *shared; \
    KonV2MemoryStatus status = kon_v2_shared_allocator_create(sizeof(type *), _Alignof(type *), &shared); \
    if (status != KON_V2_MEMORY_OK) return status; \
    *(type **)kon_v2_shared_allocator_payload(shared) = inner; \
    *output = shared; \
    return KON_V2_MEMORY_OK; \
} \
KonV2MemoryStatus kon_v2_shared_##name##_list_reserve(KonV2SharedList *list, uint64_t additional, \
                                                    uint64_t element_size, uint64_t alignment) { \
    if (list == NULL || list->allocator == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT; \
    void *payload; \
    KonV2MemoryStatus status = kon_v2_shared_allocator_begin_allocation(list->allocator, 0, 1, &payload); \
    if (status != KON_V2_MEMORY_OK) return status; \
    list_type local = {list->data, list->length, list->capacity, *(type **)payload}; \
    status = kon_v2_##name##_list_reserve(&local, additional, element_size, alignment); \
    int added = status == KON_V2_MEMORY_OK && list->data == NULL && local.data != NULL; \
    if (status == KON_V2_MEMORY_OK) { \
        list->data = local.data; list->length = local.length; list->capacity = local.capacity; \
    } \
    kon_v2_shared_allocator_end_allocation(list->allocator, added); \
    return status; \
} \
KonV2MemoryStatus kon_v2_shared_##name##_list_release(KonV2SharedList *list, uint64_t element_size, uint64_t alignment) { \
    if (list == NULL || list->allocator == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT; \
    if (list->data == NULL) return list->length == 0 && list->capacity == 0 ? KON_V2_MEMORY_OK : KON_V2_MEMORY_INVALID_ARGUMENT; \
    void *payload; \
    KonV2MemoryStatus status = kon_v2_shared_allocator_begin_deallocation(list->allocator, &payload); \
    if (status != KON_V2_MEMORY_OK) return status; \
    list_type local = {list->data, list->length, list->capacity, *(type **)payload}; \
    status = kon_v2_##name##_list_release(&local, element_size, alignment); \
    if (status == KON_V2_MEMORY_OK) { list->data = NULL; list->length = 0; list->capacity = 0; } \
    kon_v2_shared_allocator_end_deallocation(list->allocator, status == KON_V2_MEMORY_OK); \
    return status; \
} \
KonV2MemoryStatus kon_v2_shared_##name##_destroy(KonV2SharedAllocator **owner) { \
    if (owner == NULL || *owner == NULL) return KON_V2_MEMORY_INVALID_ARGUMENT; \
    void *payload; \
    KonV2MemoryStatus status = kon_v2_shared_allocator_begin_release(*owner, &payload); \
    if (status != KON_V2_MEMORY_OK) return status; \
    if (payload != NULL) { \
        status = kon_v2_##name##_destroy((type **)payload); \
        if (status != KON_V2_MEMORY_OK) return status; \
        return kon_v2_shared_allocator_finish_release(owner); \
    } \
    *owner = NULL; \
    return KON_V2_MEMORY_OK; \
}
KON_SHARED_REGION(arena, KonV2Arena, KonV2ArenaList)
KON_SHARED_REGION(pool, KonV2Pool, KonV2PoolList)
#undef KON_SHARED_REGION
