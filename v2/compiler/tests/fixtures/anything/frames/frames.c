#include <stdint.h>
/* Frames of a length byte and that many bytes. Gives the longest one; no value when the last is cut short. */
int64_t frames_longest(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    uint64_t at = 0, best = 0, size = 0;
    while (at < length) {
        uint64_t n = data[at++];
        if (n > length - at) return -1;
        if (n > size) { size = n; best = at; }
        at += n;
    }
    for (uint64_t i = 0; i < size && i < room; i++) out[i] = data[best + i];
    return (int64_t)size;
}
/* The number of frames of `n` bytes. */
int32_t frames_count(const uint8_t *data, uint64_t length, uint8_t n, uint32_t *out) {
    uint64_t at = 0;
    *out = 0;
    while (at < length) {
        uint64_t size = data[at++];
        if (size > length - at) return 0;
        if (size == n) ++*out;
        at += size;
    }
    return 1;
}
