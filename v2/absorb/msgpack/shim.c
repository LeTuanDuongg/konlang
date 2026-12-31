// msgpack-c behind functions that kon anything can call.
#define MSGPACK_ENDIAN_LITTLE_BYTE 1
#define MSGPACK_ENDIAN_BIG_BYTE 0
// As deep as std/msgpack goes.
#define MSGPACK_EMBED_STACK_SIZE 256
#include <stdlib.h>
#include <string.h>
// It asks for the memory of as many values as the data claims to have. More than 64 MB is refused, as a full machine would.
static void *limited(size_t size) { return size > ((size_t)64 << 20) ? NULL : (malloc)(size); }
#define malloc(size) limited(size)
#include "zone.c"
#include "unpack.c"
#undef malloc
#include "msgpack/pack.h"
#include "msgpack/sbuffer.h"
#include "msgpack/timestamp.h"

typedef struct { uint8_t *at, *end; int bad; } Out;
static void put(Out *out, const void *from, size_t size) {
    if ((size_t)(out->end - out->at) < size) { out->bad = 1; return; }
    if (size) memcpy(out->at, from, size);
    out->at += size;
}
static void byte(Out *out, uint8_t value) { put(out, &value, 1); }
static void word(Out *out, uint64_t value) { put(out, &value, 8); }
// All that are not a number as one.
static void real(Out *out, double value) {
    uint64_t bits = 0x7ff8000000000000;
    if (value == value) memcpy(&bits, &value, 8);
    word(out, bits);
}

static void dump(Out *out, const msgpack_object *o) {
    msgpack_timestamp when;
    switch (o->type) {
    case MSGPACK_OBJECT_NIL: byte(out, 1); break;
    case MSGPACK_OBJECT_BOOLEAN: byte(out, 2); byte(out, o->via.boolean); break;
    case MSGPACK_OBJECT_POSITIVE_INTEGER: byte(out, 3); word(out, o->via.u64); break;
    case MSGPACK_OBJECT_NEGATIVE_INTEGER: byte(out, 4); word(out, (uint64_t)o->via.i64); break;
    case MSGPACK_OBJECT_FLOAT32:
    case MSGPACK_OBJECT_FLOAT64: byte(out, 5); real(out, o->via.f64); break;
    case MSGPACK_OBJECT_STR: byte(out, 6); word(out, o->via.str.size); put(out, o->via.str.ptr, o->via.str.size); break;
    case MSGPACK_OBJECT_BIN: byte(out, 7); word(out, o->via.bin.size); put(out, o->via.bin.ptr, o->via.bin.size); break;
    case MSGPACK_OBJECT_ARRAY:
        byte(out, 8);
        word(out, o->via.array.size);
        for (uint32_t i = 0; i < o->via.array.size; i++) dump(out, &o->via.array.ptr[i]);
        break;
    case MSGPACK_OBJECT_MAP:
        byte(out, 9);
        word(out, o->via.map.size);
        for (uint32_t i = 0; i < o->via.map.size; i++) {
            dump(out, &o->via.map.ptr[i].key);
            dump(out, &o->via.map.ptr[i].val);
        }
        break;
    case MSGPACK_OBJECT_EXT:
        byte(out, 10);
        byte(out, (uint8_t)o->via.ext.type);
        word(out, o->via.ext.size);
        put(out, o->via.ext.ptr, o->via.ext.size);
        // The format allows no more parts of a second, and std/msgpack says so.
        if (msgpack_object_to_timestamp(o, &when) && when.tv_nsec <= 999999999) {
            byte(out, 11);
            word(out, (uint64_t)when.tv_sec);
            word(out, when.tv_nsec);
        }
    }
}

int64_t shim_read(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room) {
    msgpack_unpacked got;
    size_t off = 0;
    int64_t size = -1;
    msgpack_unpacked_init(&got);
    if (msgpack_unpack_next(&got, (const char *)data, length, &off) == MSGPACK_UNPACK_SUCCESS && off == length) {
        Out out = { to, to + room, 0 };
        dump(&out, &got.data);
        if (!out.bad) size = out.at - to;
    }
    msgpack_unpacked_destroy(&got);
    return size;
}

