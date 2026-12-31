// tinycbor behind functions that kon anything can call. What was read comes out as text that says each value in full.
#include <stdlib.h>
#include <string.h>
// std/cbor reads 256 values one inside the other, and tinycbor counts the one outside too.
#define CBOR_PARSER_MAX_RECURSIONS 257
#include "cborencoder.c"
#include "cborencoder_close_container_checked.c"
#include "cborencoder_float.c"
#include "cborparser.c"
#include "cborparser_float.c"
#undef CBOR_PARSER_MAX_RECURSIONS
#define CBOR_PARSER_MAX_RECURSIONS 257
#include "cborvalidation.c"

typedef struct { uint8_t *at, *end; } Out;

static void put(Out *out, const void *data, size_t length) {
    if ((size_t)(out->end - out->at) < length) abort();
    memcpy(out->at, data, length);
    out->at += length;
}

static void byte(Out *out, uint8_t value) { put(out, &value, 1); }

static void word(Out *out, uint64_t value) {
    for (int i = 56; i >= 0; i -= 8) byte(out, (uint8_t)(value >> i));
}

static void real(Out *out, double value) {
    uint64_t bits;
    memcpy(&bits, &value, 8);
    // Kon has one that is not a number.
    word(out, value != value ? 0xfff8000000000000 : bits);
}

static void must(CborError error) { if (error) abort(); }

static void value(Out *out, CborValue *it) {
    CborType type = cbor_value_get_type(it);
    if (type == CborArrayType || type == CborMapType) {
        CborValue inside;
        byte(out, type == CborArrayType ? '[' : '{');
        must(cbor_value_enter_container(it, &inside));
        while (!cbor_value_at_end(&inside)) value(out, &inside);
        must(cbor_value_leave_container(it, &inside));
        byte(out, ']');
        return;
    }
    if (type == CborByteStringType || type == CborTextStringType) {
        size_t length;
        uint8_t *data;
        if (type == CborByteStringType) must(cbor_value_calculate_string_length(it, &length));
        else must(cbor_value_calculate_string_length(it, &length));
        data = malloc(length + 1);
        size_t room = length + 1;
        if (type == CborByteStringType) must(cbor_value_copy_byte_string(it, data, &room, it));
        else must(cbor_value_copy_text_string(it, (char *)data, &room, it));
        byte(out, type == CborByteStringType ? 'b' : 't');
        word(out, length);
        put(out, data, length);
        free(data);
        return;
    }
    uint64_t number = 0;
    uint8_t simple = 0;
    bool yes = false;
    float single;
    double twice;
    switch (type) {
    case CborIntegerType:
        must(cbor_value_get_raw_integer(it, &number));
        byte(out, cbor_value_is_negative_integer(it) ? '-' : '+');
        word(out, number);
        break;
    case CborTagType:
        must(cbor_value_get_tag(it, &number));
        byte(out, '#');
        word(out, number);
        must(cbor_value_advance_fixed(it));
        value(out, it);
        return;
    case CborSimpleType:
        must(cbor_value_get_simple_type(it, &simple));
        byte(out, 's');
        byte(out, simple);
        break;
    case CborBooleanType:
        must(cbor_value_get_boolean(it, &yes));
        byte(out, yes ? 'y' : 'n');
        break;
    case CborNullType: byte(out, '0'); break;
    case CborUndefinedType: byte(out, 'u'); break;
    case CborHalfFloatType:
        must(cbor_value_get_half_float_as_float(it, &single));
        byte(out, 'f');
        real(out, single);
        break;
    case CborFloatType:
        must(cbor_value_get_float(it, &single));
        byte(out, 'f');
        real(out, single);
        break;
    case CborDoubleType:
        must(cbor_value_get_double(it, &twice));
        byte(out, 'f');
        real(out, twice);
        break;
    default: abort();
    }
    must(cbor_value_advance_fixed(it));
}

static bool good(const uint8_t *data, uint64_t length, CborParser *parser, CborValue *it) {
    return !cbor_parser_init(data, length, 0, parser, it) && !cbor_value_validate(it, CborValidateUtf8 | CborValidateCompleteData);
}

int64_t shim_read(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room) {
    CborParser parser;
    CborValue it;
    if (!good(data, length, &parser, &it)) return -1;
    Out out = { to, to + room };
    value(&out, &it);
    return out.at - to;
}

// The value of the key "k", then of the key "key", in the map or in the map inside the first item.
int64_t shim_find(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room) {
    CborParser parser;
    CborValue it, found;
    if (!good(data, length, &parser, &it) || !cbor_value_is_map(&it)) return -1;
    Out out = { to, to + room };
    for (int i = 0; i < 3; i++) {
        must(cbor_value_map_find_value(&it, i == 0 ? "k" : i == 1 ? "key" : "", &found));
        if (cbor_value_is_valid(&found)) value(&out, &found);
        else byte(&out, '?');
    }
    return out.at - to;
}

