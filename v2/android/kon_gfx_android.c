/* gfx bridge for Android: the same calls as v2/gfx/kon_gfx.c, on a NativeActivity.
   The frame is drawn at a whole-number scale into a buffer of the screen's shape and the system stretches that to
   the screen. A finger on the picture is the mouse, or mouse look while look is on. On-screen controls come from
   KON_CONTROLS, set per program by build.js: "pad" for a direction pad that holds both arrows and WASD, "wasd" for
   one that holds only WASD, and label=code for a button, where a code
   of 1000 or more is that mouse button, for example "pad,J=32,M=77".
   shortcut: the navigation bar stays visible, because hiding it needs a Java call on the UI thread. */
#include <android/log.h>
#include <android/window.h>
#include <android_native_app_glue.h>
#include <SLES/OpenSLES.h>
#include <SLES/OpenSLES_Android.h>
#include <pthread.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#ifdef KON_VULKAN
#include "vulkan_host.h"
#endif

#ifndef KON_CONTROLS
#define KON_CONTROLS ""
#endif

enum { EVENT_CLOSE = 1, EVENT_KEY_DOWN, EVENT_KEY_UP, EVENT_MOUSE_MOVE, EVENT_MOUSE_DOWN, EVENT_MOUSE_UP };
enum { KEY_UP = 38, KEY_DOWN = 40, KEY_LEFT = 37, KEY_RIGHT = 39, KEY_ESCAPE = 27 };
enum { CONTROL_LIMIT = 12, FINGER_LIMIT = 10, MOUSE_CODE = 1000 };

extern int main(void);

static struct android_app *application;
static uint32_t *frame;
static int32_t frame_width, frame_height;
static uint8_t title[1025];
static uint32_t title_length;

void kon_gfx_title_byte(uint8_t value) { if (title_length < 1024) title[title_length++] = value; }

void kon_gfx_put(uint64_t index, uint32_t color) {
    if (frame && index < (uint64_t)frame_width * (uint64_t)frame_height) frame[index] = color;
}

int32_t kon_gfx_shot_requested(void) { return 0; }
int32_t kon_gfx_save_shot(void) { return -1; }

typedef struct { int32_t kind, code, x, y; } Event;
#define QUEUE 512
static Event queue_items[QUEUE];
static uint32_t queue_head, queue_count;
static Event current;

static void enqueue(int32_t kind, int32_t code, int32_t x, int32_t y) {
    if (queue_count == QUEUE) return;
    Event *slot = &queue_items[(queue_head + queue_count) % QUEUE];
    slot->kind = kind; slot->code = code; slot->x = x; slot->y = y;
    queue_count++;
}

/* Layout, in buffer pixels. */
typedef struct { int32_t x, y, radius, code; char label; } Control;
static Control controls[CONTROL_LIMIT];
static int control_count;
static int has_pad, pad_arrows = 1;
static int32_t pad_x, pad_y, pad_radius;
static int32_t buffer_width, buffer_height, window_width, window_height;
static int32_t view_x, view_y, view_scale;
static uint32_t *overlay;

/* 5x7 capitals and digits, one byte per row. */
static const uint8_t glyphs[36][7] = {
    {14,17,19,21,25,17,14},{4,12,4,4,4,4,14},{14,17,1,2,4,8,31},{31,2,4,2,1,17,14},{2,6,10,18,31,2,2},{31,16,30,1,1,17,14},
    {6,8,16,30,17,17,14},{31,1,2,4,8,8,8},{14,17,17,14,17,17,14},{14,17,17,15,1,2,12},
    {14,17,17,31,17,17,17},{30,17,17,30,17,17,30},{14,17,16,16,16,17,14},{28,18,17,17,17,18,28},{31,16,16,30,16,16,31},{31,16,16,30,16,16,16},
    {14,17,16,23,17,17,15},{17,17,17,31,17,17,17},{14,4,4,4,4,4,14},{7,2,2,2,2,18,12},{17,18,20,24,20,18,17},{16,16,16,16,16,16,31},
    {17,27,21,21,17,17,17},{17,17,25,21,19,17,17},{14,17,17,17,17,17,14},{30,17,17,30,16,16,16},{14,17,17,17,21,18,13},{30,17,17,30,20,18,17},
    {15,16,16,14,1,1,30},{31,4,4,4,4,4,4},{17,17,17,17,17,17,14},{17,17,17,17,17,10,4},{17,17,17,21,21,21,10},{17,17,10,4,10,17,17},
    {17,17,10,4,4,4,4},{31,1,2,4,8,16,31},
};

