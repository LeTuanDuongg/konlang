#include <stdint.h>
struct inner { uint8_t a; uint32_t b; };
struct pointed { int32_t first; struct inner inner; int32_t last; };
struct passed { int32_t left; int64_t right; };
struct exported { int32_t one, two; };
extern struct exported seen_make(int32_t n);
int32_t seen_sum(const struct pointed *p) { return p->first + p->inner.a + (int32_t)p->inner.b + p->last; }
struct passed seen_echo(struct passed p) { p.left += (int32_t)(p.right == 6) + seen_make(1).two - 2; return p; }
