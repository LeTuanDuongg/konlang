// The QR code generator behind functions that kon anything can call. A code comes out as the C keeps it: its size, then the
// squares row by row, eight in a byte.
#include "qrcodegen.c"

static const char letters[] = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

// Bytes made into text of one kind, so that each way of writing is taken often. port.kon has the same.
static void written(const uint8_t *data, uint64_t length, uint32_t kind, char *out) {
    for (uint64_t i = 0; i < length; i++)
        out[i] = kind == 0 ? (char)('0' + data[i] % 10) : kind == 1 ? letters[data[i] % 45] : (char)(data[i] % 127 + 1);
    out[length] = 0;
}

static void sizes(uint32_t smallest, uint32_t span, int *least, int *most) {
    *least = (int)smallest;
    *most = smallest + span > 40 ? 40 : (int)(smallest + span);
}

static int64_t give(bool made, const uint8_t *code, uint8_t *out, uint64_t room) {
    if (!made) return -1;
    int size = qrcodegen_getSize(code);
    size_t length = (size_t)(size * size + 7) / 8 + 1;
    if (length > room) abort();
    memcpy(out, code, length);
    return (int64_t)length;
}

// Above 7 the mask is chosen by the library.
#define MASK(mask) (mask > 7 ? qrcodegen_Mask_AUTO : (enum qrcodegen_Mask)mask)

int64_t shim_text(const uint8_t *data, uint64_t length, uint32_t kind, uint32_t level, uint32_t smallest, uint32_t span, uint32_t mask,
    uint32_t raise, uint8_t *out, uint64_t room) {
    uint8_t code[qrcodegen_BUFFER_LEN_MAX], work[qrcodegen_BUFFER_LEN_MAX];
    int least, most;
    sizes(smallest, span, &least, &most);
    // The library stops at its own assertions for more than 32,767 letters.
    if (length > 32767) return -1;
    char *text = malloc(length + 1);
    written(data, length, kind, text);
    bool made = qrcodegen_encodeText(text, work, code, (enum qrcodegen_Ecc)level, least, most, MASK(mask), raise != 0);
    free(text);
    return give(made, code, out, room);
}

int64_t shim_binary(const uint8_t *data, uint64_t length, uint32_t level, uint32_t smallest, uint32_t span, uint32_t mask, uint32_t raise,
    uint8_t *out, uint64_t room) {
    uint8_t code[qrcodegen_BUFFER_LEN_MAX], work[qrcodegen_BUFFER_LEN_MAX];
    int least, most;
    sizes(smallest, span, &least, &most);
    // It takes the data in the buffer it works in.
    if (length > sizeof work) return -1;
    memcpy(work, data, length);
    return give(qrcodegen_encodeBinary(work, length, code, (enum qrcodegen_Ecc)level, least, most, MASK(mask), raise != 0), code, out, room);
}

// Each byte begins a segment: two bits for its kind, six for the length, taken from the bytes that follow.
int64_t shim_parts(const uint8_t *data, uint64_t length, uint32_t level, uint32_t smallest, uint32_t span, uint32_t mask, uint32_t raise,
    uint8_t *out, uint64_t room) {
    static uint8_t space[256][64];
    struct qrcodegen_Segment segments[256];
    uint8_t code[qrcodegen_BUFFER_LEN_MAX], work[qrcodegen_BUFFER_LEN_MAX];
    size_t count = 0;
    int least, most;
    sizes(smallest, span, &least, &most);
    for (uint64_t at = 0; at < length && count < 256; count++) {
        uint32_t kind = data[at] >> 6, size = data[at] & 63;
        at++;
        if (size > length - at) size = (uint32_t)(length - at);
        char text[64];
        if (kind == 3) {
            long number = 0;
            for (uint32_t i = 0; i < size && i < 3; i++) number = number << 8 | data[at + i];
            segments[count] = qrcodegen_makeEci(number % 1000000, space[count]);
        } else if (kind == 2) {
            segments[count] = qrcodegen_makeBytes(data + at, size, space[count]);
        } else {
            written(data + at, size, kind, text);
            segments[count] = kind == 0 ? qrcodegen_makeNumeric(text, space[count]) : qrcodegen_makeAlphanumeric(text, space[count]);
        }
        at += size;
    }
    return give(qrcodegen_encodeSegmentsAdvanced(segments, count, (enum qrcodegen_Ecc)level, least, most, MASK(mask), raise != 0, work, code),
        code, out, room);
}

// Four of the smallest codes, each with the mask the library chooses. How dark a code is decides only for some of these.
int64_t shim_small(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    int64_t used = 0;
    for (uint32_t turn = 0; turn < 4; turn++) {
        uint8_t code[qrcodegen_BUFFER_LEN_MAX], work[qrcodegen_BUFFER_LEN_MAX];
        memcpy(work, data, length);
        work[length] = (uint8_t)turn;
        used += give(qrcodegen_encodeBinary(work, length + 1, code, (enum qrcodegen_Ecc)(turn % 2), 1, 1, qrcodegen_Mask_AUTO, false), code,
            out + used, room - (uint64_t)used);
    }
    return used;
}

// So many digits at the lowest level, which is raised where they still fit: 34 of them fill a code of the next one to the last bit.
int64_t shim_raised(uint32_t count, uint8_t *out, uint64_t room) {
    uint8_t code[qrcodegen_BUFFER_LEN_MAX], work[qrcodegen_BUFFER_LEN_MAX];
    char text[256];
    memset(text, '7', count);
    text[count] = 0;
    return give(qrcodegen_encodeText(text, work, code, qrcodegen_Ecc_LOW, 1, 40, qrcodegen_Mask_0, true), code, out, room);
}
