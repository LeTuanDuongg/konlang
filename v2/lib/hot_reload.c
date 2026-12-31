/* H3 host: loads a private copy of a game library, keeps the state, swaps code between calls,
   and supports live state migration across struct/field layout changes (either automatic field-name
   schema migration from compiler-emitted KHSM metadata, or optional game-defined save/load hooks).
   shortcut: one game per process, called from one thread. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
typedef HMODULE Library;
#else
#include <dlfcn.h>
#include <sys/stat.h>
#include <unistd.h>
typedef void *Library;
#endif

extern void *kon_v2_alloc(uint64_t);
extern void *kon_v2_realloc(void *, uint64_t);
extern void kon_v2_free(void *);

/* Optional: std/tweak.kon. Values live in the host, so they survive a reload. */
struct KonTweaks;
extern int kon_tweak_bind(const void *table);
extern struct KonTweaks *kon_tweak_table(void);

enum { HOT_MIGRATED = 1, HOT_OK = 0, HOT_COPY = -1, HOT_LOAD = -2, HOT_NOT_GAME = -3, HOT_LAYOUT = -4, HOT_MEMORY = -5 };
enum { HOT_VERSION = 1 };

typedef struct { uint8_t *data; uint64_t len; uint64_t cap; } KonBuf;
typedef struct { void *(*allocate)(uint64_t); void *(*resize)(void *, uint64_t); void (*release)(void *); } Memory;
typedef struct {
    Library library;
    char *copy;
    uint64_t size, alignment, layout[4];
    void (*init)(void *);
    void (*step)(void *, double);
    void (*render)(const void *);
    void (*drop)(void *);
    void (*on_reload)(void *);
    void (*save)(const void *, KonBuf *);
    void (*load_state)(void *, const KonBuf *);
    const uint8_t *(*schema)(uint64_t *);
} Game;

static Game game;
static void *state;
static char path[4096];
static uint32_t path_length, copies;
static uint64_t offered[4];
typedef struct { uint64_t size, modified, device, id; } Stamp;
static Stamp seen;

void kon_hot_path_reset(void) { path_length = 0; path[0] = 0; }
void kon_hot_path_byte(uint8_t value) {
    if (path_length + 1 < sizeof path) { path[path_length++] = (char)value; path[path_length] = 0; }
}

#ifdef _WIN32
static int wide(const char *text, WCHAR *out, int room) { return MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text, -1, out, room) > 0; }
static int stamp(Stamp *out) {
    WCHAR name[4096];
    if (!wide(path, name, 4096)) return 0;
    /* Query one handle so a rename cannot mix two files' metadata.
       Share deletion so the compiler can still publish the next build. */
    HANDLE file = CreateFileW(name, FILE_READ_ATTRIBUTES,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, 0, NULL);
    if (file == INVALID_HANDLE_VALUE) return 0;
    BY_HANDLE_FILE_INFORMATION data;
    int ok = GetFileInformationByHandle(file, &data);
    CloseHandle(file);
    if (!ok) return 0;
    out->size = ((uint64_t)data.nFileSizeHigh << 32) | data.nFileSizeLow;
    out->modified = ((uint64_t)data.ftLastWriteTime.dwHighDateTime << 32) | data.ftLastWriteTime.dwLowDateTime;
    out->device = data.dwVolumeSerialNumber;
    out->id = ((uint64_t)data.nFileIndexHigh << 32) | data.nFileIndexLow;
    return 1;
}
static int copy_file(const char *to) {
    WCHAR from[4096], target[4200];
    return wide(path, from, 4096) && wide(to, target, 4200) && CopyFileW(from, target, FALSE);
}
static void remove_file(const char *name) { WCHAR target[4200]; if (wide(name, target, 4200)) DeleteFileW(target); }
static Library open_library(const char *name) {
    /* kon run launches from a separate executable directory. Resolve the
       copy against the same working directory as CopyFileW, bypassing
       the DLL search path even when the caller supplied a bare name. */
    WCHAR target[4200], absolute[4200];
    if (!wide(name, target, 4200)) return NULL;
    DWORD length = GetFullPathNameW(target, 4200, absolute, NULL);
    return length && length < 4200 ? LoadLibraryW(absolute) : NULL;
}
static void close_library(Library library) { FreeLibrary(library); }
static void *find(Library library, const char *name) { return (void *)GetProcAddress(library, name); }
static unsigned long process(void) { return GetCurrentProcessId(); }
static void *state_memory(uint64_t size, uint64_t alignment) { return _aligned_malloc((size_t)size, (size_t)alignment); }
static void state_release(void *block) { _aligned_free(block); }
#else
static int stamp(Stamp *out) {
    struct stat info;
    if (stat(path, &info)) return 0;
    out->size = (uint64_t)info.st_size;
    out->device = info.st_dev;
    out->id = info.st_ino;
    out->modified = (uint64_t)info.st_mtim.tv_sec * 1000000000 + info.st_mtim.tv_nsec;
    return 1;
}
static int copy_file(const char *to) {
    FILE *in = fopen(path, "rb"), *out = in ? fopen(to, "wb") : NULL;
    char block[65536];
    size_t count;
    int good = out != NULL;
    while (good && (count = fread(block, 1, sizeof block, in)) > 0) good = fwrite(block, 1, count, out) == count;
    if (in) { if (ferror(in)) good = 0; fclose(in); }
    if (out && fclose(out)) good = 0;
    return good;
}
static void remove_file(const char *name) { unlink(name); }
static Library open_library(const char *name) { return dlopen(name, RTLD_NOW | RTLD_LOCAL); }
static void close_library(Library library) { dlclose(library); }
static void *find(Library library, const char *name) { return dlsym(library, name); }
static unsigned long process(void) { return (unsigned long)getpid(); }
static void *state_memory(uint64_t size, uint64_t alignment) {
    void *block = NULL;
    if (alignment < sizeof(void *)) alignment = sizeof(void *);
    return posix_memalign(&block, (size_t)alignment, (size_t)size) ? NULL : block;
}
static void state_release(void *block) { free(block); }
#endif

/* -------- Compiler-emitted KHSM v1 binary schema parser & recursive live state migrator -------- */
enum {
    KHSM_UNIT = 1, KHSM_BOOL = 2, KHSM_INT = 3, KHSM_FLOAT = 4, KHSM_STRING = 5,
    KHSM_LIST = 6, KHSM_MAP = 7, KHSM_SET = 8, KHSM_BOX = 9, KHSM_ARRAY = 10,
    KHSM_STRUCT = 11, KHSM_ENUM = 12, KHSM_ALLOCATOR = 13, KHSM_ALLOCLIST = 14
};
enum { KHSM_NONE = 0xFFFFFFFFu };
enum { KHSM_MAX_DEPTH = 64 };

