// quirc with the results of std/qr. Its files are included, because the checks below need what is static in them.
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
// It counts to 254 if nothing is said, and then does not find codes from version 26 on even in a clean picture.
#define QUIRC_MAX_REGIONS 65534
#define quirc_version_db theirs
#include "version_db.c"
#undef quirc_version_db
// Its table puts a mark of version 21 at 92. ISO 18004 says 94, and so do all writers, so quirc 1.2 cannot read codes of that size well.
static struct quirc_version_info mended[QUIRC_MAX_VERSION + 1];
#define quirc_version_db mended
#include "decode.c"
#include "identify.c"
#include "quirc.c"

static uint8_t *put32(uint8_t *out, int32_t value) { memcpy(out, &value, 4); return out + 4; }

// quirc changes up to all bytes of a block when more than half as many as there are for correction are wrong, and takes what comes
// out if it is a code word. std/qr refuses that, because another text may be as near.
// This is also its codestream_ecc, but with the last byte of the longer blocks taken from its place: they follow each other there, as many as there
// are longer blocks. quirc 1.2 counts the shorter ones too and takes a byte for correction, so each longer block has a wrong byte before any dirt.
static int blocks(const struct quirc_data *data, struct datastream *ds) {
    const struct quirc_version_info *ver = &quirc_version_db[data->version];
    const struct quirc_rs_params *small = &ver->ecc[data->ecc_level];
    int large = (ver->data_bytes - small->bs * small->ns) / (small->bs + 1), all = large + small->ns, checks = small->bs - small->dw;
    ds->data_bits = 0;
    for (int i = 0; i < all; i++) {
        uint8_t block[256], s[MAX_POLY], sigma[MAX_POLY];
        int dw = small->dw + (i >= small->ns), degree = 0;
        struct quirc_rs_params its = {dw + checks, dw, 1};
        for (int j = 0; j < dw; j++) block[j] = ds->raw[j * all + (j < small->dw ? i : i - small->ns)];
        for (int j = 0; j < checks; j++) block[dw + j] = ds->raw[small->dw * all + large + j * all + i];
        if (block_syndromes(block, dw + checks, checks, s)) {
            berlekamp_massey(s, checks, &gf256, sigma);
            for (int j = 0; j < MAX_POLY; j++) if (sigma[j]) degree = j;
            if (degree * 2 > checks || correct_block(block, &its)) return 0;
        }
        memcpy(ds->data + ds->data_bits / 8, block, dw);
        ds->data_bits += dw * 8;
    }
    return 1;
}

// Of the 32,768 numbers for level and mask quirc also takes 576 with more than three wrong bits.
static int format(const struct quirc_code *code, struct quirc_data *data, int which) {
    if (read_format(code, data, which)) return 0;
    int number = data->ecc_level << 3 | data->mask, rest = number, wrong = 0;
    for (int i = 0; i < 10; i++) rest = rest << 1 ^ (rest >> 9) * 0x537;
    int bits = (number << 10 | rest) ^ 0x5412;
    for (int i = 0; i < 15; i++) {
        int x = which ? i < 8 ? code->size - 1 - i : 8 : i < 8 ? 8 : i == 8 ? 7 : 14 - i;
        int y = which ? i < 8 ? 8 : code->size - 15 + i : i < 6 ? i : i < 8 ? i + 1 : 8;
        wrong += grid_bit(code, x, y) != (bits >> i & 1);
    }
    return wrong <= 3;
}

// The groups of a part, which quirc takes even where no writer makes them: 1000 and more in three digits, say.
static int groups(struct datastream ds, int width, int size, int each, const int *bits, const int *above) {
    if (bits_remaining(&ds) < width) return 0;
    for (int count = take_bits(&ds, width); count > 0; ) {
        int few = count > size ? size : count;
        if (bits_remaining(&ds) < bits[few]) return 0;
        if (take_bits(&ds, bits[few]) >= above[few]) return 0;
        count -= few;
    }
    return 1;
}

