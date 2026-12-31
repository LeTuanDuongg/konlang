// The decompressor and the checksums of zlib behind functions that kon anything can call.
#define Z_SOLO
#include "zutil.c"
#include <stdlib.h>
#include <stdint.h>

static voidpf take(voidpf none, uInt count, uInt size) { (void)none; return calloc(count, size); }
static void drop(voidpf none, voidpf at) { (void)none; free(at); }

// One stream from the beginning of `data`. `bits` chooses what is around it: nothing, zlib's header or gzip's. A whole
// answer is needed, of at most `most` bytes. The number of bytes after the stream goes to `rest`.
static int64_t expand(const uint8_t *data, uint64_t length, uint64_t most, int bits, uint8_t *out, uint64_t room, uint64_t *rest) {
    z_stream z = { 0 };
    z.zalloc = take;
    z.zfree = drop;
    if (inflateInit2_(&z, bits, ZLIB_VERSION, sizeof z) != Z_OK) return -1;
    z.next_in = (Bytef *)data;
    z.avail_in = (uInt)length;
    z.next_out = out;
    z.avail_out = (uInt)(most < room ? most : room);
    int end = inflate(&z, Z_FINISH);
    int64_t size = (int64_t)z.total_out;
    *rest = z.avail_in;
    inflateEnd(&z);
    return end == Z_STREAM_END ? size : -1;
}

int64_t shim_inflate(const uint8_t *data, uint64_t length, uint32_t most, uint8_t *out, uint64_t room) {
    uint64_t rest;
    return expand(data, length, most, -15, out, room, &rest);
}
int64_t shim_unzlib(const uint8_t *data, uint64_t length, uint32_t most, uint8_t *out, uint64_t room) {
    uint64_t rest;
    return expand(data, length, most, 15, out, room, &rest);
}
// std/archive takes one member and nothing after it.
int64_t shim_gunzip(const uint8_t *data, uint64_t length, uint32_t most, uint8_t *out, uint64_t room) {
    uint64_t rest;
    int64_t size = expand(data, length, most, 31, out, room, &rest);
    return rest ? -1 : size;
}
uint32_t shim_crc32(const uint8_t *data, uint64_t length) { return (uint32_t)crc32_z(0, data, length); }
uint32_t shim_adler32(const uint8_t *data, uint64_t length) { return (uint32_t)adler32_z(1, data, length); }
