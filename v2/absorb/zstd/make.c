// Frames for the comparison, written by zstd itself: `make OUT FILE...` packs parts of the files and data made here with all levels and with the
// settings that change what a frame looks like, and leaves damaged and cut copies beside them. Frames that the packer never writes are put together from
// chance parts until the reader of the original takes some. test.kon builds and starts it.
#define _CRT_SECURE_NO_WARNINGS
#define ZSTD_DISABLE_ASM 1
#define ZSTD_STATIC_LINKING_ONLY
#define ZDICT_STATIC_LINKING_ONLY
#define ZSTD_DEPS_NEED_MALLOC
#define ZSTD_DEPS_NEED_MATH64
#include "common/zstd_deps.h"
#include "common/debug.c"
#include "common/entropy_common.c"
#include "common/error_private.c"
#include "common/fse_decompress.c"
#include "common/threading.c"
#include "common/pool.c"
#include "common/zstd_common.c"
#include "common/xxhash.c"
#include "compress/fse_compress.c"
#include "compress/hist.c"
#include "compress/huf_compress.c"
#include "compress/zstd_compress_literals.c"
#include "compress/zstd_compress_sequences.c"
#include "compress/zstd_compress_superblock.c"
#include "compress/zstd_preSplit.c"
#include "compress/zstd_compress.c"
#include "compress/zstd_double_fast.c"
#include "compress/zstd_fast.c"
#include "compress/zstd_lazy.c"
#include "compress/zstd_ldm.c"
#include "compress/zstd_opt.c"
#include "decompress/huf_decompress.c"
#include "decompress/zstd_ddict.c"
#include "decompress/zstd_decompress.c"
#include "decompress/zstd_decompress_block.c"
#include "dictBuilder/cover.c"
#include "dictBuilder/divsufsort.c"
#include "dictBuilder/zdict.c"
// fastcover.c does not fit beside cover.c in one file, and nothing here calls it.
size_t ZDICT_optimizeTrainFromBuffer_fastCover(void *a, size_t b, const void *c, const size_t *d, unsigned e, ZDICT_fastCover_params_t *f) { return 0; }
size_t ZDICT_trainFromBuffer_fastCover(void *a, size_t b, const void *c, const size_t *d, unsigned e, ZDICT_fastCover_params_t f) { return 0; }
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static uint64_t state = 88172645463325252ull;
static uint64_t dice(uint64_t below) {
    state ^= state << 13;
    state ^= state >> 7;
    state ^= state << 17;
    return (state * 2685821657736338717ull >> 33) % below;
}
static const char *folder;
static int number;
static void save(const char *name, const uint8_t *data, size_t size) {
    char path[1024];
    snprintf(path, sizeof path, "%s/%04d-%s", folder, number++, name);
    FILE *f = fopen(path, "wb");
    if (!f || fwrite(data, 1, size, f) != size || fclose(f)) exit(3);
}
// A frame, and now and then what becomes of it when a byte is wrong or missing.
static void keep(const char *name, const uint8_t *data, size_t size) {
    save(name, data, size);
    if (size < 12 || size > 60000 || dice(3)) return;
    uint8_t *copy = malloc(size);
    char other[256];
    for (int i = 0; i < 3; i++) {
        memcpy(copy, data, size);
        size_t left = size, at = dice(2) ? dice(size) : dice(size < 200 ? size : 200);
        if (i == 0) copy[at] ^= 1 << dice(8);
        else if (i == 1) copy[at] = (uint8_t)dice(256), copy[dice(size)] = (uint8_t)dice(256);
        else left = 1 + at;
        snprintf(other, sizeof other, "%s-%s", name, i == 0 ? "bit" : i == 1 ? "bytes" : "cut");
        save(other, copy, left);
    }
    free(copy);
}

