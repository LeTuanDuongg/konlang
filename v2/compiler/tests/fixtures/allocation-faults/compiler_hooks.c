/* Linked only into the compiler used by the Windows output atomicity test. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <windows.h>

void *kon_test_real_alloc(uint64_t bytes);
void *kon_test_real_realloc(void *pointer, uint64_t bytes);
void kon_test_real_free(void *pointer);

static unsigned long attempts;
static unsigned long fail_at;

static void report(void) { fprintf(stderr, "allocation attempts=%lu\n", attempts); }

static int fail_now(void) {
    if (attempts == 0) {
        const char *setting = getenv("KON_TEST_COMPILER_FAIL_AT");
        fail_at = setting ? strtoul(setting, NULL, 10) : 0;
        SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
        atexit(report);
    }
    if (++attempts != fail_at) return 0;
    fprintf(stderr, "injected compiler allocation failure at %lu\n", attempts);
    return 1;
}

void *kon_v2_alloc(uint64_t bytes) {
    return fail_now() ? NULL : kon_test_real_alloc(bytes);
}

void *kon_v2_realloc(void *pointer, uint64_t bytes) {
    return fail_now() ? NULL : kon_test_real_realloc(pointer, bytes);
}

void kon_v2_free(void *pointer) { kon_test_real_free(pointer); }
