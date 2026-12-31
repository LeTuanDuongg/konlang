#include <stdint.h>
struct buffer { uint8_t prefix; int32_t values[3]; };
struct outer { struct buffer value; uint8_t tail; };
uint64_t layout_size(void) { return sizeof(struct outer); }
uint64_t layout_alignment(void) { return _Alignof(struct outer); }
