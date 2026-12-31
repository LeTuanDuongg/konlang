#include <stdint.h>

/* Test-only observation of the Box-backed FFI output, whose owner is restored
   by the Kon fixture. No pointer or reference is retained. */
uint64_t kon_i3_read_u64(const uint64_t *value) { return *value; }
