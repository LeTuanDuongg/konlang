/* gfx bridge: one window, a 32-bit framebuffer, input events, and a frame clock.
   OS calls only; all drawing and application logic is in gfx.kon.
   Windows only for now: elsewhere kon_gfx_open reports -1 (unsupported).
   shortcut: one window per process; a second open reports -2.
   shortcut: scalar arguments only, because V2 FFI cannot pass pointers to Kon data yet. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum { EVENT_CLOSE = 1, EVENT_KEY_DOWN, EVENT_KEY_UP, EVENT_MOUSE_MOVE, EVENT_MOUSE_DOWN, EVENT_MOUSE_UP };

/* Pixels are 0xAARRGGBB, top row first. */
static uint32_t *frame;
static int32_t frame_width, frame_height;
static uint8_t pending_title[1025];
static uint32_t pending_length;

void kon_gfx_title_byte(uint8_t value) { if (pending_length < 1024) pending_title[pending_length++] = value; }

void kon_gfx_put(uint64_t index, uint32_t color) {
    if (frame && index < (uint64_t)frame_width * (uint64_t)frame_height) frame[index] = color;
}

int32_t kon_gfx_shot_requested(void) { return getenv("KON_GFX_DEMO_SHOT") != NULL; }

int32_t kon_gfx_save_shot(void) {
    const char *name = getenv("KON_GFX_DEMO_SHOT");
    if (!name || !frame) return -1;
    FILE *file = fopen(name, "wb");
    if (!file) return -2;
    uint32_t bytes = (uint32_t)frame_width * (uint32_t)frame_height * 4;
    uint8_t header[54] = {'B', 'M'};
    uint32_t total = bytes + 54, offset = 54, info = 40, planes_bits = 1u | (32u << 16);
    int32_t top_down = -frame_height;
    memcpy(header + 2, &total, 4);
    memcpy(header + 10, &offset, 4);
    memcpy(header + 14, &info, 4);
    memcpy(header + 18, &frame_width, 4);
    memcpy(header + 22, &top_down, 4);
    memcpy(header + 26, &planes_bits, 4);
    memcpy(header + 34, &bytes, 4);
    int ok = fwrite(header, 1, 54, file) == 54 && fwrite(frame, 1, bytes, file) == bytes;
    if (fclose(file) != 0) ok = 0;
    return ok ? 0 : -3;
}

/* Audio: 16-bit samples pushed from Kon into a ring; a thread feeds the device. Mono at 22,050 Hz unless
   kon_gfx_audio_open_stereo asks for more. Sizes below are for mono and grow with the rate and channels.
   KON_GFX_MUTE keeps the same pacing without a device; KON_GFX_AUDIO_DUMP saves everything pushed
   as a WAV, and reports buffers that ran dry to stderr. */
#define AUDIO_RATE 22050
#define AUDIO_RING 8192
#define AUDIO_TARGET 1200
#define AUDIO_BUFFERS 4
#define AUDIO_BUFFER_SAMPLES 256
#define AUDIO_MAX_RATE 48000
#define AUDIO_MAX_BUFFER (AUDIO_BUFFER_SAMPLES * AUDIO_MAX_RATE / AUDIO_RATE * 2)
static int32_t audio_rate = AUDIO_RATE, audio_channels = 1;
static int16_t audio_ring[AUDIO_RING];
static uint32_t audio_read, audio_write, audio_count;
static int16_t *audio_dump;
static uint64_t audio_dump_count, audio_dump_capacity;
static uint64_t audio_dry;
static int audio_started;

static void audio_dump_put(int16_t sample) {
    if (!getenv("KON_GFX_AUDIO_DUMP")) return;
    if (audio_dump_count == audio_dump_capacity) {
        uint64_t capacity = audio_dump_capacity ? audio_dump_capacity * 2 : 65536;
        int16_t *grown = realloc(audio_dump, (size_t)capacity * 2);
        if (!grown) return;
        audio_dump = grown;
        audio_dump_capacity = capacity;
    }
    audio_dump[audio_dump_count++] = sample;
}

