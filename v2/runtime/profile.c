/* I6 frame and allocation profiler (docs/v3/roadmap/TRACK_I_ERGONOMICS.md, I6 design note).
   Linked into every program through the runtime archive, but only `--profile` builds call it: their
   functions call kon_v2_prof_enter/exit and their Kon allocations go through the counting wrappers.
   At exit the events are written as Chrome Trace JSON. Event storage uses malloc, so the profiler
   itself never appears in the counts. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
typedef SRWLOCK ProfLock;
static ProfLock lock = SRWLOCK_INIT;
static void lock_take(void) { AcquireSRWLockExclusive(&lock); }
static void lock_give(void) { ReleaseSRWLockExclusive(&lock); }
static uint64_t now_ns(void) {
    static LARGE_INTEGER frequency;
    LARGE_INTEGER counter;
    if (!frequency.QuadPart) QueryPerformanceFrequency(&frequency);
    QueryPerformanceCounter(&counter);
    return (uint64_t)((double)counter.QuadPart * 1e9 / (double)frequency.QuadPart);
}
static uint64_t thread_id(void) { return (uint64_t)GetCurrentThreadId(); }
#else
#include <pthread.h>
#include <time.h>
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;
static void lock_take(void) { pthread_mutex_lock(&lock); }
static void lock_give(void) { pthread_mutex_unlock(&lock); }
static uint64_t now_ns(void) {
    struct timespec value;
    clock_gettime(CLOCK_MONOTONIC, &value);
    return (uint64_t)value.tv_sec * 1000000000u + (uint64_t)value.tv_nsec;
}
static uint64_t thread_id(void) { return (uint64_t)(uintptr_t)pthread_self(); }
#endif

void *kon_v2_alloc(uint64_t bytes);
void *kon_v2_realloc(void *payload, uint64_t bytes);
void kon_v2_free(void *payload);

typedef struct ProfEvent {
    const char *name;
    uint64_t length, time, thread;
    int64_t allocs, frees, bytes;
    char phase;
} ProfEvent;

typedef struct ProfCounters {
    int64_t allocs, frees, bytes;
} ProfCounters;

enum { PROF_DEPTH = 4096 };
static _Thread_local ProfCounters counters;
static _Thread_local ProfCounters stack[PROF_DEPTH];
static _Thread_local const char *names[PROF_DEPTH];
static _Thread_local uint64_t lengths[PROF_DEPTH];
static _Thread_local uint64_t depth;
static _Thread_local uint64_t entered[PROF_DEPTH];
static _Thread_local uint64_t children[PROF_DEPTH];

/* KON_PROFILE_MODE=aggregate keeps one row per function instead of every event, for large programs. */
typedef struct ProfRow {
    const char *name;
    uint64_t length, calls, inclusive, self;
    int64_t allocs, bytes;
} ProfRow;
static ProfRow *rows;
static size_t row_count, row_capacity;
static int aggregate = -1;

static int aggregating(void) {
    if (aggregate < 0) {
        const char *mode = getenv("KON_PROFILE_MODE");
        aggregate = mode && strcmp(mode, "aggregate") == 0;
    }
    return aggregate;
}

/* Each thread aggregates into its own open-addressed table keyed by the function's name pointer, with
   no lock; tables are registered once and merged at exit, so timing is not distorted by contention. */
typedef struct ProfTable {
    ProfRow *slots;
    size_t capacity, used;
    struct ProfTable *next;
} ProfTable;
static ProfTable *tables;
static _Thread_local ProfTable *mine;

static int table_grow(ProfTable *table) {
    size_t capacity = table->capacity ? table->capacity * 2 : 1024;
    ProfRow *slots = calloc(capacity, sizeof *slots);
    if (!slots) return 0;
    for (size_t i = 0; i < table->capacity; i++) {
        ProfRow row = table->slots[i];
        if (!row.name) continue;
        size_t at = ((uintptr_t)row.name >> 4) & (capacity - 1);
        while (slots[at].name) at = (at + 1) & (capacity - 1);
        slots[at] = row;
    }
    free(table->slots);
    table->slots = slots;
    table->capacity = capacity;
    return 1;
}

static void accumulate(const char *name, uint64_t length, uint64_t inclusive, uint64_t self, ProfCounters delta) {
    if (!mine) {
        mine = calloc(1, sizeof *mine);
        if (!mine) return;
        lock_take();
        mine->next = tables;
        tables = mine;
        lock_give();
    }
    if ((mine->used + 1) * 2 > mine->capacity && !table_grow(mine)) return;
    size_t at = ((uintptr_t)name >> 4) & (mine->capacity - 1);
    while (mine->slots[at].name && mine->slots[at].name != name) at = (at + 1) & (mine->capacity - 1);
    ProfRow *row = &mine->slots[at];
    if (!row->name) {
        *row = (ProfRow){ name, length, 0, 0, 0, 0, 0 };
        mine->used++;
    }
    row->calls++;
    row->inclusive += inclusive;
    row->self += self;
    row->allocs += delta.allocs;
    row->bytes += delta.bytes;
}

/* Folds every thread's table into `rows` (called at exit, under the lock). */
static void merge_tables(void) {
    for (ProfTable *table = tables; table; table = table->next) {
        for (size_t i = 0; i < table->capacity; i++) {
            ProfRow slot = table->slots[i];
            if (!slot.name) continue;
            size_t k = 0;
            while (k < row_count && rows[k].name != slot.name) k++;
            if (k == row_count) {
                if (row_count == row_capacity) {
                    size_t grown = row_capacity ? row_capacity * 2 : 256;
                    ProfRow *moved = realloc(rows, grown * sizeof *moved);
                    if (!moved) return;
                    rows = moved;
                    row_capacity = grown;
                }
                rows[row_count++] = (ProfRow){ slot.name, slot.length, 0, 0, 0, 0, 0 };
            }
            rows[k].calls += slot.calls;
            rows[k].inclusive += slot.inclusive;
            rows[k].self += slot.self;
            rows[k].allocs += slot.allocs;
            rows[k].bytes += slot.bytes;
        }
    }
}

