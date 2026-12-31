/* Opt-in failure history. J2 descriptor strings have explicit byte lengths. */
#include <inttypes.h>
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <direct.h>
#include <wchar.h>
__declspec(dllimport) const wchar_t *__stdcall GetCommandLineW(void);
__declspec(dllimport) unsigned long __stdcall GetModuleFileNameW(void *, wchar_t *, unsigned long);
__declspec(dllimport) int __stdcall WideCharToMultiByte(unsigned, unsigned long, const wchar_t *, int, char *, int, const char *, int *);
__declspec(dllimport) int __stdcall MultiByteToWideChar(unsigned, unsigned long, const char *, int, wchar_t *, int);
#else
#include <unistd.h>
#endif

typedef struct {
    const char *name;
    uint64_t namesize;
    const char *file;
    uint64_t size;
} Site;
typedef struct {
    const Site *site;
    uint64_t line;
    unsigned kind;
} Event;

static void replay_tick(uint64_t value);
static void replay_stop_event(void);
static int stop_kind;
static int replay_finish(int status);

enum { HISTORY = 64 };
/* What every call and branch touches. One block, so its address is looked up once: that is a call where thread-local
 * storage is emulated, as on Windows. `recorded` is the thread whose events `kon replay` counts. */
typedef struct {
    Event events[HISTORY];
    unsigned next, used, differing;
    int recorded, depth, inside, quiet;
    uint64_t count;
} History;
static _Thread_local History own;
/* Rules over time (spec 26.78): how long each has been false for each state it is checked on. */
enum { RULES = 128 };
typedef struct {
    const char *text;
    uint64_t size;
    const void *state;
    uint64_t limit, last, run, worst, seen, again;
} Rule;
static _Thread_local Rule rules[RULES];
static _Thread_local uint64_t uncounted;
static _Thread_local int broken;
static _Thread_local uint64_t tick;
static _Thread_local int has_tick;
enum { FIELDS = 16, TICKS = 2048 };
typedef struct {
    uint64_t tick, hash, fields[FIELDS];
    const Site *owner;
} Frame;
static _Thread_local Frame frames[TICKS], current;
static _Thread_local Site labels[FIELDS];
static _Thread_local uint64_t buttons;
static _Thread_local int axis_x, axis_y;

static uint64_t hash_bytes(uint64_t h, const unsigned char *p, uint64_t len) {
    while (len--) h = (h ^ *p++) * UINT64_C(1099511628211);
    return h;
}

void kon_failure_tick(uint64_t value) {
    replay_tick(value);
    if (own.differing) return;
    tick = value;
    has_tick = 1;
    own.next = own.used = 0;
}

void kon_failure_event(const Site *site, uint64_t line, unsigned kind) {
    History *h = &own;
    if (h->differing || !line || h->quiet) return;
    unsigned at = h->next;
    h->events[at] = (Event){site, line, kind};
    h->next = (at + 1) % HISTORY;
    if (h->used < HISTORY) ++h->used;
    /* Nothing inside a boundary counts, since a replay does not run it. */
    if (!h->recorded || h->inside) return;
    ++h->count;
    if (stop_kind == 2) replay_stop_event();
}

void kon_failure_input(const Site *site, uint64_t mask, int x, int y) {
    if (own.differing) return;
    current = (Frame){.tick = tick, .hash = UINT64_C(14695981039346656037), .owner = site};
    buttons = mask;
    axis_x = x;
    axis_y = y;
}

void kon_failure_field(unsigned i, const char *label, uint64_t length,
                       const unsigned char *state, uint64_t offset, uint64_t bytes) {
    if (own.differing || i >= FIELDS) return;
    labels[i] = (Site){.file = label, .size = length};
    current.hash = hash_bytes(current.hash, state + offset, bytes);
    current.fields[i] = hash_bytes(UINT64_C(14695981039346656037), state + offset, bytes);
}

void kon_failure_compare(void) {
    if (own.differing) return;
    Frame *record = &frames[tick % TICKS];
    if (record->owner != current.owner || record->tick != tick) {
        *record = current;
        return;
    }
    for (unsigned i = 0; i < FIELDS; ++i)
        if (record->fields[i] != current.fields[i]) own.differing |= 1u << i;
}

