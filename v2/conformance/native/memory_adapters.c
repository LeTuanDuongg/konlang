#include "../../runtime/memory.h"

#include <assert.h>
#include <stddef.h>
#include <stdint.h>

#ifdef NDEBUG
#error "allocator adapter fixture requires active assertions"
#endif

static void pool_cases(void) {
    KonV2Pool *pool = NULL;
    assert(kon_v2_pool_create(32, 64, 2, &pool) == KON_V2_MEMORY_OK);
    KonV2RawBlock first, second, failed = {NULL, 123, 456};
    assert(kon_v2_pool_allocate(pool, 32, 64, &first) == KON_V2_MEMORY_OK);
    assert(((uintptr_t)first.data & 63) == 0);
    assert(kon_v2_pool_allocate(pool, 0, 1, &second) == KON_V2_MEMORY_OK);
    assert(second.data != NULL && second.data != first.data && second.size == 0);
    assert(kon_v2_pool_allocate(pool, 1, 1, &failed) == KON_V2_MEMORY_OUT_OF_MEMORY);
    assert(failed.data == NULL && failed.size == 123 && failed.alignment == 456);
    assert(kon_v2_pool_allocate(pool, 33, 1, &failed) == KON_V2_MEMORY_UNSUPPORTED_LAYOUT);
    assert(kon_v2_pool_allocate(pool, 1, 128, &failed) == KON_V2_MEMORY_UNSUPPORTED_LAYOUT);
    assert(kon_v2_pool_allocate(pool, 1, 3, &failed) == KON_V2_MEMORY_INVALID_ALIGNMENT);
    assert(kon_v2_pool_destroy(&pool) == KON_V2_MEMORY_LIVE_ALLOCATIONS);
    uint8_t *reusable = first.data;
    assert(kon_v2_pool_deallocate(pool, &first) == KON_V2_MEMORY_OK);
    for (unsigned iteration = 0; iteration < 100; ++iteration) {
        assert(kon_v2_pool_allocate(pool, 16, 16, &first) == KON_V2_MEMORY_OK);
        assert(first.data == reusable);
        for (uint64_t byte = 0; byte < first.size; ++byte) first.data[byte] = (uint8_t)iteration;
        assert(kon_v2_pool_deallocate(pool, &first) == KON_V2_MEMORY_OK);
    }
    assert(kon_v2_pool_deallocate(pool, &first) == KON_V2_MEMORY_INVALID_PROVENANCE);
    assert(kon_v2_pool_deallocate(pool, &second) == KON_V2_MEMORY_OK);
    assert(kon_v2_pool_destroy(&pool) == KON_V2_MEMORY_OK && pool == NULL);
    assert(kon_v2_pool_create(1, 3, 0, &pool) == KON_V2_MEMORY_INVALID_ALIGNMENT);
    assert(pool == NULL);
    assert(kon_v2_pool_create(32, 64, UINT64_MAX, &pool) == KON_V2_MEMORY_LAYOUT_OVERFLOW);
    assert(pool == NULL);
    assert(kon_v2_pool_create(0, 1, 0, &pool) == KON_V2_MEMORY_OK);
    assert(kon_v2_pool_allocate(pool, 0, 1, &first) == KON_V2_MEMORY_OUT_OF_MEMORY);
    assert(kon_v2_pool_destroy(&pool) == KON_V2_MEMORY_OK);
}

/* Concrete direct calls model one monomorphized SharedAllocator<Arena> adapter;
   no callback table, erased allocator or mock allocation is used. */
typedef struct SharedArena {
    KonV2Arena *arena;
    unsigned *drops;
} SharedArena;

static KonV2MemoryStatus allocate_shared(KonV2SharedAllocator *owner, uint64_t bytes,
                                         KonV2RawBlock *output) {
    void *payload;
    KonV2MemoryStatus status = kon_v2_shared_allocator_begin_allocation(owner, bytes, 8, &payload);
    if (status != KON_V2_MEMORY_OK) return status;
    SharedArena *state = payload;
    status = kon_v2_arena_allocate(state->arena, bytes, 8, output);
    kon_v2_shared_allocator_end_allocation(owner, status == KON_V2_MEMORY_OK);
    return status;
}

