#include <windows.h>
int kon_test_frames(void) {
    void *frames[256];
    return (int)CaptureStackBackTrace(0, 256, frames, NULL);
}
