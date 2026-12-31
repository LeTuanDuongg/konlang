#include <stdint.h>
struct inner { uint8_t a; uint64_t b; uint8_t c; };
struct pointed { uint8_t first; struct inner inner; uint8_t last; };
struct passed { uint8_t left; int64_t right; uint8_t more; };
struct deep { uint8_t x; uint32_t y; uint8_t z; };
struct outside { struct deep parts[2]; };
struct exported { uint8_t one; int64_t two; uint8_t three; };
extern struct exported order_make(uint8_t n);
int64_t order_sum(const struct pointed *p) { return p->first + p->inner.a * 10 + (int64_t)p->inner.b * 100 + p->inner.c * 1000 + p->last * 10000; }
struct passed order_echo(struct passed p) {
    struct exported e = order_make(1);
    struct passed out = { p.more, p.right + e.two, p.left };
    return e.one == 1 && e.three == 2 ? out : p;
}
int64_t order_part(const struct outside *p) {
    const struct deep *a = &p->parts[0], *b = &p->parts[1];
    return a->x + a->y * 10 + a->z * 100 + b->x * 1000 + b->y * 10000 + b->z * 100000;
}
