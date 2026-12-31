// Writes the block lz4 makes of each of the files plain-0, plain-1, ... of a folder as plain-0.c.lz4: input for the pack.
#include <stdio.h>
#include "lz4.c"

int main(int count, char **words) {
    static char path[2000], data[1 << 20], out[LZ4_COMPRESSBOUND(1 << 20)];
    for (int n = 0; count == 2; n++) {
        snprintf(path, sizeof path, "%s/plain-%d", words[1], n);
        FILE *file = fopen(path, "rb");
        if (!file) return n == 0;
        int size = (int)fread(data, 1, sizeof data, file);
        fclose(file);
        int made = LZ4_compress_fast(data, out, size, sizeof out, 1 + n % 7 * 8);
        snprintf(path, sizeof path, "%s/plain-%d.c.lz4", words[1], n);
        if (made <= 0 || !(file = fopen(path, "wb")) || fwrite(out, 1, made, file) != (size_t)made || fclose(file)) return 2;
    }
    return 3;
}
