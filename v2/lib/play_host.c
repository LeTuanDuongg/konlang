/* The play host's side of std/play_host.kon: hands its play table to every game library it loads (through
   hot_reload.c's kon_hot_share), and shows the game's last frame in a plain window with keys and mouse.
   Only a host links this file; games link play.c alone. One thread. */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

struct KonPlay;
extern struct KonPlay *kon_gp_table(void);
extern void kon_gp_host_mark(void);
extern void kon_hot_share(const char *name, void *table);
extern uint32_t kon_gp_frame_width(void);
extern uint32_t kon_gp_frame_height(void);
extern uint64_t kon_gp_frame_copy(uint8_t *dst, uint64_t capacity);

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <mmsystem.h>
/* A line a person types at the console into `dst`, its length, or -1 when standard input is no console. What was typed
   before the question is dropped. */
int64_t kon_gp_console_line(uint8_t *dst, uint64_t capacity) {
    HANDLE in = GetStdHandle(STD_INPUT_HANDLE);
    DWORD mode = 0, got = 0;
    if (!GetConsoleMode(in, &mode)) return -1;
    FlushConsoleInputBuffer(in);
    if (!SetConsoleMode(in, ENABLE_PROCESSED_INPUT | ENABLE_LINE_INPUT | ENABLE_ECHO_INPUT)) return -1;
    BOOL read = ReadConsoleA(in, dst, (DWORD)capacity, &got, NULL);
    SetConsoleMode(in, mode);
    return read ? (int64_t)got : -1;
}
double kon_gp_now_ms(void) {
    static LARGE_INTEGER frequency;
    LARGE_INTEGER now;
    if (!frequency.QuadPart) QueryPerformanceFrequency(&frequency);
    QueryPerformanceCounter(&now);
    return (double)now.QuadPart * 1000.0 / (double)frequency.QuadPart;
}
uint64_t kon_gp_pid(void) { return GetCurrentProcessId(); }
/* Sleeps of one millisecond, so a served command is answered within about a millisecond. */
static void fine_timer(void) { timeBeginPeriod(1); }
#else
#include <time.h>
#include <unistd.h>
int64_t kon_gp_console_line(uint8_t *dst, uint64_t capacity) {
    if (!isatty(0)) return -1;
    ssize_t got = read(0, dst, capacity);
    return got < 0 ? -1 : (int64_t)got;
}
double kon_gp_now_ms(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (double)t.tv_sec * 1000.0 + (double)t.tv_nsec / 1e6;
}
uint64_t kon_gp_pid(void) { return (uint64_t)getpid(); }
static void fine_timer(void) {}
#endif

void kon_gp_host_begin(void) {
    kon_gp_host_mark();
    fine_timer();
    kon_hot_share("kon_gp_attach", kon_gp_table());
}

#ifdef _WIN32
static HWND window;
static int closed;
static uint8_t keys[256];
/* Menu keys and typed characters in the order they came: 255 and a key code, or a character's UTF-8, first byte lowest. */
static uint32_t events[256];
static uint32_t event_first, event_count;
static int32_t wheel;
static int32_t mouse_x, mouse_y, mouse_dx, mouse_dy, have_mouse;
static uint32_t mouse_buttons, mouse_tapped; /* tapped: pressed since the last read, perhaps let go again */
static uint8_t *bgra;
static uint64_t bgra_capacity;

static void add_event(uint32_t what) {
    if (event_count < 256) events[(event_first + event_count++) % 256] = what;
}