uint64_t shim_first(const uint8_t *data, uint64_t length) {
    msgpack_unpacked got;
    size_t off = 0;
    msgpack_unpacked_init(&got);
    if (msgpack_unpack_next(&got, (const char *)data, length, &off) != MSGPACK_UNPACK_SUCCESS) off = 0;
    msgpack_unpacked_destroy(&got);
    return off;
}

static void again(msgpack_packer *pk, const msgpack_object *o) {
    msgpack_timestamp when;
    switch (o->type) {
    case MSGPACK_OBJECT_NIL: msgpack_pack_nil(pk); break;
    case MSGPACK_OBJECT_BOOLEAN: if (o->via.boolean) msgpack_pack_true(pk); else msgpack_pack_false(pk); break;
    case MSGPACK_OBJECT_POSITIVE_INTEGER: msgpack_pack_uint64(pk, o->via.u64); break;
    case MSGPACK_OBJECT_NEGATIVE_INTEGER: msgpack_pack_int64(pk, o->via.i64); break;
    case MSGPACK_OBJECT_FLOAT32:
    case MSGPACK_OBJECT_FLOAT64:
        if (o->via.f64 != o->via.f64) { const uint32_t bits = 0x7fc00000; float none; memcpy(&none, &bits, 4); msgpack_pack_float(pk, none); }
        else if ((double)(float)o->via.f64 == o->via.f64) msgpack_pack_float(pk, (float)o->via.f64);
        else msgpack_pack_double(pk, o->via.f64);
        break;
    case MSGPACK_OBJECT_STR: msgpack_pack_str(pk, o->via.str.size); msgpack_pack_str_body(pk, o->via.str.ptr, o->via.str.size); break;
    case MSGPACK_OBJECT_BIN: msgpack_pack_bin(pk, o->via.bin.size); msgpack_pack_bin_body(pk, o->via.bin.ptr, o->via.bin.size); break;
    case MSGPACK_OBJECT_ARRAY:
        msgpack_pack_array(pk, o->via.array.size);
        for (uint32_t i = 0; i < o->via.array.size; i++) again(pk, &o->via.array.ptr[i]);
        break;
    case MSGPACK_OBJECT_MAP:
        msgpack_pack_map(pk, o->via.map.size);
        for (uint32_t i = 0; i < o->via.map.size; i++) {
            again(pk, &o->via.map.ptr[i].key);
            again(pk, &o->via.map.ptr[i].val);
        }
        break;
    case MSGPACK_OBJECT_EXT:
        if (msgpack_object_to_timestamp(o, &when) && when.tv_nsec <= 999999999) msgpack_pack_timestamp(pk, &when);
        else { msgpack_pack_ext(pk, o->via.ext.size, o->via.ext.type); msgpack_pack_ext_body(pk, o->via.ext.ptr, o->via.ext.size); }
    }
}

static int64_t given(msgpack_sbuffer *made, uint8_t *to, uint64_t room) {
    int64_t size = made->size <= room ? (int64_t)made->size : -1;
    if (size > 0) memcpy(to, made->data, made->size);
    msgpack_sbuffer_destroy(made);
    return size;
}
#define MADE msgpack_sbuffer made; msgpack_packer pk; msgpack_sbuffer_init(&made); msgpack_packer_init(&pk, &made, msgpack_sbuffer_write)

