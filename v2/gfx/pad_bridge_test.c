// Drives the gamepad bridge with a fake device: field order, missing pads and the retry delay.
// clang -O2 v2/gfx/pad_bridge_test.c -luser32 -lgdi32 -lwinmm
#include <stddef.h>
#include "kon_gfx.c"

static int calls, connected = 1;
static DWORD WINAPI fake(DWORD index, PadState *state) {
    ++calls;
    if (!connected || index != 2) return ERROR_DEVICE_NOT_CONNECTED;
    *state = (PadState){7, 0xF3FF, 11, 255, -32768, 32767, -5, 6};
    return ERROR_SUCCESS;
}

int main(void) {
    /* The real XINPUT_STATE is 16 bytes with the pad at offset 4. */
    if (sizeof(PadState) != 16 || offsetof(PadState, buttons) != 4 || offsetof(PadState, right_y) != 14) return 1;
    pad_loaded = 1;
    pad_read = fake;
    if (!kon_gfx_pad_poll(2)) return 2;
    const int32_t want[8] = {0xF3FF, -32768, 32767, -5, 6, 11, 255, 0};
    for (int i = 0; i < 8; ++i) if (kon_gfx_pad_field(i) != want[i]) return 3;
    /* An empty slot clears the fields and is not asked again at once. */
    if (kon_gfx_pad_poll(0) || kon_gfx_pad_field(0)) return 4;
    int before = calls;
    if (kon_gfx_pad_poll(0) || calls != before) return 5;
    pad_retry[0] = 0;
    kon_gfx_pad_poll(0);
    if (calls != before + 1) return 6;
    /* Unplugging a pad reads as absent. */
    connected = 0;
    if (kon_gfx_pad_poll(2) || kon_gfx_pad_field(6)) return 7;
    if (kon_gfx_pad_poll(-1) || kon_gfx_pad_poll(4)) return 8;
    pad_read = NULL;
    pad_retry[1] = 0;
    if (kon_gfx_pad_poll(1)) return 9;
    puts("pad bridge ok");
    return 0;
}
