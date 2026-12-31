/* The rows of overflow.kon in C, over the same objects in memory. With -DCHECKED each calculation is asked whether it fits,
   the way clang has for it, and stops the program where it does not; without, it is the bare one. */
#include <stdint.h>
typedef uint64_t u64;
typedef int64_t i64;
typedef struct { u64 *data; u64 length, room; } List;
typedef struct { uint8_t *data; u64 length, room; } Bytes;
typedef struct { u64 tag, value; } Choice;
typedef struct {
    List list, other, points;
    Bytes bytes;
    u64 array[16];
    Bytes text;
    Choice maybe, answer;
    double x, y;
    float z;
    u64 width, height;
} World;
#define ROW(name) u64 name(World *w, u64 a, u64 b)
#ifdef CHECKED
#define OF(what, a, b) ({ __typeof__(a) out_; if (__builtin_expect(what(a, b, &out_), 0)) __builtin_trap(); out_; })
#define ADD(a, b) OF(__builtin_add_overflow, a, b)
#define SUB(a, b) OF(__builtin_sub_overflow, a, b)
#define MUL(a, b) OF(__builtin_mul_overflow, a, b)
#else
#define ADD(a, b) ((__typeof__(a))((a) + (b)))
#define SUB(a, b) ((__typeof__(a))((a) - (b)))
#define MUL(a, b) ((__typeof__(a))((a) * (b)))
#endif

ROW(add_u64) { return ADD(a, b); }
ROW(add_i64) { return ADD((i64)a, (i64)b); }
ROW(add_i32) { return (uint32_t)ADD((int32_t)a, (int32_t)b); }
ROW(add_u8) { return ADD((uint8_t)a, (uint8_t)b); }
ROW(add_one) { return ADD(a, (u64)1); }
ROW(take_u64) { return SUB(a, b); }
ROW(take_i32) { return (uint32_t)SUB((int32_t)a, (int32_t)b); }
ROW(negated) { return SUB((i64)0, (i64)a); }
ROW(times_u64) { return MUL(a, b); }
ROW(times_i64) { return MUL((i64)a, (i64)b); }
ROW(times_u32) { return MUL((uint32_t)a, (uint32_t)b); }
ROW(times_u8) { return MUL((uint8_t)a, (uint8_t)b); }
ROW(times_ten) { return MUL(a, (u64)10); }
ROW(times_eight) { return MUL(a, (u64)8); }

ROW(place_of) { return ADD(MUL(a, w->width), b); }
ROW(digit) { return SUB(ADD(MUL(a, (u64)10), (u64)w->text.data[b]), (u64)48); }
ROW(list_add) { w->list.data[a] = ADD(w->list.data[a], b); return b; }
ROW(take_asked) { return a >= b ? SUB(a, b) : 0; }
ROW(add_widened) { return ADD((u64)(uint32_t)a, (u64)(uint32_t)b); }

ROW(loop_sum) { u64 sum = 0; for (u64 i = 0; i < w->list.length; i++) sum = ADD(sum, w->list.data[i]); return sum; }
ROW(loop_dot) { u64 sum = 0; for (u64 i = 0; i < w->list.length; i++) sum = ADD(sum, MUL(w->list.data[i], w->other.data[i])); return sum; }
ROW(loop_count) { u64 n = 0; for (u64 i = 0; i < w->list.length; i++) if (w->list.data[i] > a) n = ADD(n, (u64)1); return n; }
ROW(loop_while) { u64 seen = 0; for (u64 i = 0; i < w->list.length; i = ADD(i, (u64)1)) seen ^= w->list.data[i]; return seen; }
ROW(loop_store) { for (u64 i = 0; i < w->list.length; i++) w->other.data[i] = ADD(w->list.data[i], a); return 0; }
ROW(loop_grid) { u64 seen = 0; for (u64 y = 0; y < w->height; y++) for (u64 x = 0; x < w->width; x++) seen ^= w->list.data[ADD(MUL(y, w->width), x)]; return seen; }
