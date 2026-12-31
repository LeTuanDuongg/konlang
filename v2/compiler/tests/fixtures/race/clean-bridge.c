#include <windows.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>

struct job { CRITICAL_SECTION lock; long long total; atomic_int ready; char text[32]; char *made; };

static DWORD WINAPI fill(void *p) {
    struct job *j = p;
    for (int i = 0; i < 100; i++) {
        EnterCriticalSection(&j->lock);
        j->total++;
        LeaveCriticalSection(&j->lock);
    }
    memcpy(j->text, "from the first thread", 22);
    j->made = malloc(64);
    memset(j->made, 7, 64);
    atomic_store_explicit(&j->ready, 1, memory_order_release);
    return 0;
}
static DWORD WINAPI use(void *p) {
    struct job *j = p;
    for (int i = 0; i < 100; i++) {
        EnterCriticalSection(&j->lock);
        j->total++;
        LeaveCriticalSection(&j->lock);
    }
    while (!atomic_load_explicit(&j->ready, memory_order_relaxed)) Sleep(0);
    atomic_thread_fence(memory_order_acquire);
    int sum = j->text[3];
    for (int i = 0; i < 64; i++) sum += j->made[i];
    free(j->made);
    return sum == 0;
}
int clean_bridge(void) {
    struct job *j = calloc(1, sizeof *j);
    InitializeCriticalSection(&j->lock);
    HANDLE h[2] = { CreateThread(0, 0, fill, j, 0, 0), CreateThread(0, 0, use, j, 0, 0) };
    WaitForMultipleObjects(2, h, TRUE, INFINITE);
    CloseHandle(h[0]);
    CloseHandle(h[1]);
    int total = (int)j->total;
    DeleteCriticalSection(&j->lock);
    free(j);
    return total;
}