typedef struct { const uint8_t *name; uint32_t name_len, offset, type_idx; } HotField;
typedef struct { uint32_t offset, type_idx; } HotVField;
typedef struct { const uint8_t *name; uint32_t name_len, field_count; HotVField *fields; } HotVariant;
typedef struct {
    uint8_t kind, flags;
    uint32_t size, align, count, elem;
    uint32_t field_count; HotField *fields;
    uint32_t variant_count; HotVariant *variants;
    /* A range type's first and last value, in 64 bits by its sign. */
    int ranged; uint64_t low, last;
    /* What the type is, down to its last part: two types with one print are the same, bounds and invariants included. */
    uint64_t print;
} HotType;
typedef struct { uint32_t count, root; HotType *types; } HotSchema;

typedef struct { const uint8_t *buf; uint64_t len, pos; } HotCursor;
static int rd_u8(HotCursor *c, uint8_t *out) {
    if (c->pos + 1 > c->len) return 0;
    *out = c->buf[c->pos++];
    return 1;
}
static int rd_u16(HotCursor *c, uint16_t *out) {
    if (c->pos + 2 > c->len) return 0;
    *out = (uint16_t)((uint16_t)c->buf[c->pos] | ((uint16_t)c->buf[c->pos + 1] << 8));
    c->pos += 2;
    return 1;
}
static int rd_u32(HotCursor *c, uint32_t *out) {
    if (c->pos + 4 > c->len) return 0;
    *out = (uint32_t)c->buf[c->pos] | ((uint32_t)c->buf[c->pos + 1] << 8) |
           ((uint32_t)c->buf[c->pos + 2] << 16) | ((uint32_t)c->buf[c->pos + 3] << 24);
    c->pos += 4;
    return 1;
}
static int rd_slice(HotCursor *c, uint32_t n, const uint8_t **out) {
    if (c->pos + (uint64_t)n > c->len) return 0;
    *out = c->buf + c->pos;
    c->pos += n;
    return 1;
}

static void free_schema(HotSchema *s) {
    if (!s->types) return;
    for (uint32_t i = 0; i < s->count; ++i) {
        free(s->types[i].fields);
        if (s->types[i].variants) {
            for (uint32_t v = 0; v < s->types[i].variant_count; ++v) free(s->types[i].variants[v].fields);
            free(s->types[i].variants);
        }
    }
    free(s->types);
    memset(s, 0, sizeof *s);
}

static uint64_t mix(uint64_t hash, uint64_t value) {
    hash = (hash ^ value) * UINT64_C(1099511628211);
    return hash ^ hash >> 29;
}
static uint64_t mix_name(uint64_t hash, const uint8_t *name, uint32_t length) {
    hash = mix(hash, length);
    for (uint32_t i = 0; i < length; ++i) hash = mix(hash, name[i]);
    return hash;
}
/* The prints: first of each type alone, then again and again with those of its parts. */
static int print_types(HotSchema *s) {
    uint64_t *next = (uint64_t *)malloc(s->count * sizeof *next);
    if (!next) return 0;
    for (uint32_t i = 0; i < s->count; ++i) s->types[i].print = s->types[i].kind;
    for (int round = 0; round < KHSM_MAX_DEPTH; ++round) {
        for (uint32_t i = 0; i < s->count; ++i) {
            const HotType *t = &s->types[i];
            uint64_t h = mix(mix(mix(mix(UINT64_C(14695981039346656037), t->kind), t->flags & 1u), t->size), t->count);
            h = mix(h, t->elem == KHSM_NONE ? 0 : s->types[t->elem].print);
            for (uint32_t f = 0; f < t->field_count; ++f) {
                h = mix(mix_name(h, t->fields[f].name, t->fields[f].name_len), t->fields[f].offset);
                h = mix(h, s->types[t->fields[f].type_idx].print);
            }
            for (uint32_t v = 0; v < t->variant_count; ++v) {
                h = mix_name(h, t->variants[v].name, t->variants[v].name_len);
                for (uint32_t f = 0; f < t->variants[v].field_count; ++f)
                    h = mix(mix(h, t->variants[v].fields[f].offset), s->types[t->variants[v].fields[f].type_idx].print);
                h = mix(h, t->variants[v].field_count);
            }
            next[i] = h;
        }
        for (uint32_t i = 0; i < s->count; ++i) s->types[i].print = next[i];
    }
    free(next);
    return 1;
}
static int same_type(const HotSchema *os, uint32_t oti, const HotSchema *ns, uint32_t nti) {
    return oti < os->count && nti < ns->count && os->types[oti].print == ns->types[nti].print;
}
static uint64_t le64(const uint8_t *p) {
    uint64_t v = 0;
    for (int i = 0; i < 8; ++i) v |= (uint64_t)p[i] << (i * 8);
    return v;
}

