/* Counts the instructions a function runs, for tests/check_costs.js: the processor's trap flag stops the thread after every
   instruction, and the handler looks at the next one. Kon calls `costs_begin(row)`, the function through a table, and
   `costs_end()`, which then runs the C function of the row with the same registers. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <windows.h>
typedef uint64_t u64;
typedef u64 Row(u64, u64, u64, u64);
struct Name { const char *name; Row *twin; };
extern const struct Name costs_rows[];

struct Count { u64 run, frame, calls, result; };
struct Jump { u64 at, times; };
enum { Idle, Armed, Called, Running, Done };
static volatile int state;
static struct Count now;
static struct Jump jumps[64];
static int jump_count;
static u64 back, given[4], wanted;
static uint32_t row;

/* The conditional jumps on the path, and how often: which of them are checks is seen from the disassembly. */
static void jumped(u64 at) {
    int i = 0;
    while (i < jump_count && jumps[i].at != at) i++;
    if (i == jump_count) {
        if (i == 64) { printf("more than 64 jumps\n"); fflush(stdout); exit(1); }
        jumps[i].at = at;
        jumps[i].times = 0;
        jump_count++;
    }
    jumps[i].times++;
}
/* What the instruction at `p` is, as far as the counts ask. */
static void look(const uint8_t *p) {
    const uint8_t *q = p;
    if ((q[0] & 0xf0) == 0x40 && q[1] >= 0x50 && q[1] <= 0x5f) q++;
    /* Nothing: padding in front of a loop. */
    if (p[0] == 0x90 || (p[0] == 0x0f && p[1] == 0x1f)) return;
    while (*p == 0x66 || *p == 0x2e) p++;
    if ((p[0] == 0x0f && p[1] == 0x1f) || p[0] == 0x90) return;
    /* Coming in and going out: push, pop, ret, the stack pointer moved. */
    if ((q[0] >= 0x50 && q[0] <= 0x5f) || p[0] == 0xc3 || (p[0] == 0x48 && (p[1] == 0x83 || p[1] == 0x81) && (p[2] == 0xec || p[2] == 0xc4))) { now.frame++; return; }
    now.run++;
    if ((p[0] >= 0x70 && p[0] <= 0x7f) || (p[0] == 0x0f && p[1] >= 0x80 && p[1] <= 0x8f)) jumped((u64)p);
    if (p[0] == 0xe8 || (p[0] == 0xff && (p[1] & 0x38) == 0x10) || ((p[0] & 0xf0) == 0x40 && p[1] == 0xff && (p[2] & 0x38) == 0x10)) now.calls++;
}
static int is_call(const uint8_t *p) {
    if ((p[0] & 0xf0) == 0x40) p++;
    return p[0] == 0xe8 || (p[0] == 0xff && (p[1] & 0x38) == 0x10);
}
static LONG CALLBACK step(EXCEPTION_POINTERS *e) {
    CONTEXT *c = e->ContextRecord;
    if (e->ExceptionRecord->ExceptionCode != EXCEPTION_SINGLE_STEP || state == Idle) return EXCEPTION_CONTINUE_SEARCH;
    if (state == Called || (state == Armed && wanted && c->Rip == wanted)) {
        back = *(u64 *)c->Rsp;
        if (!wanted) { given[0] = c->Rcx; given[1] = c->Rdx; given[2] = c->R8; given[3] = c->R9; }
        state = Running;
    }
    if (state == Running && c->Rip == back) {
        now.result = c->Rax;
        state = Done;
        c->EFlags &= ~0x100u;
        return EXCEPTION_CONTINUE_EXECUTION;
    }
    if (state == Running) look((const uint8_t *)c->Rip);
    else if (state == Armed && !wanted && is_call((const uint8_t *)c->Rip)) state = Called;
    c->EFlags |= 0x100;
    return EXCEPTION_CONTINUE_EXECUTION;
}
static void arm(u64 target) {
    static int ready;
    if (!ready) { AddVectoredExceptionHandler(1, step); ready = 1; }
    now = (struct Count){ 0 };
    jump_count = 0;
    wanted = target;
    state = Armed;
}
#define STEP() __asm__ volatile("pushfq; orq $0x100, (%%rsp); popfq" ::: "cc", "memory")

static void say(const char *who) {
    if (state != Done) { printf("%s %s: never called\n", costs_rows[row].name, who); fflush(stdout); exit(1); }
    state = Idle;
    printf("%s\t%s\t%llu\t%llu\t%llu\t%llu\t", costs_rows[row].name, who, (unsigned long long)now.run, (unsigned long long)now.frame,
        (unsigned long long)now.calls, (unsigned long long)now.result);
    u64 image = (u64)GetModuleHandleW(0);
    for (int i = 0; i < jump_count; i++) printf("%s%llx*%llu", i ? "," : "", (unsigned long long)(jumps[i].at - image), (unsigned long long)jumps[i].times);
    printf("\n");
}
void costs_begin(uint32_t which) {
    row = which;
    arm(0);
    STEP();
}
void costs_end(void) {
    say("kon");
    Row *volatile twin = costs_rows[row].twin;
    arm((u64)twin);
    STEP();
    twin(given[0], given[1], given[2], given[3]);
    say("c");
    fflush(stdout);
}