static void filename(FILE *out, const Site *site) {
    uint64_t start = site->size;
    const unsigned char *s = (const unsigned char *)site->file;
    while (start && s[start - 1] != '/' && s[start - 1] != '\\') --start;
    /* Keep the UTF-8 suffix bounded even under worst-case JSON escaping. */
    if (site->size - start > 96) {
        start = site->size - 96;
        while (start < site->size && (s[start] & 0xc0) == 0x80) ++start;
    }
    for (uint64_t i = start; i < site->size; ++i) {
        if (s[i] < 32 || s[i] == '"' || s[i] == '\\') fprintf(out, "\\u%04x", (unsigned)s[i]);
        else fputc(s[i], out);
    }
}

void kon_failure_finish(int status) {
    if (replay_finish(own.differing && !status ? -2 : status)) return;
    if (!status && !own.differing) return;
    const char *path = getenv("KON_FAILURE_TRACE");
    if (!path || !*path) path = "kon-failure.json";
    FILE *out = fopen(path, "wb");
    if (!out) { fputs("cannot write failure trace\n", stderr); return; }
    fprintf(out, "{\"exit\":%d,\"tick\":", status);
    if (has_tick) fprintf(out, "%" PRIu64, tick); else fputs("null", out);
    if (own.differing) {
        const Frame *record = &frames[tick % TICKS];
        fprintf(out, ",\"input\":{\"buttons\":\"%" PRIu64 "\",\"x\":%d,\"y\":%d}", buttons, axis_x, axis_y);
        fprintf(out, ",\"expected\":\"%016" PRIx64 "\",\"actual\":\"%016" PRIx64 "\",\"fields\":[",
                record->hash, current.hash);
        int comma = 0;
        for (unsigned i = 0; i < FIELDS; ++i) {
            if (!(own.differing & (1u << i))) continue;
            if (comma++) fputc(',', out);
            fputs("{\"name\":\"", out);
            filename(out, &labels[i]);
            fprintf(out, "\",\"expected\":\"%016" PRIx64 "\",\"actual\":\"%016" PRIx64 "\"}",
                    record->fields[i], current.fields[i]);
        }
        fputc(']', out);
    }
    fputs(",\"events\":[", out);
    for (unsigned i = 0; i < own.used; ++i) {
        const Event *event = &own.events[(own.next + HISTORY - own.used + i) % HISTORY];
        if (i) fputc(',', out);
        fprintf(out, "{\"kind\":\"%s\",\"file\":\"", event->kind == 2 ? "call" : "branch");
        filename(out, event->site);
        fprintf(out, "\",\"line\":%" PRIu64, event->line);
        if (event->kind != 2) fprintf(out, ",\"taken\":%s", event->kind ? "true" : "false");
        fputc('}', out);
    }
    fputs("]}\n", out);
    if (fclose(out)) fputs("cannot finish failure trace\n", stderr);
}

/* ---- Time travel: the KTR1 trace (docs/v3/language/REPLAY.md, read by v2/lib/replay.kon) ----------------------------
 * A run writes what it could not compute again: what each boundary call returned, and after each tick the hash of the
 * state. `kon replay` runs the same program with KON_REPLAY set: boundary calls return what was recorded, every hash
 * is compared, and at the chosen place the stack is written out and the process ends. Nothing here allocates while
 * the program runs. One thread is recorded: the one that runs main. */
enum { OFF, RECORD, REPLAY };
enum { QUIET, HASH, DUMP };
enum { R_VALUE = 1, R_FRAME = 2, R_END = 3 };
enum { D_NAME = 1, D_VALUE = 2, D_TEXT = 3, D_OPEN = 4, D_CLOSE = 5, D_FRAME = 6, D_EVENT = 7, D_ROWS = 8, D_STOP = 9, D_FIELD = 10, D_AT = 11, D_RULE = 12 };
enum { STATE_FIELDS = 64, IDS = 256, KEPT = 64, SHOWN = 4096 };
typedef struct Stack { struct Stack *previous; const struct Show *site; uint64_t line; void **slots; } Stack;
typedef struct Show { Site site; void (*show)(void **, uint64_t); } Show;