static void audio_dump_save(void) {
    const char *name = getenv("KON_GFX_AUDIO_DUMP");
    if (!name || !audio_dump) return;
    FILE *file = fopen(name, "wb");
    if (!file) return;
    uint32_t bytes = (uint32_t)audio_dump_count * 2, riff = bytes + 36, chunk = 16, rate = (uint32_t)audio_rate, byte_rate = rate * (uint32_t)audio_channels * 2;
    uint16_t format = 1, channels = (uint16_t)audio_channels, align = (uint16_t)(channels * 2), bits = 16;
    fwrite("RIFF", 1, 4, file); fwrite(&riff, 4, 1, file); fwrite("WAVEfmt ", 1, 8, file);
    fwrite(&chunk, 4, 1, file); fwrite(&format, 2, 1, file); fwrite(&channels, 2, 1, file);
    fwrite(&rate, 4, 1, file); fwrite(&byte_rate, 4, 1, file); fwrite(&align, 2, 1, file); fwrite(&bits, 2, 1, file);
    fwrite("data", 1, 4, file); fwrite(&bytes, 4, 1, file); fwrite(audio_dump, 2, (size_t)audio_dump_count, file);
    fclose(file);
    // One number a time and no fprintf: Kon's own C library (v2/runtime/kon/crt*.kon) has just these.
    char text[64];
    snprintf(text, sizeof text, "kon_gfx audio: %llu samples, ", (unsigned long long)audio_dump_count);
    fputs(text, stderr);
    snprintf(text, sizeof text, "%llu dry buffers\n", (unsigned long long)audio_dry);
    fputs(text, stderr);
}

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <mmsystem.h>

typedef struct { int32_t kind, code, x, y; } Event;
#define QUEUE 512
static Event queue_items[QUEUE];
static uint32_t queue_head, queue_count;
static HWND window;
static int32_t logical_width, logical_height;
static uint8_t keys[256];
static int32_t mouse_x, mouse_y, mouse_buttons;
static LARGE_INTEGER next_frame, frequency;
static Event current;

static void enqueue(int32_t kind, int32_t code, int32_t x, int32_t y) {
    if (queue_count == QUEUE) return;
    Event *slot = &queue_items[(queue_head + queue_count) % QUEUE];
    slot->kind = kind; slot->code = code; slot->x = x; slot->y = y;
    queue_count++;
}

/* Window coordinates to framebuffer coordinates, whatever the window's size is. */
static void logical_point(HWND handle, LPARAM value, int32_t *x, int32_t *y) {
    RECT client;
    GetClientRect(handle, &client);
    int32_t wide = client.right > 0 ? client.right : 1, tall = client.bottom > 0 ? client.bottom : 1;
    *x = (int32_t)(short)LOWORD(value) * logical_width / wide;
    *y = (int32_t)(short)HIWORD(value) * logical_height / tall;
}

static void button(HWND handle, LPARAM value, int32_t which, int down) {
    logical_point(handle, value, &mouse_x, &mouse_y);
    if (down) { mouse_buttons |= 1 << which; SetCapture(handle); }
    else { mouse_buttons &= ~(1 << which); if (!mouse_buttons) ReleaseCapture(); }
    enqueue(down ? EVENT_MOUSE_DOWN : EVENT_MOUSE_UP, which, mouse_x, mouse_y);
}

static LRESULT CALLBACK procedure(HWND handle, UINT message, WPARAM wide, LPARAM value) {
    switch (message) {
    case WM_CLOSE: enqueue(EVENT_CLOSE, 0, 0, 0); return 0;
    case WM_KEYDOWN: case WM_SYSKEYDOWN:
        if (wide < 256) keys[wide] = 1;
        if (!(value & (1 << 30))) enqueue(EVENT_KEY_DOWN, (int32_t)wide, 0, 0);
        break;
    case WM_KEYUP: case WM_SYSKEYUP:
        if (wide < 256) keys[wide] = 0;
        enqueue(EVENT_KEY_UP, (int32_t)wide, 0, 0);
        break;
    case WM_KILLFOCUS: memset(keys, 0, sizeof keys); break;
    case WM_MOUSEMOVE:
        logical_point(handle, value, &mouse_x, &mouse_y);
        enqueue(EVENT_MOUSE_MOVE, 0, mouse_x, mouse_y);
        return 0;
    case WM_LBUTTONDOWN: button(handle, value, 0, 1); return 0;
    case WM_LBUTTONUP: button(handle, value, 0, 0); return 0;
    case WM_RBUTTONDOWN: button(handle, value, 1, 1); return 0;
    case WM_RBUTTONUP: button(handle, value, 1, 0); return 0;
    case WM_ERASEBKGND: return 1;
    default: break;
    }
    return DefWindowProcW(handle, message, wide, value);
}

