#include <stddef.h>
#include <stdint.h>
#include <string.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
typedef SRWLOCK Mutex;
typedef CONDITION_VARIABLE Condition;
static void enter(Mutex *mutex) { AcquireSRWLockExclusive(mutex); }
static void leave(Mutex *mutex) { ReleaseSRWLockExclusive(mutex); }
static int wait_for(Condition *condition, Mutex *mutex) {
    return SleepConditionVariableSRW(condition, mutex, INFINITE, 0);
}
static void notify_one(Condition *condition) { WakeConditionVariable(condition); }
static void notify_all(Condition *condition) { WakeAllConditionVariable(condition); }
#else
#include <pthread.h>
typedef pthread_mutex_t Mutex;
typedef pthread_cond_t Condition;
static void enter(Mutex *mutex) { pthread_mutex_lock(mutex); }
static void leave(Mutex *mutex) { pthread_mutex_unlock(mutex); }
static int wait_for(Condition *condition, Mutex *mutex) { return pthread_cond_wait(condition, mutex) == 0; }
static void notify_one(Condition *condition) { pthread_cond_signal(condition); }
static void notify_all(Condition *condition) { pthread_cond_broadcast(condition); }
#endif

void *kon_v2_alloc(uint64_t bytes);
void kon_v2_free(void *payload);

typedef struct KonChannel {
    Mutex mutex;
    Condition readable, writable;
    unsigned char *data;
    size_t bytes, stride, capacity;
    size_t read, write, count;
    int closed;
} KonChannel;

static size_t advance(const KonChannel *channel, size_t index) {
    return index + 1 == channel->capacity ? 0 : index + 1;
}

KonChannel *kon_v2_channel_new(size_t bytes, size_t alignment, size_t capacity) {
    if (!capacity || !alignment || alignment > 16 || (alignment & (alignment - 1))) return NULL;
    if (bytes > SIZE_MAX - alignment) return NULL;
    size_t stride = bytes ? (bytes + alignment - 1) & ~(alignment - 1) : 1;
    if (capacity > SIZE_MAX / stride) return NULL;
    KonChannel *channel = kon_v2_alloc(sizeof *channel);
    if (!channel) return NULL;
    *channel = (KonChannel){ .bytes = bytes, .stride = stride, .capacity = capacity };
    channel->data = kon_v2_alloc(stride * capacity);
    if (!channel->data) {
        kon_v2_free(channel);
        return NULL;
    }
#ifdef _WIN32
    InitializeSRWLock(&channel->mutex);
    InitializeConditionVariable(&channel->readable);
    InitializeConditionVariable(&channel->writable);
#else
    if (pthread_mutex_init(&channel->mutex, NULL) != 0) goto free_storage;
    if (pthread_cond_init(&channel->readable, NULL) != 0) goto free_mutex;
    if (pthread_cond_init(&channel->writable, NULL) != 0) goto free_readable;
#endif
    return channel;
#ifndef _WIN32
free_readable:
    pthread_cond_destroy(&channel->readable);
free_mutex:
    pthread_mutex_destroy(&channel->mutex);
free_storage:
    kon_v2_free(channel->data);
    kon_v2_free(channel);
    return NULL;
#endif
}

/* 1 transfers the message, 0 reports a closed channel and -1 a wait failure.
   On either failure the caller still owns the input bytes. */
int kon_v2_channel_send(KonChannel *channel, const void *input) {
    enter(&channel->mutex);
    while (!channel->closed && channel->count == channel->capacity) {
        if (!wait_for(&channel->writable, &channel->mutex)) {
            leave(&channel->mutex);
            return -1;
        }
    }
    if (channel->closed) {
        leave(&channel->mutex);
        return 0;
    }
    if (channel->bytes) memcpy(channel->data + channel->write * channel->stride, input, channel->bytes);
    channel->write = advance(channel, channel->write);
    channel->count++;
    notify_one(&channel->readable);
    leave(&channel->mutex);
    return 1;
}

/* A successful receive transfers one message to uninitialized output. */
int kon_v2_channel_recv(KonChannel *channel, void *output) {
    enter(&channel->mutex);
    while (!channel->closed && !channel->count) {
        if (!wait_for(&channel->readable, &channel->mutex)) {
            leave(&channel->mutex);
            return -1;
        }
    }
    if (!channel->count) {
        leave(&channel->mutex);
        return 0;
    }
    if (channel->bytes) memcpy(output, channel->data + channel->read * channel->stride, channel->bytes);
    channel->read = advance(channel, channel->read);
    channel->count--;
    notify_one(&channel->writable);
    leave(&channel->mutex);
    return 1;
}

/* I3 select: never blocks. 1 transfers one message to uninitialized output; 0 means nothing is
   queued now (the channel may be open or closed). */
int kon_v2_channel_try_recv(KonChannel *channel, void *output) {
    enter(&channel->mutex);
    if (!channel->count) {
        leave(&channel->mutex);
        return 0;
    }
    if (channel->bytes) memcpy(output, channel->data + channel->read * channel->stride, channel->bytes);
    channel->read = advance(channel, channel->read);
    channel->count--;
    notify_one(&channel->writable);
    leave(&channel->mutex);
    return 1;
}

void kon_v2_channel_close(KonChannel *channel) {
    enter(&channel->mutex);
    channel->closed = 1;
    notify_all(&channel->writable);
    notify_all(&channel->readable);
    leave(&channel->mutex);
}

/* The scope closes first and joins everyone before disposing of the queue. */
void kon_v2_channel_dispose(KonChannel *channel, void (*drop)(void *)) {
    while (channel->count) {
        if (drop) drop(channel->data + channel->read * channel->stride);
        channel->read = advance(channel, channel->read);
        channel->count--;
    }
#ifndef _WIN32
    pthread_cond_destroy(&channel->writable);
    pthread_cond_destroy(&channel->readable);
    pthread_mutex_destroy(&channel->mutex);
#endif
    kon_v2_free(channel->data);
    kon_v2_free(channel);
}
