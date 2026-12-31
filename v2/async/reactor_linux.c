/* epoll reactor with the same completion contract as reactor_win.c
 * (docs/v3/language/ASYNC_MODEL.md). Readiness is turned into completions:
 * every accepted operation produces exactly one completion, Done, Canceled
 * or Failed, delivered in FIFO order by kon_reactor_next. */
#define _GNU_SOURCE
#include <errno.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/epoll.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <arpa/inet.h>
#include <time.h>
#include <unistd.h>
#include <fcntl.h>

enum { KIND_TIMER = 1, KIND_RECV = 2, KIND_SEND = 3 };
enum { SLOT_FREE = 0, SLOT_PENDING = 1, SLOT_COMPLETE = 2 };
enum { OP_PENDING = 0, OP_DONE = 1, OP_CANCELED = 2, OP_FAILED = 3 };
#define BUFFER_CAPACITY 4096u
#define FD_LIMIT 1048576u

typedef struct op {
    uint32_t generation, next_wait, prev_timer, next_timer;
    int kind, state, status, cancel_requested, queued, waiting, abandoned;
    int fd;
    uint32_t bytes;
    uint64_t user_a, user_b, deadline;
    char buffer[BUFFER_CAPACITY];
} op;

typedef struct reactor {
    int epoll;
    uint32_t capacity, outstanding, held;
    op *ops;
    uint32_t *free_slots, free_count;
    uint32_t *done, done_head, done_count; /* completion FIFO of slot+1 */
    uint32_t *fd_head, *fd_tail;           /* per-fd waiting list of slot+1 */
    uint32_t timers;                       /* timer list of slot+1 */
    char staged[BUFFER_CAPACITY];
    uint32_t staged_length;
} reactor;

static reactor *as_reactor(uint64_t handle) { return (reactor *)(uintptr_t)handle; }

uint64_t kon_reactor_now_us(void) {
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    return (uint64_t)now.tv_sec * 1000000u + (uint64_t)now.tv_nsec / 1000u;
}

uint64_t kon_reactor_peak_bytes(void) {
    struct rusage usage;
    if (getrusage(RUSAGE_SELF, &usage) != 0) return 0;
    return (uint64_t)usage.ru_maxrss * 1024u;
}

static op *lookup(reactor *r, uint64_t id) {
    if (!r || id == 0) return NULL;
    uint64_t slot = id & 0xffffffffu;
    if (slot == 0 || slot > r->capacity) return NULL;
    op *o = &r->ops[slot - 1];
    if (o->state == SLOT_FREE || o->generation != (uint32_t)(id >> 32)) return NULL;
    return o;
}

static uint32_t slot_of(reactor *r, op *o) { return (uint32_t)(o - r->ops) + 1; }
static void free_slot(reactor *r, op *o) {
    o->state = SLOT_FREE;
    r->free_slots[r->free_count++] = (uint32_t)(o - r->ops);
    r->held -= 1;
}

static uint64_t id_of(reactor *r, op *o) { return ((uint64_t)o->generation << 32) | slot_of(r, o); }

static void free_slot(reactor *r, op *o) {
    o->state = SLOT_FREE;
    r->free_slots[r->free_count++] = slot_of(r, o) - 1;
    r->held -= 1;
}

static void finish(reactor *r, op *o, int status) {
    o->status = status;
    o->queued = 1;
    r->done[(r->done_head + r->done_count) % r->capacity] = slot_of(r, o);
    r->done_count += 1;
}

static void unwait(reactor *r, op *o) {
    if (!o->waiting) return;
    uint32_t me = slot_of(r, o), prev = 0, at = r->fd_head[o->fd];
    while (at && at != me) { prev = at; at = r->ops[at - 1].next_wait; }
    if (!at) return;
    if (prev) r->ops[prev - 1].next_wait = o->next_wait; else r->fd_head[o->fd] = o->next_wait;
    if (r->fd_tail[o->fd] == me) r->fd_tail[o->fd] = prev;
    o->next_wait = 0;
    o->waiting = 0;
}

static void untimer(reactor *r, op *o) {
    if (o->prev_timer) r->ops[o->prev_timer - 1].next_timer = o->next_timer; else if (r->timers == slot_of(r, o)) r->timers = o->next_timer;
    if (o->next_timer) r->ops[o->next_timer - 1].prev_timer = o->prev_timer;
    o->prev_timer = o->next_timer = 0;
}

