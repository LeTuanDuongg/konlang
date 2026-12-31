#ifndef _WIN32
#define _POSIX_C_SOURCE 200809L
#endif
#include <stddef.h>
#ifdef _WIN32
#include <windows.h>
#else
#include <errno.h>
#include <signal.h>
#include <stdlib.h>
#include <sys/resource.h>
#include <unistd.h>

extern void *__real_malloc(size_t);
extern void *__real_calloc(size_t, size_t);
extern void *__real_realloc(void *, size_t);
extern void __real_free(void *);
#define malloc __wrap_malloc
#define calloc __wrap_calloc
#define realloc __wrap_realloc
#define free __wrap_free
#endif

/* Tracking and snapshots bypass the injected allocator on both platforms. */
static void *raw_allocate(size_t size, int zero) {
#ifdef _WIN32
    return HeapAlloc(GetProcessHeap(), zero ? HEAP_ZERO_MEMORY : 0, size);
#else
    return zero ? __real_calloc(1, size) : __real_malloc(size);
#endif
}

static void *raw_resize(void *pointer, size_t size) {
#ifdef _WIN32
    return pointer ? HeapReAlloc(GetProcessHeap(), 0, pointer, size)
                   : HeapAlloc(GetProcessHeap(), 0, size);
#else
    return __real_realloc(pointer, size);
#endif
}

static int raw_free(void *pointer) {
#ifdef _WIN32
    return HeapFree(GetProcessHeap(), 0, pointer) != 0;
#else
    __real_free(pointer);
    return 1;
#endif
}

struct Block { void *pointer; size_t size; unsigned char *snapshot; };
static struct Block blocks[1024];
static unsigned long attempts, malloc_calls, realloc_calls, fail_at;
#ifdef _WIN32
static int active, failed;
#else
static volatile sig_atomic_t active, failed;
static struct sigaction default_action;
#endif

static void message(const char *text) {
#ifdef _WIN32
    DWORD length = 0, written;
    while (text[length]) length++;
    while (length) {
        if (!WriteFile(GetStdHandle(STD_ERROR_HANDLE), text, length, &written, NULL) || !written)
            ExitProcess(79);
        text += written;
        length -= written;
    }
#else
    size_t length = 0;
    while (text[length]) length++;
    while (length) {
        ssize_t written = write(STDERR_FILENO, text, length);
        if (written < 0 && errno == EINTR) continue;
        if (written <= 0) _exit(79);
        text += written;
        length -= (size_t)written;
    }
#endif
}

static void number(unsigned long value) {
    char bytes[24];
    unsigned int length = 0;
    do { bytes[length++] = (char)('0' + value % 10); value /= 10; } while (value);
    while (length) { char digit[2] = { bytes[--length], 0 }; message(digit); }
}

static void die(const char *text, unsigned int code) {
    message("[kon-oom] "); message(text); message("\n");
#ifdef _WIN32
    ExitProcess(code);
#else
    _exit((int)code);
#endif
}

static int find(void *pointer) {
    unsigned int index;
    for (index = 0; index < 1024; index++) if (blocks[index].pointer == pointer) return (int)index;
    return -1;
}

static void track(void *pointer, size_t size) {
    unsigned int index;
    if (!active || !pointer) return;
    for (index = 0; index < 1024; index++) if (!blocks[index].pointer) {
        blocks[index].pointer = pointer;
        blocks[index].size = size;
        return;
    }
    die("tracking capacity exceeded", 80);
}

static int inject(const char *kind) {
    unsigned int index;
    if (!active) return 0;
    if (failed) die("allocator operation after failure", 82);
    attempts++;
    if (!fail_at || attempts != fail_at) return 0;
    for (index = 0; index < 1024; index++) if (blocks[index].pointer) {
        size_t byte;
        blocks[index].snapshot = raw_allocate(blocks[index].size, 0);
        if (!blocks[index].snapshot) die("snapshot allocation failed", 80);
        for (byte = 0; byte < blocks[index].size; byte++)
            blocks[index].snapshot[byte] = ((unsigned char *)blocks[index].pointer)[byte];
    }
    failed = 1;
    message("[kon-oom] injected "); message(kind); message(" at "); number(attempts); message("\n");
    return 1;
}

static void inspect_live_bytes(void) {
    unsigned int index;
    for (index = 0; index < 1024; index++) if (blocks[index].pointer) {
        size_t byte;
        for (byte = 0; byte < blocks[index].size; byte++)
            if (((unsigned char *)blocks[index].pointer)[byte] != blocks[index].snapshot[byte])
                die("live allocation changed before guard trap", 82);
    }
    message("[kon-oom] guarded trap; live bytes preserved\n");
}