// quirc_decode, but with an error where it stops at a part it does not know and gives what came before as the whole.
static int answer(const struct quirc_code *code, struct quirc_data *data) {
    static const int digits[] = {0, 4, 7, 10}, digitsAbove[] = {0, 10, 100, 1000}, letters[] = {0, 6, 11}, lettersAbove[] = {0, 45, 2025};
    struct datastream ds;
    int step, encoding = -1;
    memset(data, 0, sizeof *data);
    memset(&ds, 0, sizeof ds);
    data->version = (code->size - 17) / 4;
    step = data->version < 10 ? 0 : data->version < 27 ? 1 : 2;
    if (!format(code, data, 0) && !format(code, data, 1)) return 0;
    ds.raw = data->payload;
    read_data(code, data, &ds);
    if (!blocks(data, &ds)) return 0;
    memset(data->payload, 0, sizeof data->payload);
    while (bits_remaining(&ds) >= 4) {
        int type = take_bits(&ds, 4);
        if (type == 0) break;
        if (type == 1) { if (!groups(ds, 10 + step * 2, 3, 0, digits, digitsAbove) || decode_numeric(data, &ds)) return 0; }
        else if (type == 2) { if (!groups(ds, 9 + step * 2, 2, 0, letters, lettersAbove) || decode_alpha(data, &ds)) return 0; }
        else if (type == 4) { if (bits_remaining(&ds) < (step ? 16 : 8) || decode_byte(data, &ds)) return 0; }
        else if (type == 8) {
            int from = data->payload_len;
            if (bits_remaining(&ds) < 8 + step * 2 || decode_kanji(data, &ds)) return 0;
            for (int i = from + 1; i < data->payload_len; i += 2) if (data->payload[i] == 127 || data->payload[i] > 252) return 0;
        }
        else if (type == 7) {
            if (decode_eci(data, &ds)) return 0;
            // It leaves the bits that say how long the number is, and takes a length that does not exist for a short one.
            if ((data->eci & 0xe0) == 0xe0 && data->eci < 256) return 0;
            encoding = data->eci < 256 ? data->eci : data->eci < 65536 ? data->eci & 0x3fff : data->eci & 0x1fffff;
        } else return 0;
    }
    data->eci = encoding;
    return 1;
}

static uint8_t *say(const struct quirc_code *code, uint8_t *out) {
    static struct quirc_data data;
    if (!answer(code, &data)) { *out++ = 0; return out; }
    *out++ = 1;
    *out++ = data.version;
    *out++ = data.ecc_level;
    *out++ = data.mask;
    out = put32(out, data.eci);
    out = put32(out, data.payload_len);
    memcpy(out, data.payload, data.payload_len);
    return out + data.payload_len;
}

// 0, two bytes of width and a picture; or 1, the size and the squares of a code, eight in a byte.
int64_t shim_read(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    uint8_t *start = out;
    static struct quirc_code code;
    memcpy(mended, theirs, sizeof mended);
    mended[21].apat[4] = 94;
    if (length < 4) return -1;
    if (data[0] == 1) {
        int size = data[1];
        if (size < 21 || size > 177 || size % 4 != 1 || length - 2 != (uint64_t)(size * size + 7) / 8) return -1;
        memset(&code, 0, sizeof code);
        code.size = size;
        memcpy(code.cell_bitmap, data + 2, length - 2);
        out = say(&code, out);
        quirc_flip(&code);
        out = say(&code, out);
        return out - start;
    }
    int width = data[1] | data[2] << 8;
    if (data[0] || !width || (length - 3) % width) return -1;
    int height = (int)((length - 3) / width);
    struct quirc *q = quirc_new();
    if (!q || quirc_resize(q, width, height)) return -1;
    memcpy(quirc_begin(q, 0, 0), data + 3, length - 3);
    quirc_end(q);
    for (int i = 0; i < quirc_count(q); i++) {
        // Of other sizes there are no codes. quirc says so when it decodes them.
        if (q->grids[i].grid_size < 21 || q->grids[i].grid_size > 177) continue;
        quirc_extract(q, i, &code);
        *out++ = (uint8_t)code.size;
        for (int j = 0; j < 4; j++) out = put32(put32(out, code.corners[j].x), code.corners[j].y);
        memcpy(out, code.cell_bitmap, (code.size * code.size + 7) / 8);
        out += (code.size * code.size + 7) / 8;
        out = say(&code, out);
        quirc_flip(&code);
        out = say(&code, out);
    }
    quirc_destroy(q);
    return out - start;
}
