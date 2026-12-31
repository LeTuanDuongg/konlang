// The four generators, each with a state of its own name, behind functions that kon anything can call. The originals keep
// their state in a variable, so each call puts the handle's state there and takes it back.
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define next splitmix_next
#include "splitmix64.c"
#undef next

#define s s_plus
#define rotl rotl_plus
#define next plus_next
#define jump plus_jump
#define long_jump plus_long_jump
#define charpoly plus_charpoly
#define jump_apply plus_jump_apply
#define jump_ce plus_jump_ce
#define jump_n plus_jump_n
#include "xoshiro256plusplus.c"
#undef s
#undef rotl
#undef next
#undef jump
#undef long_jump
#undef charpoly
#undef jump_apply
#undef jump_ce
#undef jump_n
#undef POLY_DEG

#define s s_star
#define rotl rotl_star
#define next star_next
#define jump star_jump
#define long_jump star_long_jump
#define charpoly star_charpoly
#define jump_apply star_jump_apply
#define jump_ce star_jump_ce
#define jump_n star_jump_n
#include "xoshiro256starstar.c"
#undef s
#undef rotl
#undef next
#undef jump
#undef long_jump
#undef charpoly
#undef jump_apply
#undef jump_ce
#undef jump_n
#undef POLY_DEG

#define s s_small
#define rotl rotl_small
#define next small_next
#define jump small_jump
#define long_jump small_long_jump
#define charpoly small_charpoly
#define jump_apply small_jump_apply
#define jump_ce small_jump_ce
#define jump_n small_jump_n
#include "xoshiro128plusplus.c"
#undef s

typedef struct {
    uint64_t mix, plus[4], star[4];
    uint32_t small[4];
} Handle;

void *shim_open(uint64_t a, uint64_t b, uint64_t c, uint64_t d) {
    // The 128-bit one gets the low halves.
    if (!(a | b | c | d) || !(uint32_t)(a | b | c | d)) return 0;
    Handle *h = malloc(sizeof *h);
    *h = (Handle){ a, { a, b, c, d }, { a, b, c, d }, { (uint32_t)a, (uint32_t)b, (uint32_t)c, (uint32_t)d } };
    return h;
}
void shim_close(void *h) { free(h); }

// As its authors advise: the state of the others from the numbers of splitmix64.
void shim_seed(void *handle, uint64_t seed) {
    Handle *h = handle;
    x = seed;
    for (int i = 0; i < 4; i++) h->plus[i] = h->star[i] = splitmix_next();
    x = seed;
    uint64_t two[2] = { splitmix_next(), splitmix_next() };
    memcpy(h->small, two, sizeof two);
}

uint64_t shim_mix(void *handle) {
    Handle *h = handle;
    x = h->mix;
    uint64_t out = splitmix_next();
    h->mix = x;
    return out;
}

#define CALL(name, type, state, field, call) \
    type name(void *handle) { \
        Handle *h = handle; \
        memcpy(state, h->field, sizeof state); \
        type out = call; \
        memcpy(h->field, state, sizeof state); \
        return out; \
    }
CALL(shim_plus, uint64_t, s_plus, plus, plus_next())
CALL(shim_star, uint64_t, s_star, star, star_next())
CALL(shim_small, uint32_t, s_small, small, small_next())
CALL(shim_plus_jump, uint64_t, s_plus, plus, (plus_jump(), plus_next()))
CALL(shim_plus_long, uint64_t, s_plus, plus, (plus_long_jump(), plus_next()))
CALL(shim_star_jump, uint64_t, s_star, star, (star_jump(), star_next()))
CALL(shim_star_long, uint64_t, s_star, star, (star_long_jump(), star_next()))
CALL(shim_small_jump, uint32_t, s_small, small, (small_jump(), small_next()))
CALL(shim_small_long, uint32_t, s_small, small, (small_long_jump(), small_next()))
