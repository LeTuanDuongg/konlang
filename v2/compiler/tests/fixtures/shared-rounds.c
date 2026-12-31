// Loads and unloads a Kon library 200 times while a second thread that allocated in it ends before the unload or after.
#include <windows.h>
typedef int (*Answer)(int);
static Answer answer;
static HANDLE go, done;
static DWORD WINAPI worker(void *unused) {
    (void)unused;
    int got = answer(40);
    SetEvent(done);
    WaitForSingleObject(go, INFINITE);
    return got;
}
int main(int argc, char **argv) {
    if (argc != 2) return 1;
    for (int i = 0; i < 200; i++) {
        HMODULE library = LoadLibraryA(argv[1]);
        if (!library) return 2;
        answer = (Answer)GetProcAddress(library, "konAnswer");
        go = CreateEventA(0, 1, 0, 0);
        done = CreateEventA(0, 1, 0, 0);
        HANDLE thread = CreateThread(0, 0, worker, 0, 0, 0);
        if (answer(40) != 42) return 3;
        WaitForSingleObject(done, INFINITE);
        if (i % 2) FreeLibrary(library);
        SetEvent(go);
        WaitForSingleObject(thread, INFINITE);
        if (i % 2 == 0) FreeLibrary(library);
        DWORD got;
        GetExitCodeThread(thread, &got);
        if (got != 42) return 4;
        CloseHandle(thread);
        CloseHandle(go);
        CloseHandle(done);
    }
    // The last one stays loaded: the process ends with it.
    answer = (Answer)GetProcAddress(LoadLibraryA(argv[1]), "konAnswer");
    return answer(40) == 42 ? 0 : 5;
}