static int parse_schema(const uint8_t *buf, uint64_t len, HotSchema *out) {
    memset(out, 0, sizeof *out);
    if (!buf || len < 16) return 0;
    if (memcmp(buf, "KHSM", 4) != 0) return 0;
    HotCursor c = {buf, len, 4};
    uint32_t version = 0;
    if (!rd_u32(&c, &version) || version != 1 || !rd_u32(&c, &out->count) || !rd_u32(&c, &out->root)) return 0;
    if (out->count == 0 || out->count > 65536u || out->root >= out->count) return 0;
    out->types = (HotType *)calloc(out->count, sizeof(HotType));
    if (!out->types) return 0;
    for (uint32_t i = 0; i < out->count; ++i) {
        HotType *t = &out->types[i];
        uint16_t pad = 0;
        if (!rd_u8(&c, &t->kind) || !rd_u8(&c, &t->flags) || !rd_u16(&c, &pad) ||
            !rd_u32(&c, &t->size) || !rd_u32(&c, &t->align) || !rd_u32(&c, &t->count) ||
            !rd_u32(&c, &t->elem) || !rd_u32(&c, &t->field_count)) { free_schema(out); return 0; }
        if (t->elem != KHSM_NONE && t->elem >= out->count) { free_schema(out); return 0; }
        if (t->field_count > 65536u) { free_schema(out); return 0; }
        if (t->field_count > 0) {
            t->fields = (HotField *)calloc(t->field_count, sizeof(HotField));
            if (!t->fields) { free_schema(out); return 0; }
            for (uint32_t f = 0; f < t->field_count; ++f) {
                HotField *hf = &t->fields[f];
                if (!rd_u32(&c, &hf->name_len) || !rd_slice(&c, hf->name_len, &hf->name) ||
                    !rd_u32(&c, &hf->offset) || !rd_u32(&c, &hf->type_idx) || hf->type_idx >= out->count) {
                    free_schema(out); return 0;
                }
            }
        }
        if (t->kind == KHSM_INT && t->field_count == 1 && t->fields[0].name_len == 16) {
            t->ranged = 1;
            t->low = le64(t->fields[0].name);
            t->last = le64(t->fields[0].name + 8);
        }
        if (!rd_u32(&c, &t->variant_count) || t->variant_count > 65536u) { free_schema(out); return 0; }
        if (t->variant_count > 0) {
            t->variants = (HotVariant *)calloc(t->variant_count, sizeof(HotVariant));
            if (!t->variants) { free_schema(out); return 0; }
            for (uint32_t v = 0; v < t->variant_count; ++v) {
                HotVariant *hv = &t->variants[v];
                if (!rd_u32(&c, &hv->name_len) || !rd_slice(&c, hv->name_len, &hv->name) ||
                    !rd_u32(&c, &hv->field_count) || hv->field_count > 65536u) {
                    free_schema(out); return 0;
                }
                if (hv->field_count > 0) {
                    hv->fields = (HotVField *)calloc(hv->field_count, sizeof(HotVField));
                    if (!hv->fields) { free_schema(out); return 0; }
                    for (uint32_t f = 0; f < hv->field_count; ++f) {
                        if (!rd_u32(&c, &hv->fields[f].offset) || !rd_u32(&c, &hv->fields[f].type_idx) ||
                            hv->fields[f].type_idx >= out->count) {
                            free_schema(out); return 0;
                        }
                    }
                }
            }
        }
    }
    if (!print_types(out)) { free_schema(out); return 0; }
    return 1;
}

/* Whether these 64 bits are a value of the integer type. */
static int in_range(const HotType *t, uint64_t v) {
    if (!t->ranged) return 1;
    if (t->flags & 1u) return (int64_t)t->low <= (int64_t)v && (int64_t)v <= (int64_t)t->last;
    return t->low <= v && v <= t->last;
}

static int schema_zero_safe(const HotSchema *s, uint32_t ti, int depth) {
    if (depth >= KHSM_MAX_DEPTH || ti >= s->count) return 0;
    const HotType *t = &s->types[ti];
    switch (t->kind) {
    case KHSM_UNIT: case KHSM_BOOL: case KHSM_FLOAT: case KHSM_STRING:
        return 1;
    case KHSM_INT:
        /* A `where` condition stands as the count: nobody asked it about zero. */
        return !t->count && in_range(t, 0);
    /* A Box is never null: zero bytes are not a Box (attack round 4, finding 03, 2026-12-22). A value holding one is
       zero-filled only where schema_fillable says the migration fills every Box. */
    case KHSM_LIST: /* no elements */
        return 1;
    case KHSM_ARRAY:
        return t->elem != KHSM_NONE && schema_zero_safe(s, t->elem, depth + 1);
    case KHSM_STRUCT:
        /* Nobody asked its @invariant. */
        if (t->count) return 0;
        for (uint32_t i = 0; i < t->field_count; ++i)
            if (!schema_zero_safe(s, t->fields[i].type_idx, depth + 1)) return 0;
        return 1;
    case KHSM_ENUM:
        for (uint32_t v = 0; v < t->variant_count; ++v)
            for (uint32_t f = 0; f < t->variants[v].field_count; ++f)
                if (!schema_zero_safe(s, t->variants[v].fields[f].type_idx, depth + 1)) return 0;
        return 1;
    default:
        return 0;
    }
}

/* Whether a value of new type nti, zero-filled, is a valid value once migrate_value has copied the old value of type
   oti into it: zero bytes are already valid, or every Box in it is filled from the old value. The new elements of a
   growing List<Box<T>> are; a Box field the new version added is not, since nothing old fills it (attack round 4,
   finding 03, 2026-12-22: it stayed null). */
static int schema_fillable(const HotSchema *os, uint32_t oti, const HotSchema *ns, uint32_t nti, int depth) {
    /* Of the same type every part is copied. */
    if (schema_zero_safe(ns, nti, depth) || same_type(os, oti, ns, nti)) return 1;
    if (depth >= KHSM_MAX_DEPTH || oti >= os->count || nti >= ns->count) return 0;
    const HotType *ot = &os->types[oti], *nt = &ns->types[nti];
    if (ot->kind != nt->kind) return 0;
    if (nt->kind == KHSM_BOX)
        return ot->elem != KHSM_NONE && nt->elem != KHSM_NONE && schema_fillable(os, ot->elem, ns, nt->elem, depth + 1);
    /* migrate_value leaves an integer in its bounds, but knows nothing of a `where` condition. */
    if (nt->kind == KHSM_INT) return !nt->count;
    if (nt->kind == KHSM_ARRAY)
        return ot->elem != KHSM_NONE && nt->elem != KHSM_NONE && ot->count >= nt->count && schema_fillable(os, ot->elem, ns, nt->elem, depth + 1);
    if (nt->kind != KHSM_STRUCT || nt->count) return 0;
    for (uint32_t nf = 0; nf < nt->field_count; ++nf) {
        const HotField *dst = &nt->fields[nf];
        if (schema_zero_safe(ns, dst->type_idx, depth + 1)) continue;
        int filled = 0;
        for (uint32_t of = 0; of < ot->field_count; ++of) {
            const HotField *src = &ot->fields[of];
            if (src->name_len == dst->name_len &&
                (src->name_len == 0 || memcmp(src->name, dst->name, src->name_len) == 0)) {
                filled = schema_fillable(os, src->type_idx, ns, dst->type_idx, depth + 1);
                break;
            }
        }
        if (!filled) return 0;
    }
    return 1;
}

/* The game's blocks are counted (kon_hot_live_blocks), also those the migration takes and frees for it. */
static void *counted_alloc(uint64_t bytes);
static void *counted_resize(void *block, uint64_t bytes);
static void counted_release(void *block);

