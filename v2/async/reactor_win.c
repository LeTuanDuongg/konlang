/* I/O completion port reactor for one polling thread (docs/v3/language/ASYNC_MODEL.md).
 * Every accepted operation produces exactly one completion packet. The C side owns
 * each OVERLAPPED and buffer until that packet is dequeued and the slot released. */
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

enum { KIND_TIMER = 1, KIND_RECV = 2, KIND_SEND = 3 };
enum { SLOT_FREE = 0, SLOT_PENDING = 1, SLOT_COMPLETE = 2 };
enum { OP_PENDING = 0, OP_DONE = 1, OP_CANCELED = 2, OP_FAILED = 3 };
/* Completion keys: socket I/O reports its own status; posted packets carry one. */
enum { KEY_IO = 0, KEY_DONE = 1, KEY_CANCELED = 2, KEY_FAILED = 3 };
#define BUFFER_CAPACITY 4096u

typedef struct reactor reactor;
typedef struct op {
    OVERLAPPED ov;
    reactor *owner;
    uint32_t generation;
    int kind, state, status, cancel_requested, abandoned;
    volatile LONG armed;
    DWORD bytes;
    uint64_t user_a, user_b;
    SOCKET socket;
    HANDLE timer;
    char buffer[BUFFER_CAPACITY];
} op;

struct reactor {
    HANDLE port;
    uint32_t capacity, outstanding, held;
    op *ops;
    uint32_t *free_slots;
    uint32_t free_count;
    char staged[BUFFER_CAPACITY];
    uint32_t staged_length;
};

static int winsock_ready;

static reactor *as_reactor(uint64_t handle) { return (reactor *)(uintptr_t)handle; }

static op *lookup(reactor *r, uint64_t id) {
    if (!r || id == 0) return NULL;
    uint64_t slot = (id & 0xffffffffu);
    if (slot == 0 || slot > r->capacity) return NULL;
    op *o = &r->ops[slot - 1];
    if (o->state == SLOT_FREE || o->generation != (uint32_t)(id >> 32)) return NULL;
    return o;
}

static uint64_t id_of(reactor *r, op *o) {
    return ((uint64_t)o->generation << 32) | (uint64_t)(o - r->ops + 1);
}

static op *claim(reactor *r, int kind, uint64_t a, uint64_t b) {
    if (!r || r->free_count == 0) return NULL;
    op *o = &r->ops[r->free_slots[--r->free_count]];
    o->generation += 1;
    if (o->generation == 0) o->generation = 1;
    memset(&o->ov, 0, sizeof o->ov);
    o->kind = kind;
    o->state = SLOT_PENDING;
    o->status = OP_PENDING;
    o->cancel_requested = 0;
    o->abandoned = 0;
    o->armed = 0;
    o->bytes = 0;
    o->user_a = a;
    o->user_b = b;
    o->socket = INVALID_SOCKET;
    o->timer = NULL;
    r->outstanding += 1;
    r->held += 1;
    return o;
}

static void post(reactor *r, op *o, ULONG_PTR key) {
    /* The port outlives every operation, so a failed post would lose the invariant. */
    if (!PostQueuedCompletionStatus(r->port, 0, key, &o->ov)) abort();
}

uint64_t kon_reactor_open(uint32_t capacity) {
    if (capacity == 0 || capacity > (1u << 20)) return 0;
    if (!winsock_ready) {
        WSADATA data;
        if (WSAStartup(MAKEWORD(2, 2), &data) != 0) return 0;
        winsock_ready = 1;
    }
    reactor *r = calloc(1, sizeof *r);
    if (!r) return 0;
    r->ops = calloc(capacity, sizeof *r->ops);
    r->free_slots = calloc(capacity, sizeof *r->free_slots);
    r->port = CreateIoCompletionPort(INVALID_HANDLE_VALUE, NULL, 0, 1);
    if (!r->ops || !r->free_slots || !r->port) {
        if (r->port) CloseHandle(r->port);
        free(r->ops);
        free(r->free_slots);
        free(r);
        return 0;
    }
    r->capacity = capacity;
    for (uint32_t i = 0; i < capacity; i++) {
        r->ops[i].owner = r;
        r->free_slots[i] = capacity - 1 - i;
    }
    r->free_count = capacity;
    return (uint64_t)(uintptr_t)r;
}

