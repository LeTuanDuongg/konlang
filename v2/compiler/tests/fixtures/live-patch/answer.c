/* Runs a command at a console and types a line there, as a person would: kon patch approve takes no answer from a pipe.
   answer LINE OUTPUT COMMAND... ; the exit code is the command's. */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdio.h>
#include <string.h>

int main(int argc, char **argv) {
    if (argc < 4) return 90;
    SECURITY_ATTRIBUTES shared = {sizeof shared, NULL, TRUE};
    HANDLE in = CreateFileA("CONIN$", GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &shared, OPEN_EXISTING, 0, NULL);
    if (in == INVALID_HANDLE_VALUE) {
        AllocConsole();
        in = CreateFileA("CONIN$", GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &shared, OPEN_EXISTING, 0, NULL);
    }
    HANDLE out = CreateFileA(argv[2], GENERIC_WRITE, FILE_SHARE_READ, &shared, CREATE_ALWAYS, 0, NULL);
    if (in == INVALID_HANDLE_VALUE || out == INVALID_HANDLE_VALUE) return 91;
    char line[8192] = "";
    for (int i = 3; i < argc; ++i) snprintf(line + strlen(line), sizeof line - strlen(line), "%s\"%s\"", i > 3 ? " " : "", argv[i]);
    STARTUPINFOA start = {sizeof start};
    PROCESS_INFORMATION child;
    start.dwFlags = STARTF_USESTDHANDLES;
    start.hStdInput = in;
    start.hStdOutput = start.hStdError = out;
    if (!CreateProcessA(NULL, line, NULL, NULL, TRUE, 0, NULL, NULL, &start, &child)) return 92;
    /* What is typed before the question is dropped there, so it is typed again until the command ends. */
    for (int tries = 0; tries < 300 && WaitForSingleObject(child.hProcess, 200) == WAIT_TIMEOUT; ++tries) {
        INPUT_RECORD keys[256];
        DWORD n = 0, wrote;
        for (const char *p = argv[1];; ++p) {
            INPUT_RECORD key = {0};
            key.EventType = KEY_EVENT;
            key.Event.KeyEvent.bKeyDown = TRUE;
            key.Event.KeyEvent.wRepeatCount = 1;
            key.Event.KeyEvent.uChar.AsciiChar = *p ? *p : '\r';
            if (!*p) key.Event.KeyEvent.wVirtualKeyCode = VK_RETURN;
            keys[n++] = key;
            if (!*p) break;
        }
        WriteConsoleInputA(in, keys, n, &wrote);
    }
    DWORD code = 93;
    if (!GetExitCodeProcess(child.hProcess, &code) || code == STILL_ACTIVE) { TerminateProcess(child.hProcess, 94); return 94; }
    return (int)code;
}