/* Releases heap allocations owned by a zero-safe value before overwriting/shrinking it. */
static void drop_by_schema(const HotSchema *s, uint32_t ti, uint8_t *p, int depth) {
    if (depth >= KHSM_MAX_DEPTH || ti >= s->count) return;
    const HotType *t = &s->types[ti];
    switch (t->kind) {
    case KHSM_STRING: {
        KonBuf b;
        memcpy(&b, p, sizeof b);
        if (b.data) counted_release(b.data);
        memset(p, 0, sizeof b);
        break;
    }
    case KHSM_LIST: {
        KonBuf b;
        memcpy(&b, p, sizeof b);
        if (b.data && t->elem != KHSM_NONE) {
            uint32_t esz = s->types[t->elem].size;
            for (uint64_t i = 0; i < b.len; ++i) drop_by_schema(s, t->elem, b.data + i * esz, depth + 1);
            counted_release(b.data);
        }
        memset(p, 0, sizeof b);
        break;
    }
    case KHSM_BOX: {
        uint8_t *inner = NULL;
        memcpy(&inner, p, sizeof inner);
        if (inner && t->elem != KHSM_NONE) {
            drop_by_schema(s, t->elem, inner, depth + 1);
            counted_release(inner);
        }
        memset(p, 0, sizeof inner);
        break;
    }
    case KHSM_ARRAY: {
        if (t->elem != KHSM_NONE) {
            uint32_t esz = s->types[t->elem].size;
            for (uint32_t i = 0; i < t->count; ++i) drop_by_schema(s, t->elem, p + (uint64_t)i * esz, depth + 1);
        }
        break;
    }
    case KHSM_STRUCT: {
        for (uint32_t i = 0; i < t->field_count; ++i)
            drop_by_schema(s, t->fields[i].type_idx, p + t->fields[i].offset, depth + 1);
        break;
    }
    case KHSM_ENUM: {
        int64_t tag = 0;
        memcpy(&tag, p, sizeof tag);
        if (tag >= 0 && (uint64_t)tag < t->variant_count) {
            const HotVariant *v = &t->variants[tag];
            for (uint32_t f = 0; f < v->field_count; ++f)
                drop_by_schema(s, v->fields[f].type_idx, p + v->fields[f].offset, depth + 1);
        }
        break;
    }
    default:
        break;
    }
}

/* What a migration could not bring over, for the one who changed the code: the place in the state, and why. */
enum { NOTE_KIND = 1, NOTE_FIT, NOTE_PROMISE, NOTE_ELEMENTS, NOTE_VARIANT, NOTE_GONE, NOTE_NEW };
enum { NOTES = 32, NOTE_TEXT = 120 };
static struct { int32_t why; uint32_t length; char text[NOTE_TEXT]; } notes[NOTES];
static uint32_t note_count;
static struct { const uint8_t *name; uint32_t length; } trail[KHSM_MAX_DEPTH + 1];
static uint32_t trail_length;
static void enter(const uint8_t *name, uint32_t length) {
    if (trail_length <= KHSM_MAX_DEPTH) {
        trail[trail_length].name = name;
        trail[trail_length].length = length;
    }
    ++trail_length;
}
static void leave(void) { --trail_length; }
static void note(int32_t why) {
    char text[NOTE_TEXT];
    uint32_t length = 0;
    for (uint32_t i = 0; i < trail_length && i <= KHSM_MAX_DEPTH; ++i) {
        /* An element has no name: `items[]`. */
        const char *before = i && trail[i].name ? "." : "";
        const uint8_t *name = trail[i].name ? trail[i].name : (const uint8_t *)"[]";
        uint32_t n = trail[i].name ? trail[i].length : 2;
        for (; *before && length < NOTE_TEXT; ++before) text[length++] = *before;
        for (uint32_t k = 0; k < n && length < NOTE_TEXT; ++k) text[length++] = (char)name[k];
    }
    for (uint32_t i = 0; i < note_count; ++i)
        if (notes[i].why == why && notes[i].length == length && !memcmp(notes[i].text, text, length)) return;
    if (note_count == NOTES) return;
    notes[note_count].why = why;
    notes[note_count].length = length;
    memcpy(notes[note_count++].text, text, length);
}
uint32_t kon_hot_notes(void) { return note_count; }
int32_t kon_hot_note_why(uint32_t which) { return which < note_count ? notes[which].why : 0; }
int32_t kon_hot_note_byte(uint32_t which, uint32_t at) {
    return which < note_count && at < notes[which].length ? (int32_t)(uint8_t)notes[which].text[at] : -1;
}

/* The old integer as the new type's, when it is one of its values: never cut, never outside its bounds. */
static int carry_int(const HotType *ot, const HotType *nt, const uint8_t *op, uint8_t *np) {
    int osigned = ot->flags & 1u, nsigned = nt->flags & 1u;
    if (ot->size == nt->size && osigned == nsigned && !nt->ranged) {
        memcpy(np, op, nt->size);
        return 1;
    }
    if (ot->size > 8 || nt->size > 8) return 0;
    uint64_t v = 0;
    memcpy(&v, op, ot->size);
    unsigned shift = 64 - ot->size * 8;
    if (osigned && shift) v = (uint64_t)((int64_t)(v << shift) >> shift);
    int negative = osigned && (int64_t)v < 0;
    unsigned bits = nt->size * 8;
    if (nsigned) {
        int64_t top = (int64_t)(UINT64_MAX >> (65 - bits));
        if (negative ? (int64_t)v < -top - 1 : v > (uint64_t)top) return 0;
    } else if (negative || v > UINT64_MAX >> (64 - bits)) return 0;
    if (!in_range(nt, v)) return 0;
    memcpy(np, &v, nt->size);
    return 1;
}

