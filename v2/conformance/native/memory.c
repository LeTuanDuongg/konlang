#include "../../runtime/memory.h"

#include <assert.h>
#include <stdint.h>
#include <stddef.h>

#ifdef NDEBUG
#error "memory fixture requires active assertions"
#endif

static void heap_cases(void) {
    for (uint64_t alignment = 1; alignment <= 4096; alignment *= 2) {
        for (uint64_t size = 0; size <= 33; ++size) {
            KonV2RawBlock block = {NULL, 0, 0};
            assert(kon_v2_heap_allocate(size, alignment, &block) == KON_V2_MEMORY_OK);
            assert(block.data != NULL && block.size == size && block.alignment == alignment);
            assert(((uintptr_t)block.data & (uintptr_t)(alignment - 1)) == 0);
            for (uint64_t byte = 0; byte < size; ++byte) block.data[byte] = (uint8_t)byte;
            for (uint64_t byte = 0; byte < size; ++byte) assert(block.data[byte] == (uint8_t)byte);
            assert(kon_v2_heap_deallocate(&block) == KON_V2_MEMORY_OK);
            assert(block.data == NULL && block.size == 0 && block.alignment == 0);
            assert(kon_v2_heap_deallocate(&block) == KON_V2_MEMORY_INVALID_PROVENANCE);
        }
    }
    KonV2RawBlock live;
    assert(kon_v2_heap_allocate(8, 8, &live) == KON_V2_MEMORY_OK);
    KonV2RawBlock unchanged = live;
    assert(kon_v2_heap_allocate(8, 0, &unchanged) == KON_V2_MEMORY_INVALID_ALIGNMENT);
    assert(kon_v2_heap_allocate(8, 3, &unchanged) == KON_V2_MEMORY_INVALID_ALIGNMENT);
    assert(kon_v2_heap_allocate(UINT64_MAX, 8, &unchanged) == KON_V2_MEMORY_LAYOUT_OVERFLOW);
    assert(unchanged.data == live.data && unchanged.size == live.size && unchanged.alignment == live.alignment);
    KonV2RawBlock wrong = live;
    wrong.size += 1;
    assert(kon_v2_heap_deallocate(&wrong) == KON_V2_MEMORY_INVALID_PROVENANCE);
    assert(kon_v2_heap_deallocate(&live) == KON_V2_MEMORY_OK);
    assert(kon_v2_heap_allocate(1, 1, NULL) == KON_V2_MEMORY_INVALID_ARGUMENT);
    assert(kon_v2_heap_deallocate(NULL) == KON_V2_MEMORY_INVALID_ARGUMENT);
}

static void arena_cases(void) {
    KonV2Arena *first = NULL;
    KonV2Arena *second = NULL;
    assert(kon_v2_arena_create(4096, &first) == KON_V2_MEMORY_OK);
    assert(kon_v2_arena_create(4096, &second) == KON_V2_MEMORY_OK);
    KonV2RawBlock a, b;
    assert(kon_v2_arena_allocate(first, 16, 64, &a) == KON_V2_MEMORY_OK);
    assert(((uintptr_t)a.data & 63) == 0);
    assert(kon_v2_arena_allocate(first, 0, 16, &b) == KON_V2_MEMORY_OK);
    assert(b.data != NULL && b.data != a.data && b.size == 0);
    for (uint64_t byte = 0; byte < a.size; ++byte) a.data[byte] = 42;
    assert(kon_v2_arena_reset(first) == KON_V2_MEMORY_LIVE_ALLOCATIONS);
    KonV2Arena *original = first;
    assert(kon_v2_arena_destroy(&first) == KON_V2_MEMORY_LIVE_ALLOCATIONS);
    assert(first == original);
    assert(kon_v2_arena_deallocate(second, &a) == KON_V2_MEMORY_INVALID_PROVENANCE);
    assert(kon_v2_heap_deallocate(&a) == KON_V2_MEMORY_INVALID_PROVENANCE);
    for (uint64_t byte = 0; byte < a.size; ++byte) assert(a.data[byte] == 42);
    assert(kon_v2_arena_deallocate(first, &a) == KON_V2_MEMORY_OK);
    assert(kon_v2_arena_reset(first) == KON_V2_MEMORY_LIVE_ALLOCATIONS);
    assert(kon_v2_arena_deallocate(first, &b) == KON_V2_MEMORY_OK);
    assert(kon_v2_arena_reset(first) == KON_V2_MEMORY_OK);

    /* Repeated reset reuses the region without growing its backing storage. */
    for (unsigned iteration = 0; iteration < 100; ++iteration) {
        KonV2RawBlock blocks[256];
        unsigned count = 0;
        KonV2MemoryStatus status = KON_V2_MEMORY_OK;
        while (count < 256) {
            status = kon_v2_arena_allocate(first, 16, 16, &blocks[count]);
            if (status != KON_V2_MEMORY_OK) break;
            ++count;
        }
        assert(count > 0 && count < 256 && status == KON_V2_MEMORY_OUT_OF_MEMORY);
        while (count > 0) {
            --count;
            assert(kon_v2_arena_deallocate(first, &blocks[count]) == KON_V2_MEMORY_OK);
        }
        assert(kon_v2_arena_reset(first) == KON_V2_MEMORY_OK);
    }
    assert(kon_v2_arena_destroy(&first) == KON_V2_MEMORY_OK && first == NULL);
    assert(kon_v2_arena_destroy(&second) == KON_V2_MEMORY_OK && second == NULL);

    KonV2Arena *empty = NULL;
    assert(kon_v2_arena_create(0, &empty) == KON_V2_MEMORY_OK);
    KonV2RawBlock output = {NULL, 123, 456};
    assert(kon_v2_arena_allocate(empty, 0, 1, &output) == KON_V2_MEMORY_OUT_OF_MEMORY);
    assert(output.data == NULL && output.size == 123 && output.alignment == 456);
    assert(kon_v2_arena_allocate(empty, 1, 3, &output) == KON_V2_MEMORY_INVALID_ALIGNMENT);
    assert(kon_v2_arena_allocate(empty, UINT64_MAX, 8, &output) == KON_V2_MEMORY_LAYOUT_OVERFLOW);
    assert(kon_v2_arena_create(UINT64_MAX, &empty) == KON_V2_MEMORY_LAYOUT_OVERFLOW);
    assert(empty != NULL);
    assert(kon_v2_arena_destroy(&empty) == KON_V2_MEMORY_OK);
}

int main(void) {
    heap_cases();
    arena_cases();
    return 0;
}
