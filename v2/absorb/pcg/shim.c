// pcg32 of pcg-c behind functions that kon anything can call. Its header leaves its functions to other files unless they
// are inlined; here they belong to this file.
#include <inttypes.h>
#include <stdlib.h>
#define inline static inline
#include "src/pcg-advance-64.c"
#undef inline

void *shim_open(uint64_t seed, uint64_t which) {
    pcg32_random_t *p = malloc(sizeof *p);
    pcg32_srandom_r(p, seed, which);
    return p;
}
void shim_close(void *p) { free(p); }
uint32_t shim_next(void *p) { return pcg32_random_r(p); }
// The original divides by its limit.
uint32_t shim_below(void *p, uint32_t limit) { return limit ? pcg32_boundedrand_r(p, limit) : 0; }
void shim_advance(void *p, uint64_t count) { pcg32_advance_r(p, count); }