static ProfEvent *events;
static size_t count, capacity;
static uint64_t origin;
static char *path;
static int started;

static void record(const char *name, uint64_t length, char phase, ProfCounters delta) {
    uint64_t time = now_ns();
    lock_take();
    if (count == capacity) {
        size_t grown = capacity ? capacity * 2 : 4096;
        ProfEvent *moved = realloc(events, grown * sizeof *moved);
        if (!moved) {
            lock_give();
            return;
        }
        events = moved;
        capacity = grown;
    }
    events[count++] = (ProfEvent){ name, length, time, thread_id(), delta.allocs, delta.frees, delta.bytes, phase };
    lock_give();
}

static void write_name(FILE *out, const char *name, uint64_t length) {
    for (uint64_t i = 0; i < length; i++) {
        unsigned char c = (unsigned char)name[i];
        if (c == '"' || c == '\\') fputc('\\', out);
        if (c < 32) continue;
        fputc(c, out);
    }
}

static void flush(void) {
    if (!started) return;
    const char *target = getenv("KON_PROFILE_OUT");
    if (!target || !*target) target = path;
    if (!target) return;
    FILE *out = fopen(target, "wb");
    if (!out) return;
    lock_take();
    if (aggregating()) {
        merge_tables();
        fputs("{\"functions\":[", out);
        for (size_t i = 0; i < row_count; i++) {
            fprintf(out, "%s\n{\"name\":\"", i ? "," : "");
            write_name(out, rows[i].name, rows[i].length);
            fprintf(out, "\",\"calls\":%llu,\"inclusive_ns\":%llu,\"self_ns\":%llu,\"allocs\":%lld,\"bytes\":%lld}",
                (unsigned long long)rows[i].calls, (unsigned long long)rows[i].inclusive,
                (unsigned long long)rows[i].self, (long long)rows[i].allocs, (long long)rows[i].bytes);
        }
        fputs("\n]}\n", out);
        lock_give();
        fclose(out);
        return;
    }
    fputs("{\"displayTimeUnit\":\"ns\",\"traceEvents\":[", out);
    for (size_t i = 0; i < count; i++) {
        ProfEvent *event = &events[i];
        uint64_t relative = event->time - origin;
        fprintf(out, "%s\n{\"name\":\"", i ? "," : "");
        write_name(out, event->name, event->length);
        fprintf(out, "\",\"ph\":\"%c\",\"pid\":1,\"tid\":%llu,\"ts\":%llu.%03llu", event->phase,
            (unsigned long long)event->thread, (unsigned long long)(relative / 1000),
            (unsigned long long)(relative % 1000));
        if (event->phase == 'E') {
            fprintf(out, ",\"args\":{\"allocs\":%lld,\"frees\":%lld,\"bytes\":%lld}",
                (long long)event->allocs, (long long)event->frees, (long long)event->bytes);
        }
        fputc('}', out);
    }
    fputs("\n]}\n", out);
    lock_give();
    fclose(out);
}

/* Called first by main in a --profile build with the path given to the compiler. */
void kon_v2_prof_start(const char *target, uint64_t length) {
    if (started) return;
    started = 1;
    path = malloc(length + 1);
    if (path) {
        memcpy(path, target, length);
        path[length] = 0;
    }
    origin = now_ns();
    atexit(flush);
}

void kon_v2_prof_enter(const char *name, uint64_t length) {
    if (depth < PROF_DEPTH) {
        stack[depth] = counters;
        names[depth] = name;
        lengths[depth] = length;
        entered[depth] = now_ns();
        children[depth] = 0;
    }
    depth++;
    if (!aggregating()) record(name, length, 'B', (ProfCounters){ 0, 0, 0 });
}

void kon_v2_prof_exit(void) {
    if (depth == 0) return;
    depth--;
    ProfCounters delta = { 0, 0, 0 };
    const char *name = "?";
    uint64_t length = 1;
    if (depth < PROF_DEPTH) {
        delta.allocs = counters.allocs - stack[depth].allocs;
        delta.frees = counters.frees - stack[depth].frees;
        delta.bytes = counters.bytes - stack[depth].bytes;
        name = names[depth];
        length = lengths[depth];
    }
    if (aggregating()) {
        if (depth >= PROF_DEPTH) return;
        uint64_t inclusive = now_ns() - entered[depth];
        uint64_t self = inclusive > children[depth] ? inclusive - children[depth] : 0;
        if (depth > 0 && depth - 1 < PROF_DEPTH) children[depth - 1] += inclusive;
        accumulate(name, length, inclusive, self, delta);
        return;
    }
    record(name, length, 'E', delta);
}

void *kon_v2_prof_alloc(uint64_t bytes) {
    counters.allocs++;
    counters.bytes += (int64_t)bytes;
    return kon_v2_alloc(bytes);
}

void *kon_v2_prof_realloc(void *payload, uint64_t bytes) {
    counters.allocs++;
    counters.bytes += (int64_t)bytes;
    return kon_v2_realloc(payload, bytes);
}

void kon_v2_prof_free(void *payload) {
    if (payload) counters.frees++;
    kon_v2_free(payload);
}
