/* The runtime of --target wasm32-web: memory, printing and the few C library functions compiled code calls. It is C
   because it stands under the compiler's own runtime (text.c, memory.c) and needs state of its own. What a browser
   must do is imported from kon_web_runtime.js; nothing here needs a WASI sysroot. One thread. */
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

void kon_web_print(const void *utf8, uint32_t length);
uint32_t kon_web_float_text(double value, uint32_t digits, char *out);

/* ---- Memory: blocks of 16 bytes times a power of two, each with a 16-byte head, and one free list for each size ---- */
enum { HEAD = 16, SMALLEST = 4, SIZES = 28 };
typedef struct Block { struct Block *next; uint32_t size_class; uint32_t used; } Block;
_Static_assert(sizeof(Block) <= HEAD, "a block's head is 16 bytes");
extern unsigned char __heap_base;
static Block *available[SIZES];
static uintptr_t top;

/* Lets a host see leaks: blocks in use, and the most bytes the heap has spanned. */
static uint32_t live;
__attribute__((export_name("kon_web_live_blocks"))) uint32_t kon_web_live_blocks(void) { return live; }

static void *take(uint32_t size_class) {
    Block *block = available[size_class];
    if (block) {
        available[size_class] = block->next;
    } else {
        if (!top) top = ((uintptr_t)&__heap_base + 15) & ~(uintptr_t)15;
        uint64_t end = (uint64_t)top + HEAD + ((uint64_t)1 << (size_class + SMALLEST));
        uint64_t have = (uint64_t)__builtin_wasm_memory_size(0) << 16;
        if (end > have) {
            /* Doubling keeps the number of growths small; the exact need is the fallback near the limit. */
            uint64_t need = (end - have + 65535) >> 16, more = have >> 16;
            if (more > 1024) more = 1024;
            if (more < need) more = need;
            if (end > UINT32_MAX || (__builtin_wasm_memory_grow(0, (size_t)more) == (size_t)-1 &&
                                     __builtin_wasm_memory_grow(0, (size_t)need) == (size_t)-1)) return NULL;
        }
        block = (Block *)top;
        top = (uintptr_t)end;
        block->size_class = size_class;
    }
    block->used = 1;
    live++;
    return (unsigned char *)block + HEAD;
}

void *malloc(size_t size) {
    uint32_t size_class = size <= 16 ? 0 : 32 - SMALLEST - (uint32_t)__builtin_clz((uint32_t)size - 1);
    return size_class < SIZES ? take(size_class) : NULL;
}

void free(void *pointer) {
    if (!pointer) return;
    Block *block = (Block *)((unsigned char *)pointer - HEAD);
    if (!block->used) __builtin_trap(); /* freed twice */
    block->used = 0;
    block->next = available[block->size_class];
    available[block->size_class] = block;
    live--;
}

void *realloc(void *pointer, size_t size) {
    if (!pointer) return malloc(size);
    Block *block = (Block *)((unsigned char *)pointer - HEAD);
    size_t room = (size_t)1 << (block->size_class + SMALLEST);
    if (size <= room) return pointer;
    void *moved = malloc(size);
    if (!moved) return NULL;
    memcpy(moved, pointer, room);
    free(pointer);
    return moved;
}

void *kon_v2_alloc(uint64_t bytes) { return bytes > INT32_MAX ? NULL : malloc((size_t)bytes); }
void *kon_v2_realloc(void *block, uint64_t bytes) { return bytes > INT32_MAX ? NULL : realloc(block, (size_t)bytes); }
void kon_v2_free(void *block) { free(block); }

_Noreturn void abort(void) { __builtin_trap(); }
/* Printed lines leave at once, so there is nothing to flush before a trap. */
int fflush(void *file) { (void)file; return 0; }

