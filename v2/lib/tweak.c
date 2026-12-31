/* Live-tunable values. A game library shares its host's table, so values survive reloads.
   shortcut: 512 values, names up to 95 bytes, one thread. */
#include <math.h>
#include <stdint.h>
#include <string.h>

#ifdef _WIN32
#define KON_TWEAK_EXPORT __declspec(dllexport)
#else
#define KON_TWEAK_EXPORT __attribute__((visibility("default")))
#endif

enum { TWEAK_NUMBER = 1, TWEAK_INTEGER = 2, TWEAK_FLAG = 3, TWEAK_UNSIGNED = 4 };
enum { TWEAK_MAX = 512, TWEAK_NAME = 96 };
typedef struct { int32_t kind, changed; double low, high, first, value; int64_t ilow, ihigh, ifirst, ivalue; uint64_t ulow, uhigh, ufirst, uvalue, type, *cell; uint64_t hash; char name[TWEAK_NAME]; } Tweak;
typedef struct KonTweaks { uint64_t size; int32_t count; Tweak items[TWEAK_MAX]; } KonTweaks;

static KonTweaks own = {sizeof(KonTweaks), 0, {{0}}};
static KonTweaks *tweaks = &own;
static char pending[TWEAK_NAME];
static uint32_t pending_length;

KonTweaks *kon_tweak_table(void) { return &own; }
/* Called by the host before a library runs. A table of another shape is ignored and defaults apply. */
KON_TWEAK_EXPORT void kon_tweak_attach(KonTweaks *host) { if (host && host->size == sizeof(KonTweaks)) tweaks = host; }

void kon_tweak_name_reset(void) { pending_length = 0; memset(pending, 0, sizeof pending); }
void kon_tweak_name_byte(uint8_t value) { if (pending_length < TWEAK_NAME) { if (pending_length < TWEAK_NAME - 1) pending[pending_length] = (char)value; ++pending_length; } }

int32_t kon_tweak_find(uint64_t hash) {
    for (int32_t i = 0; i < tweaks->count; ++i) if (tweaks->items[i].hash == hash) return i;
    return -1;
}
/* The slot for the pending name, or -1 for an unusable name or a full table. */
int32_t kon_tweak_add(uint64_t hash) {
    if (!pending_length || pending_length >= TWEAK_NAME || tweaks->count == TWEAK_MAX) return -1;
    Tweak *slot = &tweaks->items[tweaks->count];
    memset(slot, 0, sizeof *slot);
    slot->hash = hash;
    memcpy(slot->name, pending, sizeof slot->name);
    return tweaks->count++;
}
static Tweak *item(int32_t at) { return at >= 0 && at < tweaks->count ? &tweaks->items[at] : NULL; }

/* The hot image owns each 8-byte cell. Access only on the game thread.
   Wire types follow source_ir_v2.primitive, not the coarser host API kinds. */
typedef struct {
    const char *name;
    uint64_t type, low, high, initial;
    uint64_t *cell;
} HotTweak;

static double as_number(uint64_t type, uint64_t bits) {
    if (type == 11) {
        uint32_t word = (uint32_t)bits;
        float f;
        memcpy(&f, &word, sizeof f);
        return f;
    }
    double d;
    memcpy(&d, &bits, sizeof d);
    return d;
}

static int64_t as_signed(uint64_t type, uint64_t bits) {
    if (type == 3) return (int8_t)bits;
    if (type == 4) return (int16_t)bits;
    if (type == 5) return (int32_t)bits;
    return (int64_t)bits;
}

static void publish_tweak(Tweak *t) {
    if (!t->cell) return;
    if (t->type == 11) {
        float f = (float)t->value;
        uint32_t word;
        memcpy(&word, &f, sizeof word);
        *t->cell = word;
        t->value = f;
    } else if (t->type == 12) memcpy(t->cell, &t->value, sizeof t->value);
    else *t->cell = t->kind == TWEAK_UNSIGNED ? t->uvalue : (uint64_t)t->ivalue;
}

/* Stage first. On failure no slot in the running game has been changed.
   Keep hand-registered slots and discard every pointer into the old DLL. */
int kon_tweak_bind(const void *table) {
    static KonTweaks staged;
    staged.size = sizeof staged;
    staged.count = 0;
    for (int i = 0; i < own.count; ++i)
        if (!own.items[i].cell) staged.items[staged.count++] = own.items[i];
    for (const HotTweak *p = table; p && p->name; ++p) {
        if (staged.count == TWEAK_MAX || !p->cell || p->type < 2 || p->type > 12) return 0;
        Tweak t = {0};
        t.type = p->type;
        t.cell = p->cell;
        t.hash = UINT64_C(14695981039346656037);
        size_t n = 0;
        while (p->name[n]) {
            if (n >= TWEAK_NAME - 1) return 0;
            t.hash = (t.hash ^ (uint8_t)p->name[n]) * UINT64_C(1099511628211);
            t.name[n] = p->name[n];
            ++n;
        }
        if (!n) return 0;
        for (int i = 0; i < staged.count; ++i)
            if (staged.items[i].hash == t.hash) return 0;
        Tweak *old = item(kon_tweak_find(t.hash));
        int keep = old && old->changed && old->type == p->type && !strcmp(old->name, t.name);
        if (p->type >= 11) {
            t.kind = TWEAK_NUMBER;
            t.low = as_number(t.type, p->low);
            t.high = as_number(t.type, p->high);
            t.first = as_number(t.type, p->initial);
            if (!(t.low <= t.first && t.first <= t.high && isfinite(t.low) && isfinite(t.high))) return 0;
            t.changed = keep && old->value >= t.low && old->value <= t.high;
            t.value = t.changed ? old->value : t.first;
        } else if (p->type >= 7) {
            t.kind = TWEAK_UNSIGNED;
            t.ulow = p->low;
            t.uhigh = p->high;
            t.ufirst = p->initial;
            if (t.ulow > t.ufirst || t.ufirst > t.uhigh) return 0;
            t.changed = keep && old->uvalue >= t.ulow && old->uvalue <= t.uhigh;
            t.uvalue = t.changed ? old->uvalue : t.ufirst;
        } else {
            t.kind = p->type == 2 ? TWEAK_FLAG : TWEAK_INTEGER;
            t.ilow = as_signed(t.type, p->low);
            t.ihigh = as_signed(t.type, p->high);
            t.ifirst = as_signed(t.type, p->initial);
            if (t.ilow > t.ifirst || t.ifirst > t.ihigh) return 0;
            t.changed = keep && old->ivalue >= t.ilow && old->ivalue <= t.ihigh;
            t.ivalue = t.changed ? old->ivalue : t.ifirst;
        }
        staged.items[staged.count++] = t;
    }
    own = staged;
    for (int i = 0; i < own.count; ++i) publish_tweak(&own.items[i]);
    return 1;
}

