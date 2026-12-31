/* The C declarations a wasm32-web program may use: that target has no C library. */
#pragma once
#include <stddef.h>
void *malloc(size_t size);
void *realloc(void *block, size_t size);
void free(void *block);
_Noreturn void abort(void);