static LRESULT CALLBACK on_message(HWND hwnd, UINT message, WPARAM wparam, LPARAM lparam) {
    switch (message) {
    case WM_CLOSE: closed = 1; return 0;
    case WM_KEYDOWN: case WM_SYSKEYDOWN:
        keys[wparam & 255] = 1;
        /* Held keys repeat as Windows repeats them. */
        if ((wparam && wparam < 47 && strchr("\x08\x09\x0d\x1b\x23\x24\x25\x26\x27\x28\x2e", (int)wparam)) || (wparam == 'A' && keys[VK_CONTROL]))
            add_event(255 | (uint32_t)wparam << 8);
        return 0;
    case WM_CHAR: {
        static wchar_t high;
        wchar_t pair[2] = {high, (wchar_t)wparam};
        int units = high ? 2 : 1;
        if (wparam >= 0xD800 && wparam < 0xDC00) { high = (wchar_t)wparam; return 0; }
        high = 0;
        if (wparam < 32 || wparam == 127) return 0;
        char bytes[8];
        int n = WideCharToMultiByte(CP_UTF8, 0, pair + 2 - units, units, bytes, sizeof bytes, NULL, NULL);
        uint32_t what = 0;
        for (int i = 0; i < n && i < 4; i++) what |= (uint32_t)(uint8_t)bytes[i] << 8 * i;
        if (what) add_event(what);
        return 0;
    }
    case WM_MOUSEWHEEL: wheel += GET_WHEEL_DELTA_WPARAM(wparam) / WHEEL_DELTA; return 0;
    case WM_KEYUP: case WM_SYSKEYUP: keys[wparam & 255] = 0; return 0;
    case WM_KILLFOCUS: memset(keys, 0, sizeof keys); mouse_buttons = mouse_tapped = 0; return 0;
    case WM_LBUTTONDOWN: mouse_buttons |= 1; mouse_tapped |= 1; SetCapture(hwnd); return 0;
    case WM_LBUTTONUP: mouse_buttons &= ~1u; ReleaseCapture(); return 0;
    case WM_RBUTTONDOWN: mouse_buttons |= 2; mouse_tapped |= 2; return 0;
    case WM_RBUTTONUP: mouse_buttons &= ~2u; return 0;
    case WM_MOUSEMOVE: {
        int32_t x = (int16_t)LOWORD(lparam), y = (int16_t)HIWORD(lparam);
        if (have_mouse) { mouse_dx += x - mouse_x; mouse_dy += y - mouse_y; }
        mouse_x = x; mouse_y = y; have_mouse = 1;
        return 0;
    }
    case WM_PAINT: { PAINTSTRUCT ps; BeginPaint(hwnd, &ps); EndPaint(hwnd, &ps); return 0; }
    }
    return DefWindowProcW(hwnd, message, wparam, lparam);
}

/* A window of width x height pixels; 0 on success. hidden: never shown (tests). */
int32_t kon_gp_window_open(int32_t width, int32_t height, int32_t hidden) {
    WNDCLASSW wc = {0};
    wc.lpfnWndProc = on_message;
    wc.hInstance = GetModuleHandleW(NULL);
    wc.hCursor = LoadCursor(NULL, IDC_ARROW);
    wc.lpszClassName = L"KonPlayWindow";
    RegisterClassW(&wc);
    RECT r = {0, 0, width, height};
    AdjustWindowRect(&r, WS_OVERLAPPEDWINDOW, FALSE);
    window = CreateWindowW(L"KonPlayWindow", L"kon play", WS_OVERLAPPEDWINDOW, CW_USEDEFAULT, CW_USEDEFAULT,
                           r.right - r.left, r.bottom - r.top, NULL, NULL, wc.hInstance, NULL);
    if (!window) return 1;
    if (!hidden) ShowWindow(window, SW_SHOW);
    closed = 0;
    return 0;
}

void kon_gp_window_title(const uint8_t *utf8, uint64_t bytes) {
    if (!window) return;
    wchar_t wide[256];
    int n = MultiByteToWideChar(CP_UTF8, 0, (const char *)utf8, (int)(bytes < 255 ? bytes : 255), wide, 255);
    wide[n > 0 ? n : 0] = 0;
    SetWindowTextW(window, wide);
}

/* Handles the window's messages; 1 once it was closed. */
int32_t kon_gp_window_poll(void) {
    MSG msg;
    while (PeekMessageW(&msg, NULL, 0, 0, PM_REMOVE)) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    return closed;
}

