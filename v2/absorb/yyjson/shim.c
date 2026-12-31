// yyjson behind functions that kon anything can call.
#include "yyjson.h"
#include <math.h>
#include <stdlib.h>
#include <string.h>

typedef struct { uint8_t *at, *end; int bad; } Out;
static void put(Out *out, const void *from, size_t size) {
    if ((size_t)(out->end - out->at) < size) { out->bad = 1; return; }
    if (size) memcpy(out->at, from, size);
    out->at += size;
}
static void byte(Out *out, uint8_t value) { put(out, &value, 1); }
static void word(Out *out, uint64_t value) { put(out, &value, 8); }

// A number as std/json answers for it: from 2^53 on, one that had a point or an exponent is not known to be whole.
static int whole(yyjson_val *v, int64_t *as_int, uint64_t *as_uint) {
    if (yyjson_is_uint(v)) {
        *as_uint = yyjson_get_uint(v);
        *as_int = (int64_t)*as_uint;
        return *as_uint > INT64_MAX ? 2 : 3;
    }
    // A zero of either sign is whole.
    if (yyjson_is_sint(v)) { *as_int = yyjson_get_sint(v); *as_uint = 0; return *as_int ? 1 : 3; }
    double real = yyjson_get_real(v);
    if (!(fabs(real) < 9007199254740992.0) || real != trunc(real)) return 0;
    *as_int = (int64_t)real;
    *as_uint = (uint64_t)*as_int;
    return real < 0 ? 1 : 3;
}

// Each value: its kind, then what it holds. std/json refuses more than 256 levels.
static void dump(Out *out, yyjson_val *v, int depth) {
    if (depth > 256) out->bad = 1;
    if (out->bad) return;
    if (yyjson_is_null(v)) byte(out, 1);
    else if (yyjson_is_bool(v)) byte(out, yyjson_get_bool(v) ? 3 : 2);
    else if (yyjson_is_num(v)) {
        // yyjson keeps "-0" as a whole number, which has no such zero. std/json gives the one that was written, as JavaScript does.
        double real = yyjson_is_sint(v) && yyjson_get_sint(v) == 0 ? -0.0 : yyjson_get_num(v);
        int64_t as_int = 0; uint64_t as_uint = 0;
        int how = whole(v, &as_int, &as_uint);
        byte(out, 4);
        put(out, &real, 8);
        byte(out, (uint8_t)how);
        if (how & 1) put(out, &as_int, 8);
        if (how & 2) word(out, as_uint);
    } else if (yyjson_is_str(v)) {
        byte(out, 5);
        word(out, yyjson_get_len(v));
        put(out, yyjson_get_str(v), yyjson_get_len(v));
    } else if (yyjson_is_arr(v)) {
        size_t i, n; yyjson_val *item;
        byte(out, 6);
        word(out, yyjson_arr_size(v));
        yyjson_arr_foreach(v, i, n, item) dump(out, item, depth + 1);
    } else {
        size_t i, n; yyjson_val *key, *item;
        byte(out, 7);
        word(out, yyjson_obj_size(v));
        yyjson_obj_foreach(v, i, n, key, item) {
            word(out, yyjson_get_len(key));
            put(out, yyjson_get_str(key), yyjson_get_len(key));
            dump(out, item, depth + 1);
        }
    }
}

int64_t shim_read(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room) {
    yyjson_doc *doc = yyjson_read((const char *)data, length, 0);
    if (!doc) return -1;
    Out out = { to, to + room, 0 };
    dump(&out, yyjson_doc_get_root(doc), 0);
    yyjson_doc_free(doc);
    return out.bad ? -1 : out.at - to;
}

// The value made anew, with a text for each number that is not whole: how those are spelled is no question of right.
static yyjson_mut_val *again(yyjson_mut_doc *doc, yyjson_val *v, int depth, int *bad) {
    if (depth > 256) *bad = 1;
    if (*bad) return NULL;
    if (yyjson_is_num(v)) {
        int64_t as_int; uint64_t as_uint;
        int how = whole(v, &as_int, &as_uint);
        return how & 1 ? yyjson_mut_sint(doc, as_int) : how ? yyjson_mut_uint(doc, as_uint) : yyjson_mut_str(doc, "real");
    }
    if (yyjson_is_arr(v)) {
        size_t i, n; yyjson_val *item; yyjson_mut_val *made = yyjson_mut_arr(doc);
        yyjson_arr_foreach(v, i, n, item) yyjson_mut_arr_append(made, again(doc, item, depth + 1, bad));
        return made;
    }
    if (yyjson_is_obj(v)) {
        size_t i, n; yyjson_val *key, *item; yyjson_mut_val *made = yyjson_mut_obj(doc);
        // Of a key that comes twice, std/json keeps the last where the last stands.
        yyjson_obj_foreach(v, i, n, key, item) {
            yyjson_mut_obj_remove_strn(made, yyjson_get_str(key), yyjson_get_len(key));
            yyjson_mut_obj_add(made, yyjson_mut_strn(doc, yyjson_get_str(key), yyjson_get_len(key)), again(doc, item, depth + 1, bad));
        }
        return made;
    }
    return yyjson_val_mut_copy(doc, v);
}

