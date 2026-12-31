#include <stdint.h>

// A small format whose last places only a file with several right parts reaches: "KoN", 3, then parts of a kind, a
// length and that many bytes.
int64_t weigh(const uint8_t *data, uint64_t size) {
    if (size < 4 || data[0] != 'K' || data[1] != 'o' || data[2] != 'N') return -1;
    if (data[3] != 3) return -2;
    uint64_t at = 4;
    int64_t sum = 0;
    int open = 0;
    while (at + 2 <= size) {
        uint8_t kind = data[at], length = data[at + 1];
        at += 2;
        if (length > size - at) return -3;
        if (kind == 40) {
            open++;
        } else if (kind == 41) {
            if (open == 0) return -4;
            open--;
            if (open == 2 && length == 5) {
                sum += 1000;
            }
        } else {
            for (uint8_t i = 0; i < length; i++) sum += data[at + i];
        }
        at += length;
    }
    return sum;
}
