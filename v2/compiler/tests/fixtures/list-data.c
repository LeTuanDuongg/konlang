#include <stdint.h>
int64_t updateList(int64_t *data, uint64_t length) {
    if (!length) return 0;
    if (length != 3) return -1;
    data[1] = 12;
    return data[0] + data[1] + data[2];
}