static void overlay_disc(int32_t cx, int32_t cy, int32_t radius, uint32_t color) {
    for (int32_t y = cy - radius; y <= cy + radius; y++) {
        if (y < 0 || y >= buffer_height) continue;
        for (int32_t x = cx - radius; x <= cx + radius; x++) {
            if (x < 0 || x >= buffer_width) continue;
            int32_t dx = x - cx, dy = y - cy;
            if (dx * dx + dy * dy <= radius * radius) overlay[y * buffer_width + x] = color;
        }
    }
}

static void overlay_block(int32_t left, int32_t top, int32_t size, uint32_t color) {
    for (int32_t y = top; y < top + size; y++) {
        if (y < 0 || y >= buffer_height) continue;
        for (int32_t x = left; x < left + size; x++) if (x >= 0 && x < buffer_width) overlay[y * buffer_width + x] = color;
    }
}

static void overlay_glyph(const Control *control) {
    char letter = control->label;
    int index = letter >= '0' && letter <= '9' ? letter - '0' : letter >= 'A' && letter <= 'Z' ? letter - 'A' + 10 : -1;
    if (index < 0) return;
    int32_t size = control->radius / 6 > 0 ? control->radius / 6 : 1;
    for (int32_t row = 0; row < 7; row++) {
        for (int32_t column = 0; column < 5; column++) {
            if (glyphs[index][row] & (16 >> column)) {
                overlay_block(control->x + (column * 2 - 5) * size / 2, control->y + (row * 2 - 7) * size / 2, size, 0xE0FFFFFFu);
            }
        }
    }
}

static void read_controls(void) {
    control_count = 0;
    has_pad = 0;
    const char *at = KON_CONTROLS;
    while (*at) {
        if (strncmp(at, "pad", 3) == 0) { has_pad = 1; at += 3; }
        else if (strncmp(at, "wasd", 4) == 0) { has_pad = 1; pad_arrows = 0; at += 4; }
        else if (at[1] == '=' && control_count < CONTROL_LIMIT) {
            controls[control_count].label = at[0];
            controls[control_count].code = atoi(at + 2);
            control_count++;
            at += 2;
            while (*at >= '0' && *at <= '9') at++;
        } else break;
        if (*at == ',') at++;
    }
}

