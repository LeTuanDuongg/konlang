// The portable part of google/crc32c behind functions that kon anything can call. Its headers for prefetching and for
// reading words want a file that its build makes, so the two small functions they give are here instead.
#include <cstddef>
#include <cstdint>
#include <cstring>
#define CRC32C_CRC32C_PREFETCH_H_
#define CRC32C_CRC32C_READ_LE_H_
namespace crc32c {
static void RequestPrefetch(const uint8_t *) {}
static uint32_t ReadUint32LE(const uint8_t *from) {
    uint32_t word;
    std::memcpy(&word, from, 4);
    return word;
}
}
#include "src/crc32c_portable.cc"

extern "C" uint32_t shim_crc32c(uint32_t sum, const uint8_t *data, uint64_t length) {
    return crc32c::ExtendPortable(sum, data, length);
}
