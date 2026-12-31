/* The rows of rows.kon in C, over the same objects in memory, without the checks. A slice comes as Kon passes one: where its
   elements lie, where it begins and where it ends. tests/check_costs.js adds the table of names. */
#include <stdint.h>
typedef uint64_t u64;
typedef int64_t i64;
typedef struct { u64 *data; u64 length, room; } List;
typedef struct { u64 x, y, z; } Point;
typedef struct { Point *data; u64 length, room; } Points;
typedef struct { uint8_t *data; u64 length, room; } Bytes;
/* tag 0 is some and ok */
typedef struct { u64 tag, value; } Choice;
typedef struct {
    List list, other;
    Points points;
    Bytes bytes;
    u64 array[16];
    Bytes text;
    Choice maybe, answer;
    double x, y;
    float z;
    u64 width, height;
} World;
typedef struct { List items; uint32_t id; } Region;
typedef struct { List items, owners, places, generations, spare; } Pool;
static const u64 Table[16] = { 3, 1, 4, 1, 5, 9, 2, 6, 5, 3, 5, 8, 9, 7, 9, 3 };
#define ROW(name) u64 name(World *w, u64 a, u64 b)

ROW(list_unknown) { return w->list.data[a]; }
ROW(list_store) { w->list.data[a] = b; return b; }
ROW(list_update) { w->list.data[a] ^= b; return b; }
ROW(list_asked) { return a < w->list.length ? w->list.data[a] : 0; }
ROW(list_constant) { return w->list.data[3]; }
ROW(list_four) { if (w->list.length < 4) return 0; const u64 *d = w->list.data; return d[0] ^ d[1] ^ d[2] ^ d[3]; }
ROW(list_pair) { return w->list.data[a] ^ w->list.data[a + 1]; }
ROW(list_fields) { const Point *p = &w->points.data[a]; return p->x ^ p->y ^ p->z; }
ROW(loop_index) { u64 sum = 0; for (u64 i = 0; i < w->list.length; i++) sum = sum * 31 + w->list.data[i]; return sum; }
ROW(loop_items) { return loop_index(w, a, b); }
ROW(loop_neighbours) { u64 sum = 0; for (u64 i = 1; i < w->list.length; i++) sum = sum * 31 + (w->list.data[i] - w->list.data[i - 1]); return sum; }
ROW(loop_two) {
    if (w->list.length != w->other.length) return 0;
    u64 sum = 0;
    for (u64 i = 0; i < w->list.length; i++) sum = sum * 31 + w->list.data[i] * w->other.data[i];
    return sum;
}
ROW(loop_two_unknown) { u64 sum = 0; for (u64 i = 0; i < w->list.length; i++) sum = sum * 31 + w->list.data[i] * w->other.data[i]; return sum; }
ROW(loop_store) { u64 n = w->list.length, *to = w->other.data; const u64 *from = w->list.data; for (u64 i = 0; i < n; i++) to[i] = from[i] * 31; return 0; }
ROW(loop_steps) { u64 sum = 0; for (u64 i = 0; i < w->list.length; i += 2) sum = sum * 31 + w->list.data[i]; return sum; }
ROW(loop_grid) { u64 sum = 0; for (u64 y = 0; y < w->height; y++) for (u64 x = 0; x < w->width; x++) sum = sum * 31 + w->list.data[y * w->width + x]; return sum; }

ROW(array_unknown) { return w->array[a]; }
ROW(array_masked) { return w->array[a & 15]; }
ROW(array_rest) { return w->array[a % 16]; }
ROW(array_constant) { return w->array[3]; }
ROW(table_unknown) { return Table[a]; }

u64 slice_unknown(const u64 *of, u64 from, u64 to, u64 a) { return of[from + a]; }
u64 slice_loop(const u64 *of, u64 from, u64 to, u64 a) { u64 sum = 0; for (u64 i = 0; i < to - from; i++) sum = sum * 31 + of[from + i]; return sum; }
ROW(slice_make) { return a - b; }
ROW(text_byte) { return w->text.data[a]; }
ROW(text_loop) { u64 sum = 0; for (u64 i = 0; i < w->text.length; i++) sum = sum * 31 + w->text.data[i]; return sum; }
ROW(text_slice) { return a - b; }

/* Kon's `+`, `-` and `*` wrap. In C that is what unsigned numbers do. */
ROW(add) { return a + b; }
ROW(subtract) { return a - b; }
ROW(multiply) { return a * b; }
ROW(divide) { return a / b; }
ROW(remainder) { return a % b; }
ROW(divide_signed) { return (i64)a / (i64)b; }
ROW(remainder_signed) { return (i64)a % (i64)b; }
ROW(divide_constant) { return a / 7; }
ROW(divide_asked) { return b != 0 ? a / b : 0; }
ROW(divide_odd) { return a / (b | 1); }
ROW(shift_left) { return a << b; }
ROW(shift_right) { return (i64)a >> b; }
ROW(shift_constant) { return a << 5; }

ROW(to_u8) { return (uint8_t)a; }
ROW(to_u32) { return (uint32_t)a; }
ROW(to_i32) { return (u64)(i64)(int32_t)a; }
ROW(to_f64) { w->y = (double)(i64)a; return 0; }
ROW(unsigned_to_f64) { w->y = (double)a; return 0; }
ROW(wider_float) { w->y = w->z; return 0; }
ROW(f64_to_i64) { return (u64)(i64)w->x; }
ROW(f64_to_i32) { return (u64)(i64)(int32_t)w->x; }
ROW(f64_to_u64) { return (u64)w->x; }
ROW(f64_to_u8) { return (uint8_t)w->x; }
ROW(to_range) { return a; }
ROW(to_range_proved) { return a % 16; }

ROW(option_unwrap) { return w->maybe.value; }
ROW(option_asked) { return w->maybe.tag == 0 ? w->maybe.value : 0; }
ROW(result_unwrap) { return w->answer.value; }

ROW(thread_tag) { return a * b; }
u64 region_handle(const Region *r, uint32_t index, uint32_t region) { return r->items.data[index]; }
u64 pool_reference(const Pool *p, u64 slot, u64 generation) { return p->items.data[p->places.data[slot]]; }
