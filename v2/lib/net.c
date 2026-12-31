/* net bridge: sockets for v2/lib/net.kon. OS calls only; a socket is a small number here.
   shortcut: scalar arguments only, because V2 FFI is not established for pointers to Kon data. Bytes cross one per call,
   so large transfers are slower than they need to be. Not thread-safe. */
#ifdef _WIN32
#define _WIN32_WINNT 0x0602
#define WIN32_LEAN_AND_MEAN
#endif
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
typedef SOCKET kon_fd;
#define BAD_FD INVALID_SOCKET
#define last_os_error() WSAGetLastError()
#define close_fd closesocket
#define WOULD_BLOCK(code) ((code) == WSAEWOULDBLOCK)
#define IN_PROGRESS(code) ((code) == WSAEWOULDBLOCK)
#define poll_fds WSAPoll
#define NO_SIGNAL 0
#else
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netdb.h>
#include <netinet/in.h>
#include <poll.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>
typedef int kon_fd;
#define BAD_FD (-1)
#define last_os_error() errno
#define close_fd close
#define WOULD_BLOCK(code) ((code) == EAGAIN || (code) == EWOULDBLOCK)
#define IN_PROGRESS(code) ((code) == EINPROGRESS)
#define poll_fds poll
#define NO_SIGNAL MSG_NOSIGNAL
#endif

/* Why the last call failed, as net.kon reads it. */
enum { KIND_NONE, KIND_REFUSED, KIND_TIMEOUT, KIND_NOT_FOUND, KIND_IN_USE, KIND_RESET, KIND_INVALID, KIND_OTHER };
static int32_t error_kind, error_code;

static void fail_with(int code) {
    error_code = code;
    error_kind = KIND_OTHER;
#ifdef _WIN32
    if (code == WSAECONNREFUSED) error_kind = KIND_REFUSED;
    if (code == WSAETIMEDOUT) error_kind = KIND_TIMEOUT;
    if (code == WSAEADDRINUSE) error_kind = KIND_IN_USE;
    if (code == WSAECONNRESET || code == WSAECONNABORTED || code == WSAESHUTDOWN) error_kind = KIND_RESET;
    if (code == WSAHOST_NOT_FOUND || code == WSANO_DATA) error_kind = KIND_NOT_FOUND;
#else
    if (code == ECONNREFUSED) error_kind = KIND_REFUSED;
    if (code == ETIMEDOUT || code == EAGAIN || code == EWOULDBLOCK) error_kind = KIND_TIMEOUT;
    if (code == EADDRINUSE) error_kind = KIND_IN_USE;
    if (code == ECONNRESET || code == EPIPE || code == ECONNABORTED) error_kind = KIND_RESET;
#endif
}

int32_t kon_net_error_kind(void) { return error_kind; }
int32_t kon_net_error_code(void) { return error_code; }

static int started;

static int start(void) {
    if (started) return 1;
#ifdef _WIN32
    WSADATA data;
    int status = WSAStartup(MAKEWORD(2, 2), &data);
    if (status != 0) { fail_with(status); return 0; }
#endif
    started = 1;
    return 1;
}

/* Sockets are numbered from 1; a closed slot holds BAD_FD and is never reused, so an old number cannot reach a new socket. */
typedef struct Slot { kon_fd fd; } Slot;
static Slot *slots;
static int32_t slot_count, slot_capacity;

static int32_t remember(kon_fd fd) {
    if (slot_count == slot_capacity) {
        int32_t capacity = slot_capacity ? slot_capacity * 2 : 64;
        Slot *grown = realloc(slots, (size_t)capacity * sizeof *grown);
        if (!grown) { close_fd(fd); error_kind = KIND_OTHER; error_code = 0; return -1; }
        slots = grown;
        slot_capacity = capacity;
    }
    slots[slot_count].fd = fd;
    slot_count++;
    return slot_count;
}

static kon_fd fd_of(int32_t id) {
    if (id < 1 || id > slot_count || slots[id - 1].fd == BAD_FD) {
        error_kind = KIND_INVALID;
        error_code = 0;
        return BAD_FD;
    }
    return slots[id - 1].fd;
}

static int set_blocking(kon_fd fd, int blocking) {
#ifdef _WIN32
    u_long value = blocking ? 0 : 1;
    return ioctlsocket(fd, FIONBIO, &value) == 0;
#else
    int flags = fcntl(fd, F_GETFL, 0);
    if (flags < 0) return 0;
    flags = blocking ? flags & ~O_NONBLOCK : flags | O_NONBLOCK;
    return fcntl(fd, F_SETFL, flags) == 0;
#endif
}