#define MOST 950000
static uint8_t from[MOST], to[MOST * 2];
enum { NOISE, SAME, FEW, NUMBERS, REPEATS, WORDS, NIBBLES, KINDS };
static void fill(int kind, size_t size) {
    for (size_t i = 0; i < size; i++) {
        switch (kind) {
        case NOISE: from[i] = (uint8_t)dice(256); break;
        case SAME: from[i] = 'a'; break;
        case FEW: from[i] = "aaaaaaabbbccd"[dice(13)]; break;
        case NUMBERS: from[i] = (uint8_t)((i >> 2) * 7 >> (i & 3) * 8); break;
        case REPEATS: from[i] = i < 400 || dice(90) == 0 ? (uint8_t)dice(256) : from[i - 1 - (i / 1000 * 37 + 11) % 390]; break;
        case NIBBLES: from[i] = (uint8_t)(dice(16) & dice(16)); break;
        default: from[i] = i % 7 ? (uint8_t)('a' + dice(1 + dice(26))) : ' ';
        }
    }
}
static size_t pack(ZSTD_CCtx *c, size_t size) {
    size_t made = ZSTD_compress2(c, to, sizeof to, from, size);
    if (ZSTD_isError(made)) { fprintf(stderr, "%s\n", ZSTD_getErrorName(made)); exit(4); }
    return made;
}

// A block of chance parts: a tree told weight by weight and up to 12 deep, literals and sequences out of noise.
static size_t chance(uint8_t *b) {
    size_t at = 9;
    static const uint8_t begin[6] = { 0x28, 0xb5, 0x2f, 0xfd, 0, 0 };
    memcpy(b, begin, 6);
    int form = (int)dice(5);
    size_t many = 1 + dice(form == 4 ? 12 : 31);
    if (form < 2) {
        b[at++] = (uint8_t)(form | many << 3);
        for (size_t i = 0; i < (form ? 1 : many); i++) b[at++] = (uint8_t)dice(256);
    } else {
        int depth[40] = { 0 }, leaves = 1, wanted = 2 + (int)dice(20), deep = 0, steep = (int)dice(2);
        while (leaves < wanted) {
            int k = steep ? leaves - 1 : (int)dice(leaves);
            if (depth[k] == 12) { steep = 0; continue; }
            depth[k]++;
            depth[leaves++] = depth[k];
        }
        for (int i = 0; i < leaves; i++) if (depth[i] > deep) deep = depth[i];
        size_t head = at, streams = form == 4 ? 4 : 1;
        at += 3;
        b[at++] = (uint8_t)(127 + leaves - 1);
        for (int i = 0; i < leaves - 1; i += 2) b[at++] = (uint8_t)((deep + 1 - depth[i]) << 4 | (i + 1 < leaves - 1 ? deep + 1 - depth[i + 1] : 0));
        if (dice(8) == 0) b[at - 1] = (uint8_t)dice(256);
        size_t jump = at, long_ = 1 + dice(form == 4 ? 3 : 12);
        if (streams == 4) at += 6;
        for (size_t i = 0; i < streams; i++) {
            size_t one = streams == 4 ? 1 + dice(long_) : long_;
            if (streams == 4 && i < 3) b[jump + 2 * i] = (uint8_t)one, b[jump + 2 * i + 1] = 0;
            for (size_t k = 0; k < one; k++) b[at++] = (uint8_t)dice(256);
            if (b[at - 1] == 0) b[at - 1] = 1;
        }
        size_t packed = at - head - 3, word = 2 | (streams == 4) << 2 | many << 4 | packed << 14;
        b[head] = (uint8_t)word, b[head + 1] = (uint8_t)(word >> 8), b[head + 2] = (uint8_t)(word >> 16);
    }
    size_t steps = dice(3) ? 1 + dice(5) : 0;
    b[at++] = (uint8_t)steps;
    if (steps) {
        int mode[3];
        for (int i = 0; i < 3; i++) mode[i] = dice(20) == 0 ? 3 : (int)dice(2);
        b[at++] = (uint8_t)(mode[0] << 6 | mode[1] << 4 | mode[2] << 2);
        static const int last[3] = { 36, 10, 53 };
        for (int i = 0; i < 3; i++) if (mode[i] == 1) b[at++] = (uint8_t)dice(dice(3) ? 6 : last[i]);
        for (size_t k = 1 + dice(9); k > 0; k--) b[at++] = (uint8_t)dice(256);
        if (b[at - 1] == 0) b[at - 1] = 1;
    }
    size_t block = 1 | 2 << 1 | (at - 9) << 3;
    b[6] = (uint8_t)block, b[7] = (uint8_t)(block >> 8), b[8] = (uint8_t)(block >> 16);
    return at;
}