/* Attempts one waiting operation. Returns 1 when it completed. */
static int attempt(reactor *r, op *o) {
    ssize_t n = o->kind == KIND_RECV
        ? recv(o->fd, o->buffer, BUFFER_CAPACITY, MSG_DONTWAIT)
        : send(o->fd, o->buffer, o->bytes, MSG_DONTWAIT | MSG_NOSIGNAL);
    if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR)) return 0;
    unwait(r, o);
    o->bytes = n < 0 ? 0 : (uint32_t)n;
    finish(r, o, n < 0 ? OP_FAILED : OP_DONE);
    return 1;
}

static void try_fd(reactor *r, int fd) {
    uint32_t at = r->fd_head[fd];
    while (at) {
        uint32_t next = r->ops[at - 1].next_wait;
        attempt(r, &r->ops[at - 1]);
        at = next;
    }
}

uint64_t kon_reactor_open(uint32_t capacity) {
    if (capacity == 0 || capacity > (1u << 20)) return 0;
    reactor *r = calloc(1, sizeof *r);
    if (!r) return 0;
    r->ops = calloc(capacity, sizeof *r->ops);
    r->free_slots = calloc(capacity, sizeof *r->free_slots);
    r->done = calloc(capacity, sizeof *r->done);
    r->fd_head = calloc(FD_LIMIT, sizeof *r->fd_head);
    r->fd_tail = calloc(FD_LIMIT, sizeof *r->fd_tail);
    r->epoll = epoll_create1(EPOLL_CLOEXEC);
    if (!r->ops || !r->free_slots || !r->done || !r->fd_head || !r->fd_tail || r->epoll < 0) {
        if (r->epoll >= 0) close(r->epoll);
        free(r->ops); free(r->free_slots); free(r->done); free(r->fd_head); free(r->fd_tail); free(r);
        return 0;
    }
    r->capacity = capacity;
    for (uint32_t i = 0; i < capacity; i++) r->free_slots[i] = capacity - 1 - i;
    r->free_count = capacity;
    return (uint64_t)(uintptr_t)r;
}

static op *claim(reactor *r, int kind, uint64_t a, uint64_t b) {
    if (!r || r->free_count == 0) return NULL;
    op *o = &r->ops[r->free_slots[--r->free_count]];
    uint32_t generation = o->generation + 1;
    memset(o, 0, offsetof(op, buffer));
    o->generation = generation ? generation : 1;
    o->kind = kind;
    o->state = SLOT_PENDING;
    o->fd = -1;
    o->user_a = a;
    o->user_b = b;
    r->outstanding += 1;
    r->held += 1;
    return o;
}

uint64_t kon_reactor_timer(uint64_t handle, uint32_t millis, uint64_t a, uint64_t b) {
    reactor *r = as_reactor(handle);
    op *o = claim(r, KIND_TIMER, a, b);
    if (!o) return 0;
    o->deadline = kon_reactor_now_us() + (uint64_t)millis * 1000u;
    o->next_timer = r->timers;
    if (r->timers) r->ops[r->timers - 1].prev_timer = slot_of(r, o);
    r->timers = slot_of(r, o);
    return id_of(r, o);
}

static uint64_t start_io(reactor *r, op *o, uint64_t sock) {
    int fd = (int)sock - 1;
    if (sock == 0 || fd < 0 || (uint32_t)fd >= FD_LIMIT) { finish(r, o, OP_FAILED); return id_of(r, o); }
    o->fd = fd;
    o->waiting = 1;
    uint32_t me = slot_of(r, o);
    if (r->fd_tail[fd]) r->ops[r->fd_tail[fd] - 1].next_wait = me; else r->fd_head[fd] = me;
    r->fd_tail[fd] = me;
    attempt(r, o);
    return id_of(r, o);
}

uint64_t kon_reactor_recv(uint64_t handle, uint64_t sock, uint64_t a, uint64_t b) {
    reactor *r = as_reactor(handle);
    op *o = claim(r, KIND_RECV, a, b);
    return o ? start_io(r, o, sock) : 0;
}

/* Copies what the next send takes. 0 when it is too much; then the next send is empty. */
int32_t kon_reactor_stage(uint64_t handle, const uint8_t *bytes, uint64_t length) {
    reactor *r = as_reactor(handle);
    if (!r) return 0;
    r->staged_length = 0;
    if (length > BUFFER_CAPACITY) return 0;
    if (length != 0) memcpy(r->staged, bytes, (size_t)length);
    r->staged_length = (uint32_t)length;
    return 1;
}

