#include <stdint.h>
int64_t call_it(int64_t (*f)(int64_t), int64_t x) { return f(x); }
float call_scale(float (*f)(float, float *, int32_t), float v) { float k = 4.0f; return f(v, &k, 4); }
