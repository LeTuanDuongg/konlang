#include <stddef.h>
#include <stdint.h>
#include <string.h>

void *kon_v2_alloc(uint64_t bytes);

/* This test adapter redirects bridge-owned storage to the same counters as
   Kon allocations without changing the released GDExtension allocator. */
void *kon_test_bridge_calloc(size_t count, size_t size) {
    if (size && count > SIZE_MAX / size) return NULL;
    size_t bytes = count * size;
    void *value = kon_v2_alloc(bytes);
    if (value && bytes) memset(value, 0, bytes);
    return value;
}
