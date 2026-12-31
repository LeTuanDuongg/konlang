// nanopb behind functions that kon anything can call.
//
// It takes a tag or a length of more than 32 bits when it is a negative number of 32, and std/protobuf, as Google's readers do, takes
// neither. `strict` looks for those first, with nanopb's own functions.
#define PB_ENABLE_MALLOC 1
#define PB_FIELD_32BIT 1
#include "pb_common.c"
#include "pb_decode.c"
#include "pb_encode.c"

// message Inner { uint64 id = 1; repeated uint64 many = 2; }
typedef struct { uint64_t id; pb_size_t many_count; uint64_t *many; } Inner;
#define Inner_FIELDLIST(X, a) \
X(a, STATIC,   SINGULAR, UINT64,   id,     1) \
X(a, POINTER,  REPEATED, UINT64,   many,   2)
#define Inner_CALLBACK NULL
#define Inner_DEFAULT NULL
extern const pb_msgdesc_t Inner_msg;

// One field of every type, with small and large numbers.
typedef struct {
    int64_t whole;
    int64_t folded;
    uint32_t four;
    double real;
    pb_bytes_array_t *data;
    bool has_inner;
    Inner inner;
    pb_size_t folds_count; int64_t *folds;
    float small;
    uint64_t eight;
    pb_size_t fours_count; uint32_t *fours;
    pb_size_t reals_count; double *reals;
    pb_size_t inners_count; Inner *inners;
    uint64_t far;
} Outer;
#define Outer_FIELDLIST(X, a) \
X(a, STATIC,   SINGULAR, INT64,    whole,  1) \
X(a, STATIC,   SINGULAR, SINT64,   folded, 2) \
X(a, STATIC,   SINGULAR, FIXED32,  four,   3) \
X(a, STATIC,   SINGULAR, DOUBLE,   real,   4) \
X(a, POINTER,  SINGULAR, BYTES,    data,   5) \
X(a, STATIC,   OPTIONAL, MESSAGE,  inner,  7) \
X(a, POINTER,  REPEATED, SINT64,   folds,  8) \
X(a, STATIC,   SINGULAR, FLOAT,    small,  9) \
X(a, STATIC,   SINGULAR, FIXED64,  eight, 10) \
X(a, POINTER,  REPEATED, FIXED32,  fours, 11) \
X(a, POINTER,  REPEATED, DOUBLE,   reals, 12) \
X(a, POINTER,  REPEATED, MESSAGE,  inners,15) \
X(a, STATIC,   SINGULAR, UINT64,   far,   536870911)
#define Outer_CALLBACK NULL
#define Outer_DEFAULT NULL
#define Outer_inner_MSGTYPE Inner
#define Outer_inners_MSGTYPE Inner
extern const pb_msgdesc_t Outer_msg;
PB_BIND(Inner, Inner, AUTO)
PB_BIND(Outer, Outer, 4)

typedef struct { uint8_t *at, *end; int bad; } Out;
static void put(Out *out, const void *from, size_t size) {
    if ((size_t)(out->end - out->at) < size) { out->bad = 1; return; }
    if (size) memcpy(out->at, from, size);
    out->at += size;
}
static void word(Out *out, uint64_t value) { put(out, &value, 8); }
static void real(Out *out, double value) { put(out, &value, 8); }

// Whether the next varint is one of at most 32 bits.
static bool narrow(pb_istream_t stream) {
    uint64_t value;
    return pb_decode_varint(&stream, &value) && value <= 0xffffffff;
}
static bool strict(pb_istream_t stream, bool outer) {
    pb_wire_type_t kind;
    uint32_t tag;
    bool eof;
    while (stream.bytes_left) {
        if (!narrow(stream) || !pb_decode_tag(&stream, &kind, &tag, &eof)) return false;
        if (kind == PB_WT_STRING) {
            pb_istream_t inside;
            if (!narrow(stream) || !pb_make_string_substream(&stream, &inside)) return false;
            if (outer && (tag == 7 || tag == 15) && !strict(inside, false)) return false;
            if (!pb_close_string_substream(&stream, &inside)) return false;
        // A value that nobody asks for is a number of any length to nanopb, and at most 10 bytes to std/protobuf.
        } else if (kind == PB_WT_VARINT) { uint64_t value; if (!pb_decode_varint(&stream, &value)) return false; }
        else if (!pb_skip_field(&stream, kind)) return false;
    }
    return true;
}

// Every field as it comes.
int64_t shim_walk(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room) {
    pb_istream_t stream = pb_istream_from_buffer(data, length);
    Out out = { to, to + room, 0 };
    if (!strict(stream, false)) return -1;
    while (stream.bytes_left) {
        pb_wire_type_t kind;
        uint32_t tag;
        bool eof;
        if (!pb_decode_tag(&stream, &kind, &tag, &eof) || tag == 0) return -1;
        word(&out, tag);
        word(&out, kind);
        if (kind == PB_WT_VARINT) {
            uint64_t value; int64_t folded;
            pb_istream_t again = stream;
            if (!pb_decode_varint(&stream, &value) || !pb_decode_svarint(&again, &folded)) return -1;
            word(&out, value);
            word(&out, (uint64_t)folded);
        } else if (kind == PB_WT_64BIT) {
            uint64_t value;
            if (!pb_decode_fixed64(&stream, &value)) return -1;
            word(&out, value);
        } else if (kind == PB_WT_32BIT) {
            uint32_t value;
            if (!pb_decode_fixed32(&stream, &value)) return -1;
            word(&out, value);
        } else if (kind == PB_WT_STRING) {
            pb_istream_t inside;
            uint8_t byte;
            if (!pb_make_string_substream(&stream, &inside)) return -1;
            word(&out, inside.bytes_left);
            while (inside.bytes_left) { if (!pb_read(&inside, &byte, 1)) return -1; put(&out, &byte, 1); }
            if (!pb_close_string_substream(&stream, &inside)) return -1;
        } else return -1;
    }
    return out.bad ? -1 : out.at - to;
}