// Text that is not UTF-8 cannot be written by std/msgpack; its port gives no answer then, and so does this.
static int utf8(const uint8_t *s, size_t n) {
    for (size_t i = 0; i < n;) {
        uint8_t a = s[i];
        size_t size = a < 0x80 ? 1 : a >= 0xc2 && a < 0xe0 ? 2 : a >= 0xe0 && a < 0xf0 ? 3 : a >= 0xf0 && a < 0xf5 ? 4 : 0;
        if (!size || n - i < size) return 0;
        for (size_t k = 1; k < size; k++) if ((s[i + k] & 0xc0) != 0x80) return 0;
        if ((a == 0xe0 && s[i + 1] < 0xa0) || (a == 0xed && s[i + 1] > 0x9f) || (a == 0xf0 && s[i + 1] < 0x90) || (a == 0xf4 && s[i + 1] > 0x8f)) return 0;
        i += size;
    }
    return 1;
}
static int texts(const msgpack_object *o) {
    if (o->type == MSGPACK_OBJECT_STR) return utf8((const uint8_t *)o->via.str.ptr, o->via.str.size);
    if (o->type == MSGPACK_OBJECT_ARRAY) for (uint32_t i = 0; i < o->via.array.size; i++) if (!texts(&o->via.array.ptr[i])) return 0;
    if (o->type == MSGPACK_OBJECT_MAP) for (uint32_t i = 0; i < o->via.map.size; i++) if (!texts(&o->via.map.ptr[i].key) || !texts(&o->via.map.ptr[i].val)) return 0;
    return 1;
}

int64_t shim_again(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room) {
    msgpack_unpacked got;
    size_t off = 0;
    int64_t size = -1;
    msgpack_unpacked_init(&got);
    if (msgpack_unpack_next(&got, (const char *)data, length, &off) == MSGPACK_UNPACK_SUCCESS && off == length && texts(&got.data)) {
        MADE;
        again(&pk, &got.data);
        size = given(&made, to, room);
    }
    msgpack_unpacked_destroy(&got);
    return size;
}

int64_t shim_whole(int64_t a, uint64_t b, uint32_t less, uint8_t *to, uint64_t room) {
    MADE;
    msgpack_pack_int64(&pk, a >> less);
    msgpack_pack_uint64(&pk, b >> less);
    return given(&made, to, room);
}

int64_t shim_number(double a, float b, uint8_t *to, uint64_t room) {
    // One for all that is not a number, by the bits: a compiler may change those of the value itself.
    uint64_t twice; uint32_t single;
    memcpy(&twice, &a, 8);
    memcpy(&single, &b, 4);
    if (twice << 1 > 0xffe0000000000000) twice = 0x7ff8000000000000;
    if (single << 1 > 0xff000000) single = 0x7fc00000;
    memcpy(&a, &twice, 8);
    memcpy(&b, &single, 4);
    MADE;
    msgpack_pack_double(&pk, a);
    msgpack_pack_float(&pk, b);
    return given(&made, to, room);
}

int64_t shim_time(int64_t seconds, uint32_t nanos, uint32_t less, uint8_t *to, uint64_t room) {
    if (nanos > 999999999) return -1;
    msgpack_timestamp when = { seconds >> less, less & 1 ? 0 : nanos };
    MADE;
    msgpack_pack_timestamp(&pk, &when);
    return given(&made, to, room);
}

static int64_t sized(uint32_t count, uint8_t kind, uint8_t *to, uint64_t room) {
    MADE;
    char *body = calloc(count + 1, 1);
    if (kind == 0) { msgpack_pack_str(&pk, count); msgpack_pack_str_body(&pk, body, count); }
    if (kind == 1) { msgpack_pack_bin(&pk, count); msgpack_pack_bin_body(&pk, body, count); }
    if (kind == 2) { msgpack_pack_ext(&pk, count, -3); msgpack_pack_ext_body(&pk, body, count); }
    if (kind == 3) { msgpack_pack_array(&pk, count); for (uint32_t i = 0; i < count; i++) msgpack_pack_nil(&pk); }
    if (kind == 4) { msgpack_pack_map(&pk, count); for (uint32_t i = 0; i < count * 2; i++) msgpack_pack_true(&pk); }
    free(body);
    return given(&made, to, room);
}
int64_t shim_small(uint32_t count, uint8_t kind, uint8_t *to, uint64_t room) { return sized(count, kind, to, room); }
int64_t shim_large(uint32_t count, uint8_t kind, uint8_t *to, uint64_t room) { return sized(count, kind, to, room); }
