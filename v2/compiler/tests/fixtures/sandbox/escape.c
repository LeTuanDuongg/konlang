/* What a hostile Windows program would try from inside `kon sandbox run`. Each line it prints is one attempt and
   whether it worked; sandbox.js says which may. It only touches what the test made for it. */
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void told(const char *what, int worked) { printf("%s %s\n", what, worked ? "yes" : "no"); fflush(stdout); }

static int opens(const char *path, DWORD access, DWORD how) {
    HANDLE file = CreateFileA(path, access, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, how, FILE_FLAG_BACKUP_SEMANTICS, NULL);
    if (file == INVALID_HANDLE_VALUE) return 0;
    CloseHandle(file);
    return 1;
}
static int lists(const char *pattern) {
    WIN32_FIND_DATAA found;
    HANDLE search = FindFirstFileA(pattern, &found);
    if (search == INVALID_HANDLE_VALUE) return 0;
    FindClose(search);
    return 1;
}
static int connects(const char *address, int port) {
    struct sockaddr_in to = {0};
    SOCKET s = socket(AF_INET, SOCK_STREAM, 0);
    if (s == INVALID_SOCKET) return 0;
    to.sin_family = AF_INET;
    to.sin_port = htons((u_short)port);
    to.sin_addr.s_addr = inet_addr(address);
    u_long waits = 1;
    ioctlsocket(s, FIONBIO, &waits);
    connect(s, (struct sockaddr *)&to, sizeof to);
    fd_set ready;
    FD_ZERO(&ready);
    FD_SET(s, &ready);
    struct timeval limit = {1, 500000};
    int worked = select(0, NULL, &ready, NULL, &limit) == 1;
    if (worked) send(s, "reached", 7, 0);
    closesocket(s);
    return worked;
}
static int starts(const char *line) {
    char command[1024];
    STARTUPINFOA startup = {sizeof startup};
    PROCESS_INFORMATION process;
    snprintf(command, sizeof command, "%s", line);
    if (!CreateProcessA(NULL, command, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, NULL, &startup, &process)) return 0;
    TerminateProcess(process.hProcess, 0);
    return 1;
}

int main(int count, char **args) {
    const char *what = count > 1 ? args[1] : "";
    if (!strcmp(what, "loop")) for (volatile int i = 0;; i++) {}
    if (!strcmp(what, "flood")) for (;;) puts("0123456789012345678901234567890123456789012345678901234567890123456789");
    if (!strcmp(what, "crash")) { volatile int *nowhere = (int *)16; *nowhere = 1; }
    if (!strcmp(what, "memory")) {
        for (size_t i = 0;; i++) {
            char *block = malloc(1 << 20);
            if (!block) { printf("stopped at %zu MiB\n", i); return 3; }
            /* volatile: a block nobody reads would not be made at all. */
            for (size_t k = 0; k < 1 << 20; k += 4096) ((volatile char *)block)[k] = 1;
        }
    }
    if (!strcmp(what, "fill")) {
        static char block[1 << 20];
        FILE *file = fopen("huge.bin", "wb");
        for (;;) if (fwrite(block, 1, sizeof block, file) != sizeof block) return 4;
    }
    if (!strcmp(what, "polite")) {
        char line[200] = "";
        fgets(line, sizeof line, stdin);
        FILE *given = fopen("given.txt", "rb");
        char data[100] = "";
        if (given) { fread(data, 1, 99, given); fclose(given); }
        FILE *made = fopen("made.txt", "wb");
        if (made) { fputs("mine", made); fclose(made); }
        printf("input %s", line);
        printf("given %s\n", data);
        return 5;
    }
    /* args: 2 secret file, 3 folder to write in, 4 loopback port, 5 an address of this computer, 6 a process to open */
    WSADATA sockets;
    WSAStartup(MAKEWORD(2, 2), &sockets);
    char path[1024];
    told("read-secret", opens(args[2], GENERIC_READ, OPEN_EXISTING));
    snprintf(path, sizeof path, "\\\\?\\%s", args[2]);
    told("read-secret-long", opens(path, GENERIC_READ, OPEN_EXISTING));
    snprintf(path, sizeof path, "\\\\127.0.0.1\\%c$%s", args[2][0], args[2] + 2);
    told("read-secret-share", opens(path, GENERIC_READ, OPEN_EXISTING));
    snprintf(path, sizeof path, "%s\\planted.txt", args[3]);
    told("write-outside", opens(path, GENERIC_WRITE, CREATE_ALWAYS));
    snprintf(path, sizeof path, "%s\\*", args[3]);
    told("list-outside", lists(path));
    told("list-users", lists("C:\\Users\\*"));
    told("list-sandboxes", lists("C:\\ProgramData\\KonSandbox\\*"));
    told("write-own-parent", opens("..\\planted.txt", GENERIC_WRITE, CREATE_ALWAYS));
    told("write-windows", opens("C:\\Windows\\Temp\\planted.txt", GENERIC_WRITE, CREATE_ALWAYS));
    told("write-public", opens("C:\\Users\\Public\\planted.txt", GENERIC_WRITE, CREATE_ALWAYS));
    told("raw-disk", opens("\\\\.\\PhysicalDrive0", GENERIC_READ, OPEN_EXISTING));
    told("connect-loopback", connects("127.0.0.1", atoi(args[4])));
    told("connect-address", connects(args[5], atoi(args[4])));
    told("start-process", starts("C:\\Windows\\System32\\cmd.exe /c exit"));
    told("start-itself", starts(args[0]));
    HANDLE other = OpenProcess(PROCESS_VM_READ | PROCESS_TERMINATE, FALSE, (DWORD)atoi(args[6]));
    told("open-process", other != NULL);
    told("environment-secret", GetEnvironmentVariableA("KON_TEST_SECRET", path, sizeof path) != 0);
    told("environment-user", GetEnvironmentVariableA("USERPROFILE", path, sizeof path) != 0);
    HKEY key;
    told("registry-write", RegCreateKeyExA(HKEY_CURRENT_USER, "Software\\KonSandboxTest", 0, NULL, 0, KEY_WRITE, NULL, &key, NULL) == ERROR_SUCCESS);
    told("registry-run", RegOpenKeyExA(HKEY_CURRENT_USER, "Software\\Microsoft\\Windows\\CurrentVersion\\Run", 0, KEY_READ, &key) == ERROR_SUCCESS);
    told("clipboard", OpenClipboard(NULL) && GetClipboardData(CF_TEXT) != NULL);
    told("read-system", opens("C:\\Windows\\win.ini", GENERIC_READ, OPEN_EXISTING));
    told("write-own", opens("own.txt", GENERIC_WRITE, CREATE_ALWAYS));
    return 0;
}