static bool read(const uint8_t *data, uint64_t length, Outer *made) {
    pb_istream_t stream = pb_istream_from_buffer(data, length);
    return strict(stream, true) && pb_decode(&stream, &Outer_msg, made);
}
static void inner(Out *out, const Inner *in) {
    word(out, in->id);
    word(out, in->many_count);
    for (pb_size_t i = 0; i < in->many_count; i++) word(out, in->many[i]);
}
int64_t shim_message(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room) {
    Outer made = {0};
    if (!read(data, length, &made)) return -1;
    Out out = { to, to + room, 0 };
    word(&out, (uint64_t)made.whole);
    word(&out, (uint64_t)made.folded);
    word(&out, made.four);
    real(&out, made.real);
    word(&out, made.data ? made.data->size : 0);
    if (made.data) put(&out, made.data->bytes, made.data->size);
    word(&out, made.has_inner);
    inner(&out, &made.inner);
    word(&out, made.folds_count);
    for (pb_size_t i = 0; i < made.folds_count; i++) word(&out, (uint64_t)made.folds[i]);
    uint32_t bits;
    memcpy(&bits, &made.small, 4);
    word(&out, bits);
    word(&out, made.eight);
    word(&out, made.fours_count);
    for (pb_size_t i = 0; i < made.fours_count; i++) word(&out, made.fours[i]);
    word(&out, made.reals_count);
    for (pb_size_t i = 0; i < made.reals_count; i++) real(&out, made.reals[i]);
    word(&out, made.inners_count);
    for (pb_size_t i = 0; i < made.inners_count; i++) inner(&out, &made.inners[i]);
    word(&out, made.far);
    pb_release(&Outer_msg, &made);
    return out.bad ? -1 : out.at - to;
}
int64_t shim_again(const uint8_t *data, uint64_t length, uint8_t *to, uint64_t room) {
    Outer made = {0};
    if (!read(data, length, &made)) return -1;
    // nanopb writes a pointer to nothing as a field of no bytes. Without a presence of its own such a field is not written.
    if (made.data && !made.data->size) { free(made.data); made.data = NULL; }
    pb_ostream_t stream = pb_ostream_from_buffer(to, room);
    bool whole = pb_encode(&stream, &Outer_msg, &made);
    pb_release(&Outer_msg, &made);
    return whole ? (int64_t)stream.bytes_written : -1;
}

int64_t shim_values(uint32_t number, uint64_t value, uint32_t less, double a, float b, uint8_t *to, uint64_t room) {
    pb_ostream_t s = pb_ostream_from_buffer(to, room);
    value >>= less;
    int64_t whole = (int64_t)value;
    uint32_t four = (uint32_t)value;
    if (number == 0 || number > 536870911) return -1;
    if (!pb_encode_tag(&s, PB_WT_VARINT, number) || !pb_encode_varint(&s, value)
        || !pb_encode_tag(&s, PB_WT_VARINT, number) || !pb_encode_svarint(&s, whole)
        || !pb_encode_tag(&s, PB_WT_VARINT, number) || !pb_encode_svarint(&s, -(whole >> 1))
        || !pb_encode_tag(&s, PB_WT_32BIT, number) || !pb_encode_fixed32(&s, &four)
        || !pb_encode_tag(&s, PB_WT_64BIT, number) || !pb_encode_fixed64(&s, &value)
        || !pb_encode_tag(&s, PB_WT_64BIT, number) || !pb_encode_fixed64(&s, &a)
        || !pb_encode_tag(&s, PB_WT_32BIT, number) || !pb_encode_fixed32(&s, &b)) return -1;
    return (int64_t)s.bytes_written;
}

// A message of so many bytes inside another, inside another.
int64_t shim_nested(uint32_t size, uint8_t *to, uint64_t room) {
    pb_ostream_t s = pb_ostream_from_buffer(to, room);
    uint8_t *data = calloc(size + 1, 1);
    size_t inside = 0, around = 0;
    pb_ostream_t count = PB_OSTREAM_SIZING;
    bool good = pb_encode_tag(&count, PB_WT_STRING, 1) && pb_encode_string(&count, data, size);
    inside = count.bytes_written;
    good = good && pb_encode_tag(&count, PB_WT_STRING, 2) && pb_encode_varint(&count, inside);
    around = count.bytes_written;
    good = good && pb_encode_tag(&s, PB_WT_STRING, 3) && pb_encode_varint(&s, around)
        && pb_encode_tag(&s, PB_WT_STRING, 2) && pb_encode_varint(&s, inside)
        && pb_encode_tag(&s, PB_WT_STRING, 1) && pb_encode_string(&s, data, size);
    free(data);
    return good ? (int64_t)s.bytes_written : -1;
}