int64_t shim_write(const uint8_t *data, uint64_t length, uint8_t pretty, uint8_t *to, uint64_t room) {
    yyjson_doc *doc = yyjson_read((const char *)data, length, 0);
    if (!doc) return -1;
    int bad = 0;
    yyjson_mut_doc *made = yyjson_mut_doc_new(NULL);
    yyjson_mut_doc_set_root(made, again(made, yyjson_doc_get_root(doc), 0, &bad));
    size_t size = 0;
    char *text = bad ? NULL : yyjson_mut_write(made, YYJSON_WRITE_LOWERCASE_HEX | (pretty ? YYJSON_WRITE_PRETTY_TWO_SPACES : 0), &size);
    if (text && size <= room) memcpy(to, text, size); else bad = 1;
    free(text);
    yyjson_mut_doc_free(made);
    yyjson_doc_free(doc);
    return bad ? -1 : (int64_t)size;
}

static int twice(yyjson_val *v) {
    size_t i, n; yyjson_val *key, *item;
    if (yyjson_is_arr(v)) { yyjson_arr_foreach(v, i, n, item) if (twice(item)) return 1; }
    if (yyjson_is_obj(v)) yyjson_obj_foreach(v, i, n, key, item) {
        size_t j, m; yyjson_val *other, *unused;
        if (twice(item)) return 1;
        yyjson_obj_foreach(v, j, m, other, unused) if (j < i && yyjson_equals(key, other)) return 1;
    }
    return 0;
}

// A pointer up to the first line feed, then the JSON. With a key twice yyjson takes the first and std/json the last.
int64_t shim_pointed(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room) {
    const uint8_t *cut = length ? memchr(data, 10, length) : NULL;
    if (!cut) return -1;
    size_t before = cut - data;
    yyjson_doc *doc = yyjson_read((const char *)cut + 1, length - before - 1, 0);
    if (!doc) return -1;
    Out out = { to, to + room, 0 }, deep = out;
    dump(&deep, yyjson_doc_get_root(doc), 0);
    yyjson_val *found = deep.bad || twice(yyjson_doc_get_root(doc)) ? NULL : yyjson_doc_ptr_getn(doc, (const char *)data, before);
    if (found) dump(&out, found, 0); else out.bad = 1;
    yyjson_doc_free(doc);
    return out.bad ? -1 : out.at - to;
}

// The sign, the power of the last digit and the digits, without zeros at either end.
static int64_t spelled(double value, uint8_t *to, uint64_t room) {
    yyjson_mut_doc *doc = yyjson_mut_doc_new(NULL);
    yyjson_mut_doc_set_root(doc, yyjson_mut_real(doc, value));
    size_t size;
    char *text = yyjson_mut_write(doc, YYJSON_WRITE_INF_AND_NAN_AS_NULL, &size), *at = text, digits[400];
    Out out = { to, to + room, 0 };
    int64_t power = 0; size_t count = 0;
    int after = 0;
    if (*at == '-') { byte(&out, 45); at++; }
    if (*at == 'n') byte(&out, 'n');
    for (; *at && *at != 'n'; at++) {
        if (*at == '.') after = 1;
        else if (*at == 'e' || *at == 'E') { power += strtoll(at + 1, NULL, 10); break; }
        else { if (count || *at != '0') digits[count++] = *at; power -= after; }
    }
    while (count && digits[count - 1] == '0') { count--; power++; }
    if (!count) power = 0;
    word(&out, (uint64_t)power);
    put(&out, digits, count);
    free(text);
    yyjson_mut_doc_free(doc);
    return out.bad ? -1 : out.at - to;
}
int64_t shim_digits(uint64_t bits, uint8_t *to, uint64_t room) {
    double value;
    memcpy(&value, &bits, 8);
    return spelled(value, to, room);
}
int64_t shim_near(int64_t whole, int32_t power, uint8_t *to, uint64_t room) {
    double value = (double)(whole >> 12);
    for (; power > 0; power--) value *= 10.0;
    for (; power < 0; power++) value /= 10.0;
    return spelled(value, to, room);
}