int main(int count, char **names) {
    if (count < 3) return 2;
    folder = names[1];
    ZSTD_CCtx *c = ZSTD_createCCtx();
    static const int levels[] = { -20, -5, -1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22 };
    char name[256];
    // Every level with a part of each file.
    for (int i = 2; i < count; i++) {
        FILE *f = fopen(names[i], "rb");
        if (!f) return 3;
        size_t size = fread(from, 1, 700000, f);
        fclose(f);
        for (size_t l = 0; l < sizeof levels / sizeof *levels; l++) {
            size_t part = l % 5 == 0 ? size : 1 + dice(size);
            ZSTD_CCtx_reset(c, ZSTD_reset_session_and_parameters);
            ZSTD_CCtx_setParameter(c, ZSTD_c_compressionLevel, levels[l]);
            ZSTD_CCtx_setParameter(c, ZSTD_c_checksumFlag, l & 1);
            snprintf(name, sizeof name, "file%d-level%d", i - 2, levels[l]);
            keep(name, to, pack(c, part));
        }
    }
    // Data of each kind in sizes around the edges of the format, with chance settings.
    static const int sizes[] = { 0, 1, 2, 5, 6, 7, 31, 32, 63, 64, 255, 256, 257, 1000, 1023, 1024, 1025, 4095, 4096, 16383, 16384, 65535, 65536, 65792, 131071, 131072, 131073, 262143, 262144, 300000 };
    for (int kind = 0; kind < KINDS; kind++) {
        for (size_t s = 0; s < sizeof sizes / sizeof *sizes; s++) {
            fill(kind, sizes[s]);
            ZSTD_CCtx_reset(c, ZSTD_reset_session_and_parameters);
            int level = levels[dice(sizeof levels / sizeof *levels)];
            ZSTD_CCtx_setParameter(c, ZSTD_c_compressionLevel, level);
            ZSTD_CCtx_setParameter(c, ZSTD_c_checksumFlag, (int)dice(2));
            ZSTD_CCtx_setParameter(c, ZSTD_c_contentSizeFlag, (int)dice(2));
            if (dice(2)) ZSTD_CCtx_setParameter(c, ZSTD_c_windowLog, 10 + (int)dice(9));
            if (dice(4) == 0) ZSTD_CCtx_setParameter(c, ZSTD_c_enableLongDistanceMatching, 1);
            if (dice(4) == 0) ZSTD_CCtx_setParameter(c, ZSTD_c_targetCBlockSize, 1340 + (int)dice(4000));
            if (dice(4) == 0) ZSTD_CCtx_setParameter(c, ZSTD_c_literalCompressionMode, 1 + (int)dice(2));
            snprintf(name, sizeof name, "kind%d-%d-level%d", kind, sizes[s], level);
            keep(name, to, pack(c, sizes[s]));
        }
    }
    // Written bit by bit: many small blocks, trees and tables used again, and no size in the header.
    for (int i = 0; i < 12; i++) {
        size_t size = 20000 + dice(100000), at = 0, step = 100 + dice(6000);
        fill(i % KINDS, size);
        ZSTD_CCtx_reset(c, ZSTD_reset_session_and_parameters);
        ZSTD_CCtx_setParameter(c, ZSTD_c_compressionLevel, levels[dice(25)]);
        ZSTD_CCtx_setParameter(c, ZSTD_c_checksumFlag, i & 1);
        ZSTD_outBuffer out = { to, sizeof to, 0 };
        while (at < size) {
            ZSTD_inBuffer in = { from + at, size - at < step ? size - at : step, 0 };
            at += in.size;
            while (ZSTD_compressStream2(c, &out, &in, at < size ? ZSTD_e_flush : ZSTD_e_end) != 0) {}
        }
        keep("stream", to, out.pos);
    }
    // Several frames behind each other, with notes between them.
    for (int i = 0; i < 8; i++) {
        size_t at = 0;
        for (int k = 0; k < 3; k++) {
            size_t size = dice(3000), note = dice(40);
            at += ZSTD_writeSkippableFrame(to + at, sizeof to - at, from, note, (unsigned)dice(16));
            fill((int)dice(KINDS), size);
            at += ZSTD_compress(to + at, sizeof to - at, from, size, 3);
        }
        keep("several", to, at);
    }
    // Dictionaries, trained ones and plain bytes: the length, the dictionary, the frame.
    static uint8_t known[20000];
    static size_t lengths[4000];
    for (int i = 0; i < 16; i++) {
        size_t samples = 0, size = 0;
        fill(WORDS, 1000);
        // Lines that are alike.
        while (samples < 4000 && size < 300000) {
            size_t start = size;
            for (int k = 0; k < 8; k++) {
                size_t word = dice(900), long_ = 4 + dice(20);
                memcpy(from + size, from + word, long_);
                size += long_;
                from[size++] = (uint8_t)dice(256);
            }
            if (start == 0) size = 1000;
            lengths[samples++] = size - start;
        }
        size_t many = 8 + dice(5000);
        if (i & 1) memcpy(known, from + 1000, many);
        else {
            ZDICT_cover_params_t how = { 200, 8 };
            many = ZDICT_trainFromBuffer_cover(known, 1000 + dice(15000), from, lengths, (unsigned)samples, how);
            if (ZDICT_isError(many)) { fprintf(stderr, "%s\n", ZDICT_getErrorName(many)); return 5; }
            // Three last distances that no frame begins with by itself.
            uint32_t last[3] = { 50 + (uint32_t)dice(100), 200 + (uint32_t)dice(50), 9 };
            memcpy(known + ZDICT_getDictHeaderSize(known, many) - 12, last, 12);
        }
        size_t part = i < 8 ? 100 + dice(2000) : 100 + dice(250000);
        uint32_t said = (uint32_t)many;
        memcpy(to, &said, 4);
        memcpy(to + 4, known, many);
        size_t made = ZSTD_compress_usingDict(c, to + 4 + many, sizeof to - 4 - many, from + (i & 2 ? 0 : 50000), part, known, many, levels[dice(25)]);
        if (ZSTD_isError(made)) { fprintf(stderr, "%s\n", ZSTD_getErrorName(made)); return 6; }
        keep(i & 1 ? "with-bytes" : "with-trained", to, 4 + many + made);
        if (!(i & 1)) {
            // It begins as far back as the dictionary says without a word.
            uint32_t back;
            memcpy(&back, known + ZDICT_getDictHeaderSize(known, many) - 12, 4);
            for (size_t k = 0; k < 300; k++) from[k] = k < 5 ? (uint8_t)(200 + k) : k < back ? known[many - back + k] : from[k - back];
            size_t next = ZSTD_compress_usingDict(c, to + 4 + many, sizeof to - 4 - many, from, 300, known, many, 19);
            if (ZSTD_isError(next)) return 9;
            save("with-last", to, 4 + many + next);
            made = next;
        }
        to[9] ^= 1;
        if (i < 8 && !(i & 1)) save("with-another", to, 4 + many + made);
    }
    // Matches that begin in the dictionary and end in the frame, and a dictionary with another number than the frame asks for.
    for (int i = 0; i < 6; i++) {
        uint32_t many = 100 + (uint32_t)dice(300);
        fill(WORDS, 6000);
        memcpy(known, from, many);
        for (size_t k = 0; k < 2000; k++) from[k] = known[many - 10 - i * 7 + k % (10 + i * 7)];
        memcpy(to, &many, 4);
        memcpy(to + 4, known, many);
        size_t made = ZSTD_compress_usingDict(c, to + 4 + many, sizeof to - 4 - many, from, 2000, known, many, levels[i * 4]);
        save("across", to, 4 + many + made);
    }
    // Windows that are much shorter than what comes out, also behind a dictionary.
    for (int i = 0; i < 6; i++) {
        size_t size = 450000 + dice(200000);
        uint32_t many = 2000;
        fill(i % 3 == 0 ? REPEATS : i % 3 == 1 ? WORDS : NIBBLES, size);
        memcpy(known, from + 5000, many);
        ZSTD_CCtx_reset(c, ZSTD_reset_session_and_parameters);
        ZSTD_CCtx_setParameter(c, ZSTD_c_compressionLevel, 3 + i * 2);
        ZSTD_CCtx_setParameter(c, ZSTD_c_windowLog, 10 + i);
        ZSTD_CCtx_setParameter(c, ZSTD_c_contentSizeFlag, 0);
        save("long", to, pack(c, size));
        ZSTD_CCtx_loadDictionary(c, known, many);
        memcpy(to, &many, 4);
        memcpy(to + 4, known, many);
        size_t made = ZSTD_compress2(c, to + 4 + many, sizeof to - 4 - many, from, size);
        if (ZSTD_isError(made)) return 7;
        save("long-with-bytes", to, 4 + many + made);
    }
    // More sequences in a block than two bytes tell.
    static ZSTD_Sequence steps[60000];
    for (int i = 0; i < 2; i++) {
        size_t at = 400, many = 0, size = 131072;
        fill(NOISE, at);
        for (; at + 6 <= size; many++) {
            unsigned back = 3 + (unsigned)dice(390);
            for (int k = 0; k < 3; k++) from[at + k] = from[at + k - back];
            at += 3;
            steps[many] = (ZSTD_Sequence){ back, many ? 0 : 400, 3, 0 };
        }
        steps[many++] = (ZSTD_Sequence){ 0, (unsigned)(size - at), 0, 0 };
        for (; at < size; at++) from[at] = 'z';
        ZSTD_CCtx_reset(c, ZSTD_reset_session_and_parameters);
        ZSTD_CCtx_setParameter(c, ZSTD_c_minMatch, 3);
        ZSTD_CCtx_setParameter(c, ZSTD_c_blockDelimiters, ZSTD_sf_explicitBlockDelimiters);
        size_t made = ZSTD_compressSequences(c, to, sizeof to, steps, many, from, size);
        if (ZSTD_isError(made)) { fprintf(stderr, "%s\n", ZSTD_getErrorName(made)); return 8; }
        save("sequences", to, made);
    }
    // Steps that take more bits at once than a reader holds: a far place, a long match and many literals, between thousands of short ones whose
    // tables are the largest. After some noise come zeros, so that the far places cost little.
    for (int i = 0; i < 4; i++) {
        size_t at = 0, many = 0, size = 7 * 131072;
        fill(NOISE, 40000);
        memset(from + 40000, 0, size - 40000);
        for (int k = 0; k < 5; k++, at += 131072) {
            if (k == 0) steps[many++] = (ZSTD_Sequence){ 1, 40001, 131072 - 40001, 0 };
            else steps[many++] = (ZSTD_Sequence){ 1, 0, 131072, 0 };
            steps[many++] = (ZSTD_Sequence){ 0, 0, 0, 0 };
        }
        for (int k = 0; k < 2; k++) {
            size_t end = at + 131072;
            for (int j = 0; end - at > 14000; j++) {
                int far = j % 900 == 0;
                unsigned plain = far ? 4096 + (unsigned)dice(1000) : (unsigned)dice(12), match = !j ? 66000 + (unsigned)dice(400) : far ? 8195 - i * 1500 + (unsigned)dice(400) : 3 + (unsigned)dice(1u << 1 + dice(5));
                for (unsigned n = 0; n < plain; n++) from[at++] = (uint8_t)dice(256);
                unsigned back = far ? (unsigned)(at - dice(30000)) : 4 + (unsigned)dice(1u << 2 + dice(12));
                for (unsigned n = 0; n < match; n++, at++) from[at] = from[at - back];
                steps[many++] = (ZSTD_Sequence){ back, plain, match, 0 };
            }
            for (steps[many++] = (ZSTD_Sequence){ 0, (unsigned)(end - at), 0, 0 }; at < end; at++) from[at] = 'z';
        }
        ZSTD_CCtx_reset(c, ZSTD_reset_session_and_parameters);
        ZSTD_CCtx_setParameter(c, ZSTD_c_windowLog, 20);
        ZSTD_CCtx_setParameter(c, ZSTD_c_minMatch, 3);
        ZSTD_CCtx_setParameter(c, ZSTD_c_blockDelimiters, ZSTD_sf_explicitBlockDelimiters);
        size_t made = ZSTD_compressSequences(c, to, sizeof to, steps, many, from, size);
        if (ZSTD_isError(made)) { fprintf(stderr, "%s\n", ZSTD_getErrorName(made)); return 9; }
        save("far", to, made);
    }
    // Bit by bit, a tree of two literals: used again by the next block, by a block of the next frame, which has none, and four streams of one literal each.
    static const uint8_t again[] = { 0x28, 0xb5, 0x2f, 0xfd, 0, 0, 7 << 3 | 2 << 1, 0, 0, 0x32, 0xc0, 0, 128, 0x10, 13, 0, 5 << 3 | 2 << 1 | 1, 0, 0, 0x33, 0x40, 0, 10, 0 };
    static const uint8_t before[] = { 0x28, 0xb5, 0x2f, 0xfd, 0, 0, 7 << 3 | 2 << 1 | 1, 0, 0, 0x32, 0xc0, 0, 128, 0x10, 13, 0,
        0x28, 0xb5, 0x2f, 0xfd, 0, 0, 5 << 3 | 2 << 1 | 1, 0, 0, 0x33, 0x40, 0, 10, 0 };
    static const uint8_t four[] = { 0x28, 0xb5, 0x2f, 0xfd, 0, 0, 16 << 3 | 2 << 1 | 1, 0, 0, 0x46, 0, 3, 128, 0x10, 1, 0, 1, 0, 1, 0, 2, 3, 2, 3, 0 };
    // The same for the tables of sequences, then trees: one 12 deep, one whose rest is no power of two, one without a longest pair.
    static const uint8_t codes[] = { 0x28, 0xb5, 0x2f, 0xfd, 0, 0, 10 << 3 | 2 << 1, 0, 0, 0x18, 'a', 'b', 'c', 1, 0x54, 1, 0, 0, 1, 7 << 3 | 2 << 1 | 1, 0, 0, 0x18, 'd', 'e', 'f', 1, 0xfc, 1 };
    static const uint8_t codesBefore[] = { 0x28, 0xb5, 0x2f, 0xfd, 0, 0, 10 << 3 | 2 << 1 | 1, 0, 0, 0x18, 'a', 'b', 'c', 1, 0x54, 1, 0, 0, 1,
        0x28, 0xb5, 0x2f, 0xfd, 0, 0, 7 << 3 | 2 << 1 | 1, 0, 0, 0x18, 'd', 'e', 'f', 1, 0xfc, 1 };
    static const uint8_t deep[] = { 0x28, 0xb5, 0x2f, 0xfd, 0, 0, 13 << 3 | 2 << 1 | 1, 0, 0, 0x22, 0x40, 2, 139, 0xcb, 0xa9, 0x87, 0x65, 0x43, 0x21, 0, 0x30, 0 };
    static const uint8_t rest[] = { 0x28, 0xb5, 0x2f, 0xfd, 0, 0, 8 << 3 | 2 << 1 | 1, 0, 0, 0x12, 0, 1, 130, 0x41, 0x10, 3, 0 };
    static const uint8_t pair[] = { 0x28, 0xb5, 0x2f, 0xfd, 0, 0, 7 << 3 | 2 << 1 | 1, 0, 0, 0x12, 0xc0, 0, 128, 0x20, 3, 0 };
    // A table of distances that names all 32 codes and gives none of them a share.
    static const uint8_t shares[] = { 0x28, 0xb5, 0x2f, 0xfd, 0, 0, 5 << 3, 0, 0, 'a', 'b', 'c', 'd', 'e', 13 << 3 | 2 << 1 | 1, 0, 0, 0x18, 'd', 'e', 'f', 1, 0x64, 0, 0x10, 0xfe, 0xff, 0x3f, 0, 0x20 };
    save("codes-shares", shares, sizeof shares);
    save("codes-again", codes, sizeof codes);
    save("codes-before", codesBefore, sizeof codesBefore);
    save("tree-deep", deep, sizeof deep);
    save("tree-rest", rest, sizeof rest);
    save("tree-pair", pair, sizeof pair);
    save("tree-again", again, sizeof again);
    save("tree-before", before, sizeof before);
    save("tree-four", four, sizeof four);
    // Chance blocks: those the original takes, and some that it does not; every second one behind a dictionary.
    ZSTD_DCtx *d = ZSTD_createDCtx();
    uint32_t many = 300;
    fill(NOISE, many);
    memcpy(known, from, many);
    for (int taken = 0, left = 0, tries = 0; taken < 200 && tries < 3000000; tries++) {
        static uint8_t b[400], out[2000];
        size_t size = chance(b);
        int with = taken & 1;
        size_t made = ZSTD_decompress_usingDict(d, out, sizeof out, b, size, known, with ? many : 0);
        if (ZSTD_isError(made) && (left >= 60 || dice(9))) continue;
        if (ZSTD_isError(made)) left++; else taken++;
        memcpy(to, &many, 4);
        memcpy(to + 4, known, many);
        memcpy(to + 4 + many, b, size);
        if (with) save(ZSTD_isError(made) ? "chance-with-bad" : "chance-with", to, 4 + many + size);
        else save(ZSTD_isError(made) ? "chance-bad" : "chance", b, size);
    }
    printf("%d\n", number);
    return 0;
}