/* The buffer has the window's shape, with the frame at the largest whole scale up to about 720 lines. */
static void lay_out(void) {
    window_width = ANativeWindow_getWidth(application->window);
    window_height = ANativeWindow_getHeight(application->window);
    if (window_width <= 0 || window_height <= 0) return;
    int32_t scale = 720 / frame_height;
    if (scale < 1) scale = 1;
    view_scale = scale;
    int32_t tall = frame_height * scale;
    int32_t wide = (int32_t)((int64_t)tall * window_width / window_height);
    if (wide < frame_width * scale) {
        wide = frame_width * scale;
        tall = (int32_t)((int64_t)wide * window_height / window_width);
    }
    wide = (wide + 1) & ~1;
    buffer_width = wide;
    buffer_height = tall;
    view_x = (wide - frame_width * scale) / 2;
    view_y = (tall - frame_height * scale) / 2;
#ifdef KON_VULKAN
    drop_vulkan();
    if (window_width >= frame_width && window_height >= frame_height) {
        wide = buffer_width = window_width;
        tall = buffer_height = window_height;
        view_scale = wide/frame_width < tall/frame_height ? wide/frame_width : tall/frame_height;
        view_x = (wide-frame_width*view_scale)/2;
        view_y = (tall-frame_height*view_scale)/2;
    }
#else
    ANativeWindow_setBuffersGeometry(application->window, wide, tall, WINDOW_FORMAT_RGBX_8888);
#endif
    free(overlay);
    overlay = calloc((size_t)wide * (size_t)tall, 4);
    if (!overlay) return;
    pad_radius = tall * 22 / 100;
    pad_x = pad_radius + tall / 20;
    pad_y = tall - pad_radius - tall / 20;
    if (has_pad) {
        overlay_disc(pad_x, pad_y, pad_radius, 0x30FFFFFFu);
        overlay_disc(pad_x, pad_y, pad_radius / 3, 0x30FFFFFFu);
        int32_t mark = pad_radius / 5, near = pad_radius * 2 / 3;
        overlay_block(pad_x - mark / 2, pad_y - near - mark / 2, mark, 0xC0FFFFFFu);
        overlay_block(pad_x - mark / 2, pad_y + near - mark / 2, mark, 0xC0FFFFFFu);
        overlay_block(pad_x - near - mark / 2, pad_y - mark / 2, mark, 0xC0FFFFFFu);
        overlay_block(pad_x + near - mark / 2, pad_y - mark / 2, mark, 0xC0FFFFFFu);
    }
    /* Buttons fill from the bottom right, in columns of three. */
    int32_t radius = tall * 10 / 100, step = radius * 22 / 10;
    for (int i = 0; i < control_count; i++) {
        controls[i].radius = radius;
        controls[i].x = wide - radius - tall / 30 - (i / 3) * step;
        controls[i].y = tall - radius - tall / 30 - (i % 3) * step;
        overlay_disc(controls[i].x, controls[i].y, radius, 0x40FFFFFFu);
        overlay_glyph(&controls[i]);
    }
}

/* Touch: every finger is on the pad, on a button or on the picture. */
typedef struct { int32_t id, x, y, on_picture; } Finger;
static Finger fingers[FINGER_LIMIT];
static int finger_count;
static uint8_t keys[256];
static int32_t mouse_x, mouse_y, mouse_buttons;
static int32_t picture_finger = -1;
static int look_on;
static int32_t look_dx, look_dy, look_total_x, look_total_y;

static int inside(int32_t x, int32_t y, int32_t cx, int32_t cy, int32_t radius) {
    int32_t dx = x - cx, dy = y - cy;
    return dx * dx + dy * dy <= radius * radius;
}

static int on_control(int32_t x, int32_t y) {
    if (has_pad && inside(x, y, pad_x, pad_y, pad_radius * 5 / 4)) return 1;
    for (int i = 0; i < control_count; i++) if (inside(x, y, controls[i].x, controls[i].y, controls[i].radius * 5 / 4)) return 1;
    return 0;
}

/* What the fingers now hold, compared with what was held, gives the key and button events. */
static void update_held(void) {
    uint8_t want[256];
    int32_t want_buttons = 0;
    memset(want, 0, sizeof want);
    for (int f = 0; f < finger_count; f++) {
        const Finger *finger = &fingers[f];
        if (finger->on_picture) { if (!look_on && finger->id == picture_finger) want_buttons |= 1; continue; }
        if (has_pad && inside(finger->x, finger->y, pad_x, pad_y, pad_radius * 5 / 4)) {
            int32_t dx = finger->x - pad_x, dy = finger->y - pad_y, dead = pad_radius / 4;
            if (dx < -dead) { want[KEY_LEFT] = (uint8_t)pad_arrows; want['A'] = 1; }
            if (dx > dead) { want[KEY_RIGHT] = (uint8_t)pad_arrows; want['D'] = 1; }
            if (dy < -dead) { want[KEY_UP] = (uint8_t)pad_arrows; want['W'] = 1; }
            if (dy > dead) { want[KEY_DOWN] = (uint8_t)pad_arrows; want['S'] = 1; }
        }
        for (int i = 0; i < control_count; i++) {
            if (!inside(finger->x, finger->y, controls[i].x, controls[i].y, controls[i].radius * 5 / 4)) continue;
            if (controls[i].code >= MOUSE_CODE) want_buttons |= 1 << (controls[i].code - MOUSE_CODE);
            else if (controls[i].code < 256) want[controls[i].code] = 1;
        }
    }
    for (int code = 0; code < 256; code++) {
        if (want[code] && !keys[code]) enqueue(EVENT_KEY_DOWN, code, 0, 0);
        if (!want[code] && keys[code]) enqueue(EVENT_KEY_UP, code, 0, 0);
        keys[code] = want[code];
    }
    for (int which = 0; which < 2; which++) {
        int32_t bit = 1 << which;
        if ((want_buttons & bit) && !(mouse_buttons & bit)) enqueue(EVENT_MOUSE_DOWN, which, mouse_x, mouse_y);
        if (!(want_buttons & bit) && (mouse_buttons & bit)) enqueue(EVENT_MOUSE_UP, which, mouse_x, mouse_y);
    }
    mouse_buttons = want_buttons;
}

