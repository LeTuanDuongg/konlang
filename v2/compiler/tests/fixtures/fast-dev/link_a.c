// With link_b.c and linked.kon: what a linker has to put together. Each function returns a number both linkers must give.
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <windows.h>

__attribute__((weak)) int32_t replaced(void) { return 1; }
__attribute__((weak)) int32_t kept(void) { return 20; }
extern __attribute__((weak)) int32_t nowhere(void);
// Both files bring this one, and one stays.
__declspec(selectany) int32_t shared_number = 300;
int32_t *shared_from_b(void);
__thread int32_t per_thread = 4000;
int32_t thread_from_b(void);
int32_t common_number __attribute__((common));
char common_byte __attribute__((common));
int64_t common_wide[3] __attribute__((common, aligned(32)));
static int32_t started = 0;
__attribute__((constructor)) static void begin(void) { started = 50000; }
static int32_t zeroed[5000];
static int32_t *const inside = &zeroed[4999];
static const char odd[3] = "ab";
static const __attribute__((aligned(64))) int32_t wide[16] = {7};
static __attribute__((aligned(128))) int32_t wide_data[2] = {8};
static __attribute__((aligned(256))) int32_t wide_zeroed[2];
static __thread char thread_byte = 1;
static __thread __attribute__((aligned(64))) int32_t wide_thread = 6;
int32_t called_as_import(void);
__declspec(dllimport) int32_t called_as_import_b(void);
extern char __ImageBase;
// Data of ntdll.dll, which the compiler takes for this program's own.
extern char NlsMbCodePageTag;

static DWORD WINAPI other_thread(void *at) {
    per_thread += 5;
    *(int32_t *)at = per_thread + ((uintptr_t)&wide_thread & 63 ? 1000000 : wide_thread - 6) + thread_byte - 1;
    return 0;
}
int32_t link_definitions(void) {
    return replaced() + kept() + (nowhere ? 1000000 : 0) + shared_number + (&shared_number == shared_from_b() ? 1 : 0);
}
int32_t link_threads(void) {
    int32_t seen = 0;
    HANDLE thread = CreateThread(0, 0, other_thread, &seen, 0, 0);
    WaitForSingleObject(thread, INFINITE);
    CloseHandle(thread);
    return seen * 10 + per_thread + thread_from_b();
}
int32_t link_memory(void) {
    common_number += 3;
    *inside = 9;
    common_byte = odd[1];
    int32_t apart = ((uintptr_t)wide & 63) | ((uintptr_t)wide_data & 127) | ((uintptr_t)wide_zeroed & 255) | ((uintptr_t)common_wide & 31) |
        ((uintptr_t)&common_number & 3);
    return started + common_number + zeroed[4999] + zeroed[0] + wide[0] + wide_data[0] + wide_zeroed[0] + (int32_t)common_wide[2] + apart * 1000000;
}
int32_t link_imports(void) {
    char text[32];
    int32_t size = (void *)&NlsMbCodePageTag == (void *)GetProcAddress(GetModuleHandleA("ntdll"), "NlsMbCodePageTag") ? 1 : 0;
    snprintf(text, sizeof text, "%.3f|%s", 2.5, strrchr("a/b", '/') + 1);
    return size + (int32_t)strlen(text) + called_as_import_b() + (GetModuleHandleA(0) == (HMODULE)&__ImageBase ? 100 : 0);
}
