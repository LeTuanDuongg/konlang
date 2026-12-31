#include "../../runtime/memory.h"

#include <assert.h>
#include <stddef.h>
#include <stdint.h>

#ifdef NDEBUG
#error "memory resize fixture requires active assertions"
#endif

int main(void) {
    KonV2RawBlock block;
    assert(kon_v2_heap_allocate(16, 8, &block) == KON_V2_MEMORY_OK);
    for (uint64_t i = 0; i < block.size; ++i) block.data[i] = (uint8_t)(i + 1);
    KonV2RawBlock before = block;
    assert(kon_v2_heap_resize(&block, UINT64_MAX, 8) == KON_V2_MEMORY_LAYOUT_OVERFLOW);
    assert(kon_v2_heap_resize(&block, 32, 3) == KON_V2_MEMORY_INVALID_ALIGNMENT);
    assert(block.data == before.data && block.size == before.size && block.alignment == before.alignment);
    for (uint64_t i = 0; i < block.size; ++i) assert(block.data[i] == (uint8_t)(i + 1));

    KonV2RawBlock forged = block;
    forged.size += 1;
    assert(kon_v2_heap_resize(&forged, 32, 8) == KON_V2_MEMORY_INVALID_PROVENANCE);
    assert(forged.data == block.data && forged.size == 17 && forged.alignment == 8);
    assert(kon_v2_heap_resize(NULL, 1, 1) == KON_V2_MEMORY_INVALID_ARGUMENT);

    assert(kon_v2_heap_resize(&block, 32, 64) == KON_V2_MEMORY_OK);
    assert(block.size == 32 && block.alignment == 64 && ((uintptr_t)block.data & 63) == 0);
    assert(block.data != before.data);
    assert(kon_v2_heap_deallocate(&before) == KON_V2_MEMORY_INVALID_PROVENANCE);
    for (uint64_t i = 0; i < 16; ++i) assert(block.data[i] == (uint8_t)(i + 1));
    assert(kon_v2_heap_resize(&block, 4, 2) == KON_V2_MEMORY_OK);
    for (uint64_t i = 0; i < block.size; ++i) assert(block.data[i] == (uint8_t)(i + 1));
    assert(kon_v2_heap_resize(&block, 0, 16) == KON_V2_MEMORY_OK);
    assert(block.data != NULL && block.size == 0 && block.alignment == 16);
    assert(kon_v2_heap_resize(&block, 1, 1) == KON_V2_MEMORY_OK);
    block.data[0] = 42;
    assert(kon_v2_heap_deallocate(&block) == KON_V2_MEMORY_OK);
    return 0;
}