static void migrate_value(const HotSchema *os, uint32_t oti, const uint8_t *op,
                          const HotSchema *ns, uint32_t nti, uint8_t *np, int depth) {
    if (depth >= KHSM_MAX_DEPTH || oti >= os->count || nti >= ns->count) return;
    const HotType *ot = &os->types[oti], *nt = &ns->types[nti];
    if (ot->kind != nt->kind) { note(NOTE_KIND); return; }
    switch (ot->kind) {
    case KHSM_UNIT:
        break;
    case KHSM_BOOL:
        *np = (*op != 0) ? 1u : 0u;
        break;
    case KHSM_INT:
        /* Only the same condition is known to hold for the old value; else what init made stays. */
        if (nt->count && !same_type(os, oti, ns, nti)) { note(NOTE_PROMISE); break; }
        if (!carry_int(ot, nt, op, np)) {
            note(NOTE_FIT);
            /* What init made stays. A new element of a list holds zero, which may be no value of a range type. */
            uint64_t v = 0;
            if (nt->size <= 8) memcpy(&v, np, nt->size);
            unsigned shift = nt->size < 8 ? 64 - nt->size * 8 : 0;
            if ((nt->flags & 1u) && shift) v = (uint64_t)((int64_t)(v << shift) >> shift);
            if (nt->size <= 8 && !in_range(nt, v)) memcpy(np, &nt->low, nt->size);
        }
        break;
    case KHSM_FLOAT: {
        double d = 0.0;
        if (ot->size == 4) { float f; memcpy(&f, op, 4); d = (double)f; }
        else if (ot->size == 8) { memcpy(&d, op, 8); }
        else break;
        if (nt->size == 4) { float f = (float)d; memcpy(np, &f, 4); }
        else if (nt->size == 8) { memcpy(np, &d, 8); }
        break;
    }
    case KHSM_STRING: {
        KonBuf ob, nb;
        memcpy(&ob, op, sizeof ob);
        memcpy(&nb, np, sizeof nb);
        if (nb.data) counted_release(nb.data);
        KonBuf out = {NULL, 0, 0};
        if (ob.data && ob.len > 0) {
            uint64_t cap = ob.len + 1;
            uint8_t *copy = (uint8_t *)counted_alloc(cap);
            if (copy) {
                memcpy(copy, ob.data, (size_t)ob.len);
                copy[ob.len] = 0;
                out.data = copy;
                out.len = ob.len;
                out.cap = cap;
            }
        }
        memcpy(np, &out, sizeof out);
        break;
    }
    case KHSM_ARRAY: {
        if (ot->elem == KHSM_NONE || nt->elem == KHSM_NONE) break;
        uint32_t common = ot->count < nt->count ? ot->count : nt->count;
        uint32_t oesz = os->types[ot->elem].size, nesz = ns->types[nt->elem].size;
        enter(NULL, 0);
        for (uint32_t i = 0; i < common; ++i)
            migrate_value(os, ot->elem, op + (uint64_t)i * oesz, ns, nt->elem, np + (uint64_t)i * nesz, depth + 1);
        leave();
        break;
    }
    case KHSM_STRUCT: {
        /* One with an @invariant comes over whole or not at all: some old and some new fields may break it together. */
        if (nt->count && !same_type(os, oti, ns, nti)) { note(NOTE_PROMISE); break; }
        for (uint32_t nf = 0; nf < nt->field_count; ++nf) {
            const HotField *dst = &nt->fields[nf];
            int found = 0;
            enter(dst->name, dst->name_len);
            for (uint32_t of = 0; of < ot->field_count && !found; ++of) {
                const HotField *src = &ot->fields[of];
                if (src->name_len == dst->name_len &&
                    (src->name_len == 0 || memcmp(src->name, dst->name, src->name_len) == 0)) {
                    migrate_value(os, src->type_idx, op + src->offset, ns, dst->type_idx, np + dst->offset, depth + 1);
                    found = 1;
                }
            }
            if (!found) note(NOTE_NEW);
            leave();
        }
        for (uint32_t of = 0; of < ot->field_count; ++of) {
            const HotField *src = &ot->fields[of];
            int found = 0;
            for (uint32_t nf = 0; nf < nt->field_count && !found; ++nf)
                found = src->name_len == nt->fields[nf].name_len && !memcmp(src->name, nt->fields[nf].name, src->name_len);
            if (!found) {
                enter(src->name, src->name_len);
                note(NOTE_GONE);
                leave();
            }
        }
        break;
    }
    case KHSM_BOX: {
        if (ot->elem == KHSM_NONE || nt->elem == KHSM_NONE) break;
        const uint8_t *ob = NULL;
        uint8_t *nb = NULL;
        memcpy(&ob, op, sizeof ob);
        memcpy(&nb, np, sizeof nb);
        if (ob && nb) {
            migrate_value(os, ot->elem, ob, ns, nt->elem, nb, depth + 1);
        } else if (ob && !nb && schema_fillable(os, ot->elem, ns, nt->elem, depth + 1)) {
            uint32_t sz = ns->types[nt->elem].size;
            uint8_t *fresh = (uint8_t *)counted_alloc(sz ? sz : 1);
            if (fresh) {
                if (sz) memset(fresh, 0, sz);
                memcpy(np, &fresh, sizeof fresh);
                migrate_value(os, ot->elem, ob, ns, nt->elem, fresh, depth + 1);
            }
        }
        break;
    }
    case KHSM_LIST: {
        if (ot->elem == KHSM_NONE || nt->elem == KHSM_NONE) break;
        KonBuf ob, nb;
        memcpy(&ob, op, sizeof ob);
        memcpy(&nb, np, sizeof nb);
        uint32_t oesz = os->types[ot->elem].size, nesz = ns->types[nt->elem].size;
        uint64_t common = ob.len < nb.len ? ob.len : nb.len;
        /* The elements there are take over their old ones, and the list its old length: unless new ones cannot be made. */
        if (ob.len > nb.len && !schema_fillable(os, ot->elem, ns, nt->elem, depth + 1)) { note(NOTE_ELEMENTS); break; }
        enter(NULL, 0);
        if (ob.data && nb.data) {
            for (uint64_t i = 0; i < common; ++i)
                migrate_value(os, ot->elem, ob.data + i * oesz, ns, nt->elem, nb.data + i * nesz, depth + 1);
        }
        if (ob.len < nb.len) {
            if (nb.data) {
                for (uint64_t i = ob.len; i < nb.len; ++i) drop_by_schema(ns, nt->elem, nb.data + i * nesz, depth + 1);
            }
            nb.len = ob.len;
            memcpy(np, &nb, sizeof nb);
        } else {
            uint64_t need_bytes = ob.len * (uint64_t)nesz;
            if (ob.len > nb.cap) {
                uint8_t *grown = nb.data ? (uint8_t *)counted_resize(nb.data, need_bytes ? need_bytes : 1)
                                         : (uint8_t *)counted_alloc(need_bytes ? need_bytes : 1);
                if (!grown) { leave(); break; }
                nb.data = grown;
                nb.cap = ob.len;
            }
            if (nesz > 0) memset(nb.data + common * nesz, 0, (size_t)((ob.len - common) * nesz));
            if (ob.data) {
                for (uint64_t i = common; i < ob.len; ++i)
                    migrate_value(os, ot->elem, ob.data + i * oesz, ns, nt->elem, nb.data + i * nesz, depth + 1);
            }
            nb.len = ob.len;
            memcpy(np, &nb, sizeof nb);
        }
        leave();
        break;
    }
    case KHSM_ENUM: {
        int64_t otag = 0, ntag = 0;
        memcpy(&otag, op, sizeof otag);
        memcpy(&ntag, np, sizeof ntag);
        if (otag < 0 || (uint64_t)otag >= ot->variant_count) break;
        const HotVariant *ov = &ot->variants[otag];
        uint32_t match = KHSM_NONE;
        for (uint32_t v = 0; v < nt->variant_count; ++v) {
            if (nt->variants[v].name_len == ov->name_len &&
                (ov->name_len == 0 || memcmp(nt->variants[v].name, ov->name, ov->name_len) == 0)) {
                match = v;
                break;
            }
        }
        if (match == KHSM_NONE) { note(NOTE_VARIANT); break; }
        const HotVariant *nv = &nt->variants[match];
        uint32_t fcommon = ov->field_count < nv->field_count ? ov->field_count : nv->field_count;
        if (ntag == (int64_t)match) {
            for (uint32_t f = 0; f < fcommon; ++f)
                migrate_value(os, ov->fields[f].type_idx, op + ov->fields[f].offset,
                              ns, nv->fields[f].type_idx, np + nv->fields[f].offset, depth + 1);
        } else if (schema_zero_safe(ns, nti, depth + 1) || same_type(os, oti, ns, nti)) {
            drop_by_schema(ns, nti, np, depth + 1);
            memset(np, 0, nt->size);
            int64_t new_tag = (int64_t)match;
            memcpy(np, &new_tag, sizeof new_tag);
            for (uint32_t f = 0; f < fcommon; ++f)
                migrate_value(os, ov->fields[f].type_idx, op + ov->fields[f].offset,
                              ns, nv->fields[f].type_idx, np + nv->fields[f].offset, depth + 1);
        }
        break;
    }
    default:
        break;
    }
}

