// The block decoder of lz4 behind a function that kon anything can call. The last bytes of a block must be literals, and
// the original holds a block to that at the end of the room it is given, not at the end of what the block gives. So it runs
// once to learn the size, and again with exactly that much room.
//
// An offset of 0 is damage by the format's own words. The original writes zeros for it instead; std/compress refuses it.
#include "lz4.c"

static uint64_t more(const uint8_t *data, uint64_t *at, uint64_t count) {
    if (count == 15) {
        uint8_t next;
        do { next = data[(*at)++]; count += next; } while (next == 255);
    }
    return count;
}

// Only for a block the original took, so nothing here can leave it.
static int offset0(const uint8_t *data, uint64_t length) {
    uint64_t at = 0;
    while (at < length) {
        uint8_t token = data[at++];
        uint64_t literals = more(data, &at, token >> 4);
        at += literals;
        if (at >= length) return 0;
        if (data[at] == 0 && data[at + 1] == 0) return 1;
        at += 2;
        more(data, &at, token & 15);
    }
    return 0;
}

int64_t shim_unlz4(const uint8_t *data, uint64_t length, uint32_t most, uint8_t *out, uint64_t room) {
    if (length > INT_MAX) return -1;
    int size = LZ4_decompress_safe((const char *)data, (char *)out, (int)length, (int)room);
    if (size < 0 || (uint32_t)size > most || offset0(data, length)) return -1;
    // For no room at all the original takes one byte only, 0; with room it does not look at the half of the last byte that says
    // how much to repeat, for no other size either.
    if (size == 0) return 0;
    return LZ4_decompress_safe((const char *)data, (char *)out, (int)length, size) == size ? size : -1;
}
