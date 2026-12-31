/* Counts the instructions between `count_begin()` and `count_end()`, for tests/costs.js: the processor's trap flag stops the
   thread after every one. */
#include <stdint.h>
#include <windows.h>
static volatile int on;
static uint64_t run;
static LONG CALLBACK step(EXCEPTION_POINTERS *e) {
    if (e->ExceptionRecord->ExceptionCode != EXCEPTION_SINGLE_STEP) return EXCEPTION_CONTINUE_SEARCH;
    if (!on) return EXCEPTION_CONTINUE_EXECUTION;
    run++;
    e->ContextRecord->EFlags |= 0x100;
    return EXCEPTION_CONTINUE_EXECUTION;
}
void count_begin(void) {
    static int ready;
    if (!ready) { AddVectoredExceptionHandler(1, step); ready = 1; }
    run = 0;
    on = 1;
    __asm__ volatile("pushfq\n\torq $0x100, (%rsp)\n\tpopfq");
}
uint64_t count_end(void) {
    on = 0;
    __asm__ volatile("pushfq\n\tandq $~0x100, (%rsp)\n\tpopfq");
    return run;
}