static int mode, sink, stopped, shared;
static unsigned char buffer[1 << 18];
static size_t filled;
static uint64_t written, limit = UINT64_C(1) << 28;
static FILE *trace;
static char trace_path[4096];
static Stack **(*stack_top)(void);
static unsigned char last_value[IDS][KEPT];
static uint64_t frame_tick, last_tick;
static int seen_tick;
static uint64_t state_hash, field_hash[STATE_FIELDS], last_field[STATE_FIELDS];
static unsigned fields;
static const char *field_name[STATE_FIELDS];
static uint64_t field_size[STATE_FIELDS];
static unsigned char *tape;
static size_t tape_size, tape_at;
static uint64_t stop_tick, stop_event;
/* stop_kind: 0 at the failure, 1 after a tick, 2 before an event of a tick. */

static void flush(void) {
    if (trace && filled) { fwrite(buffer, 1, filled, trace); written += filled; }
    filled = 0;
}
static void put(const void *data, uint64_t size) {
    const unsigned char *from = data;
    while (size) {
        if (filled == sizeof buffer) flush();
        size_t part = sizeof buffer - filled < size ? sizeof buffer - filled : (size_t)size;
        memcpy(buffer + filled, from, part);
        filled += part; from += part; size -= part;
    }
}
static void put_byte(unsigned value) { unsigned char b = (unsigned char)value; put(&b, 1); }
static void put_number(uint64_t value) {
    while (value > 127) { put_byte((unsigned)(value & 127) | 128); value >>= 7; }
    put_byte((unsigned)value);
}
static void put_text(const char *text, uint64_t size) { put_number(size); put(text, size); }
static int get_byte(void) { return tape_at < tape_size ? tape[tape_at++] : -1; }
static uint64_t get_number(void) {
    uint64_t value = 0;
    for (unsigned shift = 0; shift < 64; shift += 7) {
        int b = get_byte();
        if (b < 0) return value;
        value |= (uint64_t)(b & 127) << shift;
        if (b < 128) break;
    }
    return value;
}
static int get(void *out, uint64_t size) {
    if (tape_size - tape_at < size) return 0;
    memcpy(out, tape + tape_at, (size_t)size);
    tape_at += (size_t)size;
    return 1;
}
static uint64_t mix(uint64_t h, uint64_t word) {
    h = (h ^ word) * UINT64_C(0x9E3779B97F4A7C15);
    return h ^ (h >> 32);
}

/* What the generated `@show` functions report, into a hash or into the dump. */
void kon_replay_value(uint32_t kind, uint64_t bits) {
    if (sink == HASH) { if (kind < 6) state_hash = mix(state_hash, bits); }
    else if (sink == DUMP) { put_byte(D_VALUE); put_byte(kind); put(&bits, 8); }
}
int kon_replay_bytes(const void *data, uint64_t size) {
    if (sink != HASH) return 0;
    const unsigned char *from = data;
    uint64_t h = state_hash;
    for (; size >= 8; size -= 8, from += 8) { uint64_t word; memcpy(&word, from, 8); h = mix(h, word); }
    if (size) { uint64_t word = 0; memcpy(&word, from, (size_t)size); h = mix(h, word); }
    state_hash = h;
    return 1;
}
void kon_replay_text(const char *text, uint64_t size) {
    if (sink == HASH) { state_hash = mix(state_hash, size); kon_replay_bytes(text, size); }
    else if (sink == DUMP) { put_byte(D_TEXT); put_text(text, size); }
}
void kon_replay_name(uint32_t what, const char *text, uint64_t size) {
    if (sink == DUMP) { put_byte(D_NAME); put_byte(what); put_text(text, size); }
}
/* Where the local that follows is, so one value seen from several frames is told once. */
void kon_replay_at(const void *place) {
    uint64_t address = (uint64_t)(uintptr_t)place;
    if (sink == DUMP) { put_byte(D_AT); put(&address, 8); }
}
/* A value with parts: how many of them to visit. */
uint64_t kon_replay_open(uint32_t kind, uint64_t count, uint64_t tag) {
    if (sink == HASH) { state_hash = mix(mix(state_hash, count), tag); return count; }
    uint64_t visited = count < SHOWN ? count : SHOWN;
    if (sink == DUMP) { put_byte(D_OPEN); put_byte(kind); put_number(count); put_number(visited); }
    return sink == DUMP ? visited : 0;
}
void kon_replay_close(void) { if (sink == DUMP) put_byte(D_CLOSE); }

