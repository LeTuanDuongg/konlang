/* Track N Kon Play shared host/game channel (inspector rows + replay/rewind checkpoints).
   Compiled into kon_play_shared.dll alongside engine_win32.c so both kon_play.exe
   and every hot-reloaded game DLL share one process-wide channel with zero core edits. */
#include <stdint.h>
#include <string.h>

#include "play_channel.h"

#define INSPECT_MAX 256u
#define SNAPSHOT_MAX 65536u

typedef struct {
    KonInspectEntity rows[INSPECT_MAX];
    uint64_t row_count;

    uint64_t input_tick;
    uint64_t input_buttons;
    int32_t input_x;
    int32_t input_y;

    uint8_t checkpoint[SNAPSHOT_MAX];
    uint64_t checkpoint_len;
    uint64_t last_checksum;
    uint64_t last_tick;

    uint8_t restore[SNAPSHOT_MAX];
    uint64_t restore_len;
    uint64_t restore_tick;
    int32_t has_restore;
} PlayChannelState;

static PlayChannelState g_play;

void kon_play_channel_reset(void) {
    memset(&g_play, 0, sizeof(g_play));
}

int32_t kon_play_inspect_publish(const void *rows, uint64_t count) {
    if (count > 0 && !rows) return -1;
    uint64_t take = count > INSPECT_MAX ? INSPECT_MAX : count;
    if (take > 0) memcpy(g_play.rows, rows, (size_t)(take * sizeof(KonInspectEntity)));
    g_play.row_count = take;
    return 0;
}

uint64_t kon_play_inspect_count(void) { return g_play.row_count; }

KonInspectEntity kon_play_inspect_at(uint64_t index) {
    if (index >= g_play.row_count) {
        KonInspectEntity empty = {0};
        return empty;
    }
    return g_play.rows[index];
}

void kon_play_set_input(uint64_t tick, uint64_t buttons, int32_t x, int32_t y) {
    g_play.input_tick = tick;
    g_play.input_buttons = buttons;
    g_play.input_x = x;
    g_play.input_y = y;
}

uint64_t kon_play_input_tick(void) { return g_play.input_tick; }
uint64_t kon_play_input_buttons(void) { return g_play.input_buttons; }
int32_t kon_play_input_x(void) { return g_play.input_x; }
int32_t kon_play_input_y(void) { return g_play.input_y; }

int32_t kon_play_publish_checkpoint(const void *bytes, uint64_t count, uint64_t checksum, uint64_t tick) {
    if (count > SNAPSHOT_MAX) return -1;
    if (count > 0 && !bytes) return -2;
    if (count > 0) memcpy(g_play.checkpoint, bytes, (size_t)count);
    g_play.checkpoint_len = count;
    g_play.last_checksum = checksum;
    g_play.last_tick = tick;
    return 0;
}

uint64_t kon_play_last_tick(void) { return g_play.last_tick; }
uint64_t kon_play_last_checksum(void) { return g_play.last_checksum; }
uint64_t kon_play_checkpoint_len(void) { return g_play.checkpoint_len; }

uint64_t kon_play_checkpoint_copy(void *dst, uint64_t capacity) {
    if (!dst || capacity < g_play.checkpoint_len) return 0;
    if (g_play.checkpoint_len > 0) memcpy(dst, g_play.checkpoint, (size_t)g_play.checkpoint_len);
    return g_play.checkpoint_len;
}

int32_t kon_play_request_restore(const void *bytes, uint64_t count, uint64_t tick) {
    if (count > SNAPSHOT_MAX) return -1;
    if (count > 0 && !bytes) return -2;
    if (count > 0) memcpy(g_play.restore, bytes, (size_t)count);
    g_play.restore_len = count;
    g_play.restore_tick = tick;
    g_play.has_restore = 1;
    return 0;
}

int32_t kon_play_has_restore(void) { return g_play.has_restore; }
uint64_t kon_play_restore_len(void) { return g_play.restore_len; }
uint64_t kon_play_restore_tick(void) { return g_play.restore_tick; }

uint64_t kon_play_take_restore(void *dst, uint64_t capacity) {
    if (!g_play.has_restore) return 0;
    uint64_t n = g_play.restore_len;
    if (!dst || capacity < n) return 0;
    if (n > 0) memcpy(dst, g_play.restore, (size_t)n);
    g_play.has_restore = 0;
    return n;
}
