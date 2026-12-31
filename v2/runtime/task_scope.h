#ifndef KON_V2_TASK_SCOPE_H
#define KON_V2_TASK_SCOPE_H

#include <stddef.h>

typedef struct KonChannel KonChannel;
typedef struct KonScope KonScope;
typedef struct KonTask KonTask;

typedef struct KonScopeEndpoint {
    KonChannel *channel;
} KonScopeEndpoint;

typedef void (*KonChannelWorker)(void *captures, const KonScopeEndpoint *endpoint);
typedef void (*KonOwnedWorker)(void *captures, void *result);
typedef void (*KonScopeBody)(void *captures, KonScope *scope);

KonScope *kon_v2_scope_new(void);
KonTask *kon_v2_scope_spawn(KonScope *scope, void (*worker)(void *),
                            void *context, void (*discard)(void *));
int kon_v2_scope_join(KonScope *scope, KonTask *task, void **context);
/* Takes the initialized captures even if launch fails. A successful worker
   consumes them and initializes the result before returning. */
KonTask *kon_v2_scope_spawn_owned(KonScope *scope, KonOwnedWorker worker,
                                 void *captures, size_t capture_bytes, size_t result_bytes,
                                 void (*drop_captures)(void *), void (*drop_result)(void *));
/* Transfers the result into uninitialized output after a successful join. */
int kon_v2_scope_join_owned(KonScope *scope, KonTask *task, void *result);
KonChannel *kon_v2_scope_channel(KonScope *scope, size_t bytes, size_t alignment,
                                 size_t capacity, void (*drop)(void *));
const KonScopeEndpoint *kon_v2_scope_endpoint(KonScope *scope, size_t bytes, size_t alignment,
                                             size_t capacity, void (*drop)(void *));
void kon_v2_scope_finish(KonScope *scope);
int kon_v2_scope_run(KonScopeBody body, void *captures);

int kon_v2_channel_pair(size_t bytes, size_t alignment, size_t capacity,
                        KonChannelWorker sender, void *sender_captures,
                        KonChannelWorker receiver, void *receiver_captures,
                        void (*drop)(void *));
int kon_v2_endpoint_send(const KonScopeEndpoint *endpoint, const void *input);
int kon_v2_endpoint_receive(const KonScopeEndpoint *endpoint, void *output);
void kon_v2_endpoint_close(const KonScopeEndpoint *endpoint);

#endif