static void unload(Game *old) {
    if (old->library) close_library(old->library);
    if (old->copy) { remove_file(old->copy); free(old->copy); }
    memset(old, 0, sizeof *old);
}

/* Optional: another table a game library is given at every load, as std/play.kon's (play_host.c sets it). */
static const char *share_name;
static void *share_table;
void kon_hot_share(const char *name, void *table) { share_name = name; share_table = table; }

/* Every block the game asks for, counted: allocations since the host started, and blocks still held. */
static uint64_t game_allocations, game_live;
/* In a guarded host (kon_hot_guard) each block is also linked into a ring, so that all of them can be given back when a
   trap leaves the state half changed. The links take 16 bytes before the block and keep its alignment. */
typedef struct Link { struct Link *before, *after; } Link;
static Link ring = {&ring, &ring};
static int guarded, broken;
static void *link_block(Link *link) {
    link->before = &ring;
    link->after = ring.after;
    ring.after->before = link;
    ring.after = link;
    return link + 1;
}
static void unlink_block(Link *link) {
    link->before->after = link->after;
    link->after->before = link->before;
}
static void *counted_alloc(uint64_t bytes) {
    if (guarded && bytes > UINT64_MAX - sizeof(Link)) return NULL;
    void *block = kon_v2_alloc(guarded ? bytes + sizeof(Link) : bytes);
    if (block) { game_allocations++; game_live++; }
    return block && guarded ? link_block(block) : block;
}
static void *counted_resize(void *block, uint64_t bytes) {
    if (!block) return counted_alloc(bytes);
    if (!guarded) {
        void *moved = kon_v2_realloc(block, bytes);
        if (moved) game_allocations++;
        return moved;
    }
    if (bytes > UINT64_MAX - sizeof(Link)) return NULL;
    Link *link = (Link *)block - 1;
    unlink_block(link);
    Link *moved = kon_v2_realloc(link, bytes + sizeof(Link));
    if (moved) game_allocations++;
    void *placed = link_block(moved ? moved : link);
    return moved ? placed : NULL;
}
static void counted_release(void *block) {
    if (block && game_live) game_live--;
    if (block && guarded) {
        block = (Link *)block - 1;
        unlink_block(block);
    }
    kon_v2_free(block);
}
uint64_t kon_hot_allocations(void) { return game_allocations; }
uint64_t kon_hot_live_blocks(void) { return game_live; }

static int read_game(Game *next) {
    uint64_t (*version)(void) = (uint64_t (*)(void))find(next->library, "kon_hot_version");
    if (!version || version() != HOT_VERSION) return 0;
    void (*describe)(uint64_t *) = (void (*)(uint64_t *))find(next->library, "kon_hot_layout");
    void (*attach)(const Memory *) = (void (*)(const Memory *))find(next->library, "kon_hot_attach");
    next->init = (void (*)(void *))find(next->library, "kon_hot_init");
    next->step = (void (*)(void *, double))find(next->library, "kon_hot_step");
    next->render = (void (*)(const void *))find(next->library, "kon_hot_render");
    next->drop = (void (*)(void *))find(next->library, "kon_hot_drop");
    next->on_reload = (void (*)(void *))find(next->library, "kon_hot_on_reload");
    next->save = (void (*)(const void *, KonBuf *))find(next->library, "kon_hot_save");
    next->load_state = (void (*)(void *, const KonBuf *))find(next->library, "kon_hot_load_state");
    next->schema = (const uint8_t *(*)(uint64_t *))find(next->library, "kon_hot_schema");
    if (!describe || !attach || !next->init || !next->step || !next->render || !next->drop) return 0;
    uint64_t facts[6] = {0};
    describe(facts);
    memcpy(next->layout, facts, sizeof next->layout);
    next->size = facts[4];
    next->alignment = facts[5];
    if (!next->alignment || (next->alignment & (next->alignment - 1))) return 0;
    const Memory memory = {counted_alloc, counted_resize, counted_release};
    attach(&memory);
    void (*tweaks)(struct KonTweaks *) = (void (*)(struct KonTweaks *))find(next->library, "kon_tweak_attach");
    if (tweaks) tweaks(kon_tweak_table());
    if (share_name) {
        void (*shared)(void *) = (void (*)(void *))find(next->library, share_name);
        if (shared) shared(share_table);
    }
    return 1;
}

static int same_offer(const Stamp *now) {
    return now->device == seen.device && now->id == seen.id &&
           now->size == seen.size && now->modified == seen.modified;
}

/* Whether the file differs from the last one offered to kon_hot_load. */
int32_t kon_hot_changed(void) {
    Stamp now;
    return stamp(&now) && !same_offer(&now);
}

/* The steps of `@saved` (spec 26.96) in `library`: makes the state at `to` out of the one at `from`, which stays as it
   is, when they know its schema. With `to` NULL only says whether they do. */
static int upgrade(void *library, const uint8_t *schema, uint64_t length, const void *from, void *to) {
    uint64_t (*steps)(const uint8_t *, uint64_t, const void *, void *) =
        (uint64_t (*)(const uint8_t *, uint64_t, const void *, void *))find(library, "kon_hot_upgrade");
    return steps && steps(schema, length, from, to) != 0;
}