/* ---- The C library functions LLVM calls ---- */
void *memcpy(void *to, const void *from, size_t size) {
    __asm__ volatile("local.get %0\nlocal.get %1\nlocal.get %2\nmemory.copy 0, 0" :: "r"(to), "r"(from), "r"(size) : "memory");
    return to;
}
void *memmove(void *to, const void *from, size_t size) { return memcpy(to, from, size); }
void *memset(void *to, int value, size_t size) {
    __asm__ volatile("local.get %0\nlocal.get %1\nlocal.get %2\nmemory.fill 0" :: "r"(to), "r"(value), "r"(size) : "memory");
    return to;
}
int memcmp(const void *left, const void *right, size_t size) {
    const unsigned char *a = left, *b = right;
    for (size_t i = 0; i < size; i++) if (a[i] != b[i]) return a[i] < b[i] ? -1 : 1;
    return 0;
}
double round(double x) {
    double whole = __builtin_trunc(x);
    return __builtin_fabs(x - whole) >= 0.5 ? whole + __builtin_copysign(1.0, x) : whole;
}
float roundf(float x) {
    float whole = __builtin_truncf(x);
    return __builtin_fabsf(x - whole) >= 0.5f ? whole + __builtin_copysignf(1.0f, x) : whole;
}
double fmin(double a, double b) { return a != a ? b : b != b ? a : a < b ? a : b; }
double fmax(double a, double b) { return a != a ? b : b != b ? a : a > b ? a : b; }
float fminf(float a, float b) { return a != a ? b : b != b ? a : a < b ? a : b; }
float fmaxf(float a, float b) { return a != a ? b : b != b ? a : a > b ? a : b; }
/* A 64 by 64 bit product's high half, for overflow checks. */
__int128 __multi3(__int128 left, __int128 right) {
    uint64_t a = (uint64_t)left, b = (uint64_t)right;
    uint64_t low = (a & 0xffffffff) * (b & 0xffffffff), one = (a >> 32) * (b & 0xffffffff), two = (a & 0xffffffff) * (b >> 32);
    uint64_t middle = (low >> 32) + (one & 0xffffffff) + (two & 0xffffffff);
    union { __int128 whole; uint64_t part[2]; } out;
    out.part[0] = (low & 0xffffffff) | (middle << 32);
    out.part[1] = (a >> 32) * (b >> 32) + (one >> 32) + (two >> 32) + (middle >> 32) +
        (uint64_t)(left >> 64) * b + a * (uint64_t)(right >> 64);
    return out.whole;
}

/* ---- print, and numbers in text ---- */
static uint32_t whole(char *end, uint64_t value) {
    uint32_t count = 0;
    do { *--end = (char)('0' + value % 10); value /= 10; count++; } while (value);
    return count;
}
static uint32_t whole_signed(char *end, int64_t value) {
    uint32_t count = whole(end, value < 0 ? 0 - (uint64_t)value : (uint64_t)value);
    if (value < 0) end[-(int32_t)++count] = '-';
    return count;
}
void kon_v2_print_text(const void *bytes, uint64_t length) {
    if (length > UINT32_MAX || (!bytes && length)) abort();
    kon_web_print(bytes, (uint32_t)length);
}
void kon_v2_print_unsigned(uint64_t value) {
    char text[24];
    uint32_t count = whole(text + 24, value);
    kon_web_print(text + 24 - count, count);
}
void kon_v2_print_signed(int64_t value) {
    char text[24];
    uint32_t count = whole_signed(text + 24, value);
    kon_web_print(text + 24 - count, count);
}
/* The fewest digits that read back as the same number; `width` 32 for those of an f32. The page has 40 bytes for it. */
uint64_t kon_v2_float_text(char *out, double value, uint32_t width) { return kon_web_float_text(value, width == 32 ? 9 : 17, out); }
void kon_v2_print_float(double value, uint32_t width) {
    char text[40];
    kon_web_print(text, (uint32_t)kon_v2_float_text(text, value, width));
}
void kon_v2_print_bool(uint32_t value) { kon_web_print(value ? "true" : "false", value ? 4 : 5); }

uint32_t kon_v2_text_equal(const void *left, uint64_t left_length, const void *right, uint64_t right_length) {
    return left_length == right_length && memcmp(left, right, (size_t)left_length) == 0;
}
