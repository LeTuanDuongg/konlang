// libpng's reader behind functions that kon anything can call: a whole file to 8-bit RGBA. A warning is an error here,
// checksums of chunks it does not need included, for std/image takes no damaged file.
#include "pngpriv.h"
#include <stdint.h>

// zlib asks for these only when it is given no allocator of its own, and libpng gives it one.
voidpf zcalloc(voidpf none, unsigned count, unsigned size) { (void)none; return calloc(count, size); }
void zcfree(voidpf none, voidpf at) { (void)none; free(at); }

// Parts of its writer that its reader's files name and reading never gets to.
void PNGAPI png_save_uint_32(png_bytep to, png_uint_32 value) { (void)to; (void)value; abort(); }
void PNGAPI png_destroy_write_struct(png_structpp png, png_infopp info) { (void)png; (void)info; abort(); }
void png_free_buffer_list(png_structrp png, png_compression_bufferp *list) { (void)png; (void)list; abort(); }

typedef struct { const uint8_t *data; uint64_t length, at; } Input;

static void take(png_structp png, png_bytep to, size_t count) {
    Input *in = png_get_io_ptr(png);
    if (count > in->length - in->at) png_error(png, "end");
    memcpy(to, in->data + in->at, count);
    in->at += count;
}
static void stop(png_structp png, png_const_charp why) { (void)why; longjmp(png_jmpbuf(png), 1); }
// Bytes of an IDAT after the end of the compressed rows change no pixel. libpng only warns of them, and std/image is silent.
static void warn(png_structp png, png_const_charp why) { if (!strstr(why, "Extra compressed data")) longjmp(png_jmpbuf(png), 1); }

static uint32_t big(const uint8_t *p) { return (uint32_t)p[0] << 24 | (uint32_t)p[1] << 16 | (uint32_t)p[2] << 8 | p[3]; }

static int64_t read(const uint8_t *data, uint64_t length, uint32_t most, uint8_t *out, uint64_t room) {
    // The header comes first. libpng lets chunks it does not know stand before it.
    if (length < 16 || memcmp(data + 12, "IHDR", 4)) return -1;
    Input in = { data, length, 0 };
    png_structp png = png_create_read_struct(PNG_LIBPNG_VER_STRING, 0, stop, warn);
    png_infop info = png_create_info_struct(png);
    if (setjmp(png_jmpbuf(png))) {
        png_destroy_read_struct(&png, &info, 0);
        return -1;
    }
    png_set_read_fn(png, &in, take);
    png_set_benign_errors(png, 1);
    png_set_crc_action(png, PNG_CRC_ERROR_QUIT, PNG_CRC_ERROR_QUIT);
    // Text, times and the like: std/image checks their sum and does not look into them.
    png_set_keep_unknown_chunks(png, PNG_HANDLE_CHUNK_NEVER, 0, -1);
    png_set_user_limits(png, 0x7fffffff, 0x7fffffff);
    png_read_info(png, info);
    uint64_t width = png_get_image_width(png, info), height = png_get_image_height(png, info);
    // std/image reads as many pixels as it is told.
    int depth = png_get_bit_depth(png, info), passes;
    if (width * height > most || width * height * 4 + 8 > room) png_error(png, "large");
    memcpy(out, data + 16, 8);
    out += 8;
    if (png_get_color_type(png, info) == PNG_COLOR_TYPE_PALETTE) {
        // libpng gives black for an index the palette does not have when it is the one that looks colours up.
        png_colorp colours;
        png_bytep alpha = 0;
        int many = 0, clear = 0;
        png_get_PLTE(png, info, &colours, &many);
        png_get_tRNS(png, info, &alpha, &clear, 0);
        png_set_packing(png);
        passes = png_set_interlace_handling(png);
        png_read_update_info(png, info);
        for (int pass = 0; pass < passes; pass++) for (uint64_t y = 0; y < height; y++) png_read_row(png, out + y * width * 4, 0);
        for (uint64_t y = 0; y < height; y++) {
            uint8_t *row = out + y * width * 4;
            for (uint64_t x = width; x-- > 0;) {
                int at = row[x];
                if (at >= many) png_error(png, "index");
                uint8_t pixel[4] = { colours[at].red, colours[at].green, colours[at].blue, at < clear ? alpha[at] : 255 };
                memcpy(row + x * 4, pixel, 4);
            }
        }
    } else {
        // A transparent colour that no pixel of so few bits can have.
        png_color_16p clear;
        if (png_get_tRNS(png, info, 0, 0, &clear) && (clear->gray | clear->red | clear->green | clear->blue) >> depth) png_error(png, "colour");
        png_set_expand(png);
        png_set_scale_16(png);
        png_set_gray_to_rgb(png);
        png_set_add_alpha(png, depth == 16 ? 65535 : 255, PNG_FILLER_AFTER);
        passes = png_set_interlace_handling(png);
        png_read_update_info(png, info);
        if (png_get_rowbytes(png, info) != width * 4) png_error(png, "row");
        for (int pass = 0; pass < passes; pass++) for (uint64_t y = 0; y < height; y++) png_read_row(png, out + y * width * 4, 0);
    }
    png_read_end(png, info);
    png_destroy_read_struct(&png, &info, 0);
    return (int64_t)(width * height * 4 + 8);
}

int64_t shim_png(const uint8_t *data, uint64_t length, uint32_t most, uint8_t *out, uint64_t room) {
    return read(data, length, most, out, room);
}

// The same after the checksum of each chunk is made right, so that a change in a file gets further than the checksum.
int64_t shim_mended(const uint8_t *data, uint64_t length, uint32_t most, uint8_t *out, uint64_t room) {
    uint8_t *copy = malloc(length + 1);
    memcpy(copy, data, length);
    for (uint64_t at = 8; at + 12 <= length;) {
        uint64_t size = big(copy + at);
        if (at + 12 + size > length) break;
        uint32_t sum = (uint32_t)crc32(0, copy + at + 4, (uInt)(size + 4));
        for (int i = 0; i < 4; i++) copy[at + 8 + size + i] = (uint8_t)(sum >> (24 - 8 * i));
        at += 12 + size;
    }
    int64_t made = read(copy, length, most, out, room);
    free(copy);
    return made;
}
