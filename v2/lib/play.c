/* What a game library and its play host share (std/play.kon, std/play_host.kon): the input of the current tick, the
   last frame the game drew, its events, inspector rows and reported numbers. The host owns the table; a game library
   gets it through kon_gp_attach (hot_reload.c calls it at every load, after kon_hot_share), so it outlives reloads.
   A game run without a host writes into its own table and nothing reads it. One thread. */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#define KON_PLAY_EXPORT __declspec(dllexport)
#else
#define KON_PLAY_EXPORT __attribute__((visibility("default")))
#endif

enum { PLAY_EVENTS = 64, PLAY_EVENT_BYTES = 120, PLAY_ROWS = 256, PLAY_NUMBERS = 16, PLAY_TYPED = 64 };

/* The same layout as play_channel.h's KonInspectEntity. */
typedef struct {
    uint32_t entity_id, generation, kind;
    int32_t hp;
    float x, y, z;
    uint32_t tag;
} KonPlayEntity;

typedef struct KonPlay {
    uint64_t size;
    uint64_t tick, buttons;
    float move_x, move_y, look_dx, look_dy;
    uint32_t mouse, hosted, draw, pad;
    uint8_t *pixels;
    uint64_t pixel_capacity, frames;
    uint32_t width, height;
    uint32_t event_count;
    uint64_t events_total;
    uint32_t event_length[PLAY_EVENTS];
    char events[PLAY_EVENTS][PLAY_EVENT_BYTES];
    uint64_t row_count;
    KonPlayEntity rows[PLAY_ROWS];
    uint64_t state_hash;
    double numbers[PLAY_NUMBERS];
    /* The pointer in frame pixels (-1, -1: none), the wheel, the menu keys pressed and the text typed in this tick. */
    int32_t pointer_x, pointer_y, wheel;
    uint32_t ui_keys, typed_length;
    uint8_t typed[PLAY_TYPED];
    /* The widgets of the last frame (ui_layout.kon's encodeTree). */
    uint8_t *widgets;
    uint64_t widget_capacity, widget_length;
} KonPlay;

static KonPlay own = {.size = sizeof(KonPlay), .pointer_x = -1, .pointer_y = -1};
static KonPlay *play = &own;

KonPlay *kon_gp_table(void) { return &own; }
KON_PLAY_EXPORT void kon_gp_attach(KonPlay *host) {
    if (host && host->size == sizeof(KonPlay)) play = host;
}

/* --- game side --- */
int32_t kon_gp_hosted(void) { return (int32_t)play->hosted; }
uint64_t kon_gp_input_tick(void) { return play->tick; }
uint64_t kon_gp_input_buttons(void) { return play->buttons; }
float kon_gp_input_move_x(void) { return play->move_x; }
float kon_gp_input_move_y(void) { return play->move_y; }
float kon_gp_input_look_dx(void) { return play->look_dx; }
float kon_gp_input_look_dy(void) { return play->look_dy; }
uint32_t kon_gp_input_mouse(void) { return play->mouse; }
/* Whether the host shows or keeps this tick's frame: draw it then. */
int32_t kon_gp_input_draw(void) { return (int32_t)play->draw; }

/* Copies a frame of width*height RGBA pixels. 0 on success. */
int32_t kon_gp_present(const uint8_t *rgba, uint64_t bytes, uint32_t width, uint32_t height) {
    /* width * height fits in 64 bits; times 4 may not (third attack, 2026-12-21: Image.width and height are pub, and
       a wrapped size let a 4-byte image through while the host kept the huge width and height). */
    uint64_t pixels = (uint64_t)width * height;
    if (pixels > UINT64_MAX / 4) return 1;
    uint64_t need = pixels * 4;
    if (!rgba || bytes < need || need == 0) return 1;
    if (play->pixel_capacity < need) {
        uint8_t *grown = realloc(play->pixels, need);
        if (!grown) return 2;
        play->pixels = grown;
        play->pixel_capacity = need;
    }
    memcpy(play->pixels, rgba, need);
    play->width = width;
    play->height = height;
    play->frames++;
    return 0;
}

/* Keeps the last PLAY_EVENTS events, each cut to PLAY_EVENT_BYTES-1 bytes. */
void kon_gp_event(const uint8_t *text, uint64_t bytes) {
    if (play->event_count == PLAY_EVENTS) {
        memmove(play->events[0], play->events[1], sizeof play->events[0] * (PLAY_EVENTS - 1));
        memmove(play->event_length, play->event_length + 1, sizeof play->event_length[0] * (PLAY_EVENTS - 1));
        play->event_count--;
    }
    uint32_t at = play->event_count++;
    uint64_t n = bytes < PLAY_EVENT_BYTES - 1 ? bytes : PLAY_EVENT_BYTES - 1;
    if (n) memcpy(play->events[at], text, n);
    play->events[at][n] = 0;
    play->event_length[at] = (uint32_t)n;
    play->events_total++;
}