static void no_inherit(kon_fd fd) {
#ifdef _WIN32
    SetHandleInformation((HANDLE)fd, HANDLE_FLAG_INHERIT, 0);
#else
    fcntl(fd, F_SETFD, FD_CLOEXEC);
#endif
}

/* Text in: a host or address, sent byte by byte. Too long is refused when used. */
#define TEXT_LIMIT 1024
static char text_in[TEXT_LIMIT + 1];
static uint32_t text_length;
static int text_overflow;

void kon_net_text_reset(void) { text_length = 0; text_overflow = 0; text_in[0] = 0; }

void kon_net_text_byte(uint8_t value) {
    if (value == 0 || text_length == TEXT_LIMIT) { text_overflow = 1; return; }
    text_in[text_length++] = (char)value;
    text_in[text_length] = 0;
}

static int text_usable(void) {
    if (text_overflow) { error_kind = KIND_INVALID; error_code = 0; return 0; }
    return 1;
}

static int look_up(const char *host, uint32_t port, int type, int passive, struct addrinfo **found) {
    char service[16];
    struct addrinfo hints;
    memset(&hints, 0, sizeof hints);
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = type;
    if (passive) hints.ai_flags = AI_PASSIVE;
    snprintf(service, sizeof service, "%u", port);
    int status = getaddrinfo(host[0] ? host : NULL, service, &hints, found);
    if (status != 0) {
        error_kind = KIND_NOT_FOUND;
        error_code = status;
        return 0;
    }
    return 1;
}

static int wait_connected(kon_fd fd, int32_t timeout_ms) {
    struct pollfd watch;
    memset(&watch, 0, sizeof watch);
    watch.fd = fd;
    watch.events = POLLOUT;
    int ready = poll_fds(&watch, 1, timeout_ms);
    if (ready == 0) { error_kind = KIND_TIMEOUT; error_code = 0; return 0; }
    if (ready < 0) { fail_with(last_os_error()); return 0; }
    int problem = 0;
    socklen_t size = sizeof problem;
    getsockopt(fd, SOL_SOCKET, SO_ERROR, (char *)&problem, &size);
    if (problem != 0) { fail_with(problem); return 0; }
    return 1;
}

/* Connects to the text, trying every address it resolves to. A timeout below zero waits as long as the system does. */
int32_t kon_net_connect(uint32_t port, int32_t timeout_ms) {
    if (!start() || !text_usable()) return -1;
    if (port > 65535 || text_length == 0) { error_kind = KIND_INVALID; error_code = 0; return -1; }
    struct addrinfo *found = NULL;
    if (!look_up(text_in, port, SOCK_STREAM, 0, &found)) return -1;
    int32_t id = -1;
    for (struct addrinfo *at = found; at; at = at->ai_next) {
        kon_fd fd = socket(at->ai_family, at->ai_socktype, at->ai_protocol);
        if (fd == BAD_FD) { fail_with(last_os_error()); continue; }
        no_inherit(fd);
        int connected;
        if (timeout_ms < 0) {
            connected = connect(fd, at->ai_addr, (int)at->ai_addrlen) == 0;
            if (!connected) fail_with(last_os_error());
        } else {
            set_blocking(fd, 0);
            connected = connect(fd, at->ai_addr, (int)at->ai_addrlen) == 0;
            if (!connected) {
                int code = last_os_error();
                if (IN_PROGRESS(code)) connected = wait_connected(fd, timeout_ms);
                else fail_with(code);
            }
            if (connected) set_blocking(fd, 1);
        }
        if (connected) {
            id = remember(fd);
            break;
        }
        close_fd(fd);
    }
    freeaddrinfo(found);
    if (id > 0) error_kind = KIND_NONE;
    return id;
}

