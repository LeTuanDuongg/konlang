// The reader of zstd behind functions that kon anything can call. Two answers of the original are not about data and are turned into refusals:
// nothing at all is no error to it, and a dictionary of less than eight bytes is one it takes as no dictionary.
// It has several readers of literals and takes one by their number and the machine. The fast ones do not look whether a stream of literals ends where its
// last literal does, or let a few bits pass; the format calls that damage, and the plain reader refuses it, as std/zstd does. So that one is asked.
//
// It is taken in whole and without its assembly, which this clang has no switch for in a pack.
#define ZSTD_DISABLE_ASM 1
#define HUF_FORCE_DECOMPRESS_X1
#define HUF_DISABLE_FAST_DECODE
#define ZSTD_DEPS_NEED_MALLOC
#define ZSTD_DEPS_NEED_MATH64
#include "common/zstd_deps.h"
#include "common/debug.c"
#include "common/entropy_common.c"
#include "common/error_private.c"
#include "common/fse_decompress.c"
#include "common/zstd_common.c"
#include "common/xxhash.c"
#include "decompress/huf_decompress.c"
#include "decompress/zstd_ddict.c"
#include "decompress/zstd_decompress.c"
#include "decompress/zstd_decompress_block.c"
#include <stdint.h>
#include <string.h>

static int64_t whole(const uint8_t *data, uint64_t length, uint64_t most, uint8_t *out, uint64_t room) {
    if (length == 0) return -1;
    size_t size = ZSTD_decompress(out, room, data, length);
    return ZSTD_isError(size) || size > most ? -1 : (int64_t)size;
}

int64_t shim_unpack(const uint8_t *data, uint64_t length, uint32_t most, uint8_t *out, uint64_t room) { return whole(data, length, most, out, room); }

// What a reader of pieces gives: the same, and nothing when a frame reaches further back than it may. The size of the pieces changes nothing.
int64_t shim_pieces(const uint8_t *data, uint64_t length, uint32_t step, uint32_t window, uint8_t *out, uint64_t room) {
    (void)step;
    int64_t size = whole(data, length, room, out, room);
    for (uint64_t at = 0; size >= 0 && at < length;) {
        ZSTD_FrameHeader head;
        ZSTD_getFrameHeader(&head, data + at, length - at);
        if (head.frameType == ZSTD_frame && head.windowSize > window) return -1;
        at += ZSTD_findFrameCompressedSize(data + at, length - at);
    }
    return size;
}

// The length of the dictionary in four bytes, the dictionary, the frames.
int64_t shim_known(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    uint32_t many;
    if (length < 4) return -1;
    memcpy(&many, data, 4);
    if (many < 8 || many >= length - 4) return -1;
    ZSTD_DCtx *d = ZSTD_createDCtx();
    size_t size = ZSTD_decompress_usingDict(d, out, room, data + 4 + many, length - 4 - many, data + 4, many);
    ZSTD_freeDCtx(d);
    return ZSTD_isError(size) ? -1 : (int64_t)size;
}

// Sixty-four damaged copies of one frame: for each a byte that says whether it was taken, and the hash of what came out.
static uint32_t next(uint32_t *state) {
    *state = *state * 1664525 + 1013904223;
    return *state >> 8;
}
int64_t shim_damaged(const uint8_t *data, uint64_t length, uint32_t seed, uint8_t *out, uint64_t room) {
    static uint8_t copy[4000], made[20000];
    (void)room;
    if (length < 8 || length > sizeof copy || memcmp(data, "\x28\xb5\x2f\xfd", 4) != 0) return -1;
    for (int i = 0; i < 64; i++) {
        memcpy(copy, data, length);
        for (uint32_t k = next(&seed) % 2 + 1; k > 0; k--) {
            uint32_t reach = next(&seed) % 4 ? 40 : (uint32_t)length, at = 4 + next(&seed) % reach, value = next(&seed);
            at %= length;
            copy[at] = value & 256 ? (uint8_t)value : copy[at] ^ 1 << (value & 7);
        }
        int64_t size = whole(copy, length, sizeof made, made, sizeof made);
        uint64_t sum = size < 0 ? 0 : XXH64(made, size, 0);
        out[9 * i] = size >= 0;
        memcpy(out + 9 * i + 1, &sum, 8);
    }
    return 576;
}

int64_t shim_frame(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    ZSTD_FrameHeader head;
    (void)room;
    if (ZSTD_getFrameHeader(&head, data, length) != 0) return -1;
    uint64_t said[4] = { head.frameContentSize, head.windowSize, head.frameType == ZSTD_skippableFrame ? 0 : head.dictID, head.checksumFlag | (head.frameType == ZSTD_skippableFrame) << 1 };
    memcpy(out, said, 32);
    return 32;
}
