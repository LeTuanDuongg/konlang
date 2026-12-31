// See link_a.c.
#include <stdint.h>

int32_t replaced(void) { return 2; }
__declspec(selectany) int32_t shared_number = 300;
int32_t *shared_from_b(void) { return &shared_number; }
extern __thread int32_t per_thread;
int32_t thread_from_b(void) { return per_thread; }
// The same memory as link_a.c's, which asks for less.
int32_t common_number[40] __attribute__((common));
int32_t called_as_import_b(void) { return 40; }
// Written in one order and placed in the other, so the unwind table has to be sorted.
__attribute__((section(".text$z"), noinline)) int32_t placed_last(int32_t n) { volatile int32_t room[8] = {n}; return room[0] + called_as_import_b(); }
__attribute__((section(".text$a"), noinline)) int32_t placed_first(int32_t n) { volatile int32_t room[8] = {n}; return placed_last(room[0]); }