static void stop(const char *reason, int status) {
    if (stopped) return;
    stopped = 1;
    if (mode != REPLAY) return;
    put_byte(D_STOP);
    put_text(reason, strlen(reason));
    put_number((uint32_t)status);
    put_byte(seen_tick);
    put_number(frame_tick);
    put_number(own.count);
    for (unsigned i = 0; i < own.used; ++i) {
        const Event *event = &own.events[(own.next + HISTORY - own.used + i) % HISTORY];
        put_byte(D_EVENT);
        put_byte(event->kind);
        put_number(event->line);
        put_text(event->site->file, event->site->size);
    }
    sink = DUMP;
    for (Stack *frame = *stack_top(); frame; frame = frame->previous) {
        put_byte(D_FRAME);
        put_number(frame->line);
        put_text(frame->site->site.name, frame->site->site.namesize);
        put_text(frame->site->site.file, frame->site->site.size);
        if (frame->slots) frame->site->show(frame->slots, frame->line);
    }
    flush();
    if (trace) fclose(trace);
    fflush(NULL);
    _Exit(0);
}

/* ---- Rules over time (docs/v3/language/RULES_OVER_TIME.md) ----
 * What a check calls is no event of the program: a build without the checks made the same recording. */
void kon_rule_quiet(int on) { own.quiet = on; }
static Rule *rule_of(const char *text, uint64_t size, const void *state) {
    uint64_t at = ((uintptr_t)text >> 3) * 31 + ((uintptr_t)state >> 3);
    for (unsigned i = 0; i < RULES; ++i) {
        Rule *r = &rules[(at + i) % RULES];
        if (!r->text) { r->text = text; r->size = size; r->state = state; return r; }
        if (r->text == text && r->state == state) return r;
    }
    return NULL;
}
/* 1: the program goes on. `limit` is how many ticks in a row the rule may be false; ticks that do not follow one
 * another start the count again, so a count never holds ticks that were not seen. */