// In the fewest bytes that give the same number back.
static void shortest(CborEncoder *out, double twice) {
    float single = (float)twice;
    uint16_t half = encode_half(single);
    if (twice != twice) {
        // One that is not a number is never the same as itself, so all of them are written as one.
        half = 0x7e00;
        must(cbor_encode_half_float(out, &half));
    } else if (decode_half(half) == twice) {
        must(cbor_encode_half_float(out, &half));
    } else if ((double)single == twice) {
        must(cbor_encode_float(out, single));
    } else {
        must(cbor_encode_double(out, twice));
    }
}

// Each byte is a value to write: three bits for its kind, five for its size. The rest is filled with null.
int64_t shim_write(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room) {
    static CborEncoder around[64];
    static uint64_t left[64];
    int depth = 0;
    uint64_t at = 0;
    cbor_encoder_init(&around[0], to, room, 0);
    left[0] = 1;
    while (true) {
        CborEncoder *out = &around[depth];
        if (left[depth] == 0) {
            if (depth == 0) return (int64_t)cbor_encoder_get_buffer_size(out, to);
            must(cbor_encoder_close_container_checked(&around[depth - 1], out));
            depth--;
            continue;
        }
        left[depth]--;
        if (at >= length) {
            must(cbor_encode_null(out));
            continue;
        }
        uint32_t kind = data[at] >> 5, size = data[at] & 31;
        at++;
        // As many bytes as `size` says make a number, up to eight.
        uint64_t number = 0;
        for (uint32_t i = 0; i < size % 9 && at < length; i++) number = number << 8 | data[at++];
        if (kind == 0) must(cbor_encode_uint(out, number));
        if (kind == 1) must(cbor_encode_int(out, (int64_t)number));
        if (kind == 2) must(cbor_encode_negative_int(out, number));
        if (kind == 3) {
            char letters[300];
            size_t count = number % 300;
            memset(letters, 'a' + size % 26, count);
            if (size & 1) must(cbor_encode_text_string(out, letters, count));
            else must(cbor_encode_byte_string(out, (uint8_t *)letters, count));
        }
        if (kind == 4 || kind == 5) {
            uint64_t count = number % 40;
            bool open = size > 15;
            if (depth == 63) {
                must(cbor_encode_undefined(out));
            } else if (kind == 4) {
                must(cbor_encoder_create_array(out, &around[depth + 1], open ? CborIndefiniteLength : count));
                left[++depth] = count;
            } else {
                must(cbor_encoder_create_map(out, &around[depth + 1], open ? CborIndefiniteLength : count));
                left[++depth] = count * 2;
            }
        }
        if (kind == 6) {
            must(cbor_encode_tag(out, number));
            left[depth]++;
        }
        if (kind == 7) {
            double twice;
            memcpy(&twice, &number, 8);
            if (twice == twice && size & 1) must(cbor_encode_boolean(out, number & 1));
            else shortest(out, twice);
        }
    }
}

// Every number of 16 bits.
int64_t shim_half(uint32_t bits, uint8_t *to, uint64_t room) {
    Out out = { to, to + room };
    double number = decode_half((unsigned short)bits);
    real(&out, number);
    return out.at - to;
}

// Every number of 16 bits, and the ones that differ from it in one bit, written.
int64_t shim_number(uint32_t bits, uint32_t bit, uint8_t *to, uint64_t room) {
    CborEncoder out;
    double number = decode_half((unsigned short)bits);
    uint64_t whole;
    memcpy(&whole, &number, 8);
    // One that is not a number stays one: its other bits are nobody's to compare.
    if (bit < 64 && number == number) whole ^= (uint64_t)1 << bit;
    memcpy(&number, &whole, 8);
    cbor_encoder_init(&out, to, room, 0);
    shortest(&out, number);
    return (int64_t)cbor_encoder_get_buffer_size(&out, to);
}

// The whole numbers at and beside each power of two and their negatives, written and then as numbers of 64 bits.
int64_t shim_whole(uint32_t power, uint32_t more, uint8_t *to, uint64_t room) {
    CborEncoder out, inside;
    uint64_t number = ((uint64_t)1 << power) - 1 + more;
    cbor_encoder_init(&out, to, room, 0);
    must(cbor_encoder_create_array(&out, &inside, 2));
    must(cbor_encode_uint(&inside, number));
    // It takes the number without its sign, so 0 stands for 2^64.
    must(cbor_encode_negative_int(&inside, number + 1));
    must(cbor_encoder_close_container_checked(&out, &inside));
    Out rest = { to + cbor_encoder_get_buffer_size(&out, to), to + room };
    real(&rest, (double)number);
    real(&rest, -1.0 - (double)number);
    return rest.at - to;
}
