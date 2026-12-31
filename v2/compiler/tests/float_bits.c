/* Compare the actual V2-compiled scalar module against native IEEE object bits. */
#include <stdint.h>
#include <string.h>
#include <stdio.h>
extern uint64_t kon_v2_float_bits(double value, uint32_t width);
int main(void) {
    const uint64_t samples[] = {
        0, 1, 2, 0xfffffffffffff, 0x10000000000000,
        0x3fb999999999999a, 0x3ff0000000000000, 0x7fefffffffffffff
    };
    for (unsigned i = 0; i < sizeof samples / sizeof *samples; ++i) {
        double value;
        memcpy(&value, &samples[i], sizeof value);
        if (kon_v2_float_bits(value, 64) != samples[i]) return 1;
    }
    const uint32_t singles[] = { 0, 1, 2, 0x7fffff, 0x800000, 0x3dcccccd, 0x3f800001, 0x7f7fffff };
    for (unsigned i = 0; i < sizeof singles / sizeof *singles; ++i) {
        float value;
        memcpy(&value, &singles[i], sizeof value);
        if (kon_v2_float_bits(value, 32) != singles[i]) return 2;
    }
    puts("V2 float bits match native IEEE bits, including subnormals and finite limits");
    return 0;
}
