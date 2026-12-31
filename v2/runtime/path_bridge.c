/* Scalar FFI adapter over the existing OS path runtime; no Kon allocation is adopted. */
#include <stdint.h>
#include <stdlib.h>
#include <stddef.h>
#include <stdio.h>
#include <limits.h>
#include <string.h>
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <io.h>
#include <fcntl.h>
#include <wchar.h>
#else
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

extern uint8_t *kon_bootstrap_canonical(const uint8_t *, uint64_t, uint64_t *, int32_t *);
extern uint8_t *kon_bootstrap_executable(uint64_t *, int32_t *);

static _Thread_local uint8_t *input, *output;
static _Thread_local uint64_t input_length, input_capacity, output_length;
static _Thread_local int invalid;

void kon_v2_path_reset(void) {
    free(input); free(output);
    input = output = NULL;
    input_length = input_capacity = output_length = 0;
    invalid = 0;
}

int32_t kon_v2_path_byte(uint8_t byte) {
    if (invalid || !byte || input_length == SIZE_MAX) { invalid = 1; return -1; }
    if (input_length == input_capacity) {
        uint64_t next = input_capacity ? input_capacity * 2 : 256;
        if (next < input_capacity || next > SIZE_MAX) { invalid = 1; return -1; }
        uint8_t *grown = realloc(input, (size_t)next);
        if (!grown) { invalid = 1; return -1; }
        input = grown; input_capacity = next;
    }
    input[input_length++] = byte;
    return 0;
}

int64_t kon_v2_path_canonical(void) {
    free(output); output = NULL; output_length = 0;
    int32_t status = -1;
    if (!invalid) output = kon_bootstrap_canonical(input, input_length, &output_length, &status);
    return status == 0 && output && output_length <= INT64_MAX ? (int64_t)output_length : -1;
}

int64_t kon_v2_path_executable(void) {
    free(output); output = NULL; output_length = 0;
    int32_t status = -1;
    output = kon_bootstrap_executable(&output_length, &status);
    return status == 0 && output && output_length <= INT64_MAX ? (int64_t)output_length : -1;
}

static int64_t collect_file(FILE *file, uint64_t limit) {
    free(output); output = NULL; output_length = 0;
    if (!file) return -1;
    uint64_t capacity = 0;
    int failed = 0;
    for (;;) {
        if (output_length == limit) {
            int next = fgetc(file);
            failed = ferror(file) ? 1 : next != EOF ? 2 : 0;
            break;
        }
        size_t wanted = limit - output_length < 65536 ? (size_t)(limit - output_length) : 65536;
        if (capacity - output_length < wanted) {
            uint64_t next = capacity ? capacity * 2 : 65536;
            if (next > limit) next = limit;
            if (next < capacity || next > SIZE_MAX || next > INT64_MAX) { failed = 1; break; }
            uint8_t *grown = realloc(output, (size_t)next);
            if (!grown) { failed = 1; break; }
            output = grown; capacity = next;
        }
        size_t got = fread(output + output_length, 1, wanted, file);
        output_length += got;
        if (got < wanted) { failed = ferror(file) != 0; break; }
    }
    if (fclose(file)) failed = 1;
    return failed == 2 ? -2 : failed ? -1 : (int64_t)output_length;
}

static int64_t read_file_with_limit(uint64_t limit) {
    if (invalid || !input_length || input_length >= SIZE_MAX) return -1;
    if (input_length == input_capacity) {
        uint8_t *grown = realloc(input, (size_t)input_length + 1);
        if (!grown) return -1;
        input = grown; input_capacity = input_length + 1;
    }
    input[input_length] = 0;
    FILE *file = NULL;
#ifdef _WIN32
    if (input_length > INT_MAX) return -1;
    int needed = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (char *)input, (int)input_length, NULL, 0);
    if (needed <= 0 || (size_t)needed >= SIZE_MAX / sizeof(wchar_t)) return -1;
    wchar_t *wide = malloc(((size_t)needed + 1) * sizeof(wchar_t));
    if (!wide) return -1;
    if (MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (char *)input, (int)input_length, wide, needed) == needed) {
        wide[needed] = 0; file = _wfopen(wide, L"rb");
    }
    free(wide);
#else
    file = fopen((char *)input, "rb");
#endif
    return collect_file(file, limit);
}

int64_t kon_v2_path_read_file(void) { return read_file_with_limit(INT64_MAX); }
int64_t kon_v2_path_read_file_limit(uint64_t limit) {
    return read_file_with_limit(limit > INT64_MAX ? INT64_MAX : limit);
}

