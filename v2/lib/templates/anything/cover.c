// How near each comparison of a C original came, for the search of `kon anything` (std/port_cover.kon). Clang calls
// these at every comparison of what it compiles with -fsanitize-coverage=trace-cmp. For each place in the code, how many
// bits the two sides differ in is one thing seen: a length that must be 5 is then found bit by bit.
#include <stdint.h>

enum { SIZE = 65536 };
static uint8_t seen[SIZE];
static uint32_t touched[SIZE];
static uint32_t count;

static inline void note(uintptr_t place, uint64_t unlike) {
    uint32_t bits = unlike ? (uint32_t)__builtin_popcountll(unlike) : 0;
    uint32_t at = (uint32_t)((((uint64_t)place * 0x9e3779b97f4a7c15u) >> 54) * 64 + (bits > 63 ? 63 : bits));
    if (!seen[at]) {
        seen[at] = 1;
        touched[count++] = at;
    }
}

#define COMPARE(name, type) \
    void name(type a, type b) { note((uintptr_t)__builtin_return_address(0), (uint64_t)(type)(a ^ b)); }
COMPARE(__sanitizer_cov_trace_cmp1, uint8_t)
COMPARE(__sanitizer_cov_trace_cmp2, uint16_t)
COMPARE(__sanitizer_cov_trace_cmp4, uint32_t)
COMPARE(__sanitizer_cov_trace_cmp8, uint64_t)
COMPARE(__sanitizer_cov_trace_const_cmp1, uint8_t)
COMPARE(__sanitizer_cov_trace_const_cmp2, uint16_t)
COMPARE(__sanitizer_cov_trace_const_cmp4, uint32_t)
COMPARE(__sanitizer_cov_trace_const_cmp8, uint64_t)

// cases[0] is how many there are, cases[1] their size in bits. The nearest of them counts.
void __sanitizer_cov_trace_switch(uint64_t value, uint64_t *cases) {
    uint64_t best = ~0ull;
    for (uint64_t i = 0; i < cases[0]; i++) {
        uint64_t unlike = value ^ cases[2 + i];
        if (__builtin_popcountll(unlike) < __builtin_popcountll(best)) best = unlike;
    }
    note((uintptr_t)__builtin_return_address(0), best);
}

// Clang reports comparisons only together with places, and those are counted another way.
void __sanitizer_cov_trace_pc(void) {}

void kon_cover_clear(void) {
    while (count) seen[touched[--count]] = 0;
}

// The places in `seen` touched since the last clear, and how many.
uint32_t *kon_cover_touched(void) { return touched; }
uint64_t kon_cover_count(void) { return count; }
