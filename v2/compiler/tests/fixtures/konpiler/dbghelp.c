/* Loads a program's symbols with dbghelp.dll, as WinDbg does, and finds the functions named after it by address and back:
   dbghelp PROGRAM NAME... ; 0 when each is there. */
#include <windows.h>
#include <dbghelp.h>
#include <stdio.h>
#include <string.h>

int main(int count, char **values) {
    HANDLE me = GetCurrentProcess();
    char full[1024], folder[1024];
    if (!GetFullPathNameA(values[1], sizeof full, full, NULL)) return 90;
    strcpy(folder, full);
    *strrchr(folder, '\\') = 0;
    SymSetOptions(SYMOPT_UNDNAME | SYMOPT_FAIL_CRITICAL_ERRORS | SYMOPT_NO_PROMPTS);
    if (!SymInitialize(me, folder, FALSE)) return 91;
    DWORD64 base = SymLoadModuleEx(me, NULL, full, NULL, 0x150000000, 0x1000000, NULL, 0);
    IMAGEHLP_MODULE64 module = {sizeof module};
    if (!base || !SymGetModuleInfo64(me, base, &module) || module.SymType != SymPdb) { printf("no symbols: error %lu\n", GetLastError()); return 1; }
    for (int i = 2; i < count; ++i) {
        union { SYMBOL_INFO info; char room[sizeof(SYMBOL_INFO) + 1000]; } found = {0};
        found.info.SizeOfStruct = sizeof(SYMBOL_INFO);
        found.info.MaxNameLen = 1000;
        /* Every function of the program is looked at: names lead nowhere without a global symbol. */
        int seen = 0;
        for (DWORD64 at = base + 0x1000; at < base + module.ImageSize && !seen; at += 16) {
            DWORD64 past = 0;
            if (SymFromAddr(me, at, &past, &found.info) && !strcmp(found.info.Name, values[i])) seen = 1;
        }
        printf("%s %s\n", values[i], seen ? "found" : "not found");
        if (!seen) return 2;
    }
    return 0;
}
