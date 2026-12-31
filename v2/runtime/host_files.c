/* What the compiler's C host needs from the system: canonical paths, file identity and replacement, the few file
   operations of the CLI and the environment. The compiler on Windows links the same functions in Kon
   (kon/host.kon); this file serves Stage0, Linux, macOS and the tests that link the C host. */
#if defined(__APPLE__)
#define _DARWIN_C_SOURCE
#endif
#if !defined(_WIN32)
#define _XOPEN_SOURCE 700
#endif
#include <errno.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#if defined(__APPLE__)
#include <mach-o/dyld.h>
#endif
#if defined(_WIN32)
#include <windows.h>
#else
#include <sys/stat.h>
#include <unistd.h>
#endif

/* ---------- paths ---------- */

#if defined(_WIN32)
/* NUL-terminated UTF-8; malformed text is refused rather than opening another path. */
static wchar_t *wide_text(const char *text) {
    int count = text ? MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text, -1, NULL, 0) : 0;
    wchar_t *wide = count ? malloc((size_t)count * sizeof(*wide)) : NULL;
    if (wide && !MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text, -1, wide, count)) { free(wide); return NULL; }
    return wide;
}

static wchar_t *wide_input(const uint8_t *path, uint64_t length) {
    if (!path || length > INT32_MAX || memchr(path, 0, (size_t)length)) return NULL;
    int count = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (const char *)path, (int)length, NULL, 0);
    if (!count) return NULL;
    wchar_t *wide = malloc(((size_t)count + 1) * sizeof(*wide));
    if (!wide) return NULL;
    if (MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (const char *)path, (int)length, wide, count) != count) { free(wide); return NULL; }
    wide[count] = 0;
    return wide;
}

static uint8_t *utf8_output(const wchar_t *wide, uint64_t *length, int32_t *status) {
    int count = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, wide, -1, NULL, 0, NULL, NULL);
    if (!count) return NULL;
    uint8_t *bytes = malloc((size_t)count);
    if (!bytes) return NULL;
    if (WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, wide, -1, (char *)bytes, count, NULL, NULL) != count) { free(bytes); return NULL; }
    *length = (uint64_t)count - 1; *status = 0;
    return bytes;
}

static wchar_t *absolute_path(const wchar_t *input) {
    /* Normalize DOS dot components before restoring the long-path prefix. */
    wchar_t *ordinary = NULL;
    if (wcsncmp(input, L"\\\\?\\UNC\\", 8) == 0) {
        size_t count = wcslen(input + 8);
        ordinary = malloc((count + 3) * sizeof(*ordinary));
        if (!ordinary) return NULL;
        ordinary[0] = L'\\'; ordinary[1] = L'\\'; memcpy(ordinary + 2, input + 8, (count + 1) * sizeof(*ordinary));
        input = ordinary;
    } else if (wcsncmp(input, L"\\\\?\\", 4) == 0) { input += 4; }
    DWORD needed = GetFullPathNameW(input, 0, NULL, NULL);
    if (!needed || needed == UINT32_MAX) { free(ordinary); return NULL; }
    wchar_t *full = malloc((size_t)needed * sizeof(*full));
    if (!full) { free(ordinary); return NULL; }
    DWORD written = GetFullPathNameW(input, needed, full, NULL); free(ordinary);
    if (!written || written >= needed) { free(full); return NULL; }
    int unc = full[0] == L'\\' && full[1] == L'\\';
    size_t prefix = unc ? 8 : 4, skip = unc ? 2 : 0;
    wchar_t *extended = malloc(((size_t)written - skip + prefix + 1) * sizeof(*extended));
    if (!extended) { free(full); return NULL; }
    memcpy(extended, unc ? L"\\\\?\\UNC\\" : L"\\\\?\\", prefix * sizeof(*extended));
    memcpy(extended + prefix, full + skip, ((size_t)written - skip + 1) * sizeof(*extended));
    free(full); return extended;
}
#endif

