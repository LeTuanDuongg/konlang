// dr_wav with the result of std/audio: channels, rate, and the samples as doubles.
#define DR_WAV_IMPLEMENTATION
#define DR_WAV_NO_STDIO
#define DRWAV_MAX_SAMPLE_RATE 0xffffffff
#define DRWAV_MAX_CHANNELS 0xffff
#include "dr_wav.h"
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static uint32_t word(const uint8_t *at) { return at[0] | at[1] << 8 | at[2] << 16 | (uint32_t)at[3] << 24; }

// dr_wav makes the best of a file whose sizes are wrong. std/audio refuses it: every chunk must end inside the file and the last one
// at its end, with the format once and before the samples, and the numbers of the format must agree with each other.
static int exact(const uint8_t *data, uint64_t length) {
    uint64_t at = 12, format = 0, samples = 0;
    if (length < 44 || word(data) != 0x46464952 || word(data + 8) != 0x45564157 || word(data + 4) != length - 8) return 0;
    while (at < length) {
        if (length - at < 8) return 0;
        uint64_t size = word(data + at + 4), tag = word(data + at);
        at += 8;
        if (size + (size & 1) > length - at) return 0;
        if (tag == 0x20746d66) {
            if (format || size < 16) return 0;
            format = at;
        }
        if (tag == 0x61746164) {
            if (samples || !format) return 0;
            samples = at;
            uint64_t one = data[format + 14] / 8 * (data[format + 2] | data[format + 3] << 8);
            if (one != (uint64_t)(data[format + 12] | data[format + 13] << 8) || one * word(data + format + 4) != word(data + format + 8) || !one || size % one) return 0;
        }
        at += size + (size & 1);
    }
    return format && samples;
}

int64_t shim_read(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    drwav wav;
    if (!exact(data, length) || !drwav_init_memory(&wav, data, length, NULL)) return -1;
    int kind = wav.translatedFormatTag, bits = wav.bitsPerSample;
    uint64_t count = wav.totalPCMFrameCount * wav.channels, size = 6 + count * 8;
    int law = kind == DR_WAVE_FORMAT_ALAW || kind == DR_WAVE_FORMAT_MULAW;
    int known = kind == DR_WAVE_FORMAT_PCM ? bits == 8 || bits == 16 || bits == 24 || bits == 32 : kind == DR_WAVE_FORMAT_IEEE_FLOAT ? bits == 32 || bits == 64 : law && bits == 8;
    if (!known || size > room) { drwav_uninit(&wav); return -1; }
    memcpy(out, &wav.channels, 2);
    memcpy(out + 2, &wav.sampleRate, 4);
    uint8_t *raw = malloc(count * 8 + 8);
    double *to = malloc(count * 8 + 8);
    // As whole numbers, or as they are: std/audio divides by itself, for 8 and 16 bits with the largest one of each sign.
    if (law) drwav_read_pcm_frames_s16(&wav, wav.totalPCMFrameCount, (drwav_int16 *)raw);
    else if (kind == DR_WAVE_FORMAT_PCM && bits > 16) drwav_read_pcm_frames_s32(&wav, wav.totalPCMFrameCount, (drwav_int32 *)raw);
    else drwav_read_pcm_frames(&wav, wav.totalPCMFrameCount, raw);
    for (uint64_t i = 0; i < count; i++) {
        if (law) to[i] = ((int16_t *)raw)[i] / 32768.0;
        else if (kind == DR_WAVE_FORMAT_IEEE_FLOAT) {
            to[i] = bits == 32 ? ((float *)raw)[i] : ((double *)raw)[i];
            if (!isfinite(to[i])) to[i] = 0;
        } else if (bits == 8) to[i] = (raw[i] - 128) / 128.0;
        else if (bits == 16) to[i] = ((int16_t *)raw)[i] / (((int16_t *)raw)[i] < 0 ? 32768.0 : 32767.0);
        else to[i] = ((int32_t *)raw)[i] / 2147483648.0;
    }
    memcpy(out + 6, to, count * 8);
    free(raw);
    free(to);
    drwav_uninit(&wav);
    return size;
}
