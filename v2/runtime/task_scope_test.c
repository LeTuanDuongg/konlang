#include <assert.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <sched.h>
#endif

void *kon_v2_alloc(uint64_t bytes);
static int fail_next;
static void *registry_alloc(uint64_t bytes) {
    if (fail_next && --fail_next == 0) return NULL;
    return kon_v2_alloc(bytes);
}
#define kon_v2_alloc registry_alloc
#include "task_scope.c"
#undef kon_v2_alloc

int kon_v2_channel_recv(KonChannel *channel, void *output);
int kon_v2_channel_send(KonChannel *channel, const void *input);

typedef struct Work {
    KonChannel *wait;
    int id;
} Work;

static int discards;

static void drop_message(void *unused) { (void)unused; }

static void worker(void *value) {
    Work *work = value;
    if (work->wait) {
        int output = -1;
        assert(kon_v2_channel_recv(work->wait, &output) == 0);
    }
    work->id += 1;
}

static void discard(void *value) {
    Work *work = value;
    discards = discards * 10 + work->id;
}

static void send_three(void *context, const KonScopeEndpoint *endpoint) {
    int *sent = context;
    for (int i = 1; i <= 3; i++) {
        int status = kon_v2_channel_send(endpoint->channel, &i);
        assert(status >= 0);
        *sent += status;
    }
}

static void receive_all(void *context, const KonScopeEndpoint *endpoint) {
    int *sum = context;
    int message;
    int status;
    while ((status = kon_v2_channel_recv(endpoint->channel, &message)) == 1) *sum += message;
    assert(status == 0);
}

static int dropped;
static void count_drop(void *unused) {
    (void)unused;
    dropped++;
}

typedef struct OwnedTransfer {
    atomic_bool queued;
    uint64_t recovered;
} OwnedTransfer;

static void send_owned(void *context, const KonScopeEndpoint *endpoint) {
    OwnedTransfer *transfer = context;
    uint64_t *queued = kon_v2_alloc(sizeof *queued);
    uint64_t *pending = kon_v2_alloc(sizeof *pending);
    assert(queued && pending);
    *queued = 11;
    *pending = 29;
    assert(kon_v2_channel_send(endpoint->channel, &queued) == 1);
    atomic_store(&transfer->queued, 1);
    assert(kon_v2_channel_send(endpoint->channel, &pending) == 0);
    transfer->recovered = *pending;
    kon_v2_free(pending);
}

static void leave_queued(void *context, const KonScopeEndpoint *endpoint) {
    (void)endpoint;
    OwnedTransfer *transfer = context;
    while (!atomic_load(&transfer->queued)) {
#ifdef _WIN32
        SwitchToThread();
#else
        sched_yield();
#endif
    }
}

static uint64_t dropped_payload;
static void drop_owned(void *slot) {
    uint64_t *payload;
    memcpy(&payload, slot, sizeof payload);
    dropped_payload += *payload;
    kon_v2_free(payload);
}

static void channel_pair(void) {
    int sent = 0;
    int sum = 0;
    for (int allocation = 1; allocation <= 3; allocation++) {
        fail_next = allocation;
        assert(!kon_v2_channel_pair(sizeof(int), _Alignof(int), 1, send_three, &sent,
                                    receive_all, &sum, count_drop));
        assert(sent == 0 && sum == 0 && dropped == 0);
    }
    assert(kon_v2_channel_pair(sizeof(int), _Alignof(int), 1, send_three, &sent,
                               receive_all, &sum, count_drop));
    assert(sent == 3 && sum == 6 && dropped == 0);
    OwnedTransfer transfer = {0};
    assert(kon_v2_channel_pair(sizeof(void *), _Alignof(void *), 1, send_owned, &transfer,
                               leave_queued, &transfer, drop_owned));
    assert(transfer.recovered == 29 && dropped_payload == 11);
}

typedef struct OwnedInput {
    uint64_t *box;
    const KonScopeEndpoint *wait;
} OwnedInput;

static uint64_t failed_captures, unclaimed_results;

static OwnedInput owned_input(uint64_t value, const KonScopeEndpoint *wait) {
    uint64_t *box = kon_v2_alloc(sizeof *box);
    assert(box);
    *box = value;
    return (OwnedInput){ box, wait };
}

static void drop_capture(void *data) {
    OwnedInput *input = data;
    failed_captures = failed_captures * 10 + *input->box;
    kon_v2_free(input->box);
}

static void drop_output(void *data) {
    uint64_t *box;
    memcpy(&box, data, sizeof box);
    unclaimed_results = unclaimed_results * 10 + *box;
    kon_v2_free(box);
}