int kon_rule_held(const char *text, uint64_t size, uint64_t limit, uint64_t value, const void *state, int held) {
    own.quiet = 0;
    Rule *r = rule_of(text, size, state), one = {.text = text, .size = size};
    if (!r) { if (limit) { ++uncounted; return 1; } r = &one; }
    if (r->seen && value != r->last + 1) { ++r->again; r->run = 0; }
    r->last = value;
    r->limit = limit;
    ++r->seen;
    if (held) { r->run = 0; return 1; }
    if (++r->run > r->worst) r->worst = r->run;
    if (r->run <= limit) return 1;
    broken = 1;
    fprintf(stderr, "rule broken in tick %" PRIu64 ": %.*s", value, (int)size, text);
    if (limit) fprintf(stderr, ", false for %" PRIu64 " ticks in a row (%" PRIu64 " may be)", r->run, limit);
    fputc('\n', stderr);
    if (mode == RECORD && own.recorded) fprintf(stderr, "the recording is %s; `kon replay` shows the tick\n", trace_path);
    if (mode == REPLAY && own.recorded) {
        put_byte(D_RULE);
        put_text(text, size);
        put_number(r->run);
        put_number(limit);
        /* The recording ends here too when it was made with the checks: that is the failure itself. */
        if (tape_at >= tape_size || tape[tape_at] != R_END) stop("rule", 0);
    }
    return 0;
}
/* What a run that broke no rule has shown. */
static void rules_report(void) {
    if (broken || !own.recorded) return;
    for (;;) {
        /* In the order of their texts in the image, which is that of the source; one line for all states. */
        const char *next = NULL;
        for (unsigned i = 0; i < RULES; ++i)
            if (rules[i].text && rules[i].seen && (!next || (uintptr_t)rules[i].text < (uintptr_t)next)) next = rules[i].text;
        if (!next) break;
        Rule sum = {.text = next};
        for (unsigned j = 0; j < RULES; ++j) {
            Rule *r = &rules[j];
            if (r->text != sum.text) continue;
            sum.size = r->size;
            sum.limit = r->limit;
            sum.seen += r->seen;
            sum.again += r->again;
            if (r->worst > sum.worst) sum.worst = r->worst;
            r->seen = 0;
        }
        fprintf(stderr, "no break in %" PRIu64 " ticks: %.*s", sum.seen, (int)sum.size, sum.text);
        if (sum.limit) fprintf(stderr, ", false for at most %" PRIu64 " ticks in a row (%" PRIu64 " may be)", sum.worst, sum.limit);
        if (sum.again) fprintf(stderr, "; counted anew %" PRIu64 " times, where a tick did not follow the one before", sum.again);
        fputc('\n', stderr);
    }
    if (uncounted) fprintf(stderr, "%" PRIu64 " checks of `@within` were left out: more than %d states and rules at once\n", uncounted, RULES);
}

/* 1: the recorded value is in `out`, and the call is not made. Every other call is followed by kon_replay_give. A
 * boundary that calls another one is recorded alone, since a replay does not run it. */
int kon_replay_take(uint32_t id, void *out, uint64_t size) {
    if (mode == RECORD && own.recorded) ++own.inside;
    if (mode != REPLAY) return 0;
    if (!own.recorded) { shared = 1; return 0; }
    if (!size) return 1;
    size_t start = tape_at;
    if (get_byte() != R_VALUE || get_number() != id) { tape_at = start; stop("boundary", (int)id); return 0; }
    unsigned char *kept = id < IDS && size <= KEPT ? last_value[id] : NULL;
    if (!kept) { if (!get(out, size)) stop("end", 0); return 1; }
    for (uint64_t at = 0; at < size; at += 8) {
        int mask = get_byte();
        if (mask < 0) stop("end", 0);
        for (unsigned i = 0; i < 8; ++i) if ((mask >> i & 1) && at + i < size) kept[at + i] = (unsigned char)get_byte();
    }
    memcpy(out, kept, (size_t)size);
    return 1;
}
void kon_replay_give(uint32_t id, const void *value, uint64_t size) {
    if (mode != RECORD) return;
    if (!own.recorded) { shared = 1; return; }
    if (--own.inside || !size || written > limit) return;
    put_byte(R_VALUE);
    put_number(id);
    if (id >= IDS || size > KEPT) { put(value, size); return; }
    const unsigned char *from = value;
    for (uint64_t at = 0; at < size; at += 8) {
        unsigned mask = 0, count = 0;
        unsigned char changed[8];
        for (unsigned i = 0; i < 8 && at + i < size; ++i) if (from[at + i] != last_value[id][at + i]) { mask |= 1u << i; changed[count++] = from[at + i]; }
        put_byte(mask);
        put(changed, count);
    }
    memcpy(last_value[id], value, (size_t)size);
}