uint8_t *kon_bootstrap_canonical(const uint8_t *path, uint64_t length, uint64_t *out_length, int32_t *status) {
    *out_length = 0; *status = -1;
    if (!path || !length || length > SIZE_MAX - 1 || memchr(path, 0, (size_t)length)) return NULL;
#if defined(_WIN32)
    wchar_t *wide = wide_input(path, length);
    if (!wide) return NULL;
    wchar_t *absolute = absolute_path(wide); free(wide);
    if (!absolute) return NULL;
    HANDLE file = CreateFileW(absolute, 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, NULL);
    free(absolute);
    if (file == INVALID_HANDLE_VALUE) return NULL;
    DWORD needed = GetFinalPathNameByHandleW(file, NULL, 0, FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
    if (!needed || needed == UINT32_MAX) { CloseHandle(file); return NULL; }
    wchar_t *canonical = malloc(((size_t)needed + 1) * sizeof(*canonical));
    if (!canonical) { CloseHandle(file); return NULL; }
    DWORD written = GetFinalPathNameByHandleW(file, canonical, needed + 1, FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
    BOOL closed = CloseHandle(file);
    if (!closed || !written || written > needed) { free(canonical); return NULL; }
    uint8_t *result = utf8_output(canonical, out_length, status);
    free(canonical); return result;
#else
    char *terminated = malloc((size_t)length + 1);
    if (!terminated) return NULL;
    memcpy(terminated, path, (size_t)length); terminated[length] = 0;
    char *canonical = realpath(terminated, NULL); free(terminated);
    if (!canonical) return NULL;
    *out_length = strlen(canonical); *status = 0; return (uint8_t *)canonical;
#endif
}

uint8_t *kon_bootstrap_executable(uint64_t *out_length, int32_t *status) {
    *out_length = 0; *status = -1;
#if defined(_WIN32)
    for (DWORD capacity = 256; capacity <= 32768; capacity *= 2) {
        wchar_t *wide = malloc((size_t)capacity * sizeof(*wide));
        if (!wide) return NULL;
        DWORD written = GetModuleFileNameW(NULL, wide, capacity);
        if (!written) { free(wide); return NULL; }
        if (written < capacity) {
            uint8_t *result = utf8_output(wide, out_length, status);
            free(wide); return result;
        }
        free(wide);
    }
#elif defined(__APPLE__)
    uint32_t capacity = 0;
    _NSGetExecutablePath(NULL, &capacity);
    if (!capacity) return NULL;
    char *path = malloc(capacity);
    if (!path) return NULL;
    if (_NSGetExecutablePath(path, &capacity) != 0) { free(path); return NULL; }
    char *canonical = realpath(path, NULL); free(path);
    if (!canonical) return NULL;
    *out_length = strlen(canonical); *status = 0; return (uint8_t *)canonical;
#elif defined(__linux__)
    for (size_t capacity = 256; capacity <= 1048576; capacity *= 2) {
        uint8_t *bytes = malloc(capacity + 1);
        if (!bytes) return NULL;
        ssize_t written = readlink("/proc/self/exe", (char *)bytes, capacity);
        if (written < 0) { free(bytes); return NULL; }
        if ((size_t)written < capacity) {
            bytes[written] = 0; *out_length = (uint64_t)written; *status = 0;
            return bytes;
        }
        free(bytes);
    }
#endif
    return NULL;
}

int32_t kon_bootstrap_host(void) {
#if defined(_WIN32)
    return 1;
#elif defined(__APPLE__) && defined(__aarch64__)
    return 3;
#else
    return 2;
#endif
}

/* File identity includes hard links, symlinks and Windows path aliases. */
int32_t kon_bootstrap_same_file(const uint8_t *left, const uint8_t *right) {
    if (!left || !right) return -1;
#if defined(_WIN32)
    wchar_t *a = wide_input(left, strlen((const char *)left));
    wchar_t *b = wide_input(right, strlen((const char *)right));
    if (!a || !b) { free(a); free(b); return -1; }
    HANDLE x = CreateFileW(a, 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, NULL);
    DWORD error_x = x == INVALID_HANDLE_VALUE ? GetLastError() : 0;
    HANDLE y = CreateFileW(b, 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, NULL);
    DWORD error_y = y == INVALID_HANDLE_VALUE ? GetLastError() : 0;
    free(a); free(b);
    int32_t result = -1;
    if (x != INVALID_HANDLE_VALUE && y != INVALID_HANDLE_VALUE) {
        BY_HANDLE_FILE_INFORMATION i, j;
        if (GetFileInformationByHandle(x, &i) && GetFileInformationByHandle(y, &j))
            result = i.dwVolumeSerialNumber == j.dwVolumeSerialNumber && i.nFileIndexHigh == j.nFileIndexHigh && i.nFileIndexLow == j.nFileIndexLow;
    } else if ((!error_x || error_x == ERROR_FILE_NOT_FOUND || error_x == ERROR_PATH_NOT_FOUND) &&
               (!error_y || error_y == ERROR_FILE_NOT_FOUND || error_y == ERROR_PATH_NOT_FOUND)) result = 0;
    if (x != INVALID_HANDLE_VALUE && !CloseHandle(x)) result = -1;
    if (y != INVALID_HANDLE_VALUE && !CloseHandle(y)) result = -1;
    return result;
#else
    struct stat a, b;
    if (stat((const char *)left, &a) != 0) return errno == ENOENT ? 0 : -1;
    if (stat((const char *)right, &b) != 0) return errno == ENOENT ? 0 : -1;
    return a.st_dev == b.st_dev && a.st_ino == b.st_ino;
#endif
}

/* Move an already-complete sibling product; a failed replacement keeps output. */
int32_t kon_bootstrap_replace(const uint8_t *source, const uint8_t *destination) {
    if (!source || !destination) return -1;
#if defined(_WIN32)
    wchar_t *a = wide_input(source, strlen((const char *)source));
    wchar_t *b = wide_input(destination, strlen((const char *)destination));
    if (!a || !b) { free(a); free(b); return -1; }
    int32_t result = MoveFileExW(a, b, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) ? 0 : -1;
    free(a); free(b); return result;
#else
    return rename((const char *)source, (const char *)destination) == 0 ? 0 : -1;
#endif
}

/* ---------- files ---------- */

void *kon_fs_open(const char *path, int32_t mode) {
    static const char *const modes[] = {"rb", "wb", "ab", "r+b"};
    if (!path || mode < 0 || mode > 3) return NULL;
#if defined(_WIN32)
    wchar_t *wide = wide_text(path);
    if (!wide) return NULL;
    wchar_t wide_mode[4] = {0};
    for (int i = 0; modes[mode][i]; ++i) wide_mode[i] = (wchar_t)modes[mode][i];
    FILE *file = _wfopen(wide, wide_mode);
    free(wide);
    return file;
#else
    return fopen(path, modes[mode]);
#endif
}

/* Kind 1 file, 2 directory, 3 other, following symbolic links; whole seconds since 1970, rounded down. */
int32_t kon_fs_metadata(const char *path, uint32_t *kind, uint64_t *bytes, int64_t *modified_seconds) {
    if (!path || !kind || !bytes || !modified_seconds) return -1;
#if defined(_WIN32)
    wchar_t *wide = wide_text(path);
    if (!wide) return -1;
    HANDLE file = CreateFileW(wide, FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL,
                              OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, NULL);
    free(wide);
    if (file == INVALID_HANDLE_VALUE) return -1;
    BY_HANDLE_FILE_INFORMATION info;
    BOOL obtained = GetFileInformationByHandle(file, &info);
    DWORD type = obtained ? GetFileType(file) : 0;
    BOOL closed = CloseHandle(file);
    if (!obtained) return -1;
    if (!closed) return -2;
    uint64_t ticks = ((uint64_t)info.ftLastWriteTime.dwHighDateTime << 32) | info.ftLastWriteTime.dwLowDateTime;
    const uint64_t epoch = 116444736000000000ULL, second = 10000000ULL;
    *kind = type != FILE_TYPE_DISK ? 3 : (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) ? 2 : 1;
    *bytes = ((uint64_t)info.nFileSizeHigh << 32) | info.nFileSizeLow;
    *modified_seconds = ticks >= epoch ? (int64_t)((ticks - epoch) / second)
                                       : -(int64_t)((epoch - ticks + second - 1) / second);
#else
    struct stat info;
    if (stat(path, &info) != 0 || info.st_size < 0) return -1;
    *kind = S_ISREG(info.st_mode) ? 1 : (S_ISDIR(info.st_mode) ? 2 : 3);
    *bytes = (uint64_t)info.st_size;
    *modified_seconds = (int64_t)info.st_mtime;
#endif
    return 0;
}

#if defined(_WIN32)
int32_t kon_fs_create_dir(const char *path) {
    wchar_t *wide = wide_text(path);
    int32_t status = wide && CreateDirectoryW(wide, NULL) ? 0 : -1;
    free(wide);
    return status;
}

int32_t kon_fs_remove_dir(const char *path) {
    wchar_t *wide = wide_text(path);
    int32_t status = wide && RemoveDirectoryW(wide) ? 0 : -1;
    free(wide);
    return status;
}

int32_t kon_fs_remove(const char *path) {
    wchar_t *wide = wide_text(path);
    int32_t status = wide && _wremove(wide) == 0 ? 0 : -1;
    free(wide);
    return status;
}
#else
int32_t kon_fs_create_dir(const char *path) { return path && mkdir(path, 0777) == 0 ? 0 : -1; }
int32_t kon_fs_remove_dir(const char *path) { return path && rmdir(path) == 0 ? 0 : -1; }
int32_t kon_fs_remove(const char *path) { return path && remove(path) == 0 ? 0 : -1; }
#endif

/* ---------- environment and process ---------- */

/* Status: -1 invalid input, -2 OS failure, -3 allocation, -4 encoding, -5 range. */
static int kon_os_valid_utf8(const uint8_t *bytes, uint64_t length) {
    if (!bytes && length) return 0;
    for (uint64_t index = 0; index < length;) {
        unsigned first = bytes[index++], width;
        if (!first) return 0;
        if (first < 128) continue;
        if (first >= 194 && first <= 223) width = 1;
        else if (first >= 224 && first <= 239) width = 2;
        else if (first >= 240 && first <= 244) width = 3;
        else return 0;
        if (length - index < width) return 0;
        unsigned second = bytes[index];
        if (second < 128 || second > 191 || (first == 224 && second < 160)
            || (first == 237 && second > 159) || (first == 240 && second < 144)
            || (first == 244 && second > 143)) return 0;
        for (unsigned part = 0; part < width; ++part) {
            if (bytes[index] < 128 || bytes[index] > 191) return 0;
            ++index;
        }
    }
    return 1;
}

static char *kon_os_string(const uint8_t *bytes, uint64_t length,
                           int name, int32_t *status) {
    if (length >= (uint64_t)(size_t)-1) { *status = -5; return 0; }
    if (!kon_os_valid_utf8(bytes, length)) { *status = -4; return 0; }
    if (name) {
        if (!length) { *status = -1; return 0; }
        for (uint64_t index = 0; index < length; ++index) {
            if (bytes[index] == '=') { *status = -1; return 0; }
        }
    }
    char *result = malloc((size_t)length + 1);
    if (!result) { *status = -3; return 0; }
    for (uint64_t index = 0; index < length; ++index) result[index] = (char)bytes[index];
    result[length] = 0;
    *status = 0;
    return result;
}

static unsigned char kon_os_environment_lock;
static void kon_os_lock_environment(void) {
    while (__atomic_test_and_set(&kon_os_environment_lock, __ATOMIC_ACQUIRE)) { }
}
static void kon_os_unlock_environment(void) {
    __atomic_clear(&kon_os_environment_lock, __ATOMIC_RELEASE);
}

#if defined(_WIN32)
static uint8_t *kon_os_utf8_snapshot(const wchar_t *wide,
                                      uint64_t *length, int32_t *status) {
    int count = WideCharToMultiByte(65001, 128, wide, -1, 0, 0, 0, 0);
    if (!count) { *status = -4; return 0; }
    uint8_t *result = malloc((size_t)count);
    if (!result) { *status = -3; return 0; }
    if (!WideCharToMultiByte(65001, 128, wide, -1, (char *)result, count, 0, 0)) {
        free(result); *status = -4; return 0;
    }
    *length = (uint64_t)count - 1;
    *status = 0;
    return result;
}
#endif

uint8_t *kon_os_env_get(const uint8_t *name, uint64_t name_length,
                         uint64_t *length, int32_t *status) {
    if (!status) return 0;
    *status = -1;
    if (!length) return 0;
    char *key = kon_os_string(name, name_length, 1, status);
    if (!key) return 0;
    uint8_t *result = 0;
    kon_os_lock_environment();
#if defined(_WIN32)
    wchar_t *wide_key = wide_text(key);
    if (!wide_key) { *status = -3; goto finished; }
    for (unsigned attempt = 0; attempt < 4; ++attempt) {
        SetLastError(0);
        unsigned long count = GetEnvironmentVariableW(wide_key, 0, 0);
        if (!count && GetLastError() == 203) { *status = 1; break; }
        if (!count && GetLastError() != 0) { *status = -2; break; }
        if (!count) count = 1;
        wchar_t *wide = malloc((size_t)count * sizeof(*wide));
        if (!wide) { *status = -3; break; }
        wide[0] = 0;
        SetLastError(0);
        unsigned long used = GetEnvironmentVariableW(wide_key, wide, count);
        unsigned long error = GetLastError();
        if (used >= count) { free(wide); *status = -2; continue; }
        if (!used && error) {
            free(wide); *status = error == 203 ? 1 : -2; break;
        }
        result = kon_os_utf8_snapshot(wide, length, status);
        free(wide);
        break;
    }
    free(wide_key);
finished:
#else
    const char *value = getenv(key);
    if (!value) *status = 1;
    else {
        uint64_t count = 0;
        while (value[count]) ++count;
        result = (uint8_t *)kon_os_string((const uint8_t *)value, count, 0, status);
        if (result) *length = count;
    }
#endif
    kon_os_unlock_environment();
    free(key);
    return result;
}

int32_t kon_os_env_change(const uint8_t *name, uint64_t name_length,
                             const uint8_t *value, uint64_t value_length,
                             int32_t remove) {
    if (remove != 0 && remove != 1) return -1;
    int32_t status;
    char *key = kon_os_string(name, name_length, 1, &status);
    if (!key) return status;
    char *text = remove ? 0 : kon_os_string(value, value_length, 0, &status);
    if (!remove && !text) { free(key); return status; }
#if defined(_WIN32)
    wchar_t *wide_key = wide_text(key);
    wchar_t *wide_value = remove ? 0 : wide_text(text);
    if (!wide_key || (!remove && !wide_value)) status = -3;
    else {
        kon_os_lock_environment();
        int result = SetEnvironmentVariableW(wide_key, wide_value);
        /* Removing an already absent variable is idempotent. */
        status = result || (remove && GetLastError() == 203) ? 0 : -2;
        kon_os_unlock_environment();
    }
    free(wide_value);
    free(wide_key);
#else
    kon_os_lock_environment();
    status = (remove ? unsetenv(key) : setenv(key, text, 1)) == 0 ? 0 : -2;
    kon_os_unlock_environment();
#endif
    free(text);
    free(key);
    return status;
}

uint64_t kon_os_process_id(void) {
#if defined(_WIN32)
    return GetCurrentProcessId();
#else
    return (uint64_t)getpid();
#endif
}