/* Opens a listening socket or a UDP socket on the text address; port 0 lets the system pick. */
static int32_t open_bound(uint32_t port, int type) {
    if (!start() || !text_usable()) return -1;
    if (port > 65535) { error_kind = KIND_INVALID; error_code = 0; return -1; }
    struct addrinfo *found = NULL;
    if (!look_up(text_in, port, type, 1, &found)) return -1;
    int32_t id = -1;
    for (struct addrinfo *at = found; at; at = at->ai_next) {
        kon_fd fd = socket(at->ai_family, at->ai_socktype, at->ai_protocol);
        if (fd == BAD_FD) { fail_with(last_os_error()); continue; }
        no_inherit(fd);
#ifndef _WIN32
        /* On Windows this option would let another program take over the port, and it is not needed there. */
        if (type == SOCK_STREAM) {
            int reuse = 1;
            setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, (const char *)&reuse, sizeof reuse);
        }
#endif
        int good = bind(fd, at->ai_addr, (int)at->ai_addrlen) == 0;
        if (good && type == SOCK_STREAM) good = listen(fd, 128) == 0;
        if (good) {
            id = remember(fd);
            break;
        }
        fail_with(last_os_error());
        close_fd(fd);
    }
    freeaddrinfo(found);
    return id;
}

int32_t kon_net_listen(uint32_t port) { return open_bound(port, SOCK_STREAM); }
int32_t kon_net_udp_bind(uint32_t port) { return open_bound(port, SOCK_DGRAM); }

/* A new socket's number; -2 if nothing is waiting on a non-blocking listener; -1 on failure. */
int32_t kon_net_accept(int32_t id) {
    kon_fd fd = fd_of(id);
    if (fd == BAD_FD) return -1;
    kon_fd accepted = accept(fd, NULL, NULL);
    if (accepted == BAD_FD) {
        int code = last_os_error();
        if (WOULD_BLOCK(code)) return -2;
        fail_with(code);
        return -1;
    }
    no_inherit(accepted);
    /* A listener's non-blocking mode can pass to what it accepts on some systems; each socket starts blocking. */
    set_blocking(accepted, 1);
    return remember(accepted);
}

static uint8_t *out_bytes;
static uint64_t out_length, out_capacity;

void kon_net_out_reset(void) { out_length = 0; }

int32_t kon_net_out_byte(uint8_t value) {
    if (out_length == out_capacity) {
        uint64_t capacity = out_capacity ? out_capacity * 2 : 4096;
        uint8_t *grown = realloc(out_bytes, (size_t)capacity);
        if (!grown) return -1;
        out_bytes = grown;
        out_capacity = capacity;
    }
    out_bytes[out_length++] = value;
    return 0;
}

static int send_size(uint64_t size) { return size > 1073741824 ? 1073741824 : (int)size; }

/* How many went, -2 if none could on a non-blocking socket, -1 on failure. */
int64_t kon_net_send_bytes(int32_t id, const uint8_t *bytes, uint64_t length) {
    kon_fd fd = fd_of(id);
    if (fd == BAD_FD) return -1;
    if (length == 0) return 0;
    int sent = send(fd, (const char *)bytes, send_size(length), NO_SIGNAL);
    if (sent < 0) {
        int code = last_os_error();
        if (WOULD_BLOCK(code)) return -2;
        fail_with(code);
        return -1;
    }
    return sent;
}

/* Sends what is in the out buffer from a position on. */
int64_t kon_net_send(int32_t id, uint64_t from) {
    if (from >= out_length) return fd_of(id) == BAD_FD ? -1 : 0;
    return kon_net_send_bytes(id, out_bytes + from, out_length - from);
}

/* One datagram from the out buffer to the text address. */
int64_t kon_net_send_to(int32_t id, uint32_t port) {
    kon_fd fd = fd_of(id);
    if (fd == BAD_FD || !text_usable()) return -1;
    struct addrinfo *found = NULL;
    if (!look_up(text_in, port, SOCK_DGRAM, 0, &found)) return -1;
    int64_t result = -1;
    for (struct addrinfo *at = found; at; at = at->ai_next) {
        int sent = sendto(fd, (const char *)out_bytes, send_size(out_length), 0, at->ai_addr, (int)at->ai_addrlen);
        if (sent >= 0) { result = sent; break; }
        fail_with(last_os_error());
    }
    freeaddrinfo(found);
    return result;
}

#define IN_LIMIT 65536
static uint8_t in_bytes[IN_LIMIT];

uint8_t kon_net_in_byte(uint64_t at) { return at < IN_LIMIT ? in_bytes[at] : 0; }

