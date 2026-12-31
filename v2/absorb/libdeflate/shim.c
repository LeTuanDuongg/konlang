// The compressor of libdeflate behind a function that kon anything can call.
#include "lib/deflate_compress.c"

int64_t shim_pack(const uint8_t *data, uint64_t length, uint32_t level, uint8_t *out, uint64_t room) {
    struct libdeflate_compressor *c = libdeflate_alloc_compressor((int)level);
    if (!c) return -1;
    size_t size = libdeflate_deflate_compress(c, data, length, out, room);
    libdeflate_free_compressor(c);
    return size ? (int64_t)size : -1;
}
