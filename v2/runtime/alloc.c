/* Compiled V2 programs keep two active small-block chunks per thread, one for
   the most common size and one for the remaining bins. A retired chunk stays
   mapped only while it contains live allocations. Large requests use libc.
   AddressSanitizer builds use libc for every request. */
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#if defined(__APPLE__)
#include <malloc/malloc.h>
#elif !defined(_WIN32)
#include <malloc.h>
#else
#include <malloc.h>
#endif

#define LIMIT ((uint64_t)PTRDIFF_MAX - 64)

#if defined(__has_feature)
#if __has_feature(address_sanitizer)
#define KON_V2_ALLOC_PASSTHROUGH 1
#endif
#endif
#if defined(__SANITIZE_ADDRESS__)
#define KON_V2_ALLOC_PASSTHROUGH 1
#endif

#ifdef KON_V2_ALLOC_PASSTHROUGH
void *kon_v2_alloc(uint64_t bytes) { return bytes > LIMIT ? NULL : malloc(bytes ? (size_t)bytes : 1); }
void *kon_v2_realloc(void *block, uint64_t bytes) { return bytes > LIMIT ? NULL : realloc(block, bytes ? (size_t)bytes : 1); }
void kon_v2_free(void *block) { free(block); }
#else

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
static SRWLOCK chunks_lock = SRWLOCK_INIT;
static void lock(void) { AcquireSRWLockExclusive(&chunks_lock); }
static void unlock(void) { ReleaseSRWLockExclusive(&chunks_lock); }
static SRWLOCK big_lock = SRWLOCK_INIT;
static void lock_big(void) { AcquireSRWLockExclusive(&big_lock); }
static void unlock_big(void) { ReleaseSRWLockExclusive(&big_lock); }
#else
#include <pthread.h>
#include <sys/mman.h>
static pthread_mutex_t chunks_lock = PTHREAD_MUTEX_INITIALIZER;
static void lock(void) { pthread_mutex_lock(&chunks_lock); }
static void unlock(void) { pthread_mutex_unlock(&chunks_lock); }
static pthread_mutex_t big_lock = PTHREAD_MUTEX_INITIALIZER;
static void lock_big(void) { pthread_mutex_lock(&big_lock); }
static void unlock_big(void) { pthread_mutex_unlock(&big_lock); }
#endif

#define CHUNK ((size_t)1 << 20)
#define GRANULE ((size_t)16)
enum { CLASSES = 64, LARGE = CLASSES, TINY_CAPACITY = 2048 };

typedef struct ThreadCache ThreadCache;
typedef struct Header {
    struct Header *next;
    /* Small: aligned chunk address plus the size class. Large: LARGE. */
    uintptr_t tag;
} Header;

typedef struct Chunk {
    void *mapping;
    ThreadCache *owner;
    struct Chunk *prev, *next;
    Header *bins[CLASSES];
    Header *pending; /* Remote frees of blocks in the active chunk. */
    size_t blocks, live; /* Bump count while active, exact live count once retired. */
    uint64_t available;
} Chunk;

struct ThreadCache {
    Header *bins[CLASSES];
    Chunk *active, *sealed;
    unsigned char *at;
    size_t remaining;
};

typedef struct ThreadState ThreadState;
typedef struct Local {
    size_t tiny_count;
    /* Keep the active tiny chunk and recycle count on the same cache line. */
    Chunk *tiny_tag;
    ThreadCache tiny, general;
    ThreadState *attached;
    Header *slots[TINY_CAPACITY];
} Local;

struct ThreadState { Local *local; };

_Static_assert(sizeof(Header) == 16, "preserve payload alignment");
static _Thread_local Local current;

#ifdef KON_V2_ALLOC_STATS
#include <stdatomic.h>
static _Atomic uint64_t retained_bytes, live_bytes;

/* Read with all threads at a barrier for a consistent pair. Live bytes include
   small-block headers and rounded payload capacity. */
void kon_test_allocator_stats(uint64_t *retained, uint64_t *live) {
    *retained = atomic_load_explicit(&retained_bytes, memory_order_relaxed);
    *live = atomic_load_explicit(&live_bytes, memory_order_relaxed);
}