uint64_t kon_reactor_send(uint64_t handle, uint64_t sock, uint64_t a, uint64_t b) {
    reactor *r = as_reactor(handle);
    op *o = claim(r, KIND_SEND, a, b);
    if (!o) return 0;
    memcpy(o->buffer, r->staged, r->staged_length);
    o->bytes = r->staged_length;
    return start_io(r, o, sock);
}

int32_t kon_reactor_cancel(uint64_t handle, uint64_t id) {
    reactor *r = as_reactor(handle);
    op *o = lookup(r, id);
    if (!o || o->state != SLOT_PENDING || o->cancel_requested) return 0;
    o->cancel_requested = 1;
    if (o->queued) return 1; /* Already completed; the completion stands. */
    if (o->kind == KIND_TIMER) untimer(r, o); else unwait(r, o);
    o->bytes = 0;
    finish(r, o, OP_CANCELED);
    return 1;
}

static void expire(reactor *r) {
    uint64_t now = kon_reactor_now_us();
    uint32_t at = r->timers;
    while (at) {
        op *o = &r->ops[at - 1];
        uint32_t next = o->next_timer;
        if (o->deadline <= now) { untimer(r, o); finish(r, o, OP_DONE); }
        at = next;
    }
}

static int64_t nearest(reactor *r) {
    uint64_t best = UINT64_MAX;
    for (uint32_t at = r->timers; at; at = r->ops[at - 1].next_timer)
        if (r->ops[at - 1].deadline < best) best = r->ops[at - 1].deadline;
    return best == UINT64_MAX ? -1 : (int64_t)best;
}

uint64_t kon_reactor_next(uint64_t handle, int32_t millis) {
    reactor *r = as_reactor(handle);
    if (!r || r->outstanding == 0) return 0;
    uint64_t limit = millis < 0 ? UINT64_MAX : kon_reactor_now_us() + (uint64_t)millis * 1000u;
    for (;;) {
        expire(r);
        if (r->done_count > 0) {
            op *o = &r->ops[r->done[r->done_head] - 1];
            r->done_head = (r->done_head + 1) % r->capacity;
            r->done_count -= 1;
            o->queued = 0;
            o->state = SLOT_COMPLETE;
            r->outstanding -= 1;
            if (o->abandoned) { free_slot(r, o); continue; }
            return id_of(r, o);
        }
        uint64_t now = kon_reactor_now_us();
        if (now >= limit) return 0;
        uint64_t until = limit;
        int64_t timer = nearest(r);
        if (timer >= 0 && (uint64_t)timer < until) until = (uint64_t)timer;
        int wait = until == UINT64_MAX ? -1 : (int)((until - now + 999) / 1000);
        struct epoll_event events[256];
        int count = epoll_wait(r->epoll, events, 256, wait);
        for (int i = 0; i < count; i++) try_fd(r, events[i].data.fd);
    }
}

/* Pending until the completion has been dequeued by kon_reactor_next, even if the result is known. */
int32_t kon_reactor_status(uint64_t handle, uint64_t id) {
    op *o = lookup(as_reactor(handle), id);
    if (!o) return -1;
    return o->state == SLOT_COMPLETE ? o->status : OP_PENDING;
}

uint64_t kon_reactor_user_a(uint64_t handle, uint64_t id) {
    op *o = lookup(as_reactor(handle), id);
    return o ? o->user_a : 0;
}

uint64_t kon_reactor_user_b(uint64_t handle, uint64_t id) {
    op *o = lookup(as_reactor(handle), id);
    return o ? o->user_b : 0;
}

uint64_t kon_reactor_bytes(uint64_t handle, uint64_t id) {
    op *o = lookup(as_reactor(handle), id);
    return o && o->state == SLOT_COMPLETE ? o->bytes : 0;
}

/* Copies the bytes of a completed receive to `out`, which has room for `room`. How many; 0 when they do not fit. */
uint64_t kon_reactor_take(uint64_t handle, uint64_t id, uint8_t *out, uint64_t room) {
    op *o = lookup(as_reactor(handle), id);
    if (!o || o->state != SLOT_COMPLETE || o->kind != KIND_RECV || o->bytes == 0 || o->bytes > room) return 0;
    memcpy(out, o->buffer, (size_t)o->bytes);
    return o->bytes;
}