int32_t kon_gfx_open(int32_t width, int32_t height, int32_t scale) {
    if (window) return -2;
    if (width <= 0 || height <= 0 || scale <= 0) return -3;
    frame = malloc((size_t)width * (size_t)height * 4);
    if (!frame) return -4;
    frame_width = width;
    frame_height = height;
    HINSTANCE instance = GetModuleHandleW(NULL);
    WNDCLASSW kind;
    memset(&kind, 0, sizeof kind);
    kind.lpfnWndProc = procedure;
    kind.hInstance = instance;
    kind.hCursor = LoadCursor(NULL, IDC_ARROW);
    kind.lpszClassName = L"KonGfxWindow";
    if (!RegisterClassW(&kind) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) return -4;
    WCHAR wide_title[1025];
    int count = MultiByteToWideChar(CP_UTF8, 0, (const char *)pending_title, (int)pending_length, wide_title, 1024);
    wide_title[count > 0 ? count : 0] = 0;
    DWORD style = WS_OVERLAPPEDWINDOW;
    RECT area = {0, 0, width * scale, height * scale};
    AdjustWindowRect(&area, style, FALSE);
    window = CreateWindowExW(0, kind.lpszClassName, wide_title, style, CW_USEDEFAULT, CW_USEDEFAULT,
        area.right - area.left, area.bottom - area.top, NULL, NULL, instance, NULL);
    if (!window) return -5;
    logical_width = width;
    logical_height = height;
    QueryPerformanceFrequency(&frequency);
    QueryPerformanceCounter(&next_frame);
    /* KON_GFX_NO_ACTIVATE: tests show the window without taking focus from the user. */
    ShowWindow(window, getenv("KON_GFX_NO_ACTIVATE") ? SW_SHOWNOACTIVATE : SW_SHOW);
    return 0;
}

void kon_gfx_close(void) {
    if (window) { DestroyWindow(window); window = NULL; }
    queue_count = 0;
}

/* The next event's kind, or 0 when nothing is waiting; kon_gfx_event_* read its fields. */
int32_t kon_gfx_event_code(void) { return current.code; }
int32_t kon_gfx_event_x(void) { return current.x; }
int32_t kon_gfx_event_y(void) { return current.y; }

int32_t kon_gfx_poll(void) {
    MSG message;
    while (PeekMessageW(&message, NULL, 0, 0, PM_REMOVE)) {
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }
    if (!queue_count) { memset(&current, 0, sizeof current); return 0; }
    current = queue_items[queue_head];
    queue_head = (queue_head + 1) % QUEUE;
    queue_count--;
    return current.kind;
}

int32_t kon_gfx_present(void) {
    if (!window) return -1;
    int32_t width = frame_width, height = frame_height;
    const uint32_t *pixels = frame;
    HDC context = GetDC(window);
    if (!context) return -2;
    RECT client;
    GetClientRect(window, &client);
    BITMAPINFO info;
    memset(&info, 0, sizeof info);
    info.bmiHeader.biSize = sizeof info.bmiHeader;
    info.bmiHeader.biWidth = width;
    info.bmiHeader.biHeight = -height;
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB;
    SetStretchBltMode(context, COLORONCOLOR);
    int lines = StretchDIBits(context, 0, 0, client.right, client.bottom, 0, 0, width, height, pixels, &info, DIB_RGB_COLORS, SRCCOPY);
    ReleaseDC(window, context);
    ValidateRect(window, NULL);
    return lines ? 0 : -3;
}

int32_t kon_gfx_key(int32_t code) { return code >= 0 && code < 256 ? keys[code] : 0; }

int32_t kon_gfx_mouse_x(void) { return mouse_x; }
int32_t kon_gfx_mouse_y(void) { return mouse_y; }
int32_t kon_gfx_mouse_buttons(void) { return mouse_buttons; }