int32_t kon_gp_key(int32_t code) { return code >= 0 && code < 256 ? keys[code] : 0; }
uint32_t kon_gp_mouse_buttons(void) { uint32_t held = mouse_buttons | mouse_tapped; mouse_tapped = 0; return held; }
/* Mouse movement since the last call, in window pixels. */
int32_t kon_gp_mouse_take_dx(void) { int32_t d = mouse_dx; mouse_dx = 0; return d; }
int32_t kon_gp_mouse_take_dy(void) { int32_t d = mouse_dy; mouse_dy = 0; return d; }

/* The next of the menu keys and typed characters, or 0; it stays the next until it is taken. */
uint32_t kon_gp_event_next(void) { return event_count ? events[event_first] : 0; }
void kon_gp_event_take(void) { if (event_count) { event_first = (event_first + 1) % 256; event_count--; } }
/* The pointer in the frame's pixels, or -1 before it has been in the window. */
int32_t kon_gp_mouse_place(int32_t vertical) {
    RECT client;
    uint32_t size = vertical ? kon_gp_frame_height() : kon_gp_frame_width();
    if (!window || !have_mouse || !size) return -1;
    GetClientRect(window, &client);
    int32_t room = vertical ? client.bottom : client.right;
    return room > 0 ? (int32_t)((int64_t)(vertical ? mouse_y : mouse_x) * size / room) : -1;
}
int32_t kon_gp_wheel_take(void) { int32_t turned = wheel; wheel = 0; return turned; }

/* Shows the game's last frame scaled to the window. */
void kon_gp_window_present(void) {
    uint32_t w = kon_gp_frame_width(), h = kon_gp_frame_height();
    if (!window || !w || !h) return;
    uint64_t need = (uint64_t)w * h * 4;
    if (bgra_capacity < need) {
        uint8_t *grown = realloc(bgra, need);
        if (!grown) return;
        bgra = grown;
        bgra_capacity = need;
    }
    kon_gp_frame_copy(bgra, need);
    for (uint64_t i = 0; i < need; i += 4) { uint8_t t = bgra[i]; bgra[i] = bgra[i + 2]; bgra[i + 2] = t; }
    BITMAPINFO info = {0};
    info.bmiHeader.biSize = sizeof info.bmiHeader;
    info.bmiHeader.biWidth = (LONG)w;
    info.bmiHeader.biHeight = -(LONG)h;
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB;
    RECT client;
    GetClientRect(window, &client);
    HDC dc = GetDC(window);
    SetStretchBltMode(dc, COLORONCOLOR);
    StretchDIBits(dc, 0, 0, client.right, client.bottom, 0, 0, (int)w, (int)h, bgra, &info, DIB_RGB_COLORS, SRCCOPY);
    ReleaseDC(window, dc);
}

void kon_gp_window_close(void) {
    if (window) DestroyWindow(window);
    window = NULL;
    free(bgra);
    bgra = NULL;
    bgra_capacity = 0;
}
#else
int32_t kon_gp_window_open(int32_t width, int32_t height, int32_t hidden) { (void)width; (void)height; (void)hidden; return 1; }
void kon_gp_window_title(const uint8_t *utf8, uint64_t bytes) { (void)utf8; (void)bytes; }
int32_t kon_gp_window_poll(void) { return 1; }
int32_t kon_gp_key(int32_t code) { (void)code; return 0; }
uint32_t kon_gp_mouse_buttons(void) { return 0; }
int32_t kon_gp_mouse_take_dx(void) { return 0; }
int32_t kon_gp_mouse_take_dy(void) { return 0; }
uint32_t kon_gp_event_next(void) { return 0; }
void kon_gp_event_take(void) {}
int32_t kon_gp_mouse_place(int32_t vertical) { (void)vertical; return -1; }
int32_t kon_gp_wheel_take(void) { return 0; }
void kon_gp_window_present(void) {}
void kon_gp_window_close(void) {}
#endif
