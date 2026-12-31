// The reference QOI codec behind three functions that kon anything can call. qoi.h is the only file of the project here.
#define QOI_IMPLEMENTATION
#define QOI_NO_STDIO
#include "qoi.h"
#include <stdint.h>
#include <string.h>

// The first `width * height * channels` bytes of `pixels` as a picture, as high as they allow.
int64_t shim_encode(const uint8_t *pixels, uint64_t length, uint32_t width, uint8_t channels, uint8_t colorspace,
                    uint8_t *out, uint64_t room) {
    uint64_t row = (uint64_t)width * channels;
    if (!row || length < row) return -1;
    qoi_desc desc = { width, (unsigned)(length / row), channels, colorspace };
    int size = 0;
    void *made = qoi_encode(pixels, &desc, &size);
    if (!made) return -1;
    if ((uint64_t)size <= room) memcpy(out, made, size);
    free(made);
    return size;
}

// The pixels that the chunks of a file give, or -1 when the last is cut short. qoi_decode does not report damage: it
// repeats the last pixel, ignores what is left, and reads into the end marker. The port refuses such files, so here they
// have no value either.
static int64_t pixels_of(const uint8_t *at, const uint8_t *end) {
    int64_t count = 0;
    while (at < end) {
        uint8_t op = *at++;
        int more = op == QOI_OP_RGB ? 3 : op == QOI_OP_RGBA ? 4 : (op & QOI_MASK_2) == QOI_OP_LUMA ? 1 : 0;
        if (more > end - at) return -1;
        at += more;
        count += op < QOI_OP_RGB && (op & QOI_MASK_2) == QOI_OP_RUN ? (op & 63) + 1 : 1;
    }
    return count;
}

// Width, height, channels and colorspace as the file has them, then the pixels.
int64_t shim_decode(const uint8_t *data, uint64_t length, uint8_t channels, uint8_t *out, uint64_t room) {
    qoi_desc desc;
    if (length < QOI_HEADER_SIZE + sizeof qoi_padding || length > INT32_MAX) return -1;
    if (memcmp(data + length - sizeof qoi_padding, qoi_padding, sizeof qoi_padding)) return -1;
    int64_t count = pixels_of(data + QOI_HEADER_SIZE, data + length - sizeof qoi_padding);
    int p = 4;
    uint64_t width = qoi_read_32(data, &p), height = qoi_read_32(data, &p);
    if (count < 0 || (uint64_t)count != width * height) return -1;
    uint8_t *pixels = qoi_decode(data, (int)length, &desc, channels);
    if (!pixels) return -1;
    uint64_t size = (uint64_t)count * (channels ? channels : desc.channels);
    if (size + 10 <= room) {
        memcpy(out, data + 4, 10);
        memcpy(out + 10, pixels, size);
    }
    free(pixels);
    return (int64_t)size + 10;
}

// The same for a file with these chunks and a header that fits them, so that any bytes test the chunks.
int64_t shim_decode_chunks(const uint8_t *chunks, uint64_t length, uint8_t stored, uint8_t channels, uint8_t *out,
                           uint64_t room) {
    int64_t count = pixels_of(chunks, chunks + length);
    if (count <= 0) return -1;
    uint8_t *file = malloc(length + 22);
    int p = 0;
    qoi_write_32(file, &p, QOI_MAGIC);
    qoi_write_32(file, &p, (unsigned)count);
    qoi_write_32(file, &p, 1);
    file[p++] = stored;
    file[p++] = 0;
    memcpy(file + p, chunks, length);
    memcpy(file + p + length, qoi_padding, sizeof qoi_padding);
    int64_t size = shim_decode(file, length + 22, channels, out, room);
    free(file);
    return size;
}
