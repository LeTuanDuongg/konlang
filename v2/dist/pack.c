/* Build step: pack launcher.exe archive output.exe compresses the archive with LZMS and appends it and a trailer to
   the launcher. kon_dist.c reads them back. */
#define _WIN32_WINNT 0x0602
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <compressapi.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct Trailer {
    char magic[8];
    uint64_t compressed;
    uint64_t raw;
    uint64_t hash;
} Trailer;

static uint8_t *read_all(const char *path, uint64_t *size) {
    FILE *file = fopen(path, "rb");
    if (!file) return NULL;
    _fseeki64(file, 0, SEEK_END);
    *size = (uint64_t)_ftelli64(file);
    _fseeki64(file, 0, SEEK_SET);
    uint8_t *data = malloc((size_t)*size);
    if (data && fread(data, 1, (size_t)*size, file) != *size) { free(data); data = NULL; }
    fclose(file);
    return data;
}

int main(int count, char **values) {
    if (count != 4) return 2;
    uint64_t launcher_size, raw_size;
    uint8_t *launcher = read_all(values[1], &launcher_size), *raw = read_all(values[2], &raw_size);
    if (!launcher || !raw) return 3;
    Trailer trailer;
    memcpy(trailer.magic, "KONDIST1", 8);
    trailer.raw = raw_size;
    trailer.hash = 14695981039346656037ULL;
    for (uint64_t i = 0; i < raw_size; i++) trailer.hash = (trailer.hash ^ raw[i]) * 1099511628211ULL;
    COMPRESSOR_HANDLE compressor;
    if (!CreateCompressor(COMPRESS_ALGORITHM_LZMS, NULL, &compressor)) return 4;
    SIZE_T room = (SIZE_T)raw_size + (SIZE_T)raw_size / 8 + (1 << 20), made = 0;
    uint8_t *packed = malloc(room);
    if (!packed || !Compress(compressor, raw, (SIZE_T)raw_size, packed, room, &made)) return 5;
    trailer.compressed = made;
    FILE *file = fopen(values[3], "wb");
    if (!file) return 6;
    int good = fwrite(launcher, 1, (size_t)launcher_size, file) == launcher_size &&
               fwrite(packed, 1, made, file) == made && fwrite(&trailer, sizeof trailer, 1, file) == 1;
    if (fclose(file) != 0 || !good) return 7;
    printf("%llu bytes of toolchain packed into %llu\n", (unsigned long long)raw_size, (unsigned long long)made);
    return 0;
}
