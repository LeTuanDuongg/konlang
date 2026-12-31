#include <stdint.h>
int64_t mix(int64_t a, int32_t turn) {
    uint64_t u = (uint64_t)a;
    turn &= 63;
    return (int64_t)(turn ? (u << turn) | (u >> (64 - turn)) : u);
}
uint16_t sum16(const uint8_t *data, uint64_t length) {
    uint32_t total = 0;
    for (uint64_t i = 0; i < length; i++) total += (uint32_t)data[i] << (i % 2 ? 0 : 8);
    while (total >> 16) total = (total & 0xffff) + (total >> 16);
    return (uint16_t)~total;
}