/* A value set live stays, unless new code gives the name another type or bounds that exclude it. */
double kon_tweak_number(int32_t at, double first, double low, double high) {
    Tweak *t = item(at);
    if (t && t->cell) return t->kind == TWEAK_NUMBER ? t->value : first;
    if (!t || !(low <= first && first <= high) || !isfinite(low) || !isfinite(high)) return first;
    if (t->kind != TWEAK_NUMBER || !t->changed || t->value < low || t->value > high) { t->changed = 0; t->value = first; }
    t->kind = TWEAK_NUMBER; t->first = first; t->low = low; t->high = high;
    return t->value;
}
int64_t kon_tweak_integer(int32_t at, int64_t first, int64_t low, int64_t high) {
    Tweak *t = item(at);
    if (t && t->cell) return t->kind == TWEAK_INTEGER ? t->ivalue : first;
    if (!t || first < low || first > high) return first;
    if (t->kind != TWEAK_INTEGER || !t->changed || t->ivalue < low || t->ivalue > high) { t->changed = 0; t->ivalue = first; }
    t->kind = TWEAK_INTEGER; t->ifirst = first; t->ilow = low; t->ihigh = high;
    return t->ivalue;
}
int32_t kon_tweak_flag(int32_t at, int32_t first) {
    Tweak *t = item(at);
    if (t && t->cell) return t->kind == TWEAK_FLAG ? (int32_t)t->ivalue : first;
    if (!t) return first;
    if (t->kind != TWEAK_FLAG || !t->changed) { t->changed = 0; t->ivalue = first != 0; }
    t->kind = TWEAK_FLAG; t->ifirst = first != 0; t->ilow = 0; t->ihigh = 1;
    return (int32_t)t->ivalue;
}

/* 0 stored, 1 unknown name, 2 wrong type, 3 out of range. A refused write changes nothing. */
int32_t kon_tweak_set_number(int32_t at, double value) {
    Tweak *t = item(at);
    if (!t || !t->kind) return 1;
    if (t->kind != TWEAK_NUMBER) return 2;
    if (!(value >= t->low && value <= t->high)) return 3;
    t->value = value; t->changed = 1;
    publish_tweak(t);
    return 0;
}
int32_t kon_tweak_set_whole(int32_t at, int64_t value, int32_t kind) {
    Tweak *t = item(at);
    if (!t || !t->kind) return 1;
    if (t->kind != kind) return 2;
    if (value < t->ilow || value > t->ihigh) return 3;
    t->ivalue = value; t->changed = 1;
    publish_tweak(t);
    return 0;
}
int32_t kon_tweak_set_unsigned(int32_t at, uint64_t value) {
    Tweak *t = item(at);
    if (!t || !t->kind) return 1;
    if (t->kind != TWEAK_UNSIGNED) return 2;
    if (value < t->ulow || value > t->uhigh) return 3;
    t->uvalue = value;
    t->changed = 1;
    publish_tweak(t);
    return 0;
}
uint64_t kon_tweak_read_unsigned(int32_t at, int32_t which) {
    Tweak *t = item(at);
    return !t ? 0 : which == 0 ? t->ulow : which == 1 ? t->uhigh : which == 2 ? t->ufirst : t->uvalue;
}
void kon_tweak_reset(int32_t at) {
    Tweak *t = item(at);
    if (t) { t->changed = 0; t->value = t->first; t->ivalue = t->ifirst; t->uvalue = t->ufirst; publish_tweak(t); }
}

int32_t kon_tweak_count(void) { return tweaks->count; }
int32_t kon_tweak_kind(int32_t at) { Tweak *t = item(at); return t ? t->kind : 0; }
int32_t kon_tweak_name_at(int32_t at, int32_t byte) { Tweak *t = item(at); return t && byte >= 0 && byte < TWEAK_NAME ? (uint8_t)t->name[byte] : 0; }
/* 0 low, 1 high, 2 default, 3 current. */
double kon_tweak_read_number(int32_t at, int32_t which) { Tweak *t = item(at); return !t ? 0 : which == 0 ? t->low : which == 1 ? t->high : which == 2 ? t->first : t->value; }
int64_t kon_tweak_read_whole(int32_t at, int32_t which) { Tweak *t = item(at); return !t ? 0 : which == 0 ? t->ilow : which == 1 ? t->ihigh : which == 2 ? t->ifirst : t->ivalue; }