/* Mouse look: while on, the hidden pointer stays at the window's center and kon_gfx_look_x/y give how far it
   moved since the last kon_gfx_look_update. Does nothing while the window is not in front. */
static int look_on, look_dx, look_dy;

void kon_gfx_look_enable(int32_t on) {
    if (on && !look_on) ShowCursor(FALSE);
    if (!on && look_on) ShowCursor(TRUE);
    look_on = on;
}

void kon_gfx_look_update(void) {
    look_dx = 0;
    look_dy = 0;
    if (!look_on || !window || GetForegroundWindow() != window) return;
    RECT client;
    GetClientRect(window, &client);
    POINT center = { client.right / 2, client.bottom / 2 };
    ClientToScreen(window, &center);
    POINT now;
    if (!GetCursorPos(&now)) return;
    look_dx = now.x - center.x;
    look_dy = now.y - center.y;
    SetCursorPos(center.x, center.y);
}

int32_t kon_gfx_look_x(void) { return look_dx; }
int32_t kon_gfx_look_y(void) { return look_dy; }

/* Waits for the next frame of a fixed rate; a late frame does not try to catch up. */
void kon_gfx_sync(int32_t rate) {
    if (rate <= 0) return;
    if (!frequency.QuadPart) { QueryPerformanceFrequency(&frequency); QueryPerformanceCounter(&next_frame); }
    LONGLONG step = frequency.QuadPart / rate;
    next_frame.QuadPart += step;
    for (;;) {
        LARGE_INTEGER now;
        QueryPerformanceCounter(&now);
        LONGLONG left = next_frame.QuadPart - now.QuadPart;
        if (left <= 0) { if (-left > step) next_frame = now; return; }
        if (left * 1000 / frequency.QuadPart >= 2) Sleep(1);
    }
}

/* Gamepads through XInput, loaded on first use so programs without a pad need no extra library.
   The layout below is XINPUT_STATE. */
typedef struct { DWORD packet; WORD buttons; BYTE left, right; SHORT left_x, left_y, right_x, right_y; } PadState;
typedef DWORD (WINAPI *PadRead)(DWORD, PadState *);
static PadRead pad_read;
static int pad_loaded;
static PadState pad_state;
static ULONGLONG pad_retry[4];