static KonV2MemoryStatus deallocate_shared(KonV2SharedAllocator *owner, KonV2RawBlock *block) {
    void *payload;
    KonV2MemoryStatus status = kon_v2_shared_allocator_begin_deallocation(owner, &payload);
    if (status != KON_V2_MEMORY_OK) return status;
    SharedArena *state = payload;
    status = kon_v2_arena_deallocate(state->arena, block);
    kon_v2_shared_allocator_end_deallocation(owner, status == KON_V2_MEMORY_OK);
    return status;
}

static KonV2MemoryStatus release_shared(KonV2SharedAllocator **owner) {
    void *final_payload;
    KonV2MemoryStatus status = kon_v2_shared_allocator_begin_release(*owner, &final_payload);
    if (status != KON_V2_MEMORY_OK) return status;
    if (final_payload == NULL) {
        *owner = NULL;
        return KON_V2_MEMORY_OK;
    }
    SharedArena *state = final_payload;
    /* A valid source destructor cannot recover from failure at this point. */
    assert(kon_v2_arena_destroy(&state->arena) == KON_V2_MEMORY_OK);
    ++*state->drops;
    return kon_v2_shared_allocator_finish_release(owner);
}

static void shared_cases(void) {
    KonV2SharedAllocator *owner = NULL;
    assert(kon_v2_shared_allocator_create(sizeof(SharedArena), _Alignof(SharedArena), &owner) == KON_V2_MEMORY_OK);
    SharedArena *state = kon_v2_shared_allocator_payload(owner);
    assert(state != NULL && (uintptr_t)state % _Alignof(SharedArena) == 0);
    assert(kon_v2_arena_create(4096, &state->arena) == KON_V2_MEMORY_OK);
    unsigned drops = 0;
    state->drops = &drops;
    assert(kon_v2_shared_allocator_finish_release(&owner) == KON_V2_MEMORY_INVALID_ARGUMENT);
    KonV2SharedAllocator *other = NULL;
    assert(kon_v2_shared_allocator_clone(owner, &other) == KON_V2_MEMORY_OK && other == owner);
    KonV2RawBlock block;
    assert(allocate_shared(owner, 16, &block) == KON_V2_MEMORY_OK);
    KonV2RawBlock unchanged = {NULL, 123, 456};
    assert(allocate_shared(other, 8192, &unchanged) == KON_V2_MEMORY_OUT_OF_MEMORY);
    assert(unchanged.data == NULL && unchanged.size == 123 && unchanged.alignment == 456);
    assert(release_shared(&owner) == KON_V2_MEMORY_OK && owner == NULL && drops == 0);
    assert(release_shared(&other) == KON_V2_MEMORY_LIVE_ALLOCATIONS && other != NULL && drops == 0);
    KonV2RawBlock foreign;
    assert(kon_v2_heap_allocate(1, 1, &foreign) == KON_V2_MEMORY_OK);
    assert(deallocate_shared(other, &foreign) == KON_V2_MEMORY_INVALID_PROVENANCE);
    assert(kon_v2_heap_deallocate(&foreign) == KON_V2_MEMORY_OK);
    assert(release_shared(&other) == KON_V2_MEMORY_LIVE_ALLOCATIONS);
    assert(deallocate_shared(other, &block) == KON_V2_MEMORY_OK);
    assert(deallocate_shared(other, &block) == KON_V2_MEMORY_INVALID_PROVENANCE);
    assert(release_shared(&other) == KON_V2_MEMORY_OK && other == NULL && drops == 1);
    assert(kon_v2_shared_allocator_create(1, 3, &owner) == KON_V2_MEMORY_INVALID_ALIGNMENT && owner == NULL);
    assert(kon_v2_shared_allocator_create(UINT64_MAX, 8, &owner) == KON_V2_MEMORY_LAYOUT_OVERFLOW && owner == NULL);
}

int main(void) {
    pool_cases();
    shared_cases();
    return 0;
}
