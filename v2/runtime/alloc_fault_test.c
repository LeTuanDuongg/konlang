/* Compile this file alone with the production allocator settings. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <sys/mman.h>
#endif

static int fail_malloc, fail_realloc, fail_reserve, fail_commit;
static unsigned failures;

static void *fault_malloc(size_t size) {
    if (fail_malloc) {
        fail_malloc = 0;
        failures++;
        return NULL;
    }
    return malloc(size);
}

static void *fault_realloc(void *pointer, size_t size) {
    if (fail_realloc) {
        fail_realloc = 0;
        failures++;
        return NULL;
    }
    return realloc(pointer, size);
}

#ifdef _WIN32
static void *fault_virtual_alloc(void *address, SIZE_T size, DWORD type, DWORD protection) {
    if ((type == MEM_RESERVE && fail_reserve) || (type == MEM_COMMIT && fail_commit)) {
        fail_reserve = fail_commit = 0;
        failures++;
        return NULL;
    }
    return VirtualAlloc(address, size, type, protection);
}
#define VirtualAlloc fault_virtual_alloc
#else
static void *fault_mmap(void *address, size_t size, int protection, int flags, int fd, off_t offset) {
    if (fail_reserve) {
        fail_reserve = 0;
        failures++;
        return MAP_FAILED;
    }
    return mmap(address, size, protection, flags, fd, offset);
}

static int fault_mprotect(void *address, size_t size, int protection) {
    if (fail_commit) {
        fail_commit = 0;
        failures++;
        return -1;
    }
    return mprotect(address, size, protection);
}
#define mmap fault_mmap
#define mprotect fault_mprotect
#endif

#define malloc fault_malloc
#define realloc fault_realloc
#include "alloc.c"
#undef realloc
#undef malloc

int main(void) {
    static const char payload[16] = "retained data";

    fail_malloc = 1;
    if (kon_v2_alloc(sizeof payload) != NULL || failures != 1) return 1;
    void *small = kon_v2_alloc(sizeof payload);
    if (!small) return 2;
    memcpy(small, payload, sizeof payload);

    fail_malloc = 1;
    if (kon_v2_realloc(small, 4096) != NULL || failures != 2) return 3;
    if (memcmp(small, payload, sizeof payload) != 0) return 4;
    void *large = kon_v2_realloc(small, 4096);
    if (!large || memcmp(large, payload, sizeof payload) != 0) return 5;

    fail_realloc = 1;
    if (kon_v2_realloc(large, 8192) != NULL || failures != 3) return 6;
    if (memcmp(large, payload, sizeof payload) != 0) return 7;
    void *grown = kon_v2_realloc(large, 8192);
    if (!grown || memcmp(grown, payload, sizeof payload) != 0) return 8;
    kon_v2_free(grown);

    small = kon_v2_alloc(sizeof payload);
    if (!small) return 9;
    memcpy(small, payload, sizeof payload);
    fail_reserve = 1;
    if (kon_v2_realloc(small, 32) != NULL || failures != 4) return 10;
    if (memcmp(small, payload, sizeof payload) != 0) return 11;
    fail_commit = 1;
    if (kon_v2_realloc(small, 32) != NULL || failures != 5) return 12;
    if (memcmp(small, payload, sizeof payload) != 0) return 13;
    void *moved = kon_v2_realloc(small, 32);
    if (!moved || memcmp(moved, payload, sizeof payload) != 0) return 14;
    kon_v2_free(moved);

    printf("Allocator fault injection: %u failures reached, payload preserved, retries passed\n", failures);
    return 0;
}
