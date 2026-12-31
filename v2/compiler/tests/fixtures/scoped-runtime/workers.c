#include <stddef.h>
#include <stdint.h>
#include <string.h>
#include "../../../../runtime/task_scope.h"

int kon_v2_channel_send(KonChannel *channel, const void *message);
int kon_v2_channel_recv(KonChannel *channel, void *output);
uint64_t kon_scoped_worker_test(uint64_t seed);
uint64_t *kon_scoped_box(uint64_t value);
uint64_t kon_scoped_unbox(uint64_t *pointer);

typedef struct Work {
    KonChannel *results;
    uint64_t seed;
} Work;

static void worker(void *context) {
    Work *work = context;
    uint64_t result = kon_scoped_worker_test(work->seed);
    kon_v2_channel_send(work->results, &result);
}

static void ignore(void *value) { (void)value; }

static void send_checksum(void *context, const KonScopeEndpoint *endpoint) {
    const uint64_t *seed = context;
    uint64_t result = kon_scoped_worker_test(*seed);
    kon_v2_channel_send(endpoint->channel, &result);
}

typedef struct Received {
    uint64_t checksum;
    int status, closed;
} Received;

static void receive_checksum(void *context, const KonScopeEndpoint *endpoint) {
    Received *out = context;
    out->status = kon_v2_channel_recv(endpoint->channel, &out->checksum);
    uint64_t unused;
    out->closed = kon_v2_channel_recv(endpoint->channel, &unused);
}

int32_t kon_scoped_workers_test(void) {
    enum { COUNT = 8, ITEMS = 1024 };
    KonScope *scope = kon_v2_scope_new();
    if (!scope) return 1;
    KonChannel *results = kon_v2_scope_channel(scope, sizeof(uint64_t), _Alignof(uint64_t), 1, ignore);
    if (!results) {
        kon_v2_scope_finish(scope);
        return 1;
    }
    Work work[COUNT];
    size_t started = 0;
    uint64_t expected = 0;
    for (; started < COUNT; started++) {
        work[started] = (Work){ .results = results, .seed = started * ITEMS };
        if (!kon_v2_scope_spawn(scope, worker, &work[started], ignore)) break;
        expected += work[started].seed * ITEMS + (ITEMS - 1) * ITEMS / 2;
    }
    int32_t failure = started != COUNT;
    uint64_t sum = 0;
    if (!failure) {
        for (size_t i = 0; i < started; i++) {
            uint64_t value;
            if (kon_v2_channel_recv(results, &value) != 1) { failure = 1; break; }
            sum += value;
        }
    }
    kon_v2_scope_finish(scope);
    if (failure || sum != expected) return 1;
    uint64_t seed = 41;
    Received out = {0};
    if (!kon_v2_channel_pair(sizeof(uint64_t), _Alignof(uint64_t), 1, send_checksum, &seed,
                             receive_checksum, &out, ignore)) return 2;
    return out.status != 1 || out.closed != 0 ||
        out.checksum != seed * ITEMS + (ITEMS - 1) * ITEMS / 2;
}

typedef struct OwnedWork {
    uint64_t *seed;
    const KonScopeEndpoint *inbox;
} OwnedWork;

typedef struct OwnedResult {
    uint64_t *value;
    uint64_t *unclaimed;
} OwnedResult;

static void work_owned(void *environment, void *output) {
    OwnedWork *work = environment;
    uint64_t seed = kon_scoped_unbox(work->seed);
    if (work->inbox) {
        uint64_t message;
        if (kon_v2_endpoint_receive(work->inbox, &message) != 0) __builtin_trap();
    }
    OwnedResult result = {kon_scoped_box(seed + 10), NULL};
    memcpy(output, &result, sizeof result);
}

static void drop_seed(void *environment) {
    OwnedWork *work = environment;
    kon_scoped_unbox(work->seed);
}

static void dispose_result(void *storage) {
    OwnedResult result;
    memcpy(&result, storage, sizeof result);
    uint64_t value = kon_scoped_unbox(result.value);
    if (result.unclaimed) *result.unclaimed = *result.unclaimed * 100 + value;
}

typedef struct FixtureInput {
    uint64_t unclaimed;
    int32_t status;
} FixtureInput;

typedef struct WaitingWork {
    OwnedWork work;
    uint64_t *unclaimed;
} WaitingWork;

static void work_waiting(void *environment, void *output) {
    WaitingWork *waiting = environment;
    work_owned(&waiting->work, output);
    OwnedResult *result = output;
    result->unclaimed = waiting->unclaimed;
}

static void own_task_scope(void *environment, KonScope *scope) {
    FixtureInput *fixture = environment;
    const KonScopeEndpoint *a = kon_v2_scope_endpoint(scope, sizeof(uint64_t), _Alignof(uint64_t), 1, NULL);
    const KonScopeEndpoint *b = kon_v2_scope_endpoint(scope, sizeof(uint64_t), _Alignof(uint64_t), 3, NULL);
    fixture->status = 3;
    if (!a || !b || a == b) return;
    OwnedWork root = { kon_scoped_box(7), NULL };
    KonTask *joined = kon_v2_scope_spawn_owned(scope, work_owned, &root, sizeof root,
                                              sizeof(OwnedResult), drop_seed, dispose_result);
    if (!joined) return;
    const KonScopeEndpoint *channels[] = {a, b};
    for (size_t i = 0; i < 2; i++) {
        WaitingWork waiting = {{kon_scoped_box(8 + i), channels[i]}, &fixture->unclaimed};
        if (!kon_v2_scope_spawn_owned(scope, work_waiting, &waiting, sizeof waiting,
                                      sizeof(OwnedResult), drop_seed, dispose_result)) return;
    }
    OwnedResult output;
    if (!kon_v2_scope_join_owned(scope, joined, &output)) return;
    fixture->status = kon_scoped_unbox(output.value) == 17 ? 0 : 4;
}

int32_t kon_scoped_owned_tasks_test(void) {
    FixtureInput fixture = {0};
    if (!kon_v2_scope_run(own_task_scope, &fixture)) return 5;
    if (fixture.status != 0) return fixture.status;
    return fixture.unclaimed == 1918 ? 0 : 6;
}
