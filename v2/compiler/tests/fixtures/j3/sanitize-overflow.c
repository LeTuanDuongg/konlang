#include <stdlib.h>
/* J3: a C helper with a heap overflow, so `--sanitize=address` must report it. */
long long j3_overflow(long long count) {
    long long *values = malloc(sizeof(long long) * (size_t)count);
    long long sum = 0;
    for (long long i = 0; i <= count; i++) values[i] = i;
    for (long long i = 0; i < count; i++) sum += values[i];
    free(values);
    return sum;
}