/* The library being loaded and the state made for it: kept here so that a trap in its hooks can let go of them. */
static Game loading;
static void *loading_state;
/* allow_migrate: 0 no other layout, 1 any, 2 only through the libraries' own save and load. */
static int32_t load_internal(int allow_migrate, int force_migrate) {
    note_count = trail_length = 0;
    Stamp now;
    if (!stamp(&now)) return HOT_COPY;
    /* Remember the attempted version only. A different file published
       during this load must still be visible to the next poll. */
    seen = now;
    memset(&loading, 0, sizeof loading);
    loading.copy = malloc(path_length + 48u);
    if (!loading.copy) return HOT_MEMORY;
    snprintf(loading.copy, path_length + 48u, "%s.hot-%lu-%u", path, process(), ++copies);
    if (!copy_file(loading.copy) || !stamp(&now) || !same_offer(&now)) { unload(&loading); return HOT_COPY; }
    loading.library = open_library(loading.copy);
    if (!loading.library) { unload(&loading); return HOT_LOAD; }
    if (!read_game(&loading)) { unload(&loading); return HOT_NOT_GAME; }
    if (!stamp(&now) || !same_offer(&now)) { unload(&loading); return HOT_COPY; }
    memcpy(offered, loading.layout, sizeof offered);

    if (broken) { unload(&loading); return HOT_LAYOUT; }
    int layout_differs = state && (loading.size != game.size || loading.alignment != game.alignment ||
                                   memcmp(loading.layout, game.layout, sizeof loading.layout) != 0);
    if (state && (layout_differs || force_migrate)) {
        if (!allow_migrate) {
            unload(&loading);
            return HOT_LAYOUT;
        }
        int use_hooks = (game.save != NULL && loading.load_state != NULL);
        HotSchema old_schema = {0}, new_schema = {0};
        if (!use_hooks) {
            if (allow_migrate == 2 || !game.schema || !loading.schema) { unload(&loading); return HOT_LAYOUT; }
            uint64_t olen = 0, nlen = 0;
            const uint8_t *obuf = game.schema(&olen);
            const uint8_t *nbuf = loading.schema(&nlen);
            if (!parse_schema(obuf, olen, &old_schema) || !parse_schema(nbuf, nlen, &new_schema)) {
                free_schema(&old_schema);
                free_schema(&new_schema);
                unload(&loading);
                return HOT_LAYOUT;
            }
        }
        const void *(*table)(void) = (const void *(*)(void))find(loading.library, "kon_hot_tweaks");
        if (!kon_tweak_bind(table ? table() : NULL)) {
            free_schema(&old_schema);
            free_schema(&new_schema);
            unload(&loading);
            return HOT_NOT_GAME;
        }
        void *new_state = state_memory(loading.size ? loading.size : 1, loading.alignment);
        if (!new_state) {
            free_schema(&old_schema);
            free_schema(&new_schema);
            unload(&loading);
            return HOT_MEMORY;
        }
        loading_state = new_state;
        if (use_hooks) {
            KonBuf saved = {NULL, 0, 0};
            game.save(state, &saved);
            loading.init(new_state);
            loading.load_state(new_state, &saved);
            if (saved.data) counted_release(saved.data);
        } else {
            uint64_t length = 0;
            const uint8_t *schema = game.schema(&length);
            if (!upgrade(loading.library, schema, length, state, new_state)) {
                loading.init(new_state);
                migrate_value(&old_schema, old_schema.root, (const uint8_t *)state,
                              &new_schema, new_schema.root, (uint8_t *)new_state, 0);
            }
            free_schema(&old_schema);
            free_schema(&new_schema);
        }
        /* The new library's hook runs before the old library goes: when it traps, the old one is still there. */
        if (loading.on_reload) loading.on_reload(new_state);
        game.drop(state);
        state_release(state);
        state = new_state;
        loading_state = NULL;
        Game old = game;
        game = loading;
        memset(&loading, 0, sizeof loading);
        unload(&old);
        return HOT_MIGRATED;
    }

    if (!state) {
        state = state_memory(loading.size ? loading.size : 1, loading.alignment);
        if (!state) { unload(&loading); return HOT_MEMORY; }
    }
    /* Only accept live cells after checking the game layout. No address from
       the old library may survive its unload. */
    const void *(*table)(void) = (const void *(*)(void))find(loading.library, "kon_hot_tweaks");
    if (!kon_tweak_bind(table ? table() : NULL)) {
        if (!game.library) { state_release(state); state = NULL; }
        unload(&loading);
        return HOT_NOT_GAME;
    }
    if (!game.library) loading.init(state);
    else if (loading.on_reload) loading.on_reload(state);
    Game old = game;
    game = loading;
    memset(&loading, 0, sizeof loading);
    unload(&old);
    return HOT_OK;
}

int32_t kon_hot_load(void) { return load_internal(0, 0); }
int32_t kon_hot_load_live(void) { return load_internal(1, 0); }
int32_t kon_hot_migrate(void) { return load_internal(1, 1); }

int32_t kon_hot_running(void) { return state != NULL; }
void kon_hot_step(double dt) { if (state && !broken) game.step(state, dt); }
void kon_hot_render(void) { if (state && !broken) game.render(state); }
uint64_t kon_hot_layout_word(int32_t wanted, int32_t index) {
    if (index < 0 || index > 3) return 0;
    return wanted ? offered[index] : game.layout[index];
}

/* FNV-1a of what the game's save writes, or 0 without save; the blocks it takes are not counted. */
uint64_t kon_hot_state_checksum(void) {
    if (!state || broken || !game.save) return 0;
    uint64_t allocations = game_allocations, live = game_live;
    KonBuf saved = {NULL, 0, 0};
    game.save(state, &saved);
    uint64_t hash = 14695981039346656037ull;
    for (uint64_t i = 0; i < saved.len; i++) hash = (hash ^ saved.data[i]) * 1099511628211ull;
    if (saved.data) counted_release(saved.data);
    game_allocations = allocations;
    game_live = live;
    return hash;
}

/* ---- a state from elsewhere (std/hot_image.kon): frozen images are written from, and given back to, the running game */
void *kon_hot_state(void) { return state; }
const uint8_t *kon_hot_schema_bytes(void) {
    uint64_t length = 0;
    return state && game.schema ? game.schema(&length) : NULL;
}
uint64_t kon_hot_schema_length(void) {
    uint64_t length = 0;
    if (state && game.schema) game.schema(&length);
    return length;
}
void *kon_hot_state_block(uint64_t size, uint64_t alignment) { return state_memory(size ? size : 1, alignment); }
void *kon_hot_value_block(uint64_t bytes) { return counted_alloc(bytes); }