/* The same, a byte at a time, for Kon text. */
static uint8_t pending[PLAY_EVENT_BYTES];
static uint32_t pending_length;
void kon_gp_event_reset(void) { pending_length = 0; }
void kon_gp_event_byte(uint8_t value) { if (pending_length < PLAY_EVENT_BYTES - 1) pending[pending_length++] = value; }
void kon_gp_event_push(void) { kon_gp_event(pending, pending_length); pending_length = 0; }

int32_t kon_gp_inspect(const KonPlayEntity *rows, uint64_t count) {
    if (count > PLAY_ROWS) count = PLAY_ROWS;
    if (count && rows) memcpy(play->rows, rows, count * sizeof *rows);
    play->row_count = count;
    return 0;
}

void kon_gp_set_state(uint64_t hash) { play->state_hash = hash; }
void kon_gp_set_number(int32_t which, double value) {
    if (which >= 0 && which < PLAY_NUMBERS) play->numbers[which] = value;
}

int32_t kon_gp_pointer_x(void) { return play->pointer_x; }
int32_t kon_gp_pointer_y(void) { return play->pointer_y; }
int32_t kon_gp_wheel(void) { return play->wheel; }
uint32_t kon_gp_ui_keys(void) { return play->ui_keys; }
uint32_t kon_gp_typed_length(void) { return play->typed_length; }
uint8_t kon_gp_typed_at(uint32_t at) { return at < play->typed_length ? play->typed[at] : 0; }
int32_t kon_gp_widgets(const uint8_t *bytes, uint64_t length) {
    if (play->widget_capacity < length) {
        uint8_t *grown = realloc(play->widgets, length);
        if (!grown) return 1;
        play->widgets = grown;
        play->widget_capacity = length;
    }
    if (length) memcpy(play->widgets, bytes, length);
    play->widget_length = length;
    return 0;
}

/* --- host side: reads its own table, which the game writes through kon_gp_attach --- */
void kon_gp_host_mark(void) { own.hosted = 1; }
void kon_gp_set_input(uint64_t tick, uint64_t buttons, float move_x, float move_y, float look_dx, float look_dy,
                      uint32_t mouse, int32_t draw) {
    own.tick = tick;
    own.buttons = buttons;
    own.move_x = move_x;
    own.move_y = move_y;
    own.look_dx = look_dx;
    own.look_dy = look_dy;
    own.mouse = mouse;
    own.draw = draw != 0;
}
void kon_gp_set_pointer(int32_t x, int32_t y, int32_t wheel, uint32_t keys) {
    own.pointer_x = x;
    own.pointer_y = y;
    own.wheel = wheel;
    own.ui_keys = keys;
    own.typed_length = 0;
}
void kon_gp_typed_add(uint8_t byte) { if (own.typed_length < PLAY_TYPED) own.typed[own.typed_length++] = byte; }
uint64_t kon_gp_widgets_length(void) { return own.widget_length; }
uint64_t kon_gp_widgets_copy(uint8_t *dst, uint64_t capacity) {
    uint64_t have = own.widget_length < capacity ? own.widget_length : capacity;
    if (have) memcpy(dst, own.widgets, have);
    return have;
}
uint32_t kon_gp_frame_width(void) { return own.width; }
uint32_t kon_gp_frame_height(void) { return own.height; }
uint64_t kon_gp_frames(void) { return own.frames; }
/* Copies the last frame into dst; the bytes copied. */
uint64_t kon_gp_frame_copy(uint8_t *dst, uint64_t capacity) {
    uint64_t have = (uint64_t)own.width * own.height * 4;
    if (!own.pixels || !dst) return 0;
    if (have > capacity) have = capacity;
    memcpy(dst, own.pixels, have);
    return have;
}
uint32_t kon_gp_event_count(void) { return own.event_count; }
uint64_t kon_gp_events_total(void) { return own.events_total; }
uint32_t kon_gp_event_length(uint32_t at) { return at < own.event_count ? own.event_length[at] : 0; }
uint8_t kon_gp_event_at(uint32_t at, uint32_t index) {
    return at < own.event_count && index < own.event_length[at] ? (uint8_t)own.events[at][index] : 0;
}
void kon_gp_events_clear(void) { own.event_count = 0; }
uint64_t kon_gp_row_count(void) { return own.row_count; }
KonPlayEntity kon_gp_row_at(uint64_t at) {
    KonPlayEntity none = {0};
    return at < own.row_count ? own.rows[at] : none;
}
uint64_t kon_gp_state(void) { return own.state_hash; }
double kon_gp_number(int32_t which) { return which >= 0 && which < PLAY_NUMBERS ? own.numbers[which] : 0.0; }