/* Reads pad 0 to 3 into the fields below. 1 when connected, 0 when not. */
int32_t kon_gfx_pad_poll(int32_t index) {
    memset(&pad_state, 0, sizeof pad_state);
    if (index < 0 || index > 3) return 0;
    if (!pad_loaded) {
        pad_loaded = 1;
        HMODULE library = LoadLibraryExW(L"xinput1_4.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
        if (!library) library = LoadLibraryExW(L"xinput9_1_0.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
        if (library) pad_read = (PadRead)(void (*)(void))GetProcAddress(library, "XInputGetState");
    }
    /* Asking about an empty slot can take milliseconds, so look again once a second. */
    ULONGLONG now = GetTickCount64();
    if (!pad_read || now < pad_retry[index]) return 0;
    if (pad_read((DWORD)index, &pad_state) != ERROR_SUCCESS) {
        memset(&pad_state, 0, sizeof pad_state);
        pad_retry[index] = now + 1000;
        return 0;
    }
    /* Like keys, a pad does nothing while another program is in front. */
    if (window && GetForegroundWindow() != window) memset(&pad_state, 0, sizeof pad_state);
    return 1;
}

/* 0 buttons, 1 to 4 left x, left y, right x, right y, 5 left trigger, 6 right trigger. */
int32_t kon_gfx_pad_field(int32_t which) {
    switch (which) {
    case 0: return pad_state.buttons;
    case 1: return pad_state.left_x;
    case 2: return pad_state.left_y;
    case 3: return pad_state.right_x;
    case 4: return pad_state.right_y;
    case 5: return pad_state.left;
    case 6: return pad_state.right;
    default: return 0;
    }
}

static CRITICAL_SECTION audio_lock;
static HANDLE audio_thread, audio_ready;
static volatile LONG audio_stop;
static HWAVEOUT audio_device;
static WAVEHDR audio_headers[AUDIO_BUFFERS];
static int16_t audio_buffers[AUDIO_BUFFERS][AUDIO_MAX_BUFFER];

/* Samples in one device buffer, always whole frames. */
static int audio_block(void) { return AUDIO_BUFFER_SAMPLES * audio_rate / AUDIO_RATE * audio_channels; }

static void audio_fill(int16_t *target, int count) {
    EnterCriticalSection(&audio_lock);
    int dry = 0;
    for (int i = 0; i < count; i++) {
        if (audio_count) {
            target[i] = audio_ring[audio_read];
            audio_read = (audio_read + 1) % AUDIO_RING;
            audio_count--;
        } else { target[i] = 0; dry = 1; }
    }
    if (dry && audio_started) audio_dry++;
    LeaveCriticalSection(&audio_lock);
}

static DWORD WINAPI audio_run(LPVOID unused) {
    (void)unused;
    if (!audio_device) {
        /* Muted: consume at the device's rate. */
        int16_t scratch[AUDIO_MAX_BUFFER];
        uint64_t block = (uint64_t)audio_block();
        LARGE_INTEGER rate, start, now;
        QueryPerformanceFrequency(&rate);
        QueryPerformanceCounter(&start);
        uint64_t used = 0;
        while (!audio_stop) {
            QueryPerformanceCounter(&now);
            uint64_t due = (uint64_t)((now.QuadPart - start.QuadPart) * audio_rate * audio_channels / rate.QuadPart);
            while (used + block <= due) { audio_fill(scratch, (int)block); used += block; }
            Sleep(2);
        }
        return 0;
    }
    while (!audio_stop) {
        for (int i = 0; i < AUDIO_BUFFERS; i++) {
            WAVEHDR *header = &audio_headers[i];
            if (header->dwFlags & WHDR_DONE) {
                audio_fill(audio_buffers[i], audio_block());
                header->dwFlags &= ~WHDR_DONE;
                waveOutWrite(audio_device, header, sizeof *header);
            }
        }
        WaitForSingleObject(audio_ready, 10);
    }
    return 0;
}

static int32_t audio_start(int32_t wanted_rate, int32_t channels) {
    if (audio_thread) return wanted_rate == audio_rate && channels == audio_channels ? 0 : -2;
    audio_rate = wanted_rate;
    audio_channels = channels;
    audio_stop = 0;
    audio_read = audio_write = audio_count = 0;
    audio_started = 0;
    audio_dry = 0;
    audio_dump_count = 0;
    InitializeCriticalSection(&audio_lock);
    audio_ready = CreateEventW(NULL, FALSE, FALSE, NULL);
    if (!getenv("KON_GFX_MUTE")) {
        WAVEFORMATEX format;
        memset(&format, 0, sizeof format);
        format.wFormatTag = WAVE_FORMAT_PCM;
        format.nChannels = (WORD)channels;
        format.nSamplesPerSec = (DWORD)audio_rate;
        format.wBitsPerSample = 16;
        format.nBlockAlign = (WORD)(channels * 2);
        format.nAvgBytesPerSec = format.nSamplesPerSec * format.nBlockAlign;
        if (waveOutOpen(&audio_device, WAVE_MAPPER, &format, (DWORD_PTR)audio_ready, 0, CALLBACK_EVENT) != MMSYSERR_NOERROR) {
            audio_device = NULL;
            return -1;
        }
        for (int i = 0; i < AUDIO_BUFFERS; i++) {
            WAVEHDR *header = &audio_headers[i];
            memset(header, 0, sizeof *header);
            header->lpData = (LPSTR)audio_buffers[i];
            header->dwBufferLength = (DWORD)audio_block() * 2;
            waveOutPrepareHeader(audio_device, header, sizeof *header);
            header->dwFlags |= WHDR_DONE;
        }
    }
    audio_thread = CreateThread(NULL, 0, audio_run, NULL, 0, NULL);
    return audio_thread ? 0 : -1;
}

/* 0, or -1 when no device could be opened; sound is then silently discarded by Kon's caller. */
int32_t kon_gfx_audio_open(void) { return audio_start(AUDIO_RATE, 1); }

/* Also -2 when sound is already open in another format, and -3 for a rate outside 8,000 to 48,000. */
int32_t kon_gfx_audio_open_stereo(int32_t rate) {
    if (rate < 8000 || rate > AUDIO_MAX_RATE) return -3;
    return audio_start(rate, 2);
}

/* Device buffers that ran out of sound since opening. */
int32_t kon_gfx_audio_dry(void) {
    if (!audio_thread) return 0;
    EnterCriticalSection(&audio_lock);
    int32_t dry = audio_dry > INT32_MAX ? INT32_MAX : (int32_t)audio_dry;
    LeaveCriticalSection(&audio_lock);
    return dry;
}

/* How many frames Kon should push now to keep the ring at its target. A mono frame is one sample. */
int32_t kon_gfx_audio_room(void) {
    if (!audio_thread) return 0;
    EnterCriticalSection(&audio_lock);
    int32_t room = AUDIO_TARGET * audio_rate / AUDIO_RATE - (int32_t)audio_count / audio_channels;
    LeaveCriticalSection(&audio_lock);
    return room > 0 ? room : 0;
}

/* One lock for the whole frame, so the device never takes a left sample without its right one. */
static void audio_push(const int32_t *samples) {
    if (!audio_thread) return;
    EnterCriticalSection(&audio_lock);
    if (audio_count + (uint32_t)audio_channels <= AUDIO_RING) {
        for (int i = 0; i < audio_channels; i++) {
            int32_t sample = samples[i];
            if (sample > 32767) sample = 32767;
            if (sample < -32768) sample = -32768;
            audio_dump_put((int16_t)sample);
            audio_ring[audio_write] = (int16_t)sample;
            audio_write = (audio_write + 1) % AUDIO_RING;
            audio_count++;
        }
        audio_started = 1;
    }
    LeaveCriticalSection(&audio_lock);
}

void kon_gfx_audio_put_stereo(int32_t left, int32_t right) {
    int32_t frame_samples[2] = {left, right};
    if (audio_channels == 1) frame_samples[0] = (left + right) / 2;
    audio_push(frame_samples);
}

void kon_gfx_audio_put(int32_t sample) { kon_gfx_audio_put_stereo(sample, sample); }

void kon_gfx_audio_close(void) {
    if (!audio_thread) return;
    audio_stop = 1;
    WaitForSingleObject(audio_thread, 1000);
    CloseHandle(audio_thread);
    audio_thread = NULL;
    if (audio_device) {
        waveOutReset(audio_device);
        for (int i = 0; i < AUDIO_BUFFERS; i++) waveOutUnprepareHeader(audio_device, &audio_headers[i], sizeof audio_headers[i]);
        waveOutClose(audio_device);
        audio_device = NULL;
    }
    audio_dump_save();
}
#else
int32_t kon_gfx_open(int32_t width, int32_t height, int32_t scale) { (void)width; (void)height; (void)scale; return -1; }
void kon_gfx_close(void) {}
int32_t kon_gfx_poll(void) { return 0; }
int32_t kon_gfx_event_code(void) { return 0; }
int32_t kon_gfx_event_x(void) { return 0; }
int32_t kon_gfx_event_y(void) { return 0; }
int32_t kon_gfx_present(void) { return -1; }
int32_t kon_gfx_key(int32_t code) { (void)code; return 0; }
int32_t kon_gfx_mouse_x(void) { return 0; }
int32_t kon_gfx_mouse_y(void) { return 0; }
int32_t kon_gfx_mouse_buttons(void) { return 0; }
void kon_gfx_sync(int32_t rate) { (void)rate; }
void kon_gfx_look_enable(int32_t on) { (void)on; }
void kon_gfx_look_update(void) {}
int32_t kon_gfx_look_x(void) { return 0; }
int32_t kon_gfx_look_y(void) { return 0; }
int32_t kon_gfx_pad_poll(int32_t index) { (void)index; return 0; }
int32_t kon_gfx_pad_field(int32_t which) { (void)which; return 0; }
int32_t kon_gfx_audio_open(void) { return -1; }
int32_t kon_gfx_audio_open_stereo(int32_t rate) { (void)rate; return -1; }
int32_t kon_gfx_audio_dry(void) { return 0; }
void kon_gfx_audio_put_stereo(int32_t left, int32_t right) { (void)left; (void)right; }
int32_t kon_gfx_audio_room(void) { return 0; }
void kon_gfx_audio_put(int32_t sample) { (void)sample; }
void kon_gfx_audio_close(void) {}
#endif