#ifdef _WIN32
static LONG CALLBACK inspect_trap(EXCEPTION_POINTERS *exception) {
    if (!failed) return EXCEPTION_CONTINUE_SEARCH;
    if (exception->ExceptionRecord->ExceptionCode != EXCEPTION_ILLEGAL_INSTRUCTION)
        die("non-guard exception after failure", 81);
    inspect_live_bytes();
    return EXCEPTION_CONTINUE_SEARCH;
}
#else
static void inspect_trap(int signal_number) {
    if (!failed || (signal_number != SIGILL && signal_number != SIGTRAP))
        die("non-guard exception after failure", 81);
    inspect_live_bytes();
    if (sigaction(signal_number, &default_action, NULL) || kill(getpid(), signal_number))
        _exit(80);
}
#endif

void *malloc(size_t size) {
    void *pointer;
    if (active) malloc_calls++;
    if (inject("malloc")) return NULL;
    pointer = raw_allocate(size ? size : 1, 0);
    track(pointer, size ? size : 1);
    return pointer;
}

void free(void *pointer) {
    int slot;
    if (active && failed) die("free after failed allocation", 82);
    if (!pointer) return;
    slot = active ? find(pointer) : -1;
    if (!raw_free(pointer)) die("invalid free", 99);
    if (slot >= 0) blocks[slot].pointer = NULL;
}

void *realloc(void *pointer, size_t size) {
    void *replacement;
    int slot;
    if (active) realloc_calls++;
    if (inject("realloc")) return NULL;
    if (!size) { free(pointer); return NULL; }
    slot = active && pointer ? find(pointer) : -1;
    replacement = raw_resize(pointer, size);
    if (replacement) {
        if (slot >= 0) { blocks[slot].pointer = replacement; blocks[slot].size = size; }
        else track(replacement, size);
    }
    return replacement;
}

void *calloc(size_t count, size_t size) {
    void *pointer;
    size_t bytes;
    if (active && failed) die("allocator operation after failure", 82);
    if (size && count > (size_t)-1 / size) return NULL;
    bytes = count * size;
    if (inject("calloc")) return NULL;
    pointer = raw_allocate(bytes ? bytes : 1, 1);
    track(pointer, bytes ? bytes : 1);
    return pointer;
}

void kon_oom_begin(void) {
#ifdef _WIN32
    char text[32];
    DWORD length, index;
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
    if (!AddVectoredExceptionHandler(1, inspect_trap)) die("cannot install trap observer", 80);
    length = GetEnvironmentVariableA("KON_FAIL_AT", text, sizeof text);
    if (length >= sizeof text) die("invalid fail index", 80);
#else
    const char *text = getenv("KON_FAIL_AT");
    size_t length = 0, index;
    struct rlimit core_limit = { 0, 0 };
    struct sigaction observer = { 0 };
    const int signals[] = { SIGILL, SIGTRAP, SIGSEGV, SIGBUS, SIGFPE, SIGABRT };
    if (setrlimit(RLIMIT_CORE, &core_limit)) die("cannot disable core files", 80);
    observer.sa_handler = inspect_trap;
    default_action.sa_handler = SIG_DFL;
    if (sigemptyset(&observer.sa_mask) || sigemptyset(&default_action.sa_mask))
        die("cannot initialize trap observer", 80);
    for (index = 0; index < sizeof signals / sizeof signals[0]; index++)
        if (sigaction(signals[index], &observer, NULL)) die("cannot install trap observer", 80);
    if (text) while (text[length]) length++;
    if (length >= 32) die("invalid fail index", 80);
#endif
    for (index = 0; index < length; index++) {
        if (text[index] < '0' || text[index] > '9' || fail_at > 100000)
            die("invalid fail index", 80);
        fail_at = fail_at * 10 + (unsigned long)(text[index] - '0');
    }
    active = 1;
}

int kon_oom_end(void) {
    unsigned int index;
    if (failed) die("execution continued after allocation failure", 83);
    for (index = 0; index < 1024; index++) if (blocks[index].pointer)
        die("baseline leaked managed allocation", 84);
    active = 0;
    message("[kon-oom] baseline attempts="); number(attempts);
    message(" malloc="); number(malloc_calls); message(" realloc="); number(realloc_calls); message("\n");
    return 0;
}

int kon_oom_read(int *pointer) { return *pointer; }

void kon_oom_corrupt_live_byte(void) {
    unsigned int index;
    if (!failed) die("corruption control did not reach injection", 80);
    for (index = 0; index < 1024; index++) if (blocks[index].pointer && blocks[index].snapshot) {
        ((unsigned char *)blocks[index].pointer)[0] ^= 1;
        return;
    }
    die("corruption control needs a live allocation", 80);
}