int32_t kon_reactor_release(uint64_t handle, uint64_t id) {
    reactor *r = as_reactor(handle);
    op *o = lookup(r, id);
    if (!o || o->state != SLOT_COMPLETE) return 0;
    free_slot(r, o);
    return 1;
}

/* Executor-owned retirement for a dropped frame; see reactor_win.c. */
uint32_t kon_reactor_retire(uint64_t handle, uint64_t a, uint64_t b) {
    reactor *r = as_reactor(handle);
    if (!r) return 0;
    uint32_t count = 0;
    for (uint32_t i = 0; i < r->capacity; i++) {
        op *o = &r->ops[i];
        if (o->state == SLOT_FREE || o->abandoned || o->user_a != a || o->user_b != b) continue;
        count += 1;
        if (o->state == SLOT_COMPLETE) { free_slot(r, o); continue; }
        o->abandoned = 1;
        kon_reactor_cancel(handle, id_of(r, o));
    }
    return count;
}

uint32_t kon_reactor_outstanding(uint64_t handle) {
    reactor *r = as_reactor(handle);
    return r ? r->outstanding : 0;
}

uint32_t kon_reactor_held(uint64_t handle) {
    reactor *r = as_reactor(handle);
    return r ? r->held : 0;
}

uint32_t kon_reactor_close(uint64_t handle) {
    reactor *r = as_reactor(handle);
    if (!r) return 0;
    for (uint32_t i = 0; i < r->capacity; i++) {
        op *o = &r->ops[i];
        if (o->state == SLOT_PENDING) kon_reactor_cancel(handle, id_of(r, o));
    }
    uint32_t drained = 0;
    while (r->outstanding > 0) if (kon_reactor_next(handle, -1)) drained += 1;
    close(r->epoll);
    free(r->ops); free(r->free_slots); free(r->done); free(r->fd_head); free(r->fd_tail); free(r);
    return drained;
}

/* Socket handles are fd + 1 so that 0 means failure, as on Windows. */
uint64_t kon_reactor_listen(uint32_t backlog) {
    int fd = socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (fd < 0) return 0;
    struct sockaddr_in at;
    memset(&at, 0, sizeof at);
    at.sin_family = AF_INET;
    at.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (bind(fd, (struct sockaddr *)&at, sizeof at) != 0 || listen(fd, (int)backlog) != 0) {
        close(fd);
        return 0;
    }
    return (uint64_t)fd + 1;
}

uint32_t kon_reactor_port_of(uint64_t sock) {
    struct sockaddr_in at;
    socklen_t length = sizeof at;
    if (sock == 0 || getsockname((int)sock - 1, (struct sockaddr *)&at, &length) != 0) return 0;
    return ntohs(at.sin_port);
}

static uint64_t attach(reactor *r, int fd) {
    if (fd < 0) return 0;
    int on = 1;
    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &on, sizeof on);
    struct epoll_event event;
    memset(&event, 0, sizeof event);
    event.events = EPOLLIN | EPOLLOUT | EPOLLRDHUP | EPOLLET;
    event.data.fd = fd;
    if (!r || (uint32_t)fd >= FD_LIMIT || fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK) != 0 ||
        epoll_ctl(r->epoll, EPOLL_CTL_ADD, fd, &event) != 0) {
        close(fd);
        return 0;
    }
    return (uint64_t)fd + 1;
}

uint64_t kon_reactor_connect(uint64_t handle, uint32_t port) {
    int fd = socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (fd < 0) return 0;
    struct sockaddr_in at;
    memset(&at, 0, sizeof at);
    at.sin_family = AF_INET;
    at.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    at.sin_port = htons((uint16_t)port);
    if (connect(fd, (struct sockaddr *)&at, sizeof at) != 0) { close(fd); return 0; }
    return attach(as_reactor(handle), fd);
}

uint64_t kon_reactor_accept(uint64_t handle, uint64_t listener) {
    if (listener == 0) return 0;
    return attach(as_reactor(handle), accept4((int)listener - 1, NULL, NULL, SOCK_CLOEXEC));
}

/* Takes over a connected socket from std/net (kon_net_detach returns fd + 1). */
uint64_t kon_reactor_adopt(uint64_t handle, uint64_t raw) {
    if (raw == 0) return 0;
    return attach(as_reactor(handle), (int)raw - 1);
}

int32_t kon_reactor_close_socket(uint64_t sock) {
    return sock != 0 && close((int)sock - 1) == 0;
}