static void finger_to_buffer(AInputEvent *event, size_t index, int32_t *x, int32_t *y) {
    *x = window_width ? (int32_t)((int64_t)AMotionEvent_getX(event, index) * buffer_width / window_width) : 0;
    *y = window_height ? (int32_t)((int64_t)AMotionEvent_getY(event, index) * buffer_height / window_height) : 0;
}

static void set_mouse(const Finger *finger) {
    if (!view_scale) return;
    int32_t x = (finger->x - view_x) / view_scale, y = (finger->y - view_y) / view_scale;
    mouse_x = x < 0 ? 0 : x >= frame_width ? frame_width - 1 : x;
    mouse_y = y < 0 ? 0 : y >= frame_height ? frame_height - 1 : y;
    enqueue(EVENT_MOUSE_MOVE, 0, mouse_x, mouse_y);
}

static int32_t on_motion(AInputEvent *event) {
    int32_t action = AMotionEvent_getAction(event);
    int32_t kind = action & AMOTION_EVENT_ACTION_MASK;
    size_t acting = (size_t)((action & AMOTION_EVENT_ACTION_POINTER_INDEX_MASK) >> AMOTION_EVENT_ACTION_POINTER_INDEX_SHIFT);
    if (kind == AMOTION_EVENT_ACTION_CANCEL) {
        finger_count = 0;
        picture_finger = -1;
    } else if (kind == AMOTION_EVENT_ACTION_DOWN || kind == AMOTION_EVENT_ACTION_POINTER_DOWN) {
        if (finger_count < FINGER_LIMIT) {
            Finger *finger = &fingers[finger_count++];
            finger->id = AMotionEvent_getPointerId(event, acting);
            finger_to_buffer(event, acting, &finger->x, &finger->y);
            finger->on_picture = !on_control(finger->x, finger->y);
            if (finger->on_picture && picture_finger < 0) {
                picture_finger = finger->id;
                if (!look_on) set_mouse(finger);
            }
        }
    } else if (kind == AMOTION_EVENT_ACTION_UP || kind == AMOTION_EVENT_ACTION_POINTER_UP) {
        int32_t id = AMotionEvent_getPointerId(event, acting);
        for (int f = 0; f < finger_count; f++) {
            if (fingers[f].id != id) continue;
            fingers[f] = fingers[--finger_count];
            break;
        }
        if (id == picture_finger) picture_finger = -1;
    } else if (kind == AMOTION_EVENT_ACTION_MOVE) {
        size_t count = AMotionEvent_getPointerCount(event);
        for (size_t p = 0; p < count; p++) {
            int32_t id = AMotionEvent_getPointerId(event, p);
            for (int f = 0; f < finger_count; f++) {
                if (fingers[f].id != id) continue;
                int32_t x, y;
                finger_to_buffer(event, p, &x, &y);
                /* Look moves as a mouse would on the desktop, where one frame pixel is three screen pixels. */
                if (id == picture_finger && look_on && view_scale) {
                    look_total_x += (x - fingers[f].x) * 3 / view_scale;
                    look_total_y += (y - fingers[f].y) * 3 / view_scale;
                }
                fingers[f].x = x;
                fingers[f].y = y;
                if (id == picture_finger && !look_on) set_mouse(&fingers[f]);
            }
        }
    }
    update_held();
    return 1;
}

