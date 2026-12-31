/* H3: the allocator of a hot-reload game library. It owns no memory: every block comes from the host,
   so it stays valid after this library is unloaded and replaced. Linked instead of alloc.c. */
#include <stdint.h>
#include <stdlib.h>

#ifdef _WIN32
#define KON_HOT_EXPORT __declspec(dllexport)
#else
#define KON_HOT_EXPORT __attribute__((visibility("default")))
#endif

typedef struct {
    void *(*allocate)(uint64_t);
    void *(*resize)(void *, uint64_t);
    void (*release)(void *);
} KonHotMemory;
static KonHotMemory memory;

KON_HOT_EXPORT void kon_hot_attach(const KonHotMemory *host) { memory = *host; }

/* Before kon_hot_attach there is no allocator, and continuing would lose the block on reload. */
void *kon_v2_alloc(uint64_t bytes) {
    if (!memory.allocate) abort();
    return memory.allocate(bytes);
}
void *kon_v2_realloc(void *block, uint64_t bytes) {
    if (!memory.resize) abort();
    return memory.resize(block, bytes);
}
void kon_v2_free(void *block) {
    if (!memory.release) abort();
    memory.release(block);
}