/* Check the unnormalized spelling, including drive names, alternate data
   streams, Windows dot aliases and directory traversal. */
static int asset_relative(char *path) {
    char *start = path;
    for (char *p = path;; ++p) {
        unsigned char c = (unsigned char)*p;
        if (!c || c == '/' || c == '\\') {
            if (p == start || p[-1] == '.' || p[-1] == ' ') return 0;
            if (!c) return 1;
            *p = '/';
            start = p + 1;
        } else if (c < 32 || c == ':' || c == '?' || c == '*' ||
                   c == '"' || c == '<' || c == '>' || c == '|') return 0;
    }
}

#ifdef _WIN32
static FILE *open_asset(char *root, char *relative) {
    wchar_t root_path[4096], file_path[4096], final_root[4096], final_file[4096];
    if (!MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, root, -1, root_path, 4096)) return NULL;
    HANDLE dir = CreateFileW(root_path, FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE,
                             NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, NULL);
    if (dir == INVALID_HANDLE_VALUE) return NULL;
    DWORD size = GetFinalPathNameByHandleW(dir, final_root, 4096, FILE_NAME_NORMALIZED);
    BY_HANDLE_FILE_INFORMATION info;
    FILE *result = NULL;
    if (!size || size >= 4095 || !GetFileInformationByHandle(dir, &info) ||
        !(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) goto done;
    size_t supplied = wcslen(root_path);
    if (supplied && root_path[supplied - 1] == L'\\' && final_root[size - 1] != L'\\') {
        root_path[--supplied] = 0;
    }
    if (wcscmp(root_path, final_root)) goto done;
    memcpy(file_path, final_root, (size + 1) * sizeof(wchar_t));
    if (final_root[size - 1] != L'\\') file_path[size++] = L'\\';
    if (!MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, relative, -1,
                             file_path + size, 4096 - size)) goto done;
    for (wchar_t *p = file_path + size; *p; ++p) if (*p == L'/') *p = L'\\';
    HANDLE file = CreateFileW(file_path, GENERIC_READ, FILE_SHARE_READ,
                             NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
    if (file == INVALID_HANDLE_VALUE) goto done;
    DWORD length = GetFinalPathNameByHandleW(file, final_file, 4096, FILE_NAME_NORMALIZED);
    if (GetFileType(file) == FILE_TYPE_DISK && length > size && length < 4096 &&
        !wcsncmp(file_path, final_file, size)) {
        /* Read from the checked handle so a path swap cannot replace it. */
        int fd = _open_osfhandle((intptr_t)file, _O_RDONLY | _O_BINARY);
        if (fd >= 0) {
            result = _fdopen(fd, "rb");
            if (!result) _close(fd);
            file = INVALID_HANDLE_VALUE;
        }
    }
    if (file != INVALID_HANDLE_VALUE) CloseHandle(file);
done:
    CloseHandle(dir);
    return result;
}
#else
static FILE *open_asset(char *root, char *relative) {
    size_t size = strlen(root);
    if (size > 1 && root[size - 1] == '/') root[size - 1] = 0;
    int dir = open(root, O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW);
    if (dir < 0) return NULL;
    /* Resolve each component relative to an open directory. Disallow symlinks
       so a concurrently replaced path cannot escape the project. */
    for (;;) {
        char *slash = strchr(relative, '/');
        if (slash) *slash = 0;
        int flags = O_RDONLY | O_CLOEXEC | O_NOFOLLOW | (slash ? O_DIRECTORY : O_NONBLOCK);
        int next = openat(dir, relative, flags);
        close(dir);
        if (next < 0) return NULL;
        if (!slash) {
            struct stat info;
            FILE *result = NULL;
            if (!fstat(next, &info) && S_ISREG(info.st_mode)) result = fdopen(next, "rb");
            if (!result) close(next);
            return result;
        }
        dir = next;
        relative = slash + 1;
    }
}
#endif

/* Input contains root, a separator byte supplied by Kon, and relative path. */
int64_t kon_v2_path_read_asset(uint64_t root_length, uint64_t limit) {
    if (invalid || input_length < 3 || root_length == 0 || root_length >= input_length - 1 ||
        input_length >= 8192 || limit > 1048576) return -1;
    char paths[8192];
    memcpy(paths, input, (size_t)input_length);
    paths[root_length] = paths[input_length] = 0;
    char *relative = paths + root_length + 1;
    if (!asset_relative(relative)) return -1;
    return collect_file(open_asset(paths, relative), limit);
}

uint8_t kon_v2_path_output(uint64_t at) { return at < output_length ? output[at] : 0; }