/* Keyboard, for devices that have one: letters, digits and arrows use the codes the desktop uses. */
static int32_t desktop_key(int32_t code) {
    if (code >= AKEYCODE_A && code <= AKEYCODE_Z) return code - AKEYCODE_A + 'A';
    if (code >= AKEYCODE_0 && code <= AKEYCODE_9) return code - AKEYCODE_0 + '0';
    switch (code) {
    case AKEYCODE_DPAD_UP: return KEY_UP;
    case AKEYCODE_DPAD_DOWN: return KEY_DOWN;
    case AKEYCODE_DPAD_LEFT: return KEY_LEFT;
    case AKEYCODE_DPAD_RIGHT: return KEY_RIGHT;
    case AKEYCODE_SPACE: return 32;
    case AKEYCODE_ENTER: return 13;
    case AKEYCODE_ESCAPE: return KEY_ESCAPE;
    default: return -1;
    }
}

static int32_t on_input(struct android_app *app, AInputEvent *event) {
    (void)app;
    int32_t type = AInputEvent_getType(event);
    if (type == AINPUT_EVENT_TYPE_MOTION) return on_motion(event);
    if (type != AINPUT_EVENT_TYPE_KEY) return 0;
    int32_t code = AKeyEvent_getKeyCode(event);
    int down = AKeyEvent_getAction(event) == AKEY_EVENT_ACTION_DOWN;
    if (code == AKEYCODE_BACK) {
        if (!down) enqueue(EVENT_CLOSE, 0, 0, 0);
        return 1;
    }
    int32_t key = desktop_key(code);
    if (key < 0) return 0;
    if (down && !keys[key]) enqueue(EVENT_KEY_DOWN, key, 0, 0);
    if (!down) enqueue(EVENT_KEY_UP, key, 0, 0);
    keys[key] = (uint8_t)down;
    return 1;
}

static void audio_pause(int paused);

static void on_command(struct android_app *app, int32_t command) {
    (void)app;
    switch (command) {
    case APP_CMD_INIT_WINDOW:
        if (frame) lay_out();
        audio_pause(0);
        break;
    case APP_CMD_TERM_WINDOW:
#ifdef KON_VULKAN
        drop_vulkan();
#endif
        audio_pause(1);
        finger_count = 0;
        picture_finger = -1;
        update_held();
        break;
    case APP_CMD_DESTROY:
        enqueue(EVENT_CLOSE, 0, 0, 0);
        break;
    default:
        break;
    }
}

static void pump(int wait_ms) {
    int events;
    struct android_poll_source *source;
    while (ALooper_pollOnce(wait_ms, NULL, &events, (void **)&source) >= 0) {
        if (source) source->process(application, source);
        if (application->destroyRequested) return;
        wait_ms = 0;
    }
}

int32_t kon_gfx_open(int32_t width, int32_t height, int32_t scale) {
    if (frame) return -2;
    if (width <= 0 || height <= 0 || scale <= 0) return -3;
    frame = malloc((size_t)width * (size_t)height * 4);
    if (!frame) return -4;
    frame_width = width;
    frame_height = height;
    read_controls();
    while (!application->window && !application->destroyRequested) pump(-1);
    if (application->window) lay_out();
    return 0;
}

void kon_gfx_close(void) { queue_count = 0; }

int32_t kon_gfx_event_code(void) { return current.code; }
int32_t kon_gfx_event_x(void) { return current.x; }
int32_t kon_gfx_event_y(void) { return current.y; }

