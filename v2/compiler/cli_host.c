/* OS ABI adapter only; compiler decisions remain in canonical V2. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <limits.h>
#ifdef _WIN32
#include <io.h>
#include <fcntl.h>
#endif

extern uint8_t *kon_os_env_get(const uint8_t *, uint64_t, uint64_t *, int32_t *);
extern int32_t kon_fs_metadata(const char *, uint32_t *, uint64_t *, int64_t *);
extern void *kon_fs_open(const char *, int32_t);

static _Thread_local uint8_t *environment;
static _Thread_local uint64_t environment_length;

int32_t kon_cli_stdio_binary(void) {
#ifdef _WIN32
    if (_setmode(_fileno(stdin), _O_BINARY) == -1 ||
        _setmode(_fileno(stdout), _O_BINARY) == -1) return -1;
#endif
    return 0;
}

int32_t kon_cli_stdin_byte(void) {
    int byte = fgetc(stdin);
    return byte == EOF ? (ferror(stdin) ? -2 : -1) : byte;
}

/* The same formatter serves the standalone distribution and native CLI. */
void kon_dist_out_reset(void) {
#ifdef _WIN32
    (void)_setmode(_fileno(stdout), _O_BINARY);
#endif
}
void kon_dist_out_byte(uint8_t value) { (void)fputc(value, stdout); }
void kon_dist_out_flush(void) { (void)fflush(stdout); }

int32_t kon_cli_print(const uint8_t *bytes, uint64_t length) {
    if ((!bytes && length) || length > SIZE_MAX) return -1;
    return fwrite(bytes, 1, (size_t)length, stdout) == length && !fflush(stdout) ? 0 : -1;
}

int32_t kon_cli_error(const uint8_t *bytes, uint64_t length) {
    if ((!bytes && length) || length > SIZE_MAX) return -1;
    return fwrite(bytes, 1, (size_t)length, stderr) == length && !fflush(stderr) ? 0 : -1;
}

int64_t kon_cli_env(const uint8_t *key, uint64_t length) {
    free(environment);
    environment = NULL;
    environment_length = 0;
    int32_t status = -1;
    environment = kon_os_env_get(key, length, &environment_length, &status);
    if (status == 1) return -1;
    if (status || environment_length > INT64_MAX) return -2;
    return (int64_t)environment_length;
}

uint8_t kon_cli_env_byte(uint64_t at) {
    return at < environment_length ? environment[at] : 0;
}

void kon_cli_env_clear(void) {
    free(environment);
    environment = NULL;
    environment_length = 0;
}

int32_t kon_cli_metadata(const char *path) {
    uint32_t kind = 0;
    uint64_t bytes = 0;
    int64_t modified = 0;
    return kon_fs_metadata(path, &kind, &bytes, &modified) ? -1 : (int32_t)kind;
}

/* Size or modification time of a file, or -1. */
int64_t kon_cli_stamp(const char *path, int32_t modified) {
    uint32_t kind = 0;
    uint64_t bytes = 0;
    int64_t when = 0;
    if (kon_fs_metadata(path, &kind, &bytes, &when) || kind != 1 || bytes > INT64_MAX) return -1;
    return modified ? when : (int64_t)bytes;
}

int32_t kon_cli_write(const char *path, const uint8_t *bytes, uint64_t length) {
    if ((!bytes && length) || length > SIZE_MAX) return -1;
    FILE *file = kon_fs_open(path, 1);
    if (!file) return -1;
    int good = fwrite(bytes, 1, (size_t)length, file) == length;
    if (fclose(file)) good = 0;
    return good ? 0 : -1;
}

#include "llvm_object_host.h"