static VOID CALLBACK timer_fired(PVOID context, BOOLEAN fired) {
    (void)fired;
    op *o = context;
    if (InterlockedCompareExchange(&o->armed, 0, 1) == 1) post(o->owner, o, KEY_DONE);
}

uint64_t kon_reactor_timer(uint64_t handle, uint32_t millis, uint64_t a, uint64_t b) {
    reactor *r = as_reactor(handle);
    op *o = claim(r, KIND_TIMER, a, b);
    if (!o) return 0;
    o->armed = 1;
    if (!CreateTimerQueueTimer(&o->timer, NULL, timer_fired, o, millis, 0, WT_EXECUTEONLYONCE)) {
        o->armed = 0;
        o->timer = NULL;
        post(r, o, KEY_FAILED);
    }
    return id_of(r, o);
}

static uint64_t start_io(reactor *r, op *o, uint64_t sock) {
    WSABUF buf;
    buf.buf = o->buffer;
    buf.len = o->kind == KIND_SEND ? o->bytes : BUFFER_CAPACITY;
    DWORD flags = 0, done = 0;
    o->socket = (SOCKET)sock;
    int rc = o->kind == KIND_RECV
        ? WSARecv(o->socket, &buf, 1, &done, &flags, &o->ov, NULL)
        : WSASend(o->socket, &buf, 1, &done, 0, &o->ov, NULL);
    /* Success and WSA_IO_PENDING both queue a packet; any other failure queues none. */
    if (rc == SOCKET_ERROR && WSAGetLastError() != WSA_IO_PENDING) post(r, o, KEY_FAILED);
    return id_of(r, o);
}

uint64_t kon_reactor_recv(uint64_t handle, uint64_t sock, uint64_t a, uint64_t b) {
    reactor *r = as_reactor(handle);
    op *o = claim(r, KIND_RECV, a, b);
    if (!o) return 0;
    return start_io(r, o, sock);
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
    if (o->kind == KIND_TIMER) {
        if (InterlockedCompareExchange(&o->armed, 0, 1) == 1) {
            /* Not fired: wait out any running callback, then post the cancellation. */
            DeleteTimerQueueTimer(NULL, o->timer, INVALID_HANDLE_VALUE);
            o->timer = NULL;
            post(r, o, KEY_CANCELED);
        }
        return 1;
    }
    CancelIoEx((HANDLE)o->socket, &o->ov);
    return 1;
}

static void free_slot(reactor *r, op *o) {
    o->state = SLOT_FREE;
    r->free_slots[r->free_count++] = (uint32_t)(o - r->ops);
    r->held -= 1;
}

/* Dequeues one completion. Returns its operation ID, or 0 on timeout.
 * Completions of abandoned operations (kon_reactor_retire) free their slot and are not returned. */
