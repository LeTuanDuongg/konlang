#include <stddef.h>
#include <stdint.h>
#include <string.h>
#include "task_scope.h"

typedef struct KonThread KonThread;

void *kon_v2_alloc(uint64_t bytes);
void kon_v2_free(void *payload);
KonThread *kon_v2_thread_start(void (*entry)(void *), void *context);
int kon_v2_thread_join(KonThread *thread);
KonChannel *kon_v2_channel_new(size_t bytes, size_t alignment, size_t capacity);
void kon_v2_channel_close(KonChannel *channel);
void kon_v2_channel_dispose(KonChannel *channel, void (*drop)(void *));
int kon_v2_channel_send(KonChannel *channel, const void *input);
int kon_v2_channel_recv(KonChannel *channel, void *output);

struct KonTask {
    KonScope *scope;
    KonTask *previous;
    KonThread *thread;
    void *context;
    void (*discard)(void *);
};

typedef struct ChannelRegistration {
    struct ChannelRegistration *previous;
    KonScopeEndpoint endpoint;
    void (*drop)(void *);
} ChannelRegistration;

struct KonScope {
    KonTask *tasks;
    ChannelRegistration *channels;
};

/* Scope registration belongs to the caller. Workers only see their own
   context and borrow synchronized channel endpoints. */
KonScope *kon_v2_scope_new(void) {
    KonScope *scope = kon_v2_alloc(sizeof *scope);
    if (scope) *scope = (KonScope){0};
    return scope;
}

KonTask *kon_v2_scope_spawn(KonScope *scope, void (*worker)(void *),
                            void *context, void (*discard)(void *)) {
    KonTask *task = kon_v2_alloc(sizeof *task);
    if (!task) return NULL;
    KonThread *thread = kon_v2_thread_start(worker, context);
    if (!thread) {
        kon_v2_free(task);
        return NULL;
    }
    *task = (KonTask){ scope, scope->tasks, thread, context, discard };
    scope->tasks = task;
    return task;
}

static int join_context(KonScope *scope, KonTask *task, void **context) {
    if (task->scope != scope || !task->thread) return 0;
    if (!kon_v2_thread_join(task->thread)) __builtin_trap();
    task->thread = NULL;
    *context = task->context;
    task->context = NULL;
    return 1;
}

typedef struct OwnedWork {
    KonOwnedWorker worker;
    void (*drop_result)(void *);
    size_t result_bytes;
    unsigned char *captures;
    unsigned char *result;
} OwnedWork;

static void run_owned(void *context) {
    OwnedWork *work = context;
    work->worker(work->captures, work->result);
}

static void discard_owned(void *context) {
    OwnedWork *work = context;
    if (work->drop_result) work->drop_result(work->result);
    kon_v2_free(work);
}

int kon_v2_scope_join(KonScope *scope, KonTask *task, void **context) {
    if (task->discard == discard_owned) return 0;
    return join_context(scope, task, context);
}

KonTask *kon_v2_scope_spawn_owned(KonScope *scope, KonOwnedWorker worker,
                                 void *captures, size_t capture_bytes, size_t result_bytes,
                                 void (*drop_captures)(void *), void (*drop_result)(void *)) {
    /* The runtime allocator guarantees 16-byte alignment. Give both values
       aligned storage and keep them alive until the registered join. */
    const size_t prefix = (sizeof(OwnedWork) + 15) & ~(size_t)15;
    const size_t limit = (size_t)PTRDIFF_MAX - 64;
    if (capture_bytes <= limit - prefix - 15) {
        size_t result_offset = prefix + ((capture_bytes + 15) & ~(size_t)15);
        if (result_bytes <= limit - result_offset) {
            OwnedWork *work = kon_v2_alloc(result_offset + result_bytes);
            if (work) {
                unsigned char *base = (unsigned char *)work;
                *work = (OwnedWork){ worker, drop_result, result_bytes, base + prefix, base + result_offset };
                if (capture_bytes) memcpy(work->captures, captures, capture_bytes);
                KonTask *task = kon_v2_scope_spawn(scope, run_owned, work, discard_owned);
                if (task) return task;
                kon_v2_free(work);
            }
        }
    }
    if (drop_captures) drop_captures(captures);
    return NULL;
}

