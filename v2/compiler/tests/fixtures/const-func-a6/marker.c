#include <stdint.h>
#include <stdio.h>

void mark(int32_t value) {
    fprintf(stderr, "%d\n", (int)value);
    fflush(stderr);
}
