// INFLATE_STRICT makes zlib hold to the window its header names, as std/compress does. Z_SOLO leaves its allocator out.
#define Z_SOLO
#define INFLATE_STRICT
#include "inflate.c"