/* Without a window the app is in the background, so the program waits here until it comes back. */
int32_t kon_gfx_poll(void) {
    pump(0);
    while (!application->window && !application->destroyRequested && !queue_count) pump(-1);
    if (application->destroyRequested && !queue_count) enqueue(EVENT_CLOSE, 0, 0, 0);
    if (!queue_count) { memset(&current, 0, sizeof current); return 0; }
    current = queue_items[queue_head];
    queue_head = (queue_head + 1) % QUEUE;
    queue_count--;
    return current.kind;
}

int32_t kon_gfx_present(void) {
    ANativeWindow *window = application->window;
    if (!window || !overlay) return 0;
    if (ANativeWindow_getWidth(window) != window_width || ANativeWindow_getHeight(window) != window_height) lay_out();
#ifdef KON_VULKAN
    if (!host.chain && !open_vulkan(window,buffer_width,buffer_height)) return -1;
    ANativeWindow_Buffer buffer={.bits=host.pixels,.width=buffer_width,.height=buffer_height,.stride=buffer_width};
#else
    ANativeWindow_Buffer buffer;
    if (ANativeWindow_lock(window, &buffer, NULL) != 0) return 0;
#endif
    int32_t wide = buffer.width < buffer_width ? buffer.width : buffer_width;
    int32_t tall = buffer.height < buffer_height ? buffer.height : buffer_height;
    uint32_t *target = buffer.bits;
    int32_t stride = buffer.stride;
    memset(target, 0, (size_t)buffer.height * (size_t)stride * 4);
    for (int32_t row = 0; row < frame_height; row++) {
        int32_t top = view_y + row * view_scale;
        if (top < 0 || top + view_scale > tall) continue;
        uint32_t *line = target + (size_t)top * stride + view_x;
        const uint32_t *from = frame + (size_t)row * frame_width;
        for (int32_t column = 0; column < frame_width; column++) {
            uint32_t pixel = from[column];
            pixel = 0xFF000000u | ((pixel & 0xFF) << 16) | (pixel & 0xFF00) | ((pixel >> 16) & 0xFF);
            for (int32_t i = 0; i < view_scale; i++) *line++ = pixel;
        }
        const uint32_t *first = target + (size_t)top * stride + view_x;
        for (int32_t i = 1; i < view_scale; i++) memcpy(target + (size_t)(top + i) * stride + view_x, first, (size_t)frame_width * view_scale * 4);
    }
    /* Controls blend over the picture; overlay pixels are 0xAARRGGBB with the same value in each color. */
    for (int32_t y = 0; y < tall; y++) {
        const uint32_t *over = overlay + (size_t)y * buffer_width;
        uint32_t *line = target + (size_t)y * stride;
        if (!has_pad && !control_count) break;
        for (int32_t x = 0; x < wide; x++) {
            uint32_t mark = over[x];
            if (!mark) continue;
            uint32_t alpha = mark >> 24, keep = 255 - alpha, pixel = line[x];
            uint32_t red = ((pixel & 0xFF) * keep + 255 * alpha) / 255;
            uint32_t green = (((pixel >> 8) & 0xFF) * keep + 255 * alpha) / 255;
            uint32_t blue = (((pixel >> 16) & 0xFF) * keep + 255 * alpha) / 255;
            line[x] = 0xFF000000u | red | (green << 8) | (blue << 16);
        }
    }
#ifdef KON_VULKAN
    return present_vulkan();
#else
    ANativeWindow_unlockAndPost(window);
    return 0;
#endif
}

int32_t kon_gfx_key(int32_t code) { return code >= 0 && code < 256 ? keys[code] : 0; }
int32_t kon_gfx_mouse_x(void) { return mouse_x; }
int32_t kon_gfx_mouse_y(void) { return mouse_y; }
int32_t kon_gfx_mouse_buttons(void) { return mouse_buttons; }

void kon_gfx_look_enable(int32_t on) { look_on = on; }

void kon_gfx_look_update(void) {
    look_dx = look_total_x;
    look_dy = look_total_y;
    look_total_x = 0;
    look_total_y = 0;
}

int32_t kon_gfx_look_x(void) { return look_dx; }
int32_t kon_gfx_look_y(void) { return look_dy; }