/* Bytes now in the in buffer; 0 at the end of the stream, -2 if none yet on a non-blocking socket, -1 on failure or timeout. */
int64_t kon_net_recv(int32_t id, uint64_t capacity) {
    kon_fd fd = fd_of(id);
    if (fd == BAD_FD) return -1;
    if (capacity > IN_LIMIT) capacity = IN_LIMIT;
    int got = recv(fd, (char *)in_bytes, (int)capacity, 0);
    if (got < 0) {
        int code = last_os_error();
        if (WOULD_BLOCK(code)) {
#ifndef _WIN32
            /* A timeout on a blocking socket looks the same as nothing yet; the socket's mode tells them apart. */
            int flags = fcntl(fd, F_GETFL, 0);
            if (flags >= 0 && !(flags & O_NONBLOCK)) { fail_with(ETIMEDOUT); return -1; }
#endif
            return -2;
        }
        fail_with(code);
        return -1;
    }
    return got;
}

/* The address text and port most recently asked for. */
static char address_text[INET6_ADDRSTRLEN + 1];
static int32_t address_port;

static void remember_address(const struct sockaddr_storage *address) {
    address_text[0] = 0;
    address_port = -1;
    if (address->ss_family == AF_INET) {
        const struct sockaddr_in *v4 = (const struct sockaddr_in *)address;
        inet_ntop(AF_INET, (void *)&v4->sin_addr, address_text, sizeof address_text);
        address_port = ntohs(v4->sin_port);
    } else if (address->ss_family == AF_INET6) {
        const struct sockaddr_in6 *v6 = (const struct sockaddr_in6 *)address;
        inet_ntop(AF_INET6, (void *)&v6->sin6_addr, address_text, sizeof address_text);
        address_port = ntohs(v6->sin6_port);
    }
}

int32_t kon_net_address_port(void) { return address_port; }
uint64_t kon_net_address_length(void) { return strlen(address_text); }
uint8_t kon_net_address_byte(uint64_t at) { return at < sizeof address_text ? (uint8_t)address_text[at] : 0; }

/* One datagram into the in buffer, with its sender as the address. Its size, -2, or -1 as for recv. */
int64_t kon_net_recv_from(int32_t id, uint64_t capacity) {
    kon_fd fd = fd_of(id);
    if (fd == BAD_FD) return -1;
    if (capacity > IN_LIMIT) capacity = IN_LIMIT;
    struct sockaddr_storage from;
    socklen_t size = sizeof from;
    int got = recvfrom(fd, (char *)in_bytes, (int)capacity, 0, (struct sockaddr *)&from, &size);
    if (got < 0) {
        int code = last_os_error();
#ifdef _WIN32
        /* A datagram too large for the buffer: the part that fit is there, the rest is gone, as elsewhere. */
        if (code == WSAEMSGSIZE) { remember_address(&from); return (int64_t)capacity; }
#endif
        if (WOULD_BLOCK(code)) {
#ifndef _WIN32
            int flags = fcntl(fd, F_GETFL, 0);
            if (flags >= 0 && !(flags & O_NONBLOCK)) { fail_with(ETIMEDOUT); return -1; }
#endif
            return -2;
        }
        fail_with(code);
        return -1;
    }
    remember_address(&from);
    return got;
}

/* Loads this socket's own address (peer 0) or the other end's (peer 1). 0, or -1 on failure. */
int32_t kon_net_load_address(int32_t id, int32_t peer) {
    kon_fd fd = fd_of(id);
    if (fd == BAD_FD) return -1;
    struct sockaddr_storage address;
    socklen_t size = sizeof address;
    int status = peer ? getpeername(fd, (struct sockaddr *)&address, &size) : getsockname(fd, (struct sockaddr *)&address, &size);
    if (status != 0) { fail_with(last_os_error()); return -1; }
    remember_address(&address);
    return 0;
}

/* Host lookup: the addresses of the text, without repeats. */
#define RESOLVE_LIMIT 64
static char resolved[RESOLVE_LIMIT][INET6_ADDRSTRLEN + 1];
static int32_t resolved_count;

int32_t kon_net_resolve(void) {
    resolved_count = 0;
    if (!start() || !text_usable()) return -1;
    if (text_length == 0) { error_kind = KIND_INVALID; error_code = 0; return -1; }
    struct addrinfo *found = NULL;
    if (!look_up(text_in, 0, SOCK_STREAM, 0, &found)) return -1;
    for (struct addrinfo *at = found; at && resolved_count < RESOLVE_LIMIT; at = at->ai_next) {
        struct sockaddr_storage address;
        memset(&address, 0, sizeof address);
        memcpy(&address, at->ai_addr, at->ai_addrlen < sizeof address ? at->ai_addrlen : sizeof address);
        remember_address(&address);
        if (!address_text[0]) continue;
        int repeated = 0;
        for (int32_t i = 0; i < resolved_count; i++) if (strcmp(resolved[i], address_text) == 0) repeated = 1;
        if (!repeated) strcpy(resolved[resolved_count++], address_text);
    }
    freeaddrinfo(found);
    return resolved_count;
}