/* Puts `next`, a whole state of the layout `schema` describes, in place of the running game's: as it is when the layout
   is the same, else migrated onto a fresh one. The host owns `next` from here on. A layout it cannot read frees nothing
   but `next` itself. */
int32_t kon_hot_adopt(void *next, const uint8_t *schema, uint64_t length) {
    uint64_t own = 0;
    note_count = trail_length = 0;
    const uint8_t *mine = state && game.schema ? game.schema(&own) : NULL;
    if (!mine) { state_release(next); return HOT_LAYOUT; }
    if (own == length && memcmp(mine, schema, (size_t)length) == 0) {
        if (!broken) game.drop(state);
        broken = 0;
        state_release(state);
        state = next;
        if (game.on_reload) game.on_reload(state);
        return HOT_OK;
    }
    HotSchema old_schema = {0}, new_schema = {0};
    if (!parse_schema(schema, length, &old_schema)) { state_release(next); return HOT_LAYOUT; }
    void *fresh = parse_schema(mine, own, &new_schema) ? state_memory(game.size ? game.size : 1, game.alignment) : NULL;
    if (fresh && !upgrade(game.library, schema, length, next, fresh)) {
        game.init(fresh);
        migrate_value(&old_schema, old_schema.root, (const uint8_t *)next, &new_schema, new_schema.root, (uint8_t *)fresh, 0);
    }
    drop_by_schema(&old_schema, old_schema.root, (uint8_t *)next, 0);
    state_release(next);
    free_schema(&old_schema);
    free_schema(&new_schema);
    if (!fresh) return HOT_LAYOUT;
    if (!broken) game.drop(state);
    broken = 0;
    state_release(state);
    state = fresh;
    if (game.on_reload) game.on_reload(state);
    return HOT_MIGRATED;
}

/* ---- going on after a trap ----
   A trap (index out of bounds, a failed assertion) is an illegal instruction the compiler puts after its report. When
   it happens inside the library, in a guarded call, that call ends here and the state counts as broken: nothing runs
   until kon_hot_recover and kon_hot_adopt gave the game a whole one. Any other fault, and any fault elsewhere, ends the
   process as before: after a bad memory access nothing can be trusted. */
int32_t kon_hot_guard(void) {
#ifdef _WIN32
    if (state || game_live) return guarded;
    guarded = 1;
#endif
    return guarded;
}
int32_t kon_hot_broken(void) { return broken; }
#ifdef _WIN32
static CONTEXT call_context;
static volatile LONG call_open, call_trapped;
static DWORD call_thread;
static int within(const Game *g, const void *address) {
    const uint8_t *base = (const uint8_t *)g->library, *at = address;
    if (!base) return 0;
    const IMAGE_NT_HEADERS *image = (const IMAGE_NT_HEADERS *)(base + ((const IMAGE_DOS_HEADER *)base)->e_lfanew);
    return at >= base && at < base + image->OptionalHeader.SizeOfImage;
}
static LONG CALLBACK on_exception(EXCEPTION_POINTERS *fault) {
    if (!call_open || GetCurrentThreadId() != call_thread || fault->ExceptionRecord->ExceptionCode != EXCEPTION_ILLEGAL_INSTRUCTION)
        return EXCEPTION_CONTINUE_SEARCH;
    if (!within(&game, fault->ExceptionRecord->ExceptionAddress) && !within(&loading, fault->ExceptionRecord->ExceptionAddress))
        return EXCEPTION_CONTINUE_SEARCH;
    call_open = 0;
    call_trapped = 1;
    *fault->ContextRecord = call_context;
    return EXCEPTION_CONTINUE_EXECUTION;
}
#endif
enum { HOT_TRAPPED = -6 };
/* `what` 0 is step, 1 render, 2 loading the newer library at the host's path as a patch: another layout of the state
   needs `save` and `load`; 3 the same for any layout,
   4 `init` again. HOT_TRAPPED: it trapped, or the state is broken already; else 0, or what the load gave. */
int32_t kon_hot_guarded_call(int32_t what, double dt) {
    int32_t answer = 0;
    if (!state || broken) return HOT_TRAPPED;
#ifdef _WIN32
    if (guarded) {
        static void *handler;
        if (!handler) handler = AddVectoredExceptionHandler(1, on_exception);
        call_thread = GetCurrentThreadId();
        call_trapped = 0;
        RtlCaptureContext(&call_context);
        /* A trap comes back to this place. */
        if (call_trapped) {
            broken = 1;
            if (what >= 2) {
                unload(&loading);
                if (loading_state) state_release(loading_state);
                loading_state = NULL;
            }
            return HOT_TRAPPED;
        }
        call_open = 1;
    }
#endif
    if (what == 4) {
        /* The state from the start, by the code that runs now. The old one goes when init is through. */
        loading_state = state_memory(game.size ? game.size : 1, game.alignment);
        if (loading_state) {
            game.init(loading_state);
            game.drop(state);
            state_release(state);
            state = loading_state;
            loading_state = NULL;
        } else answer = HOT_MEMORY;
    } else if (what >= 2) answer = load_internal(what == 2 ? 2 : 1, 0);
    else if (what == 1) game.render(state);
    else game.step(state, dt);
#ifdef _WIN32
    call_open = 0;
#endif
    return answer;
}
/* After a trap: gives back every block the game held and starts a fresh copy of the same library, whose own memory may
   be half changed too. The game then waits for a state (kon_hot_adopt). */
int32_t kon_hot_recover(void) {
    if (!broken) return HOT_OK;
    while (ring.after != &ring) counted_release(ring.after + 1);
    memset(state, 0, (size_t)game.size);
    Game again;
    memset(&again, 0, sizeof again);
    again.copy = game.copy;
    close_library(game.library);
    game.library = NULL;
    game.copy = NULL;
    again.library = open_library(again.copy);
    const void *(*table)(void) = NULL;
    int good = again.library && read_game(&again);
    if (good) table = (const void *(*)(void))find(again.library, "kon_hot_tweaks");
    if (!good || !kon_tweak_bind(table ? table() : NULL)) {
        unload(&again);
        state_release(state);
        state = NULL;
        broken = 0;
        kon_tweak_bind(NULL);
        memset(&game, 0, sizeof game);
        return HOT_LOAD;
    }
    game = again;
    return HOT_OK;
}

/* Ends the game. The next kon_hot_load starts again from init. */
void kon_hot_close(void) {
    if (state) {
        if (broken) while (ring.after != &ring) counted_release(ring.after + 1);
        else game.drop(state);
        broken = 0;
        state_release(state);
        state = NULL;
    }
    kon_tweak_bind(NULL);
    unload(&game);
}