static void replay_tick(uint64_t value) {
    if (!mode || !own.recorded) return;
    if (own.depth++) return;
    frame_tick = value;
    seen_tick = 1;
    own.count = 0;
}
static void replay_stop_event(void) {
    if (own.depth && frame_tick == stop_tick && own.count == stop_event) { rules_report(); stop("event", 0); }
}
/* The end of a `step`: 1 when its state is wanted. `kon_replay_field` then starts each part of it. */
int kon_replay_frame(void) {
    if (!mode || !own.recorded || !own.depth || --own.depth) return 0;
    sink = HASH;
    fields = 0;
    return 1;
}
void kon_replay_field(const char *name, uint64_t size) {
    if (fields) field_hash[fields - 1] = state_hash;
    if (fields == STATE_FIELDS) return;
    field_name[fields] = name;
    field_size[fields++] = size;
    state_hash = UINT64_C(0x6B6F6E207265706C);
}
void kon_replay_frame_end(void) {
    if (fields) field_hash[fields - 1] = state_hash;
    sink = QUIET;
    uint64_t whole = fields, changed = 0;
    for (unsigned i = 0; i < fields; ++i) { whole = mix(whole, field_hash[i]); if (field_hash[i] != last_field[i]) changed |= UINT64_C(1) << i; }
    if (mode == RECORD) {
        if (written <= limit) {
            put_byte(R_FRAME);
            put_number(frame_tick - last_tick);
            put_number(own.count);
            put(&whole, 8);
            put_number(changed);
            for (unsigned i = 0; i < fields; ++i) if (changed >> i & 1) put(&field_hash[i], 8);
        }
    } else {
        uint64_t expected[STATE_FIELDS], recorded = 0;
        memcpy(expected, last_field, sizeof expected);
        size_t start = tape_at;
        if (get_byte() != R_FRAME) { tape_at = start; stop("frame", 0); }
        uint64_t at = last_tick + get_number(), count = get_number();
        if (!get(&recorded, 8)) stop("end", 0);
        uint64_t mask = get_number();
        for (unsigned i = 0; i < STATE_FIELDS; ++i) if (mask >> i & 1) get(&expected[i], 8);
        if (at != frame_tick || recorded != whole || count != own.count) {
            for (unsigned i = 0; i < fields; ++i) if (expected[i] != field_hash[i]) {
                put_byte(D_FIELD);
                put_text(field_name[i], field_size[i]);
                put(&expected[i], 8);
                put(&field_hash[i], 8);
            }
            stop(at != frame_tick ? "tick" : recorded != whole ? "state" : "events", 0);
        }
    }
    last_tick = frame_tick;
    memcpy(last_field, field_hash, sizeof last_field);
    if (mode == REPLAY && stop_kind == 1 && frame_tick == stop_tick) { rules_report(); stop("tick end", 0); }
}
/* Rows a game publishes for its inspector. The last ones stay in the buffer, so they are what `stop` writes first. */
int kon_replay_rows(uint32_t start) {
    if (mode != REPLAY || !own.recorded) return 0;
    if (!start) { sink = QUIET; return 0; }
    if (frame_tick + 1 < stop_tick) return 0;
    filled = 0;
    put_byte(D_ROWS);
    put_number(frame_tick);
    sink = DUMP;
    return 1;
}