uint64_t kon_reactor_next(uint64_t handle, int32_t millis) {
    reactor *r = as_reactor(handle);
    for (;;) {
        if (!r || r->outstanding == 0) return 0;
        DWORD bytes = 0;
        ULONG_PTR key = 0;
        OVERLAPPED *ov = NULL;
        BOOL ok = GetQueuedCompletionStatus(r->port, &bytes, &key, &ov,
                                            millis < 0 ? INFINITE : (DWORD)millis);
        if (!ov) return 0;
        op *o = (op *)ov;
        if (key == KEY_IO) {
            DWORD error = ok ? 0 : GetLastError();
            o->bytes = bytes;
            o->status = ok ? OP_DONE
                : error == ERROR_OPERATION_ABORTED ? OP_CANCELED : OP_FAILED;
        } else {
            o->bytes = 0;
            o->status = key == KEY_DONE ? OP_DONE : key == KEY_CANCELED ? OP_CANCELED : OP_FAILED;
        }
        if (o->timer) {
            DeleteTimerQueueTimer(NULL, o->timer, INVALID_HANDLE_VALUE);
            o->timer = NULL;
        }
        o->state = SLOT_COMPLETE;
        r->outstanding -= 1;
        if (o->abandoned) { free_slot(r, o); continue; }
        return id_of(r, o);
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

/* Executor-owned retirement for a dropped frame (ASYNC_MODEL.md): every operation registered under
 * the ticket (a, b) is canceled and freed when its completion arrives; completed ones are freed now.
 * Returns the number of operations affected. */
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

/* Cancels and drains every operation, then frees the reactor. Returns the drained count. */
uint32_t kon_reactor_close(uint64_t handle) {
    reactor *r = as_reactor(handle);
    if (!r) return 0;
    for (uint32_t i = 0; i < r->capacity; i++) {
        op *o = &r->ops[i];
        if (o->state == SLOT_PENDING) kon_reactor_cancel(handle, id_of(r, o));
    }
    uint32_t drained = 0;
    while (r->outstanding > 0) {
        if (kon_reactor_next(handle, -1)) drained += 1;
    }
    CloseHandle(r->port);
    free(r->ops);
    free(r->free_slots);
    free(r);
    return drained;
}

/* Loopback sockets. Handles are SOCKET values; 0 means failure. */
static uint64_t wrap_socket(SOCKET s) { return s == INVALID_SOCKET ? 0 : (uint64_t)s; }

uint64_t kon_reactor_listen(uint32_t backlog) {
    SOCKET s = WSASocketW(AF_INET, SOCK_STREAM, IPPROTO_TCP, NULL, 0, WSA_FLAG_OVERLAPPED);
    if (s == INVALID_SOCKET) return 0;
    struct sockaddr_in at;
    memset(&at, 0, sizeof at);
    at.sin_family = AF_INET;
    at.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (bind(s, (struct sockaddr *)&at, sizeof at) != 0 || listen(s, (int)backlog) != 0) {
        closesocket(s);
        return 0;
    }
    return wrap_socket(s);
}

uint32_t kon_reactor_port_of(uint64_t sock) {
    struct sockaddr_in at;
    int length = sizeof at;
    if (getsockname((SOCKET)sock, (struct sockaddr *)&at, &length) != 0) return 0;
    return ntohs(at.sin_port);
}

static uint64_t attach(reactor *r, SOCKET s) {
    if (s == INVALID_SOCKET) return 0;
    BOOL on = TRUE;
    setsockopt(s, IPPROTO_TCP, TCP_NODELAY, (const char *)&on, sizeof on);
    if (!r || !CreateIoCompletionPort((HANDLE)s, r->port, KEY_IO, 0)) {
        closesocket(s);
        return 0;
    }
    return wrap_socket(s);
}

uint64_t kon_reactor_connect(uint64_t handle, uint32_t port) {
    SOCKET s = WSASocketW(AF_INET, SOCK_STREAM, IPPROTO_TCP, NULL, 0, WSA_FLAG_OVERLAPPED);
    if (s == INVALID_SOCKET) return 0;
    struct sockaddr_in at;
    memset(&at, 0, sizeof at);
    at.sin_family = AF_INET;
    at.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    at.sin_port = htons((u_short)port);
    if (connect(s, (struct sockaddr *)&at, sizeof at) != 0) {
        closesocket(s);
        return 0;
    }
    return attach(as_reactor(handle), s);
}

uint64_t kon_reactor_accept(uint64_t handle, uint64_t listener) {
    return attach(as_reactor(handle), accept((SOCKET)listener, NULL, NULL));
}

/* Takes over a connected socket from std/net (kon_net_detach). */
uint64_t kon_reactor_adopt(uint64_t handle, uint64_t raw) {
    if (raw == 0) return 0;
    return attach(as_reactor(handle), (SOCKET)raw);
}

int32_t kon_reactor_close_socket(uint64_t sock) {
    return sock != 0 && closesocket((SOCKET)sock) == 0;
}

/* Benchmark support: a monotonic clock and the process peak working set. */
#include <psapi.h>
uint64_t kon_reactor_now_us(void) {
    static LARGE_INTEGER frequency;
    LARGE_INTEGER now;
    if (!frequency.QuadPart) QueryPerformanceFrequency(&frequency);
    QueryPerformanceCounter(&now);
    return (uint64_t)(now.QuadPart / frequency.QuadPart * 1000000 +
                      now.QuadPart % frequency.QuadPart * 1000000 / frequency.QuadPart);
}

uint64_t kon_reactor_peak_bytes(void) {
    PROCESS_MEMORY_COUNTERS counters;
    if (!K32GetProcessMemoryInfo(GetCurrentProcess(), &counters, sizeof counters)) return 0;
    return (uint64_t)counters.PeakWorkingSetSize;
}
