// The timed transfer is emitted by Kon. Keep the clock and observer in a
// separate translation unit so the optimizer cannot discard repeated copies.
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <time.h>
#ifdef _WIN32
#include <windows.h>
#endif

static uint64_t state[131072], frame[131072];
extern void h4_transfer(void *dst, const void *src);

static double micros(void) {
#ifdef _WIN32
    LARGE_INTEGER counter, freq;
    QueryPerformanceFrequency(&freq);
    QueryPerformanceCounter(&counter);
    return counter.QuadPart * 1e6 / freq.QuadPart;
#else
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    return now.tv_sec * 1e6 + now.tv_nsec / 1e3;
#endif
}

int main(void) {
    for (size_t i = 0; i < 131072; ++i) state[i] = i * UINT64_C(11400714819323198485);
    h4_transfer(frame, state);
    if (memcmp(state, frame, sizeof state)) return 1;
    for (int sample = 0; sample < 9; ++sample) {
        double start = micros();
        for (int i = 0; i < 128; ++i) h4_transfer(frame, state);
        double elapsed = micros() - start;
        if (memcmp(state, frame, sizeof state)) return 2;
        memset(state, 0, sizeof state);
        h4_transfer(state, frame);
        for (size_t i = 0; i < 131072; ++i)
            if (state[i] != i * UINT64_C(11400714819323198485)) return 3;
        printf("%.3f\n", elapsed / 128);
    }
    return 0;
}