/* Waits for the next frame of a fixed rate; a late frame does not try to catch up. */
void kon_gfx_sync(int32_t rate) {
    static int64_t next_frame;
    if (rate <= 0) return;
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    int64_t step = 1000000000 / rate;
    int64_t at = (int64_t)now.tv_sec * 1000000000 + now.tv_nsec;
    if (!next_frame) next_frame = at;
    next_frame += step;
    int64_t left = next_frame - at;
    if (left <= 0) { if (-left > step) next_frame = at; return; }
    struct timespec wait = { (time_t)(left / 1000000000), (long)(left % 1000000000) };
    nanosleep(&wait, NULL);
}

/* Audio: mono 16-bit samples pushed one at a time from Kon into a ring; OpenSL ES takes them from its own thread. */
#define AUDIO_RATE 22050
#define AUDIO_RING 8192
#define AUDIO_TARGET 1800
#define AUDIO_BUFFERS 3
#define AUDIO_BUFFER_SAMPLES 512
static int16_t audio_ring[AUDIO_RING];
static uint32_t audio_read, audio_write, audio_count;
static pthread_mutex_t audio_lock = PTHREAD_MUTEX_INITIALIZER;
static int16_t audio_buffers[AUDIO_BUFFERS][AUDIO_BUFFER_SAMPLES];
static int audio_next;
static SLObjectItf audio_engine, audio_mix, audio_player;
static SLPlayItf audio_play;
static SLAndroidSimpleBufferQueueItf audio_queue;

static void audio_feed(SLAndroidSimpleBufferQueueItf queue, void *unused) {
    (void)unused;
    int16_t *target = audio_buffers[audio_next];
    audio_next = (audio_next + 1) % AUDIO_BUFFERS;
    pthread_mutex_lock(&audio_lock);
    for (int i = 0; i < AUDIO_BUFFER_SAMPLES; i++) {
        if (audio_count) {
            target[i] = audio_ring[audio_read];
            audio_read = (audio_read + 1) % AUDIO_RING;
            audio_count--;
        } else target[i] = 0;
    }
    pthread_mutex_unlock(&audio_lock);
    (*queue)->Enqueue(queue, target, AUDIO_BUFFER_SAMPLES * 2);
}

static void audio_pause(int paused) {
    if (audio_play) (*audio_play)->SetPlayState(audio_play, paused ? SL_PLAYSTATE_PAUSED : SL_PLAYSTATE_PLAYING);
}

void kon_gfx_audio_close(void) {
    if (audio_player) { (*audio_player)->Destroy(audio_player); audio_player = NULL; }
    if (audio_mix) { (*audio_mix)->Destroy(audio_mix); audio_mix = NULL; }
    if (audio_engine) { (*audio_engine)->Destroy(audio_engine); audio_engine = NULL; }
    audio_play = NULL;
    audio_queue = NULL;
}

