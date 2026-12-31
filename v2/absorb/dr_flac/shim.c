// dr_flac with the result of std/flac: channels, bits, rate, and the samples as they were.
#define DR_FLAC_IMPLEMENTATION
#define DR_FLAC_NO_STDIO
#define DR_FLAC_NO_OGG
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "dr_flac.h"

// dr_flac searches for the next frame when a block before the first one is longer than the file.
static int whole(const uint8_t *data, uint64_t length) {
    uint64_t at = 0;
    while (length - at >= 10 && !memcmp(data + at, "ID3", 3)) {
        uint64_t size = 10 + ((data[at + 6] & 127) << 21 | (data[at + 7] & 127) << 14 | (data[at + 8] & 127) << 7 | (data[at + 9] & 127)) + (data[at + 5] & 16 ? 10 : 0);
        if (size > length - at) return 0;
        at += size;
    }
    at += 4;
    for (int last = 0; !last; ) {
        if (at > length || length - at < 4) return 0;
        uint64_t size = 4 + (data[at + 1] << 16 | data[at + 2] << 8 | data[at + 3]);
        last = data[at] >> 7;
        if (size > length - at) return 0;
        at += size;
    }
    return 1;
}

static int64_t at(const drflac_frame *frame, int channel, uint32_t i, int bits) {
    return bits == 32 ? frame->subframes[channel].samples.pS64[i] : frame->subframes[channel].samples.pS32[i];
}
static int fits(int64_t value, int bits) { return value >> (bits - 1) == value >> 63; }
// Damage can predict samples of more bits than there are. dr_flac cuts them off, and std/flac refuses them.
static int kept(const drflac_frame *frame, uint32_t channels, int bits) {
    int kind = frame->header.channelAssignment;
    for (uint32_t c = 0; c < channels; c++) {
        const drflac_subframe *part = &frame->subframes[c];
        int wide = bits - part->wastedBitsPerSample + ((kind == 8 || kind == 10) && c == 1 || kind == 9 && c == 0);
        for (uint32_t i = 0; i < frame->header.blockSizeInPCMFrames; i++) if (!fits(at(frame, c, i, bits), wide)) return 0;
    }
    if (kind < 8) return 1;
    for (uint32_t i = 0; i < frame->header.blockSizeInPCMFrames; i++) {
        int64_t a = (int64_t)((uint64_t)at(frame, 0, i, bits) << frame->subframes[0].wastedBitsPerSample);
        int64_t b = (int64_t)((uint64_t)at(frame, 1, i, bits) << frame->subframes[1].wastedBitsPerSample);
        int64_t left = kind == 8 ? a : kind == 9 ? a + b : a - (b >> 1) + b, right = kind == 8 ? a - b : kind == 9 ? b : a - (b >> 1);
        if (!fits(left, bits) || !fits(right, bits)) return 0;
    }
    return 1;
}

static int64_t frames(drflac *f, uint8_t *out, uint64_t room) {
    uint64_t done = 0, total = f->totalPCMFrameCount, size = 8;
    uint32_t channels = f->channels, bits = f->bitsPerSample, rate = f->sampleRate;
    int32_t *block = malloc(65536 * 8 * 4);
    out[0] = (uint8_t)channels;
    out[1] = (uint8_t)bits;
    memcpy(out + 2, &rate, 4);
    out[6] = out[7] = 0;
    // One frame at a time, because dr_flac jumps over a damaged one, and std/flac refuses the file. It also wants every frame to say
    // the same as the header.
    while (!total || done < total) {
        uint64_t count = drflac_read_pcm_frames_s32(f, 1, block);
        if (!count) break;
        uint64_t rest = f->currentFLACFrame.pcmFramesRemaining;
        if (f->currentFLACFrame.header.bitsPerSample != bits || (total && rest + 1 > total - done)) { free(block); return -1; }
        if (rest && drflac_read_pcm_frames_s32(f, rest, block + channels) != rest) { free(block); return -1; }
        if (!kept(&f->currentFLACFrame, channels, bits)) { free(block); return -1; }
        count += rest;
        if (count * channels * 4 > room - size) { free(block); return -1; }
        for (uint64_t i = 0; i < count * channels; i++) block[i] >>= 32 - bits;
        memcpy(out + size, block, count * channels * 4);
        size += count * channels * 4;
        done += count;
    }
    free(block);
    return total && done < total ? -1 : (int64_t)size;
}

int64_t shim_read(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    drflac *f = whole(data, length) ? drflac_open_memory(data, length, NULL) : NULL;
    if (!f) return -1;
    int64_t size = f->sampleRate && f->bitsPerSample >= 4 && f->totalPCMFrameCount <= 1048000 / f->channels ? frames(f, out, room) : -1;
    drflac_close(f);
    return size;
}
