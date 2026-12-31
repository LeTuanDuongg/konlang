/* Checks that text printed by a Kon program shows correctly in a real Windows console whose code page is not UTF-8.
   Runs the program on a console of its own, then reads the screen back.
   usage: io_console_test program.exe "wanted line 1|line 2" [command line, for a program that takes arguments]
   Exits 0, or 1 and prints what the screen held. */
#include <stdio.h>
#include <string.h>
#define WIN32_LEAN_AND_MEAN
#include <windows.h>

int wmain(int count, wchar_t **values) {
    if (count != 3 && count != 4) return 2;
    FreeConsole();
    if (!AllocConsole()) return 3;
    SetConsoleOutputCP(437);
    SECURITY_ATTRIBUTES inherit = { sizeof inherit, NULL, TRUE };
    HANDLE screen = CreateFileW(L"CONOUT$", GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &inherit, OPEN_EXISTING, 0, NULL);
    if (screen == INVALID_HANDLE_VALUE) return 4;
    STARTUPINFOW startup = {0};
    PROCESS_INFORMATION process;
    startup.cb = sizeof startup;
    startup.dwFlags = STARTF_USESTDHANDLES;
    startup.hStdOutput = screen;
    startup.hStdError = screen;
    startup.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
    if (!CreateProcessW(values[1], count == 4 ? values[3] : NULL, NULL, NULL, TRUE, 0, NULL, NULL, &startup, &process)) return 5;
    WaitForSingleObject(process.hProcess, 60000);
    UINT after = GetConsoleOutputCP();
    CONSOLE_SCREEN_BUFFER_INFO info;
    GetConsoleScreenBufferInfo(screen, &info);
    /* Screen lines to text: each is read alone and padded with spaces. */
    static wchar_t cells[1024];
    static wchar_t shown[8000];
    size_t length = 0;
    int width = info.dwSize.X < 1024 ? info.dwSize.X : 1024;
    for (int line = 0; line < info.dwCursorPosition.Y && length + 1100 < 8000; line++) {
        DWORD got = 0;
        COORD origin = {0, (SHORT)line};
        if (!ReadConsoleOutputCharacterW(screen, cells, (DWORD)width, origin, &got)) return 6;
        int end = (int)got;
        while (end > 0 && cells[end - 1] == L' ') end--;
        if (line > 0) shown[length++] = L'|';
        for (int at = 0; at < end; at++) shown[length++] = cells[at];
    }
    shown[length] = 0;
    /* A real line of output cannot leave the console in another code page either. */
    int good = wcscmp(shown, values[2]) == 0 && after == 437;
    FILE *report = _wfopen(L"io_console_result.txt", L"w, ccs=UTF-8");
    if (report) { fwprintf(report, L"%ls\ncode page %u\n", shown, after); fclose(report); }
    return good ? 0 : 1;
}
