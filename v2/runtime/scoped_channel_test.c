#include <assert.h>
#include <stdatomic.h>
#include <stdio.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <pthread.h>
#include <sched.h>
#endif

static atomic_uint waiting;
#ifdef _WIN32
static BOOL report_wait(PCONDITION_VARIABLE condition, PSRWLOCK lock, DWORD timeout, ULONG flags) {
    atomic_fetch_add(&waiting, 1);
    return SleepConditionVariableSRW(condition, lock, timeout, flags);
}
#define SleepConditionVariableSRW report_wait
#else
static int report_wait(pthread_cond_t *condition, pthread_mutex_t *lock) {
    atomic_fetch_add(&waiting, 1);
    return pthread_cond_wait(condition, lock);
}
#define pthread_cond_wait report_wait
#endif

#include "scoped_channel.c"
#include "scoped_thread.c"

static void ignore(void *value) { (void)value; }

typedef struct Worker {
    KonChannel *queue;
    uint64_t start, stop;
    unsigned char *delivered;
} Worker;

enum { MESSAGES = 40000 };
static unsigned char delivered[2][MESSAGES];

static void produce(void *context) {
    Worker *worker = context;
    for (uint64_t i = worker->start; i < worker->stop; i++) {
        assert(kon_v2_channel_send(worker->queue, &i) == 1);
    }
}

static void consume(void *context) {
    Worker *worker = context;
    uint64_t value;
    int status;
    while ((status = kon_v2_channel_recv(worker->queue, &value)) == 1) {
        assert(value < MESSAGES);
        assert(!worker->delivered[value]);
        worker->delivered[value] = 1;
    }
    assert(status == 0);
}

static void concurrent(void) {
    KonChannel *queue = kon_v2_channel_new(sizeof(uint64_t), _Alignof(uint64_t), 11);
    assert(queue);
    Worker producers[] = {
        { .queue = queue, .stop = MESSAGES / 2 },
        { .queue = queue, .start = MESSAGES / 2, .stop = MESSAGES },
    };
    Worker consumers[] = {
        { .queue = queue, .delivered = delivered[0] },
        { .queue = queue, .delivered = delivered[1] },
    };
    KonThread *a = kon_v2_thread_start(consume, &consumers[0]);
    KonThread *b = kon_v2_thread_start(consume, &consumers[1]);
    KonThread *c = kon_v2_thread_start(produce, &producers[0]);
    KonThread *d = kon_v2_thread_start(produce, &producers[1]);
    assert(a && b && c && d);
    assert(kon_v2_thread_join(c) && kon_v2_thread_join(d));
    kon_v2_channel_close(queue);
    assert(kon_v2_thread_join(a) && kon_v2_thread_join(b));
    for (size_t i = 0; i < MESSAGES; i++) assert(delivered[0][i] + delivered[1][i] == 1);
    kon_v2_channel_dispose(queue, ignore);
}

typedef struct CloseTest {
    KonChannel *queue;
    uint64_t payload;
    int result, send;
} CloseTest;

static void close_op(void *context) {
    CloseTest *test = context;
    if (test->send) test->result = kon_v2_channel_send(test->queue, &test->payload);
    else test->result = kon_v2_channel_recv(test->queue, &test->payload);
}

static void close_wakes(int send) {
    KonChannel *queue = kon_v2_channel_new(sizeof(uint64_t), _Alignof(uint64_t), 1);
    assert(queue);
    uint64_t original = 78;
    if (send) assert(kon_v2_channel_send(queue, &original) == 1);
    atomic_store(&waiting, 0);
    CloseTest test = { .queue = queue, .payload = 42, .result = -2, .send = send };
    KonThread *thread = kon_v2_thread_start(close_op, &test);
    assert(thread);
    while (!atomic_load(&waiting)) {
#ifdef _WIN32
        SwitchToThread();
#else
        sched_yield();
#endif
    }
    kon_v2_channel_close(queue);
    kon_v2_channel_close(queue);
    assert(kon_v2_thread_join(thread));
    assert(test.result == 0 && test.payload == 42);
    uint64_t received = 0;
    if (send) assert(kon_v2_channel_recv(queue, &received) == 1 && received == original);
    assert(kon_v2_channel_recv(queue, &received) == 0);
    kon_v2_channel_dispose(queue, ignore);
}

static uint64_t dropped;
static void drop_pointer(void *slot) {
    uint64_t *value;
    memcpy(&value, slot, sizeof value);
    dropped = dropped * 10 + *value;
    kon_v2_free(value);
}

static void leftovers(void) {
    KonChannel *queue = kon_v2_channel_new(sizeof(void *), _Alignof(void *), 3);
    assert(queue);
    for (uint64_t i = 1; i <= 3; i++) {
        uint64_t *item = kon_v2_alloc(sizeof *item);
        assert(item);
        *item = i;
        assert(kon_v2_channel_send(queue, &item) == 1);
    }
    kon_v2_channel_close(queue);
    kon_v2_channel_dispose(queue, drop_pointer);
    assert(dropped == 123);
}

#ifdef KON_V2_ALLOC_STATS
void kon_test_allocator_stats(uint64_t *retained, uint64_t *live);
#endif

int main(void) {
    assert(!kon_v2_channel_new(1, 1, 0));
    assert(!kon_v2_channel_new(1, 3, 1));
    assert(!kon_v2_channel_new(16, 16, SIZE_MAX));
    concurrent();
    close_wakes(1);
    close_wakes(0);
    leftovers();
#ifdef KON_V2_ALLOC_STATS
    uint64_t retained, live;
    kon_test_allocator_stats(&retained, &live);
    assert(live == 0);
#endif
    puts("Channels: 40,000 concurrent transfers, both close wakes and FIFO drop passed");
}
