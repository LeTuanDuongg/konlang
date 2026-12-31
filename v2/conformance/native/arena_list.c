#include "../../runtime/memory.h"
#include <assert.h>
#include <stdint.h>
#ifdef NDEBUG
#error "allocator storage fixture requires assertions"
#endif
int main(void) {
    KonV2Arena *arena = 0;
    assert(kon_v2_arena_create(1024, &arena) == KON_V2_MEMORY_OK);
    KonV2ArenaList list = {0, 0, 0, arena};
    assert(kon_v2_arena_list_reserve(&list, 2, sizeof(int), _Alignof(int)) == KON_V2_MEMORY_OK);
    ((int *)list.data)[0] = 42;
    list.length = 1;
    uint8_t *data = list.data;
    uint64_t capacity = list.capacity;
    assert(kon_v2_arena_list_reserve(&list, UINT64_MAX, sizeof(int), _Alignof(int)) == KON_V2_MEMORY_LAYOUT_OVERFLOW);
    assert(list.data == data && list.capacity == capacity && list.length == 1 && ((int *)list.data)[0] == 42);
    assert(kon_v2_arena_list_reserve(&list, 10000, sizeof(int), _Alignof(int)) == KON_V2_MEMORY_OUT_OF_MEMORY);
    assert(list.data == data && list.capacity == capacity && list.length == 1 && ((int *)list.data)[0] == 42);
    assert(kon_v2_arena_list_reserve(&list, 10, sizeof(int), _Alignof(int)) == KON_V2_MEMORY_OK);
    assert(((int *)list.data)[0] == 42 && list.length == 1);
    assert(kon_v2_arena_list_release(&list, sizeof(int), _Alignof(int)) == KON_V2_MEMORY_OK);
    assert(kon_v2_arena_destroy(&arena) == KON_V2_MEMORY_OK);
    assert(kon_v2_arena_create(0, &arena) == KON_V2_MEMORY_OK);
    list = (KonV2ArenaList){0, 0, 0, arena};
    assert(kon_v2_arena_list_reserve(&list, 1, 1, 1) == KON_V2_MEMORY_OUT_OF_MEMORY);
    assert(list.data == 0 && list.capacity == 0 && list.allocator == arena);
    assert(kon_v2_arena_destroy(&arena) == KON_V2_MEMORY_OK);
    assert(kon_v2_arena_create(512, &arena) == KON_V2_MEMORY_OK);
    list = (KonV2ArenaList){0, 0, 0, arena};
    assert(kon_v2_arena_list_reserve(&list, 1, 0, 64) == KON_V2_MEMORY_OK);
    assert(list.data != 0 && ((uintptr_t)list.data & 63) == 0 && list.capacity >= 1);
    assert(kon_v2_arena_list_release(&list, 0, 64) == KON_V2_MEMORY_OK);
    assert(kon_v2_arena_destroy(&arena) == KON_V2_MEMORY_OK);
    assert(kon_v2_arena_create_cache_aligned(1024, &arena) == KON_V2_MEMORY_OK);
    list = (KonV2ArenaList){0, 0, 0, arena};
    assert(kon_v2_arena_list_reserve(&list, 1, sizeof(int), _Alignof(int)) == KON_V2_MEMORY_OK);
    assert(((uintptr_t)list.data & 63) == 0);
    ((int *)list.data)[0] = 57;
    list.length = 1;
    assert(kon_v2_arena_list_reserve(&list, 19, sizeof(int), _Alignof(int)) == KON_V2_MEMORY_OK);
    assert(((uintptr_t)list.data & 63) == 0);
    assert(list.length == 1 && ((int *)list.data)[0] == 57);
    assert(kon_v2_arena_list_release(&list, sizeof(int), _Alignof(int)) == KON_V2_MEMORY_OK);
    assert(kon_v2_arena_reset(arena) == KON_V2_MEMORY_OK);
    assert(kon_v2_arena_destroy(&arena) == KON_V2_MEMORY_OK);
    return 0;
}