/* 0, or -1 when no device could be opened; sound is then silently discarded. */
int32_t kon_gfx_audio_open(void) {
    if (audio_play) return 0;
    SLEngineItf engine;
    if (slCreateEngine(&audio_engine, 0, NULL, 0, NULL, NULL) != SL_RESULT_SUCCESS) return -1;
    if ((*audio_engine)->Realize(audio_engine, SL_BOOLEAN_FALSE) != SL_RESULT_SUCCESS) goto failed;
    if ((*audio_engine)->GetInterface(audio_engine, SL_IID_ENGINE, &engine) != SL_RESULT_SUCCESS) goto failed;
    if ((*engine)->CreateOutputMix(engine, &audio_mix, 0, NULL, NULL) != SL_RESULT_SUCCESS) goto failed;
    if ((*audio_mix)->Realize(audio_mix, SL_BOOLEAN_FALSE) != SL_RESULT_SUCCESS) goto failed;
    SLDataLocator_AndroidSimpleBufferQueue from = { SL_DATALOCATOR_ANDROIDSIMPLEBUFFERQUEUE, AUDIO_BUFFERS };
    SLDataFormat_PCM format = { SL_DATAFORMAT_PCM, 1, AUDIO_RATE * 1000, SL_PCMSAMPLEFORMAT_FIXED_16, SL_PCMSAMPLEFORMAT_FIXED_16, SL_SPEAKER_FRONT_CENTER, SL_BYTEORDER_LITTLEENDIAN };
    SLDataSource source = { &from, &format };
    SLDataLocator_OutputMix to = { SL_DATALOCATOR_OUTPUTMIX, audio_mix };
    SLDataSink sink = { &to, NULL };
    const SLInterfaceID wanted[] = { SL_IID_BUFFERQUEUE };
    const SLboolean required[] = { SL_BOOLEAN_TRUE };
    if ((*engine)->CreateAudioPlayer(engine, &audio_player, &source, &sink, 1, wanted, required) != SL_RESULT_SUCCESS) goto failed;
    if ((*audio_player)->Realize(audio_player, SL_BOOLEAN_FALSE) != SL_RESULT_SUCCESS) goto failed;
    if ((*audio_player)->GetInterface(audio_player, SL_IID_PLAY, &audio_play) != SL_RESULT_SUCCESS) goto failed;
    if ((*audio_player)->GetInterface(audio_player, SL_IID_BUFFERQUEUE, &audio_queue) != SL_RESULT_SUCCESS) goto failed;
    if ((*audio_queue)->RegisterCallback(audio_queue, audio_feed, NULL) != SL_RESULT_SUCCESS) goto failed;
    (*audio_play)->SetPlayState(audio_play, SL_PLAYSTATE_PLAYING);
    for (int i = 0; i < AUDIO_BUFFERS; i++) audio_feed(audio_queue, NULL);
    return 0;
failed:
    kon_gfx_audio_close();
    return -1;
}

/* How many samples Kon should push now to keep the ring at its target. */
int32_t kon_gfx_audio_room(void) {
    if (!audio_play) return 0;
    pthread_mutex_lock(&audio_lock);
    int32_t room = AUDIO_TARGET - (int32_t)audio_count;
    pthread_mutex_unlock(&audio_lock);
    return room > 0 ? room : 0;
}

void kon_gfx_audio_put(int32_t sample) {
    if (!audio_play) return;
    if (sample > 32767) sample = 32767;
    if (sample < -32768) sample = -32768;
    pthread_mutex_lock(&audio_lock);
    if (audio_count < AUDIO_RING) {
        audio_ring[audio_write] = (int16_t)sample;
        audio_write = (audio_write + 1) % AUDIO_RING;
        audio_count++;
    }
    pthread_mutex_unlock(&audio_lock);
}

/* Sound stays mono here, so the Kon mixer falls back to one channel. No gamepad support yet. */
int32_t kon_gfx_audio_open_stereo(int32_t rate) { (void)rate; return -1; }
int32_t kon_gfx_audio_dry(void) { return 0; }
void kon_gfx_audio_put_stereo(int32_t left, int32_t right) { kon_gfx_audio_put((left + right) / 2); }
int32_t kon_gfx_pad_poll(int32_t index) { (void)index; return 0; }
int32_t kon_gfx_pad_field(int32_t which) { (void)which; return 0; }

/* The Kon program's main runs on the app's thread. The process ends with it, so a new launch starts clean. */
void android_main(struct android_app *app) {
    application = app;
    app->onAppCmd = on_command;
    app->onInputEvent = on_input;
    ANativeActivity_setWindowFlags(app->activity, AWINDOW_FLAG_FULLSCREEN | AWINDOW_FLAG_KEEP_SCREEN_ON, 0);
    int status = main();
#ifdef KON_VULKAN
    drop_vulkan();
#endif
    if (status != 0) __android_log_print(ANDROID_LOG_ERROR, "kon", "main returned %d", status);
    kon_gfx_audio_close();
    ANativeActivity_finish(app->activity);
    while (!app->destroyRequested) pump(-1);
    exit(0);
}