int kon_v2_scope_join_owned(KonScope *scope, KonTask *task, void *result) {
    if (task->discard != discard_owned) return 0;
    void *context;
    if (!join_context(scope, task, &context)) return 0;
    OwnedWork *work = context;
    if (work->result_bytes) memcpy(result, work->result, work->result_bytes);
    kon_v2_free(work);
    return 1;
}

const KonScopeEndpoint *kon_v2_scope_endpoint(KonScope *scope, size_t size, size_t alignment,
                                             size_t capacity, void (*drop)(void *)) {
    ChannelRegistration *entry = kon_v2_alloc(sizeof *entry);
    if (!entry) return NULL;
    KonChannel *channel = kon_v2_channel_new(size, alignment, capacity);
    if (!channel) {
        kon_v2_free(entry);
        return NULL;
    }
    *entry = (ChannelRegistration){ scope->channels, { channel }, drop };
    scope->channels = entry;
    return &entry->endpoint;
}

KonChannel *kon_v2_scope_channel(KonScope *scope, size_t size, size_t alignment,
                                 size_t capacity, void (*drop)(void *)) {
    const KonScopeEndpoint *endpoint = kon_v2_scope_endpoint(scope, size, alignment, capacity, drop);
    return endpoint ? endpoint->channel : NULL;
}

void kon_v2_scope_finish(KonScope *scope) {
    for (ChannelRegistration *entry = scope->channels; entry; entry = entry->previous) {
        kon_v2_channel_close(entry->endpoint.channel);
    }
    while (scope->tasks) {
        KonTask *task = scope->tasks;
        void *context;
        if (join_context(scope, task, &context)) task->discard(context);
        scope->tasks = task->previous;
        kon_v2_free(task);
    }
    while (scope->channels) {
        ChannelRegistration *entry = scope->channels;
        kon_v2_channel_dispose(entry->endpoint.channel, entry->drop);
        scope->channels = entry->previous;
        kon_v2_free(entry);
    }
    kon_v2_free(scope);
}

int kon_v2_scope_run(KonScopeBody body, void *captures) {
    KonScope *scope = kon_v2_scope_new();
    if (!scope) return 0;
    body(captures, scope);
    kon_v2_scope_finish(scope);
    return 1;
}

typedef struct ChannelProducer {
    KonChannelWorker worker;
    void *captures;
    KonScopeEndpoint endpoint;
} ChannelProducer;

static void produce(void *data) {
    ChannelProducer *producer = data;
    producer->worker(producer->captures, &producer->endpoint);
    kon_v2_channel_close(producer->endpoint.channel);
}

static void retain_stack_context(void *unused) { (void)unused; }

int kon_v2_channel_pair(size_t bytes, size_t alignment, size_t capacity,
                        KonChannelWorker sender, void *sender_captures,
                        KonChannelWorker receiver, void *receiver_captures,
                        void (*drop)(void *)) {
    KonScope *scope = kon_v2_scope_new();
    if (!scope) return 0;
    KonChannel *channel = kon_v2_scope_channel(scope, bytes, alignment, capacity, drop);
    if (!channel) {
        kon_v2_scope_finish(scope);
        return 0;
    }
    ChannelProducer producer = { sender, sender_captures, { channel } };
    int started = kon_v2_scope_spawn(scope, produce, &producer, retain_stack_context) != NULL;
    if (started) {
        KonScopeEndpoint endpoint = { channel };
        receiver(receiver_captures, &endpoint);
    }
    kon_v2_scope_finish(scope);
    return started;
}

int kon_v2_endpoint_send(const KonScopeEndpoint *endpoint, const void *input) {
    return kon_v2_channel_send(endpoint->channel, input);
}

int kon_v2_endpoint_receive(const KonScopeEndpoint *endpoint, void *output) {
    int status = kon_v2_channel_recv(endpoint->channel, output);
    if (status < 0) __builtin_trap();
    return status;
}

int kon_v2_channel_try_recv(KonChannel *channel, void *output);

/* I3 select: a non-blocking receive; 1 on a message, 0 when none is queued. */
int kon_v2_endpoint_try_receive(const KonScopeEndpoint *endpoint, void *output) {
    return kon_v2_channel_try_recv(endpoint->channel, output);
}

void kon_v2_endpoint_close(const KonScopeEndpoint *endpoint) {
    if (endpoint && endpoint->channel) kon_v2_channel_close(endpoint->channel);
}