#define ADD_BYTES(counter, amount) atomic_fetch_add_explicit(&counter, amount, memory_order_relaxed)
#define SUB_BYTES(counter, amount) atomic_fetch_sub_explicit(&counter, amount, memory_order_relaxed)
#else
#define ADD_BYTES(counter, amount) ((void)0)
#define SUB_BYTES(counter, amount) ((void)0)
#endif

static size_t block_size(size_t cls) { return sizeof(Header) + (cls + 1) * GRANULE; }
static size_t size_class(uintptr_t tag) { return tag & (CLASSES - 1); }

static void *small_payload(Header *block) {
    ADD_BYTES(live_bytes, block_size(size_class(block->tag)));
    return block + 1;
}

static Chunk *chunk_new(ThreadCache *owner) {
    /* Reserve enough virtual space to find a CHUNK-aligned range. Only the
       aligned range is committed. Masking a small tag finds its chunk. */
#ifdef _WIN32
    void *mapping = VirtualAlloc(NULL, CHUNK * 2, MEM_RESERVE, PAGE_NOACCESS);
    if (!mapping) return NULL;
#else
    void *mapping = mmap(NULL, CHUNK * 2, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    if (mapping == MAP_FAILED) return NULL;
#endif
    void *aligned = (void *)(((uintptr_t)mapping + CHUNK - 1) & ~((uintptr_t)CHUNK - 1));
#ifdef _WIN32
    if (!VirtualAlloc(aligned, CHUNK, MEM_COMMIT, PAGE_READWRITE)) {
        VirtualFree(mapping, 0, MEM_RELEASE);
        return NULL;
    }
#else
    if (mprotect(aligned, CHUNK, PROT_READ | PROT_WRITE) != 0) {
        munmap(mapping, CHUNK * 2);
        return NULL;
    }
#endif
    Chunk *chunk = aligned;
    chunk->mapping = mapping;
    chunk->owner = owner;
    ADD_BYTES(retained_bytes, CHUNK);
    return chunk;
}

static void chunk_release(Chunk *chunk) {
#ifdef _WIN32
    VirtualFree(chunk->mapping, 0, MEM_RELEASE);
#else
    munmap(chunk->mapping, CHUNK * 2);
#endif
    SUB_BYTES(retained_bytes, CHUNK);
}

static void push(Header **head, Header *block) {
    block->next = *head;
    *head = block;
}

static Header *pop(Header **head) {
    Header *block = *head;
    *head = block->next;
    return block;
}

/* Pending frees come from other threads. The current chunk keeps one warm reserve. */
static void drain_active(ThreadCache *cache) {
    Chunk *chunk = cache->active;
    if (!chunk) return;
    while (chunk->pending) {
        Header *block = pop(&chunk->pending);
        push(&cache->bins[size_class(block->tag)], block);
    }
}

static void seal(Local *local, ThreadCache *cache) {
    Chunk *chunk = cache->active;
    if (!chunk) return;
    if (cache == &local->tiny) {
        while (local->tiny_count) push(&cache->bins[0], local->slots[--local->tiny_count]);
        local->tiny_tag = NULL;
    }
    /* Count once on retirement so same-thread allocation and free can use
       the active bins without locking or updating a shared live counter. */
    drain_active(cache);
    chunk->live = chunk->blocks;
    for (size_t i = 0; i < CLASSES; i++) {
        Header *first = cache->bins[i];
        chunk->bins[i] = first;
        cache->bins[i] = NULL;
        if (first) chunk->available |= UINT64_C(1) << i;
        for (Header *block = first; block; block = block->next) chunk->live--;
    }
    cache->active = NULL;
    cache->remaining = 0;
    if (!chunk->live) {
        chunk_release(chunk);
        return;
    }
    if (cache->sealed) cache->sealed->prev = chunk;
    chunk->next = cache->sealed;
    cache->sealed = chunk;
}

static void orphan_cache(Local *local, ThreadCache *cache) {
    seal(local, cache);
    /* A thread holding a live payload can free it after this TLS disappears. */
    for (Chunk *chunk = cache->sealed; chunk; chunk = chunk->next) chunk->owner = NULL;
    cache->sealed = NULL;
}

static void thread_exit(void *value) {
    ThreadState *state = value;
    if (!state) return;
    lock();
    orphan_cache(state->local, &state->local->tiny);
    orphan_cache(state->local, &state->local->general);
    state->local->attached = NULL;
    unlock();
    free(state);
}

#ifdef _WIN32
static INIT_ONCE key_once = INIT_ONCE_STATIC_INIT;
static DWORD key = FLS_OUT_OF_INDEXES;
static void CALLBACK on_exit(void *value) { thread_exit(value); }
static BOOL CALLBACK key_init(PINIT_ONCE once, void *arg, void **context) {
    (void)once;
    (void)arg;
    (void)context;
    key = FlsAlloc(on_exit);
    return key != FLS_OUT_OF_INDEXES;
}
static int attach(ThreadState *state) {
    return InitOnceExecuteOnce(&key_once, key_init, NULL, NULL) && FlsSetValue(key, state);
}
__attribute__((destructor)) static void detach_allocator(void) {
    if (key != FLS_OUT_OF_INDEXES) FlsFree(key);
}
#else
static pthread_once_t key_once = PTHREAD_ONCE_INIT;
static pthread_key_t key;
static int key_status = -1;
static void key_init(void) { key_status = pthread_key_create(&key, thread_exit); }
static int attach(ThreadState *state) {
    return pthread_once(&key_once, key_init) == 0 && key_status == 0 && pthread_setspecific(key, state) == 0;
}
__attribute__((destructor)) static void detach_allocator(void) {
    if (key_status != 0) return;
    void *value = pthread_getspecific(key);
    pthread_key_delete(key);
    thread_exit(value);
}
#endif

static Header *bump(ThreadCache *cache, size_t size, size_t cls) {
    Header *block = (Header *)cache->at;
    cache->at += size;
    cache->remaining -= size;
    cache->active->blocks++;
    block->tag = (uintptr_t)cache->active | cls;
    return block;
}

__attribute__((noinline, cold)) static void *small_slow(ThreadCache *cache, size_t size, size_t cls) {
    if (!current.attached) {
        ThreadState *state = malloc(sizeof *state);
        if (!state) return NULL;
        state->local = &current;
        if (!attach(state)) { free(state); return NULL; }
        current.attached = state;
    }

    lock();
    drain_active(cache);
    if (cache->bins[cls]) {
        Header *block = pop(&cache->bins[cls]);
        unlock();
        return small_payload(block);
    }
    uint64_t mask = UINT64_C(1) << cls;
    for (Chunk *chunk = cache->sealed; chunk; chunk = chunk->next) {
        if (chunk->available & mask) {
            Header *block = pop(&chunk->bins[cls]);
            if (!chunk->bins[cls]) chunk->available &= ~mask;
            chunk->live++;
            unlock();
            return small_payload(block);
        }
    }
    unlock();
    Chunk *chunk = chunk_new(cache);
    if (!chunk) return NULL;
    lock();
    seal(&current, cache);
    cache->active = chunk;
    if (cache == &current.tiny) current.tiny_tag = chunk;
    size_t offset = (sizeof *chunk + GRANULE - 1) & ~(GRANULE - 1);
    cache->at = (unsigned char *)chunk + offset;
    cache->remaining = CHUNK - offset;
    unlock();
    return small_payload(bump(cache, size, cls));
}

/* Big blocks (1 MiB and up) grow in place. Each one reserves address space well beyond its size and commits
   only the pages in use, so a list or text that keeps doubling commits the new pages behind it instead of
   copying itself into fresh memory each time. A freed big block keeps its committed pages for the next big
   request it fits, up to BIG_SLOTS blocks and BIG_RETAIN committed bytes. A big block's header records its
   reservation in `next`; other large blocks keep NULL there and stay with libc. */
#define BIG ((size_t)1 << 20)
#define BIG_SLOTS 64
#define BIG_RETAIN ((size_t)256 << 20)
#define BIG_MIN_RESERVE ((size_t)256 << 20)
#define BIG_PAGE ((size_t)1 << 16)

typedef struct Big {
    void *base;
    size_t reserved, committed;
    size_t pad;
} Big;
_Static_assert(sizeof(Big) % 16 == 0, "the header after a Big keeps 16-byte payload alignment");

static Big *big_cache[BIG_SLOTS];
static size_t big_cached;

static Big *big_of(const Header *block) { return (Big *)(void *)block->next; }
static size_t big_room(const Big *big) { return big->committed - sizeof(Big) - sizeof(Header); }
static size_t page_up(size_t bytes) { return (bytes + BIG_PAGE - 1) & ~(BIG_PAGE - 1); }

static int big_commit(Big *big, size_t total) {
    total = page_up(total);
    if (total <= big->committed) return 1;
    if (total > big->reserved) return 0;
#ifdef _WIN32
    if (!VirtualAlloc((char *)big->base + big->committed, total - big->committed, MEM_COMMIT, PAGE_READWRITE)) return 0;
#else
    if (mprotect((char *)big->base + big->committed, total - big->committed, PROT_READ | PROT_WRITE) != 0) return 0;
#endif
    big->committed = total;
    return 1;
}

static void big_release(Big *big) {
#ifdef _WIN32
    VirtualFree(big->base, 0, MEM_RELEASE);
#else
    munmap(big->base, big->reserved);
#endif
}

static Big *big_reserve(uint64_t bytes) {
    size_t need = sizeof(Big) + sizeof(Header) + (size_t)bytes;
    size_t reserve = need <= ((size_t)1 << 40) / 16 ? need * 16 : need * 2;
    if (reserve < BIG_MIN_RESERVE) reserve = BIG_MIN_RESERVE;
    reserve = page_up(reserve);
#ifdef _WIN32
    void *base = VirtualAlloc(NULL, reserve, MEM_RESERVE, PAGE_NOACCESS);
    if (!base) return NULL;
#else
    void *base = mmap(NULL, reserve, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
    if (base == MAP_FAILED) return NULL;
#endif
    Big probe = { base, reserve, 0, 0 };
    if (!big_commit(&probe, need)) {
        big_release(&probe);
        return NULL;
    }
    Big *big = base;
    *big = probe;
    return big;
}

/* The cached block with the least committed room that holds `bytes` without more than twice the room. */
static Big *big_take(uint64_t bytes) {
    Big *found = NULL;
    lock_big();
    size_t best = BIG_SLOTS;
    for (size_t i = 0; i < BIG_SLOTS; ++i) {
        Big *big = big_cache[i];
        if (!big) continue;
        size_t room = big_room(big);
        if (room < (size_t)bytes || room / 2 > (size_t)bytes) continue;
        if (best == BIG_SLOTS || room < big_room(big_cache[best])) best = i;
    }
    if (best != BIG_SLOTS) {
        found = big_cache[best];
        big_cache[best] = NULL;
        big_cached -= found->committed;
    }
    unlock_big();
    return found;
}

static void big_give(Big *big) {
    lock_big();
    if (big_cached + big->committed <= BIG_RETAIN) {
        for (size_t i = 0; i < BIG_SLOTS; ++i) {
            if (big_cache[i]) continue;
            big_cache[i] = big;
            big_cached += big->committed;
            unlock_big();
            return;
        }
    }
    unlock_big();
    big_release(big);
}

static void *big_alloc(uint64_t bytes) {
    if ((size_t)bytes > (size_t)LIMIT - sizeof(Big)) return NULL;
    Big *big = big_take(bytes);
    if (!big) big = big_reserve(bytes);
    if (!big) return NULL;
    Header *block = (Header *)(big + 1);
    block->next = (Header *)(void *)big;
    block->tag = LARGE;
    return block + 1;
}

/* The usable size of a block from libc, at least what was asked for. */
static size_t libc_size(void *block) {
#if defined(_WIN32)
    return _msize(block);
#elif defined(__APPLE__)
    return malloc_size(block);
#else
    return malloc_usable_size(block);
#endif
}

/* Grows a big block, in place while its reservation lasts. */
static void *big_grow(Header *block, uint64_t bytes) {
    Big *big = big_of(block);
    if ((size_t)bytes <= big_room(big)) return block + 1;
    if ((size_t)bytes <= (size_t)LIMIT - sizeof(Big) && big_commit(big, sizeof(Big) + sizeof(Header) + (size_t)bytes)) return block + 1;
    void *moved = big_alloc(bytes);
    if (!moved) return NULL;
    memcpy(moved, block + 1, big_room(big));
    big_give(big);
    return moved;
}

__attribute__((noinline)) static void *large_alloc(uint64_t bytes) {
    if ((size_t)bytes >= BIG) return big_alloc(bytes);
    Header *block = malloc(sizeof(Header) + (size_t)bytes);
    if (!block) return NULL;
    block->next = NULL;
    block->tag = LARGE;
    return block + 1;
}

__attribute__((noinline)) static void *alloc_non_tiny(uint64_t bytes) {
    if (bytes > LIMIT) return NULL;
    size_t cls = (size_t)(bytes - 1) / GRANULE;
    if (cls >= CLASSES) return large_alloc(bytes);
    size_t size = block_size(cls);
    if (current.general.bins[cls]) return small_payload(pop(&current.general.bins[cls]));
    if (current.general.remaining >= size) return small_payload(bump(&current.general, size, cls));
    return small_slow(&current.general, size, cls);
}

__attribute__((noinline)) static void *tiny_empty(void) {
    if (current.tiny.bins[0]) return small_payload(pop(&current.tiny.bins[0]));
    size_t size = block_size(0);
    if (current.tiny.remaining >= size) return small_payload(bump(&current.tiny, size, 0));
    return small_slow(&current.tiny, size, 0);
}

void *kon_v2_alloc(uint64_t bytes) {
    if (bytes > GRANULE) return alloc_non_tiny(bytes);
    size_t count = current.tiny_count;
    if (!count) return tiny_empty();
    current.tiny_count = count - 1;
    return small_payload(current.slots[count - 1]);
}

__attribute__((noinline)) static void free_retired_or_remote(Chunk *chunk, Header *block, size_t cls) {
    lock();
    ThreadCache *owner = chunk->owner;
    if (owner && owner->active == chunk) {
        push(&chunk->pending, block);
    } else if (--chunk->live == 0) {
        if (owner) {
            if (chunk->prev) chunk->prev->next = chunk->next;
            else owner->sealed = chunk->next;
            if (chunk->next) chunk->next->prev = chunk->prev;
        }
        chunk_release(chunk);
    } else if (owner) {
        push(&chunk->bins[cls], block);
        chunk->available |= UINT64_C(1) << cls;
    }
    unlock();
}

__attribute__((noinline)) static void free_non_tiny(Header *block, uintptr_t tag) {
    if (tag == LARGE) {
        if (block->next) big_give(big_of(block));
        else free(block);
        return;
    }
    Chunk *chunk = (Chunk *)(tag & ~((uintptr_t)CHUNK - 1));
    size_t cls = size_class(tag);
    if (current.general.active == chunk) push(&current.general.bins[cls], block);
    else free_retired_or_remote(chunk, block, cls);
}

void kon_v2_free(void *payload) {
    if (!payload) return;
    Header *block = (Header *)payload - 1;
    uintptr_t tag = block->tag;
#ifdef KON_V2_ALLOC_STATS
    if (tag != LARGE) SUB_BYTES(live_bytes, block_size(size_class(tag)));
#endif
    if ((uintptr_t)current.tiny_tag != tag) {
        free_non_tiny(block, tag);
        return;
    }
    size_t count = current.tiny_count;
    if (count < TINY_CAPACITY) {
        current.slots[count] = block;
        current.tiny_count = count + 1;
    } else {
        push(&current.tiny.bins[0], block);
    }
}

void *kon_v2_realloc(void *payload, uint64_t bytes) {
    if (!payload) return kon_v2_alloc(bytes);
    if (bytes > LIMIT) return NULL;
    Header *block = (Header *)payload - 1;
    if (block->tag == LARGE) {
        if (block->next) return big_grow(block, bytes);
        if ((size_t)bytes >= BIG) {
            /* Leaving libc's sizes: a big block from here on, so later growth stays in place. */
            void *moved = big_alloc(bytes);
            if (!moved) return NULL;
            size_t had = libc_size(block) - sizeof(Header);
            memcpy(moved, payload, had < (size_t)bytes ? had : (size_t)bytes);
            free(block);
            return moved;
        }
        Header *grown = realloc(block, sizeof(Header) + (size_t)bytes);
        if (!grown) return NULL;
        return grown + 1;
    }
    size_t have = block_size(size_class(block->tag)) - sizeof(Header);
    if (bytes <= have) return payload;
    void *moved = kon_v2_alloc(bytes);
    if (!moved) return NULL;
    memcpy(moved, payload, have);
    kon_v2_free(payload);
    return moved;
}
#endif