uint64_t kon_net_resolved_length(int32_t index) { return index >= 0 && index < resolved_count ? strlen(resolved[index]) : 0; }

uint8_t kon_net_resolved_byte(int32_t index, uint64_t at) {
    if (index < 0 || index >= resolved_count || at >= sizeof resolved[0]) return 0;
    return (uint8_t)resolved[index][at];
}

/* How long reads and writes may block, in milliseconds; 0 means no limit. */
int32_t kon_net_set_timeout(int32_t id, uint32_t millis) {
    kon_fd fd = fd_of(id);
    if (fd == BAD_FD) return -1;
#ifdef _WIN32
    DWORD value = millis;
    const char *option = (const char *)&value;
    int size = sizeof value;
#else
    struct timeval value;
    value.tv_sec = millis / 1000;
    value.tv_usec = (millis % 1000) * 1000;
    const char *option = (const char *)&value;
    socklen_t size = sizeof value;
#endif
    if (setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, option, size) != 0 || setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, option, size) != 0) {
        fail_with(last_os_error());
        return -1;
    }
    return 0;
}

int32_t kon_net_set_nonblocking(int32_t id, int32_t nonblocking) {
    kon_fd fd = fd_of(id);
    if (fd == BAD_FD) return -1;
    if (!set_blocking(fd, !nonblocking)) { fail_with(last_os_error()); return -1; }
    return 0;
}

int32_t kon_net_shutdown_write(int32_t id) {
    kon_fd fd = fd_of(id);
    if (fd == BAD_FD) return -1;
#ifdef _WIN32
    int status = shutdown(fd, SD_SEND);
#else
    int status = shutdown(fd, SHUT_WR);
#endif
    if (status != 0) { fail_with(last_os_error()); return -1; }
    return 0;
}

int32_t kon_net_close(int32_t id) {
    kon_fd fd = fd_of(id);
    if (fd == BAD_FD) return -1;
    slots[id - 1].fd = BAD_FD;
    if (close_fd(fd) != 0) { fail_with(last_os_error()); return -1; }
    return 0;
}

/* Hands the OS socket to another owner, such as the async reactor, and forgets the number. Returns the
   socket plus one on POSIX and the SOCKET value on Windows, or 0 if the number is not open. */
uint64_t kon_net_detach(int32_t id) {
    kon_fd fd = fd_of(id);
    if (fd == BAD_FD) return 0;
    slots[id - 1].fd = BAD_FD;
#ifdef _WIN32
    return (uint64_t)fd;
#else
    return (uint64_t)fd + 1;
#endif
}

/* Waiting on many sockets. Bit 1 asks for or reports reading, bit 2 writing, and bit 4 reports a closed or failed socket. */
#define POLL_LIMIT 4096
static struct pollfd watches[POLL_LIMIT];
static int32_t watch_count;

void kon_net_poll_reset(void) { watch_count = 0; }

int32_t kon_net_poll_add(int32_t id, int32_t want) {
    kon_fd fd = fd_of(id);
    if (fd == BAD_FD || watch_count == POLL_LIMIT) return -1;
    struct pollfd *watch = &watches[watch_count++];
    watch->fd = fd;
    watch->events = 0;
    if (want & 1) watch->events |= POLLIN;
    if (want & 2) watch->events |= POLLOUT;
    watch->revents = 0;
    return 0;
}

/* How many are ready, 0 after the timeout (below zero waits forever), or -1. */
int32_t kon_net_poll(int32_t timeout_ms) {
    if (watch_count == 0) return 0;
    int ready = poll_fds(watches, (unsigned long)watch_count, timeout_ms);
    if (ready < 0) { fail_with(last_os_error()); return -1; }
    return ready;
}

int32_t kon_net_poll_result(int32_t index) {
    if (index < 0 || index >= watch_count) return 0;
    int32_t result = 0;
    short got = watches[index].revents;
    if (got & POLLIN) result |= 1;
    if (got & POLLOUT) result |= 2;
    if (got & (POLLERR | POLLHUP | POLLNVAL)) result |= 4;
    return result;
}
