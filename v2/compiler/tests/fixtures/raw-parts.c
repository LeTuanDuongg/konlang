#include <stdint.h>
#include <string.h>
static int64_t *kept_box;
void rawKeepBox(int64_t *value) { kept_box = value; }
int64_t *rawReturnBox(void) { int64_t *value = kept_box; kept_box = 0; return value; }
int64_t rawRoundtrip(int64_t *data, uint64_t length, uint64_t capacity) {
    if (!data || length != 2 || capacity < 2 || data[0] != 10 || data[1] != 20) return -1;
    data[0] = 10; data[1] = 20; return data[0] + data[1];
}
int64_t rawText(uint8_t *data, uint64_t length, uint64_t capacity) {
    if (!data || length != 3 || capacity < 4 || memcmp(data, "Kon", 3) != 0 || data[3] != 0) return -1;
    return (int64_t)length;
}