static void owned_worker(void *data, void *result) {
    assert((uintptr_t)data % 16 == 0 && (uintptr_t)result % 16 == 0);
    OwnedInput *input = data;
    if (input->wait) {
        uint64_t ignored = 0;
        assert(kon_v2_endpoint_receive(input->wait, &ignored) == 0);
    }
    ++*input->box;
    memcpy(result, &input->box, sizeof input->box);
}

static void owned_tasks(void) {
    KonScope *scope = kon_v2_scope_new();
    assert(scope);
    for (int point = 1; point <= 2; point++) {
        OwnedInput input = owned_input((uint64_t)point, NULL);
        fail_next = point;
        assert(!kon_v2_scope_spawn_owned(scope, owned_worker, &input, sizeof input,
                                         sizeof input.box, drop_capture, drop_output));
    }
    OwnedInput impossible = owned_input(3, NULL);
    assert(!kon_v2_scope_spawn_owned(scope, owned_worker, &impossible, sizeof impossible,
                                     SIZE_MAX, drop_capture, drop_output));
    assert(failed_captures == 123 && unclaimed_results == 0);

    OwnedInput explicit = owned_input(4, NULL);
    KonTask *claimed = kon_v2_scope_spawn_owned(scope, owned_worker, &explicit, sizeof explicit,
                                               sizeof explicit.box, drop_capture, drop_output);
    assert(claimed);
    const KonScopeEndpoint *a = kon_v2_scope_endpoint(scope, 4, 4, 1, NULL);
    const KonScopeEndpoint *b = kon_v2_scope_endpoint(scope, 8, 8, 2, NULL);
    assert(a && b && a != b);
    OwnedInput early = owned_input(5, a);
    OwnedInput late = owned_input(6, b);
    KonTask *early_task = kon_v2_scope_spawn_owned(scope, owned_worker, &early, sizeof early,
                                                   sizeof early.box, drop_capture, drop_output);
    assert(early_task);
    assert(kon_v2_scope_spawn_owned(scope, owned_worker, &late, sizeof late,
                                    sizeof late.box, drop_capture, drop_output));

    KonScope *other = kon_v2_scope_new();
    assert(other);
    uint64_t *result = NULL;
    void *plain = NULL;
    assert(!kon_v2_scope_join_owned(other, claimed, &result) && !result);
    assert(!kon_v2_scope_join(scope, claimed, &plain) && !plain);
    kon_v2_scope_finish(other);
    assert(kon_v2_scope_join_owned(scope, claimed, &result));
    assert(result && *result == 5);
    assert(!kon_v2_scope_join_owned(scope, claimed, &result) && *result == 5);
    kon_v2_free(result);
    kon_v2_endpoint_close(a);
    kon_v2_endpoint_close(a);
    uint64_t *early_res = NULL;
    assert(kon_v2_scope_join_owned(scope, early_task, &early_res));
    assert(early_res && *early_res == 6);
    kon_v2_free(early_res);
    kon_v2_scope_finish(scope);
    assert(unclaimed_results == 7);
}

int main(void) {
    KonScope *scope = kon_v2_scope_new();
    assert(scope);
    fail_next = 1;
    assert(!kon_v2_scope_channel(scope, sizeof(int), _Alignof(int), 1, drop_message));
    KonChannel *channel = kon_v2_scope_channel(scope, sizeof(int), _Alignof(int), 1, drop_message);
    assert(channel);
    Work jobs[] = {{ NULL, 0 }, { channel, 1 }, { channel, 2 }};
    fail_next = 1;
    assert(!kon_v2_scope_spawn(scope, worker, &jobs[0], discard) && jobs[0].id == 0);
    KonTask *first = kon_v2_scope_spawn(scope, worker, &jobs[0], discard);
    assert(first);
    assert(kon_v2_scope_spawn(scope, worker, &jobs[1], discard));
    assert(kon_v2_scope_spawn(scope, worker, &jobs[2], discard));
    void *result = NULL;
    KonScope *other = kon_v2_scope_new();
    assert(other);
    assert(!kon_v2_scope_join(other, first, &result) && result == NULL);
    kon_v2_scope_finish(other);
    assert(kon_v2_scope_join(scope, first, &result));
    assert(result == &jobs[0] && jobs[0].id == 1);
    assert(!kon_v2_scope_join(scope, first, &result));
    kon_v2_scope_finish(scope);
    assert(discards == 32);
    channel_pair();
    owned_tasks();
#ifdef KON_V2_ALLOC_STATS
    uint64_t retained, live;
    extern void kon_test_allocator_stats(uint64_t *retained, uint64_t *live);
    kon_test_allocator_stats(&retained, &live);
    assert(live == 0);
#endif
    puts("Task scope: launch failures, owned joins, multiple channels and reverse cleanup passed");
}