static int wide(char *out, int size, const char *what) {
#ifdef _WIN32
    static wchar_t text[32768];
    if (*what == 'p') { if (!GetModuleFileNameW(NULL, text, 32768)) return 0; }
    else if (*what == 'd') { if (!_wgetcwd(text, 32768)) return 0; }
    else { wcsncpy(text, GetCommandLineW(), 32767); text[32767] = 0; }
    int length = WideCharToMultiByte(65001, 0, text, -1, out, size, NULL, NULL);
    return length > 0 ? length - 1 : 0;
#else
    if (*what == 'p') { long n = (long)readlink("/proc/self/exe", out, (size_t)size - 1); return n > 0 ? (int)n : 0; }
    if (*what == 'd') return getcwd(out, (size_t)size) ? (int)strlen(out) : 0;
    FILE *line = fopen("/proc/self/cmdline", "rb");
    int n = line ? (int)fread(out, 1, (size_t)size, line) : 0;
    if (line) fclose(line);
    return n;
#endif
}
static int read_tape(const char *path) {
    FILE *file = fopen(path, "rb");
    if (!file) return 0;
    size_t room = 1 << 20;
    tape = malloc(room);
    for (size_t n; tape && (n = fread(tape + tape_size, 1, room - tape_size, file)) > 0;) {
        tape_size += n;
        if (tape_size == room) { unsigned char *more = realloc(tape, room *= 2); if (!more) return 0; tape = more; }
    }
    fclose(file);
    return tape != NULL;
}
void kon_replay_start(const char *build, const char *names, uint64_t length, Stack **(*top)(void)) {
    static char text[65536];
    own.recorded = 1;
    stack_top = top;
    const char *from = getenv("KON_REPLAY");
    if (from && *from) {
        const char *out = getenv("KON_REPLAY_OUT"), *where = getenv("KON_REPLAY_STOP");
        if (!out || !read_tape(from) || tape_size < 36 || memcmp(tape, "KTR1", 4) || memcmp(tape + 4, build + 17, 32)) { fputs("kon replay: this trace is not of this program\n", stderr); _Exit(3); }
        tape_at = 36;
        tape_at += (size_t)get_number();
        tape_at += (size_t)get_number();
        uint64_t folder = get_number();
        if (folder < sizeof text && get(text, folder)) {
            text[folder] = 0;
#ifdef _WIN32
            static wchar_t place[32768];
            if (MultiByteToWideChar(65001, 0, text, -1, place, 32768)) _wchdir(place);
#else
            if (chdir(text)) fputs("kon replay: the folder of the recording is gone\n", stderr);
#endif
        }
        tape_at += (size_t)get_number();
        if (tape_at > tape_size) _Exit(3);
        trace = fopen(out, "wb");
        if (!trace) _Exit(3);
        if (where && *where) {
            /* "73" after that tick, "73:5" before its fifth event, "!73" at the failure, which is in that tick. */
            char *rest;
            stop_tick = strtoull(where + (*where == '!'), &rest, 10);
            stop_kind = *where != '!';
            if (*rest == ':') { stop_kind = 2; stop_event = strtoull(rest + 1, NULL, 10); }
        }
        /* What the program prints is not part of the answer. */
        if (!getenv("KON_REPLAY_OUTPUT")) {
#ifdef _WIN32
            if (!freopen("NUL", "w", stdout)) _Exit(3);
#else
            if (!freopen("/dev/null", "w", stdout)) _Exit(3);
#endif
        }
        mode = REPLAY;
        return;
    }
    const char *report = getenv("KON_FAILURE_TRACE"), *most = getenv("KON_TRACE_LIMIT");
    if (!report || !*report) report = "kon-failure.json";
    size_t size = strlen(report);
    if (size > 5 && !strcmp(report + size - 5, ".json")) size -= 5;
    if (size + 5 > sizeof trace_path) return;
    memcpy(trace_path, report, size);
    memcpy(trace_path + size, ".ktr", 5);
    if (most && *most) limit = strtoull(most, NULL, 10);
    trace = fopen(trace_path, "wb");
    if (!trace) return;
    mode = RECORD;
    put("KTR1", 4);
    put(build + 17, 32);
    put_text(names, length);
    put_text(text, (uint64_t)wide(text, sizeof text, "program"));
    put_text(text, (uint64_t)wide(text, sizeof text, "directory"));
    put_text(text, (uint64_t)wide(text, sizeof text, "arguments"));
}
/* 1: the process is a replay, which ends here. */
static int replay_finish(int status) {
    if (mode == REPLAY && own.recorded) {
        size_t start = tape_at;
        int same = get_byte() == R_END && get_number() == (uint32_t)status && get_byte() == seen_tick && get_number() == frame_tick && get_number() == own.count;
        if (!same) tape_at = start;
        if (same) rules_report();
        stop(!same ? "other end" : status ? "failure" : "done", status);
    }
    if (!status) rules_report();
    if (mode != RECORD || !trace) return 0;
    const char *keep = getenv("KON_TRACE_KEEP");
    int kept = status || (keep && *keep);
    if (kept) {
        put_byte(R_END);
        put_number((uint32_t)status);
        put_byte(seen_tick);
        put_number(frame_tick);
        put_number(own.count);
        put_byte(shared | (written > limit) << 1 | (own.depth > 0) << 2);
        flush();
    }
    fclose(trace);
    trace = NULL;
    mode = OFF;
    if (!kept) remove(trace_path);
    return 0;
}
