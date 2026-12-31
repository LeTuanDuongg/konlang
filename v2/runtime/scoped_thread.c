#include <stdatomic.h>
#include <stdint.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <process.h>
#else
#include <pthread.h>
#endif

void *kon_v2_alloc(uint64_t bytes);
void kon_v2_free(void *payload);

typedef struct KonThread {
    void (*entry)(void *context);
    void *context;
#ifdef _WIN32
    HANDLE handle;
#else
    pthread_t handle;
#endif
} KonThread;

#ifdef _WIN32
static unsigned __stdcall thread_entry(void *data) {
    KonThread *thread = data;
    thread->entry(thread->context);
    return 0;
}
#else
static void *thread_entry(void *data) {
    KonThread *thread = data;
    thread->entry(thread->context);
    return NULL;
}
#endif

/* The context stays owned by the caller if the launch fails. A successful
   launch gives the entry sole access to it until the caller joins. */
KonThread *kon_v2_thread_start(void (*entry)(void *), void *context) {
    KonThread *thread = kon_v2_alloc(sizeof *thread);
    if (!thread) return NULL;
    thread->entry = entry;
    thread->context = context;
#ifdef _WIN32
    thread->handle = (HANDLE)_beginthreadex(NULL, 0, thread_entry, thread, 0, NULL);
    if (thread->handle) return thread;
#else
    if (pthread_create(&thread->handle, NULL, thread_entry, thread) == 0) return thread;
#endif
    kon_v2_free(thread);
    return NULL;
}

/* Consumes the joinable handle only on success. The caller can read the
   result and release the context after a successful join. */
int kon_v2_thread_join(KonThread *thread) {
#ifdef _WIN32
    if (WaitForSingleObject(thread->handle, INFINITE) != WAIT_OBJECT_0) return 0;
    CloseHandle(thread->handle);
#else
    if (pthread_join(thread->handle, NULL) != 0) return 0;
#endif
    kon_v2_free(thread);
    return 1;
}

/* Both callback environments stay borrowed from the waiting scope. */
int kon_v2_thread_pair(void (*first)(void *), void *first_context,
                       void (*second)(void *), void *second_context) {
    KonThread *thread = kon_v2_thread_start(first, first_context);
    if (!thread) return 0;
    second(second_context);
    if (!kon_v2_thread_join(thread)) __builtin_trap();
    return 1;
}

/* I3 parallelFor: `body` runs once per element of a contiguous buffer, on the caller and up to `workers` - 1 helpers.
   Each takes the next run of elements when it has finished one, so costly elements do not leave the others idle. The
   caller works too and returns when every element is done and no helper is inside the loop, so the borrowed buffer
   outlives them all. Helpers that have not begun by then, or cannot start, are not needed: nothing waits for them, and
   a parallelFor inside another cannot block. On Windows they are the process's own pool threads, which outlive the
   call; elsewhere each call starts its threads. */
typedef struct KonParallelLoop {
    void (*body)(void *);
    /* Or a body that also reads `shared`. */
    void (*body_shared)(void *, const void *);
    /* Or either of them that also takes the element's index. */
    void (*body_index)(void *, uint64_t);
    void (*body_shared_index)(void *, uint64_t, const void *);
    const void *shared;
    unsigned char *data;
    uint64_t stride, count, run;
    _Alignas(64) _Atomic uint64_t next;
} KonParallelLoop;

static void kon_parallel_work(void *context) {
    KonParallelLoop *loop = context;
    while (atomic_load_explicit(&loop->next, memory_order_relaxed) < loop->count) {
        uint64_t at = atomic_fetch_add_explicit(&loop->next, loop->run, memory_order_relaxed);
        if (at >= loop->count) return;
        uint64_t end = loop->count - at < loop->run ? loop->count : at + loop->run;
        if (loop->body) for (; at < end; at++) loop->body(loop->data + at * loop->stride);
        else if (loop->body_index) for (; at < end; at++) loop->body_index(loop->data + at * loop->stride, at);
        else if (loop->body_shared_index) for (; at < end; at++) loop->body_shared_index(loop->data + at * loop->stride, at, loop->shared);
        else for (; at < end; at++) loop->body_shared(loop->data + at * loop->stride, loop->shared);
    }
}

#ifdef _WIN32
static void CALLBACK kon_parallel_helper(PTP_CALLBACK_INSTANCE instance, void *context, PTP_WORK work) {
    (void)instance;
    (void)work;
    kon_parallel_work(context);
}
#endif

static int parallel_run(KonParallelLoop loop, uint64_t workers) {
    enum { MAX_WORKERS = 64, RUNS_EACH = 16 };
    if (workers > MAX_WORKERS) workers = MAX_WORKERS;
    if (workers > loop.count) workers = loop.count;
    loop.run = loop.count;
    if (workers < 2) {
        kon_parallel_work(&loop);
        return 1;
    }
    loop.run = loop.count / (workers * RUNS_EACH);
    if (loop.run == 0) loop.run = 1;
#ifdef _WIN32
    PTP_WORK work = CreateThreadpoolWork(kon_parallel_helper, &loop, NULL);
    if (work) for (uint64_t w = 1; w < workers; w++) SubmitThreadpoolWork(work);
    kon_parallel_work(&loop);
    if (work) {
        WaitForThreadpoolWorkCallbacks(work, TRUE);
        CloseThreadpoolWork(work);
    }
#else
    KonThread *threads[MAX_WORKERS];
    for (uint64_t w = 1; w < workers; w++) threads[w] = kon_v2_thread_start(kon_parallel_work, &loop);
    kon_parallel_work(&loop);
    for (uint64_t w = 1; w < workers; w++) {
        if (threads[w] && !kon_v2_thread_join(threads[w])) __builtin_trap();
    }
#endif
    return 1;
}

int kon_v2_parallel_for(void (*body)(void *), void *data, uint64_t count, uint64_t stride, uint64_t workers) {
    return parallel_run((KonParallelLoop){ .body = body, .data = data, .stride = stride, .count = count }, workers);
}

int kon_v2_parallel_for_shared(void (*body)(void *, const void *), void *data, uint64_t count, uint64_t stride,
                               uint64_t workers, const void *shared) {
    return parallel_run((KonParallelLoop){ .body_shared = body, .shared = shared, .data = data, .stride = stride,
                                           .count = count }, workers);
}

int kon_v2_parallel_for_index(void (*body)(void *, uint64_t), void *data, uint64_t count, uint64_t stride, uint64_t workers) {
    return parallel_run((KonParallelLoop){ .body_index = body, .data = data, .stride = stride, .count = count }, workers);
}

int kon_v2_parallel_for_shared_index(void (*body)(void *, uint64_t, const void *), void *data, uint64_t count,
                                     uint64_t stride, uint64_t workers, const void *shared) {
    return parallel_run((KonParallelLoop){ .body_shared_index = body, .shared = shared, .data = data, .stride = stride,
                                           .count = count }, workers);
}
