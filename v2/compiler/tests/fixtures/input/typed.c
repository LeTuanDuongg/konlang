/* Types at a program as a person does, for typed_input.js: starts it in this process's own console, whose code pages are not UTF-8,
   puts the keys of a text into that console, waits for the program and prints what the screen shows, as UTF-8.
   The text is UTF-8 on this program's standard input; a line end is Enter, and byte 26 is Ctrl-Z.
   With `screen` the program writes to the console, with `pipe` straight to this program's output.
   With `gaps` nothing is typed: the text goes through a pipe, and before each of its lines somebody writes nothing into it.
   usage: typed program.exe screen|pipe|gaps < keys.txt     Its exit code is the program's, or 200 and more when the console fails.
   Start it without a window (CREATE_NO_WINDOW), as Node's windowsHide does. */
#include <stdio.h>
#include <string.h>
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <fcntl.h>
#include <io.h>

static char text[65536], shown[65536 * 3];
static wchar_t wide[65536], cells[1024];

/* Waits for the program: its exit code. */
static DWORD ending(HANDLE process) {
    DWORD code = 206;
    if (WaitForSingleObject(process, 60000) == WAIT_OBJECT_0) GetExitCodeProcess(process, &code);
    else TerminateProcess(process, 206);
    return code;
}

int wmain(int count, wchar_t **values) {
    if (count != 3) return 200;
    int shows = wcscmp(values[2], L"screen") == 0;
    _setmode(0, _O_BINARY);
    _setmode(1, _O_BINARY);
    int length = (int)fread(text, 1, sizeof text, stdin);
    int units = length ? MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text, length, wide, 65536) : 0;
    if (length && units <= 0) return 201;
    SECURITY_ATTRIBUTES inherit = { sizeof inherit, NULL, TRUE };
    STARTUPINFOW startup = {0};
    PROCESS_INFORMATION process;
    startup.cb = sizeof startup;
    startup.dwFlags = STARTF_USESTDHANDLES;
    if (wcscmp(values[2], L"gaps") == 0) {
        HANDLE reads, writes;
        /* A pipe of messages: one of bytes keeps an empty write to itself. */
        wchar_t name[64];
        swprintf(name, 64, L"\\\\.\\pipe\\kon-typed-%lu", GetCurrentProcessId());
        writes = CreateNamedPipeW(name, PIPE_ACCESS_OUTBOUND, PIPE_TYPE_MESSAGE, 1, 4096, 4096, 0, NULL);
        reads = CreateFileW(name, GENERIC_READ, 0, &inherit, OPEN_EXISTING, 0, NULL);
        if (writes == INVALID_HANDLE_VALUE || reads == INVALID_HANDLE_VALUE) return 210;
        startup.hStdInput = reads;
        startup.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
        startup.hStdError = GetStdHandle(STD_ERROR_HANDLE);
        if (!CreateProcessW(values[1], NULL, NULL, NULL, TRUE, 0, NULL, NULL, &startup, &process)) return 205;
        CloseHandle(reads);
        for (int at = 0; at < length;) {
            char *end = memchr(text + at, '\n', (size_t)(length - at));
            DWORD part = (DWORD)(end ? end - text + 1 - at : length - at), done = 0;
            Sleep(50);
            if (!WriteFile(writes, text, 0, &done, NULL)) return 211;
            Sleep(50);
            if (!WriteFile(writes, text + at, part, &done, NULL) || done != part) return 212;
            at += (int)part;
        }
        CloseHandle(writes);
        return (int)ending(process.hProcess);
    }
    DWORD access = GENERIC_READ | GENERIC_WRITE, share = FILE_SHARE_READ | FILE_SHARE_WRITE;
    HANDLE keys = CreateFileW(L"CONIN$", access, share, &inherit, OPEN_EXISTING, 0, NULL);
    HANDLE screen = CreateFileW(L"CONOUT$", access, share, &inherit, OPEN_EXISTING, 0, NULL);
    if (keys == INVALID_HANDLE_VALUE || screen == INVALID_HANDLE_VALUE) return 202;
    if (!SetConsoleCP(437) || !SetConsoleOutputCP(437)) return 203;
    for (int at = 0; at < units; at++) {
        if (wide[at] == L'\r') continue;
        INPUT_RECORD key[2] = {0};
        for (int up = 0; up < 2; up++) {
            key[up].EventType = KEY_EVENT;
            key[up].Event.KeyEvent.bKeyDown = !up;
            key[up].Event.KeyEvent.wRepeatCount = 1;
            key[up].Event.KeyEvent.uChar.UnicodeChar = wide[at] == L'\n' ? L'\r' : wide[at];
            if (wide[at] == L'\n') key[up].Event.KeyEvent.wVirtualKeyCode = VK_RETURN;
            if (wide[at] == 26) { key[up].Event.KeyEvent.wVirtualKeyCode = 'Z'; key[up].Event.KeyEvent.dwControlKeyState = LEFT_CTRL_PRESSED; }
        }
        DWORD done = 0;
        if (!WriteConsoleInputW(keys, key, 2, &done) || done != 2) return 204;
    }
    startup.hStdInput = keys;
    startup.hStdOutput = shows ? screen : GetStdHandle(STD_OUTPUT_HANDLE);
    startup.hStdError = GetStdHandle(STD_ERROR_HANDLE);
    if (!CreateProcessW(values[1], NULL, NULL, NULL, TRUE, 0, NULL, NULL, &startup, &process)) return 205;
    DWORD code = ending(process.hProcess);
    if (GetConsoleCP() != 437 || GetConsoleOutputCP() != 437) return 207;
    if (!shows) return (int)code;
    CONSOLE_SCREEN_BUFFER_INFO info;
    if (!GetConsoleScreenBufferInfo(screen, &info)) return 208;
    int width = info.dwSize.X < 1024 ? info.dwSize.X : 1024;
    for (int line = 0; line < info.dwCursorPosition.Y; line++) {
        DWORD got = 0;
        COORD origin = {0, (SHORT)line};
        if (!ReadConsoleOutputCharacterW(screen, cells, (DWORD)width, origin, &got)) return 209;
        int end = (int)got;
        while (end > 0 && cells[end - 1] == L' ') end--;
        int size = end ? WideCharToMultiByte(CP_UTF8, 0, cells, end, shown, sizeof shown, NULL, NULL) : 0;
        fwrite(shown, 1, (size_t)size, stdout);
        fputc('\n', stdout);
    }
    return (int)code;
}
