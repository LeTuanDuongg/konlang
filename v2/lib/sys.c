/* sys bridge: files, clocks and program arguments for v2/lib/sys.kon. OS calls only.
   Buffers are read only during each call and are never retained. Not thread-safe. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef __APPLE__
#include <crt_externs.h>
#endif

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <direct.h>
#include <share.h>
#else
#include <dirent.h>
#include <errno.h>
#include <poll.h>
#include <spawn.h>
#include <sys/wait.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>
#endif

#define PATH_LIMIT 4096
static char path[PATH_LIMIT + 1];
static uint32_t path_length;
static uint8_t *data;
static uint64_t data_length, data_capacity;

void kon_sys_path_reset(void) { path_length = 0; path[0] = 0; }

void kon_sys_path_byte(uint8_t value) {
    if (path_length < PATH_LIMIT) { path[path_length++] = (char)value; path[path_length] = 0; }
}
void kon_sys_path_buffer(const uint8_t *value, uint64_t length) {
    if (length > PATH_LIMIT) length = PATH_LIMIT;
    if (length) memcpy(path, value, (size_t)length);
    path_length = (uint32_t)length;
    path[path_length] = 0;
}
void kon_sys_path_text(const char *value, uint64_t length) {
    kon_sys_path_buffer((const uint8_t *)value, length);
}

#ifdef _WIN32
/* Paths are UTF-8 in Kon and UTF-16 on Windows. */
static const wchar_t *wide_path(void) {
    static wchar_t wide[PATH_LIMIT + 1];
    int count = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path, -1, wide, PATH_LIMIT);
    return count > 0 ? wide : NULL;
}
static FILE *open_path(const wchar_t *mode) {
    const wchar_t *wide = wide_path();
    return wide ? _wfopen(wide, mode) : NULL;
}
#else
static FILE *open_path(const char *mode) { return fopen(path, mode); }
#endif

static void data_clear(void) { data_length = 0; }

static int data_reserve(uint64_t size) {
    if (size > SIZE_MAX) return 0;
    if (size <= data_capacity) return 1;
    uint64_t next = data_capacity ? data_capacity : 4096;
    while (next < size) {
        if (next > SIZE_MAX / 2) { next = size; break; }
        next *= 2;
    }
    uint8_t *grown = realloc(data, (size_t)next);
    if (!grown) return 0;
    data = grown;
    data_capacity = next;
    return 1;
}

/* The file's length with its bytes ready for kon_sys_data_byte, or -1 if it cannot be read. */
int64_t kon_sys_read(void) {
#ifdef _WIN32
    FILE *file = open_path(L"rb");
#else
    FILE *file = open_path("rb");
#endif
    if (!file) return -1;
    data_clear();
    for (;;) {
        if (!data_reserve(data_length + 65536)) { fclose(file); return -1; }
        size_t got = fread(data + data_length, 1, 65536, file);
        data_length += got;
        if (got < 65536) break;
    }
    int failed = ferror(file);
    fclose(file);
    return failed ? -1 : (int64_t)data_length;
}

uint8_t kon_sys_data_byte(uint64_t index) { return index < data_length ? data[index] : 0; }
int32_t kon_sys_data_copy(uint8_t *output, uint64_t length) {
    if (length != data_length || length > SIZE_MAX || (length && !output)) return -1;
    if (length) memcpy(output, data, (size_t)length);
    /* A large file is copied out once. Kept, its bytes would stay for good, and once more for each library swapped in. */
    if (data_capacity > (1u << 20)) { free(data); data = NULL; data_length = data_capacity = 0; }
    return 0;
}

void kon_sys_write_begin(void) { data_clear(); }

int32_t kon_sys_write_byte(uint8_t value) {
    if (!data_reserve(data_length + 1)) return -1;
    data[data_length++] = value;
    return 0;
}

/* Writes the collected bytes to the path; 1 appends. A new file replaces the old one only once it is complete, and with 2
   only once its bytes are on the disk. */
int32_t kon_sys_write_end(int32_t append) {
    if (append == 1) {
#ifdef _WIN32
        FILE *file = open_path(L"ab");
#else
        FILE *file = open_path("ab");
#endif
        if (!file) return -1;
        size_t put = fwrite(data, 1, (size_t)data_length, file);
        int closed = fclose(file);
        return put == data_length && closed == 0 ? 0 : -1;
    }
    char final_path[PATH_LIMIT + 1];
    uint32_t final_length = path_length;
    memcpy(final_path, path, (size_t)path_length + 1);
    /* Two programs that write a file at once must not write in each other's bytes: on Windows the second is refused, and
       elsewhere each has a temporary file of its own. */
#ifdef _WIN32
    if (path_length + 4 > PATH_LIMIT) return -1;
    memcpy(path + path_length, ".tmp", 5);
    path_length += 4;
    const wchar_t *opened = wide_path();
    FILE *file = opened ? _wfsopen(opened, L"wb", _SH_DENYRW) : NULL;
#else
    int added = snprintf(path + path_length, PATH_LIMIT + 1 - path_length, ".%ld.tmp", (long)getpid());
    if (added < 0 || path_length + (uint32_t)added > PATH_LIMIT) { memcpy(path, final_path, (size_t)final_length + 1); return -1; }
    path_length += (uint32_t)added;
    FILE *file = open_path("wb");
#endif
    if (!file) { memcpy(path, final_path, (size_t)final_length + 1); path_length = final_length; return -1; }
    size_t put = fwrite(data, 1, (size_t)data_length, file);
    int kept = 1;
#ifdef _WIN32
    if (append == 2) kept = fflush(file) == 0 && _commit(_fileno(file)) == 0;
#else
    if (append == 2) kept = fflush(file) == 0 && fsync(fileno(file)) == 0;
#endif
    int closed = fclose(file);
    int ok = put == data_length && kept && closed == 0;
#ifdef _WIN32
    static wchar_t temporary[PATH_LIMIT + 1];
    const wchar_t *wide = wide_path();
    if (wide) wcscpy(temporary, wide);
    memcpy(path, final_path, (size_t)final_length + 1);
    path_length = final_length;
    wide = wide_path();
    if (ok && wide) {
        /* Tried again for half a second while another program has the file, as replace_file in v2/runtime/kon/win32.kon does. */
        for (DWORD pause = 1; !(ok = MoveFileExW(temporary, wide, MOVEFILE_REPLACE_EXISTING | (append == 2 ? MOVEFILE_WRITE_THROUGH : 0)) != 0); pause *= 2) {
            DWORD why = GetLastError(), there = GetFileAttributesW(wide);
            if ((why != ERROR_ACCESS_DENIED && why != ERROR_SHARING_VIOLATION) || pause > 256) break;
            if (there != INVALID_FILE_ATTRIBUTES && (there & (FILE_ATTRIBUTE_READONLY | FILE_ATTRIBUTE_DIRECTORY))) break;
            Sleep(pause);
        }
    } else ok = 0;
    if (!ok) DeleteFileW(temporary);
#else
    char temporary[PATH_LIMIT + 1];
    memcpy(temporary, path, (size_t)path_length + 1);
    memcpy(path, final_path, (size_t)final_length + 1);
    path_length = final_length;
    if (ok) ok = rename(temporary, path) == 0;
    if (ok && append == 2) {
        /* The new name is an entry of the folder, which has bytes of its own. */
        char *last = strrchr(temporary, '/');
        if (last == temporary) last[1] = 0; else if (last) *last = 0; else strcpy(temporary, ".");
        int folder = open(temporary, O_RDONLY);
        if (folder >= 0) { fsync(folder); close(folder); }
    }
    if (!ok) remove(temporary);
#endif
    return ok ? 0 : -1;
}

int32_t kon_sys_write_buffer(const uint8_t *value, uint64_t length, int32_t append) {
    if ((length && !value) || !data_reserve(length)) return -1;
    if (length) memcpy(data, value, (size_t)length);
    data_length = length;
    return kon_sys_write_end(append);
}

/* The environment variable named by the path buffer, as UTF-8 in the data buffer: its length, or -1 if unset or empty. */
int64_t kon_sys_env(void) {
    data_clear();
#ifdef _WIN32
    const wchar_t *wide = wide_path();
    if (!wide) return -1;
    DWORD need = GetEnvironmentVariableW(wide, NULL, 0);
    if (need == 0) return -1;
    wchar_t *value = malloc((size_t)need * sizeof(wchar_t));
    if (!value) return -1;
    DWORD got = GetEnvironmentVariableW(wide, value, need);
    int bytes = got > 0 && got < need ? WideCharToMultiByte(CP_UTF8, 0, value, (int)got, NULL, 0, NULL, NULL) : 0;
    if (bytes <= 0 || !data_reserve((uint64_t)bytes)) { free(value); return -1; }
    WideCharToMultiByte(CP_UTF8, 0, value, (int)got, (char *)data, bytes, NULL, NULL);
    free(value);
    data_length = (uint64_t)bytes;
#else
    const char *value = getenv(path);
    size_t bytes = value ? strlen(value) : 0;
    if (bytes == 0 || !data_reserve(bytes)) return -1;
    memcpy(data, value, bytes);
    data_length = bytes;
#endif
    return (int64_t)data_length;
}

/* Renames the path given to kon_sys_rename_from to the current path. Fails if the target exists. */
static char rename_source[PATH_LIMIT + 1];
void kon_sys_rename_from(void) { memcpy(rename_source, path, (size_t)path_length + 1); }
int32_t kon_sys_rename_to(void) {
#ifdef _WIN32
    wchar_t source[PATH_LIMIT + 1];
    if (MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, rename_source, -1, source, PATH_LIMIT) <= 0) return -1;
    const wchar_t *target = wide_path();
    return target && MoveFileExW(source, target, 0) ? 0 : -1;
#else
    struct stat existing;
    if (stat(path, &existing) == 0) return -1;
    return rename(rename_source, path) == 0 ? 0 : -1;
#endif
}

int32_t kon_sys_exists(void) {
#ifdef _WIN32
    const wchar_t *wide = wide_path();
    return wide && GetFileAttributesW(wide) != INVALID_FILE_ATTRIBUTES;
#else
    struct stat info;
    return stat(path, &info) == 0;
#endif
}

int32_t kon_sys_remove(void) {
#ifdef _WIN32
    const wchar_t *wide = wide_path();
    return wide && DeleteFileW(wide) ? 0 : -1;
#else
    return remove(path) == 0 ? 0 : -1;
#endif
}

int32_t kon_sys_remove_dir(void) {
#ifdef _WIN32
    const wchar_t *wide = wide_path();
    return wide && RemoveDirectoryW(wide) ? 0 : -1;
#else
    return rmdir(path) == 0 ? 0 : -1;
#endif
}

int32_t kon_sys_make_dir(void) {
#ifdef _WIN32
    const wchar_t *wide = wide_path();
    if (!wide) return -1;
    if (CreateDirectoryW(wide, NULL)) return 0;
    return GetLastError() == ERROR_ALREADY_EXISTS ? 0 : -1;
#else
    if (mkdir(path, 0777) == 0) return 0;
    struct stat info;
    return stat(path, &info) == 0 && S_ISDIR(info.st_mode) ? 0 : -1;
#endif
}

/* Nanoseconds since a fixed point, never going backward. */
int64_t kon_sys_monotonic_ns(void) {
#ifdef _WIN32
    LARGE_INTEGER frequency, now;
    QueryPerformanceFrequency(&frequency);
    QueryPerformanceCounter(&now);
    return (int64_t)(now.QuadPart / frequency.QuadPart * 1000000000 + now.QuadPart % frequency.QuadPart * 1000000000 / frequency.QuadPart);
#else
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    return (int64_t)now.tv_sec * 1000000000 + now.tv_nsec;
#endif
}

/* Milliseconds since a fixed point, never going backward. */
int64_t kon_sys_monotonic_ms(void) {
#ifdef _WIN32
    LARGE_INTEGER frequency, now;
    QueryPerformanceFrequency(&frequency);
    QueryPerformanceCounter(&now);
    return (int64_t)(now.QuadPart / frequency.QuadPart * 1000 + now.QuadPart % frequency.QuadPart * 1000 / frequency.QuadPart);
#else
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    return (int64_t)now.tv_sec * 1000 + now.tv_nsec / 1000000;
#endif
}

/* Milliseconds since 1970 by the system clock, which can jump. */
int64_t kon_sys_unix_ms(void) {
#ifdef _WIN32
    FILETIME file;
    GetSystemTimeAsFileTime(&file);
    uint64_t ticks = ((uint64_t)file.dwHighDateTime << 32) | file.dwLowDateTime;
    return (int64_t)(ticks / 10000 - 11644473600000ULL);
#else
    struct timespec now;
    clock_gettime(CLOCK_REALTIME, &now);
    return (int64_t)now.tv_sec * 1000 + now.tv_nsec / 1000000;
#endif
}

void kon_sys_sleep_ms(int32_t milliseconds) {
    if (milliseconds <= 0) return;
#ifdef _WIN32
    Sleep((DWORD)milliseconds);
#else
    struct timespec wait = { milliseconds / 1000, (long)(milliseconds % 1000) * 1000000 };
    nanosleep(&wait, NULL);
#endif
}

int32_t kon_sys_is_dir(void) {
#ifdef _WIN32
    const wchar_t *wide = wide_path();
    if (!wide) return 0;
    DWORD attributes = GetFileAttributesW(wide);
    return attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_DIRECTORY);
#else
    struct stat info;
    return stat(path, &info) == 0 && S_ISDIR(info.st_mode);
#endif
}

/* The names in the folder at the path, sorted by bytes, kept until the next listing. */
typedef struct Entry { char *name; int32_t directory; } Entry;
static Entry *entries;
static int32_t entry_total, entry_capacity;

static void entries_clear(void) {
    for (int32_t i = 0; i < entry_total; i++) free(entries[i].name);
    entry_total = 0;
}

static int entry_add(char *name, int32_t directory) {
    if (!name) return 0;
    if (entry_total == entry_capacity) {
        int32_t capacity = entry_capacity ? entry_capacity * 2 : 64;
        Entry *grown = realloc(entries, (size_t)capacity * sizeof *grown);
        if (!grown) { free(name); return 0; }
        entries = grown;
        entry_capacity = capacity;
    }
    entries[entry_total].name = name;
    entries[entry_total].directory = directory;
    entry_total++;
    return 1;
}

static int entry_order(const void *first, const void *second) {
    return strcmp(((const Entry *)first)->name, ((const Entry *)second)->name);
}

/* How many names, or -1 if the folder cannot be read. */
int32_t kon_sys_list(void) {
    entries_clear();
    int good = 1;
#ifdef _WIN32
    const wchar_t *wide = wide_path();
    if (!wide) return -1;
    static wchar_t pattern[PATH_LIMIT + 3];
    size_t length = wcslen(wide);
    if (length + 2 > PATH_LIMIT) return -1;
    wcscpy(pattern, wide);
    if (length && pattern[length - 1] != L'\\' && pattern[length - 1] != L'/') pattern[length++] = L'\\';
    pattern[length++] = L'*';
    pattern[length] = 0;
    WIN32_FIND_DATAW found;
    HANDLE search = FindFirstFileExW(pattern, FindExInfoBasic, &found, FindExSearchNameMatch, NULL, 0);
    if (search == INVALID_HANDLE_VALUE) return -1;
    do {
        const wchar_t *name = found.cFileName;
        if (wcscmp(name, L".") == 0 || wcscmp(name, L"..") == 0) continue;
        int bytes = WideCharToMultiByte(CP_UTF8, 0, name, -1, NULL, 0, NULL, NULL);
        char *value = bytes > 0 ? malloc((size_t)bytes) : NULL;
        if (value) WideCharToMultiByte(CP_UTF8, 0, name, -1, value, bytes, NULL, NULL);
        good = entry_add(value, (found.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0);
    } while (good && FindNextFileW(search, &found));
    FindClose(search);
#else
    DIR *folder = opendir(path);
    if (!folder) return -1;
    struct dirent *item;
    while (good && (item = readdir(folder))) {
        if (strcmp(item->d_name, ".") == 0 || strcmp(item->d_name, "..") == 0) continue;
        char full[PATH_LIMIT + 258];
        struct stat info;
        snprintf(full, sizeof full, "%s/%s", path, item->d_name);
        int directory = stat(full, &info) == 0 && S_ISDIR(info.st_mode);
        char *value = malloc(strlen(item->d_name) + 1);
        if (value) strcpy(value, item->d_name);
        good = entry_add(value, directory);
    }
    closedir(folder);
#endif
    if (!good) { entries_clear(); return -1; }
    qsort(entries, (size_t)entry_total, sizeof *entries, entry_order);
    return entry_total;
}

int64_t kon_sys_entry_length(int32_t index) {
    return index >= 0 && index < entry_total ? (int64_t)strlen(entries[index].name) : -1;
}

uint8_t kon_sys_entry_byte(int32_t index, uint64_t at) {
    if (index < 0 || index >= entry_total || at >= strlen(entries[index].name)) return 0;
    return (uint8_t)entries[index].name[at];
}

int32_t kon_sys_entry_is_dir(int32_t index) {
    return index >= 0 && index < entry_total && entries[index].directory;
}

/* Floats through text with correct rounding both ways, which is hard to get right without the C library. */
static char float_text[64];

/* The fewest digits that read back as exactly this value; the length of the text. */
int32_t kon_sys_float_format(double value) {
    int length = 0;
    for (int digits = 1; digits <= 17; digits++) {
        length = snprintf(float_text, sizeof float_text, "%.*g", digits, value);
        if (strtod(float_text, NULL) == value) break;
    }
    return length;
}

uint8_t kon_sys_float_byte(int32_t at) {
    return at >= 0 && at < (int32_t)sizeof float_text ? (uint8_t)float_text[at] : 0;
}

/* Reads the bytes collected by kon_sys_write_byte, which the caller has checked are a plain decimal number. */
double kon_sys_float_parse(void) {
    if (!data_reserve(data_length + 1)) return 0.0;
    data[data_length] = 0;
    return strtod((const char *)data, NULL);
}

int32_t kon_sys_is_windows(void) {
#ifdef _WIN32
    return 1;
#else
    return 0;
#endif
}

/* The command for kon_sys_run, one argument at a time. No shell is involved, so nothing in an argument is interpreted. */
#define RUN_LIMIT 4096
static char *run_args[RUN_LIMIT + 1];
static uint32_t run_count;
static uint8_t *run_text;
static size_t run_length, run_capacity;
static int run_invalid;
static int32_t run_code;

void kon_sys_run_reset(void) {
    for (uint32_t i = 0; i < run_count; i++) free(run_args[i]);
    run_count = 0;
    run_invalid = 0;
    run_length = 0;
}

void kon_sys_run_byte(uint8_t value) {
    if (value == 0) { run_invalid = 1; return; }
    if (run_length == run_capacity) {
        size_t capacity = run_capacity ? run_capacity * 2 : 256;
        uint8_t *grown = realloc(run_text, capacity);
        if (!grown) { run_invalid = 1; return; }
        run_text = grown;
        run_capacity = capacity;
    }
    run_text[run_length++] = value;
}

void kon_sys_run_end_arg(void) {
    char *copy = malloc(run_length + 1);
    if (!copy || run_count == RUN_LIMIT) { free(copy); run_invalid = 1; run_length = 0; return; }
    memcpy(copy, run_text, run_length);
    copy[run_length] = 0;
    run_args[run_count++] = copy;
    run_args[run_count] = NULL;
    run_length = 0;
}

int32_t kon_sys_run_code(void) { return run_code; }

uint64_t kon_sys_data_size(void) { return data_length; }

#ifdef _WIN32
static wchar_t *run_line;
static size_t run_line_length;

static int line_put(wchar_t value) {
    if (run_line_length + 2 >= 32768) return 0;
    run_line[run_line_length++] = value;
    run_line[run_line_length] = 0;
    return 1;
}

/* Quoted when needed so that the other program's parser gets back exactly this text. Plain words stay bare, because
   some programs, cmd above all, read their command line in their own way. */
static int line_add(const char *value) {
    int count = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value, -1, NULL, 0);
    if (count <= 0) return 0;
    wchar_t *wide = malloc((size_t)count * sizeof(wchar_t));
    if (!wide) return 0;
    MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value, -1, wide, count);
    int good = 1;
    if (run_line_length) good = line_put(L' ');
    /* The program. Windows takes `bin/tool.exe` for a bare name, and does not look in this folder's `bin` for it. */
    else for (wchar_t *at = wide; *at; at++) if (*at == L'/') *at = L'\\';
    int plain = wide[0] != 0 && !wcspbrk(wide, L" \t\"");
    if (plain) {
        for (const wchar_t *at = wide; good && *at; at++) good = line_put(*at);
        free(wide);
        return good;
    }
    good = good && line_put(L'"');
    for (const wchar_t *at = wide; good; at++) {
        size_t slashes = 0;
        while (*at == L'\\') { slashes++; at++; }
        if (!*at) {
            for (size_t i = 0; good && i < slashes * 2; i++) good = line_put(L'\\');
            break;
        }
        size_t doubled = *at == L'"' ? slashes * 2 + 1 : slashes;
        for (size_t i = 0; good && i < doubled; i++) good = line_put(L'\\');
        good = good && line_put(*at);
    }
    good = good && line_put(L'"');
    free(wide);
    return good;
}
#endif

/* Runs the command and waits. 1 captures its output and error text together for kon_sys_data_byte; 0 lets them go to
   this program's. 0 if it ran, with kon_sys_run_code holding its exit code; -1 if it could not start. */
int32_t kon_sys_run(int32_t capture) {
    if (run_invalid || run_count == 0) return -1;
    data_clear();
#ifdef _WIN32
    if (!run_line) run_line = malloc(32768 * sizeof(wchar_t));
    if (!run_line) return -1;
    run_line_length = 0;
    run_line[0] = 0;
    for (uint32_t i = 0; i < run_count; i++) if (!line_add(run_args[i])) return -1;
    HANDLE reader = NULL, writer = NULL;
    STARTUPINFOW startup = {0};
    startup.cb = sizeof startup;
    if (capture) {
        SECURITY_ATTRIBUTES inherit = { sizeof inherit, NULL, TRUE };
        if (!CreatePipe(&reader, &writer, &inherit, 0)) return -1;
        SetHandleInformation(reader, HANDLE_FLAG_INHERIT, 0);
        startup.dwFlags = STARTF_USESTDHANDLES;
        startup.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
        startup.hStdOutput = writer;
        startup.hStdError = writer;
    }
    /* What this program printed stands before what the other one prints. */
    if (!capture) fflush(stdout);
    PROCESS_INFORMATION process;
    BOOL started = CreateProcessW(NULL, run_line, NULL, NULL, TRUE, 0, NULL, NULL, &startup, &process);
    if (capture) CloseHandle(writer);
    if (!started) {
        if (capture) CloseHandle(reader);
        return -1;
    }
    CloseHandle(process.hThread);
    int failed = 0;
    if (capture) {
        for (;;) {
            DWORD got = 0;
            if (!data_reserve(data_length + 65536)) { failed = 1; break; }
            if (!ReadFile(reader, data + data_length, 65536, &got, NULL) || got == 0) break;
            data_length += got;
        }
        CloseHandle(reader);
    }
    WaitForSingleObject(process.hProcess, INFINITE);
    DWORD code = 0;
    GetExitCodeProcess(process.hProcess, &code);
    CloseHandle(process.hProcess);
    run_code = (int32_t)code;
    return failed ? -1 : 0;
#else
    if (!capture) fflush(stdout);
    int pipes[2] = {-1, -1};
    posix_spawn_file_actions_t actions;
    posix_spawn_file_actions_init(&actions);
    if (capture) {
        if (pipe(pipes) != 0) { posix_spawn_file_actions_destroy(&actions); return -1; }
        posix_spawn_file_actions_adddup2(&actions, pipes[1], 1);
        posix_spawn_file_actions_adddup2(&actions, pipes[1], 2);
        posix_spawn_file_actions_addclose(&actions, pipes[0]);
        posix_spawn_file_actions_addclose(&actions, pipes[1]);
    }
    extern char **environ;
    pid_t child;
    int spawned = posix_spawnp(&child, run_args[0], &actions, NULL, run_args, environ);
    posix_spawn_file_actions_destroy(&actions);
    if (capture) close(pipes[1]);
    if (spawned != 0) {
        if (capture) close(pipes[0]);
        return -1;
    }
    int failed = 0;
    if (capture) {
        for (;;) {
            if (!data_reserve(data_length + 65536)) { failed = 1; break; }
            ssize_t got = read(pipes[0], data + data_length, 65536);
            if (got <= 0) break;
            data_length += (uint64_t)got;
        }
        close(pipes[0]);
    }
    int status = 0;
    waitpid(child, &status, 0);
    run_code = WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status);
    return failed ? -1 : 0;
#endif
}

/* Commands started without waiting: a few at a time, each in a slot until kon_sys_started sees it end. */
#define START_SLOTS 16
#ifdef _WIN32
static HANDLE start_slots[START_SLOTS];
#else
static pid_t start_slots[START_SLOTS];
#endif

/* Starts the command and returns at once. It gets no window and no output of this program's: a command that should
   keep its text writes it to a file itself. A slot from 0 for kon_sys_started, or -1 if it could not start. */
int32_t kon_sys_start(void) {
    if (run_invalid || run_count == 0) return -1;
    int32_t slot = -1;
    for (int32_t i = 0; i < START_SLOTS; i++) if (!start_slots[i]) { slot = i; break; }
    if (slot < 0) return -1;
#ifdef _WIN32
    if (!run_line) run_line = malloc(32768 * sizeof(wchar_t));
    if (!run_line) return -1;
    run_line_length = 0;
    run_line[0] = 0;
    for (uint32_t i = 0; i < run_count; i++) if (!line_add(run_args[i])) return -1;
    STARTUPINFOW startup = {0};
    startup.cb = sizeof startup;
    PROCESS_INFORMATION process;
    if (!CreateProcessW(NULL, run_line, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, NULL, &startup, &process)) return -1;
    CloseHandle(process.hThread);
    start_slots[slot] = process.hProcess;
#else
    posix_spawn_file_actions_t actions;
    posix_spawn_file_actions_init(&actions);
    posix_spawn_file_actions_addopen(&actions, 1, "/dev/null", O_WRONLY, 0);
    posix_spawn_file_actions_addopen(&actions, 2, "/dev/null", O_WRONLY, 0);
    extern char **environ;
    pid_t child;
    int spawned = posix_spawnp(&child, run_args[0], &actions, NULL, run_args, environ);
    posix_spawn_file_actions_destroy(&actions);
    if (spawned != 0) return -1;
    start_slots[slot] = child;
#endif
    return slot;
}

/* As kon_sys_start, but the command's output and error text go to the file named by the path buffer (created or
   emptied first). -1 if it could not start. */
int32_t kon_sys_start_logged(void) {
    if (run_invalid || run_count == 0) return -1;
    int32_t slot = -1;
    for (int32_t i = 0; i < START_SLOTS; i++) if (!start_slots[i]) { slot = i; break; }
    if (slot < 0) return -1;
#ifdef _WIN32
    const wchar_t *wide = wide_path();
    if (!wide) return -1;
    SECURITY_ATTRIBUTES inherit = {sizeof inherit, NULL, TRUE};
    HANDLE log = CreateFileW(wide, GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, &inherit,
                             CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (log == INVALID_HANDLE_VALUE) return -1;
    if (!run_line) run_line = malloc(32768 * sizeof(wchar_t));
    if (!run_line) { CloseHandle(log); return -1; }
    run_line_length = 0;
    run_line[0] = 0;
    for (uint32_t i = 0; i < run_count; i++) if (!line_add(run_args[i])) { CloseHandle(log); return -1; }
    /* Only the log is inherited: a long-lived child must not hold this program's own pipes open. */
    STARTUPINFOEXW startup;
    memset(&startup, 0, sizeof startup);
    startup.StartupInfo.cb = sizeof startup;
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = NULL;
    startup.StartupInfo.hStdOutput = log;
    startup.StartupInfo.hStdError = log;
    SIZE_T list_size = 0;
    InitializeProcThreadAttributeList(NULL, 1, 0, &list_size);
    startup.lpAttributeList = (LPPROC_THREAD_ATTRIBUTE_LIST)malloc(list_size);
    BOOL started = startup.lpAttributeList && InitializeProcThreadAttributeList(startup.lpAttributeList, 1, 0, &list_size) &&
                   UpdateProcThreadAttribute(startup.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, &log, sizeof log, NULL, NULL);
    PROCESS_INFORMATION process;
    if (started) started = CreateProcessW(NULL, run_line, NULL, NULL, TRUE, CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT,
                                          NULL, NULL, &startup.StartupInfo, &process);
    if (startup.lpAttributeList) { DeleteProcThreadAttributeList(startup.lpAttributeList); free(startup.lpAttributeList); }
    CloseHandle(log);
    if (!started) return -1;
    CloseHandle(process.hThread);
    start_slots[slot] = process.hProcess;
#else
    posix_spawn_file_actions_t actions;
    posix_spawn_file_actions_init(&actions);
    posix_spawn_file_actions_addopen(&actions, 1, path, O_WRONLY | O_CREAT | O_TRUNC, 0644);
    posix_spawn_file_actions_adddup2(&actions, 1, 2);
    extern char **environ;
    pid_t child;
    int spawned = posix_spawnp(&child, run_args[0], &actions, NULL, run_args, environ);
    posix_spawn_file_actions_destroy(&actions);
    if (spawned != 0) return -1;
    start_slots[slot] = child;
#endif
    return slot;
}

/* -1 while the command in the slot runs; its exit code once it has ended, and the slot is free again; -2 for a slot
   with no command. Never waits. */
int32_t kon_sys_started(int32_t slot) {
    if (slot < 0 || slot >= START_SLOTS || !start_slots[slot]) return -2;
#ifdef _WIN32
    if (WaitForSingleObject(start_slots[slot], 0) == WAIT_TIMEOUT) return -1;
    DWORD code = 0;
    GetExitCodeProcess(start_slots[slot], &code);
    CloseHandle(start_slots[slot]);
    start_slots[slot] = 0;
    return (int32_t)code;
#else
    int status = 0;
    pid_t done = waitpid(start_slots[slot], &status, WNOHANG);
    if (done == 0) return -1;
    start_slots[slot] = 0;
    if (done < 0) return -2;
    return WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status);
#endif
}

/* Program arguments as UTF-8, kept from the first request. Argument 0 is the program. */
static char **args;
static int32_t arg_total = -1;

#ifdef _WIN32
#include <shellapi.h>
static void load_args(void) {
    if (arg_total >= 0) return;
    int count = 0;
    /* A parser of its own avoids linking shell32. */
    const wchar_t *line = GetCommandLineW();
    size_t capacity = wcslen(line) + 1;
    wchar_t *copy = malloc(capacity * sizeof(wchar_t));
    args = malloc((capacity + 1) * sizeof(char *));
    if (!copy || !args) { arg_total = 0; return; }
    const wchar_t *at = line;
    while (*at) {
        while (*at == L' ' || *at == L'\t') at++;
        if (!*at) break;
        wchar_t *out = copy;
        int quoted = 0;
        while (*at && (quoted || (*at != L' ' && *at != L'\t'))) {
            int slashes = 0;
            while (*at == L'\\') { slashes++; at++; }
            if (*at == L'"') {
                for (int i = 0; i < slashes / 2; i++) *out++ = L'\\';
                if (slashes % 2) *out++ = L'"'; else quoted = !quoted;
                at++;
            } else {
                for (int i = 0; i < slashes; i++) *out++ = L'\\';
                if (*at && (quoted || (*at != L' ' && *at != L'\t'))) *out++ = *at++;
            }
        }
        *out = 0;
        int bytes = WideCharToMultiByte(CP_UTF8, 0, copy, -1, NULL, 0, NULL, NULL);
        char *value = malloc(bytes > 0 ? (size_t)bytes : 1);
        if (!value) break;
        if (bytes > 0) WideCharToMultiByte(CP_UTF8, 0, copy, -1, value, bytes, NULL, NULL); else value[0] = 0;
        args[count++] = value;
    }
    free(copy);
    arg_total = count;
}
#elif defined(__APPLE__)
static void load_args(void) {
    if (arg_total >= 0) return;
    const int *count = _NSGetArgc();
    char ***arguments = _NSGetArgv();
    arg_total = 0;
    if (!count || !arguments || !*arguments || *count < 0) return;
    args = *arguments;
    arg_total = *count;
}
#else
static void load_args(void) {
    if (arg_total >= 0) return;
    arg_total = 0;
    FILE *file = fopen("/proc/self/cmdline", "rb");
    if (!file) return;
    static char buffer[1 << 20];
    size_t got = fread(buffer, 1, sizeof buffer - 1, file);
    fclose(file);
    buffer[got] = 0;
    args = malloc((got + 2) * sizeof(char *));
    if (!args) return;
    for (size_t at = 0; at < got; at += strlen(buffer + at) + 1) args[arg_total++] = buffer + at;
}
#endif

int32_t kon_sys_arg_count(void) { load_args(); return arg_total; }

int64_t kon_sys_arg_length(int32_t index) {
    load_args();
    return index >= 0 && index < arg_total ? (int64_t)strlen(args[index]) : -1;
}

uint8_t kon_sys_arg_byte(int32_t index, uint64_t at) {
    load_args();
    if (index < 0 || index >= arg_total || at >= strlen(args[index])) return 0;
    return (uint8_t)args[index][at];
}

/* ---- a line of the program's input ----
   Read here and not through stdin: on Windows a byte 26 in a pipe ends stdin, and a console gives it the bytes of its code page. */
static uint8_t input[65536];
static uint64_t input_at, input_end;
static int input_begun;

/* More of the input: how many bytes, 0 at its end, -1 when it cannot be read. */
static int64_t input_fill(void) {
#ifdef _WIN32
    HANDLE in = GetStdHandle(STD_INPUT_HANDLE);
    for (;;) {
        DWORD got = 0;
        if (!ReadFile(in, input, sizeof input, &got, NULL)) return GetLastError() == ERROR_BROKEN_PIPE ? 0 : -1;
        /* Somebody wrote nothing into the pipe: that is not its end. */
        if (got || GetFileType(in) != FILE_TYPE_PIPE) return got;
    }
#else
    for (;;) {
        ssize_t got = read(0, input, sizeof input);
        if (got >= 0) return got;
        if (errno == EAGAIN) { struct pollfd wait = { 0, POLLIN, 0 }; poll(&wait, 1, -1); }
        else if (errno != EINTR) return -1;
    }
#endif
}

#ifdef _WIN32
/* Text without a line end, to a console as UTF-16 (see print_to_console in io.c). 1 when a console took it. */
static int console_write(const uint8_t *text, uint64_t length, DWORD which) {
    HANDLE out = GetStdHandle(which);
    DWORD mode, done;
    if (out == INVALID_HANDLE_VALUE || !GetConsoleMode(out, &mode) || length > 0x7fffffff) return 0;
    int size = MultiByteToWideChar(CP_UTF8, 0, (const char *)text, (int)length, NULL, 0);
    wchar_t *wide = size > 0 ? malloc((size_t)size * sizeof *wide) : NULL;
    if (!wide) return 0;
    MultiByteToWideChar(CP_UTF8, 0, (const char *)text, (int)length, wide, size);
    fflush(stdout);
    int good = WriteConsoleW(out, wide, (DWORD)size, &done, NULL) != 0;
    free(wide);
    return good;
}
/* A line typed at a console, as UTF-16 whatever its code page is, into the data buffer; its length, -1 or -2. */
static int64_t console_line(HANDLE in) {
    wchar_t *wide = NULL;
    size_t units = 0, room = 0;
    int64_t result = -2;
    for (;;) {
        if (room - units < 1024) {
            room = room ? room * 2 : 2048;
            wchar_t *grown = realloc(wide, room * sizeof *wide);
            if (!grown) goto done;
            wide = grown;
        }
        DWORD got = 0;
        SetLastError(0);
        if (!ReadConsoleW(in, wide + units, 1024, &got, NULL)) goto done;
        /* Ctrl-C ends the program from another thread; one that goes on after it goes on waiting. */
        if (!got && GetLastError() == ERROR_OPERATION_ABORTED) { Sleep(1); continue; }
        units += got;
        if (!got || wide[units - 1] == L'\n') break;
    }
    /* Ctrl-Z at the start of a line and Enter. */
    if (!units || wide[0] == 26) { result = -1; goto done; }
    if (wide[units - 1] == L'\n') units--;
    if (units && wide[units - 1] == L'\r') units--;
    int size = units ? WideCharToMultiByte(CP_UTF8, 0, wide, (int)units, NULL, 0, NULL, NULL) : 0;
    if (!data_reserve((uint64_t)size)) goto done;
    if (size) WideCharToMultiByte(CP_UTF8, 0, wide, (int)units, (char *)data, size, NULL, NULL);
    data_length = (uint64_t)size;
    result = size;
done:
    free(wide);
    return result;
}
#endif

/* The length of the line in the data buffer, the first one without the mark some programs put before UTF-8 text, PowerShell 5.1
   for one. A mark with nothing after it is no line. */
static int64_t line_done(int ended) {
    int first = !input_begun;
    input_begun = 1;
    if (!first || data_length < 3 || data[0] != 0xef || data[1] != 0xbb || data[2] != 0xbf) return (int64_t)data_length;
    data_length -= 3;
    memmove(data, data + 3, (size_t)data_length);
    return data_length || !ended ? (int64_t)data_length : -1;
}

/* Writes the question without a line end, then waits for a line: its length, with its bytes ready for kon_sys_data_copy and
   without the line end; -1 at the end of the input, -2 when it cannot be read. What was printed is shown before it waits. */
int64_t kon_sys_read_line(const uint8_t *question, uint64_t length) {
    data_clear();
    if (length) {
#ifdef _WIN32
        if (!console_write(question, length, STD_OUTPUT_HANDLE))
#endif
            if (length > SIZE_MAX || fwrite(question, 1, (size_t)length, stdout) != length) abort();
    }
#ifdef _WIN32
    DWORD mode;
    HANDLE in = GetStdHandle(STD_INPUT_HANDLE);
    if (GetConsoleMode(in, &mode)) { fflush(stdout); return console_line(in); }
#endif
    int some = 0;
    for (;;) {
        if (input_at == input_end) {
            fflush(stdout);
            int64_t got = input_fill();
            if (got < 0) return -2;
            if (got == 0) return some ? line_done(1) : -1;
            input_at = 0;
            input_end = (uint64_t)got;
        }
        const uint8_t *from = input + input_at, *end = memchr(from, '\n', (size_t)(input_end - input_at));
        uint64_t count = end ? (uint64_t)(end - from) : input_end - input_at;
        if (!data_reserve(data_length + count)) return -2;
        if (count) memcpy(data + data_length, from, (size_t)count);
        data_length += count;
        input_at += count + (end != NULL);
        some = 1;
        if (end) {
            if (data_length && data[data_length - 1] == '\r') data_length--;
            return line_done(0);
        }
    }
}

/* A file that is read and written in places, for std/disk.kon; std_sys.kon says what each gives. */
#ifdef _WIN32
uint64_t kon_disk_open(void) {
    const wchar_t *wide = wide_path();
    if (!wide) return 0;
    HANDLE file = CreateFileW(wide, GENERIC_READ | GENERIC_WRITE, 0, NULL, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (file != INVALID_HANDLE_VALUE) return (uint64_t)(uintptr_t)file;
    return GetLastError() == ERROR_SHARING_VIOLATION || GetLastError() == ERROR_LOCK_VIOLATION;
}
int64_t kon_disk_size(uint64_t file) { LARGE_INTEGER size; return GetFileSizeEx((HANDLE)(uintptr_t)file, &size) ? size.QuadPart : -1; }
static int disk_at(uint64_t file, uint64_t at) { LARGE_INTEGER to; to.QuadPart = (LONGLONG)at; return SetFilePointerEx((HANDLE)(uintptr_t)file, to, NULL, FILE_BEGIN); }
int64_t kon_disk_read(uint64_t file, uint64_t at, uint8_t *out, uint64_t count) {
    uint64_t got = 0;
    if (!disk_at(file, at)) return -1;
    while (got < count) {
        DWORD more = 0, part = count - got > 1 << 30 ? 1 << 30 : (DWORD)(count - got);
        if (!ReadFile((HANDLE)(uintptr_t)file, out + got, part, &more, NULL)) return -1;
        if (!more) break;
        got += more;
    }
    return (int64_t)got;
}
int32_t kon_disk_write(uint64_t file, uint64_t at, const uint8_t *bytes, uint64_t count) {
    if (!disk_at(file, at)) return 0;
    while (count) {
        DWORD put = 0, part = count > 1 << 30 ? 1 << 30 : (DWORD)count;
        if (!WriteFile((HANDLE)(uintptr_t)file, bytes, part, &put, NULL) || !put) return 0;
        bytes += put;
        count -= put;
    }
    return 1;
}
int32_t kon_disk_flush(uint64_t file) { return FlushFileBuffers((HANDLE)(uintptr_t)file) != 0; }
int32_t kon_disk_resize(uint64_t file, uint64_t size) { return disk_at(file, size) && SetEndOfFile((HANDLE)(uintptr_t)file); }
void kon_disk_close(uint64_t file) { CloseHandle((HANDLE)(uintptr_t)file); }
#else
#include <sys/file.h>
/* A handle is the file's number and 2, so that 0 and 1 stay free. */
uint64_t kon_disk_open(void) {
    int file = open(path, O_RDWR | O_CREAT | O_CLOEXEC, 0666);
    if (file < 0) return 0;
    if (flock(file, LOCK_EX | LOCK_NB) != 0) { int taken = errno == EWOULDBLOCK; close(file); return taken; }
    return (uint64_t)file + 2;
}
int64_t kon_disk_size(uint64_t file) { struct stat found; return fstat((int)(file - 2), &found) == 0 ? (int64_t)found.st_size : -1; }
int64_t kon_disk_read(uint64_t file, uint64_t at, uint8_t *out, uint64_t count) {
    uint64_t got = 0;
    while (got < count) {
        ssize_t more = pread((int)(file - 2), out + got, (size_t)(count - got), (off_t)(at + got));
        if (more < 0 && errno == EINTR) continue;
        if (more < 0) return -1;
        if (!more) break;
        got += (uint64_t)more;
    }
    return (int64_t)got;
}
int32_t kon_disk_write(uint64_t file, uint64_t at, const uint8_t *bytes, uint64_t count) {
    while (count) {
        ssize_t put = pwrite((int)(file - 2), bytes, (size_t)count, (off_t)at);
        if (put < 0 && errno == EINTR) continue;
        if (put <= 0) return 0;
        bytes += put;
        at += (uint64_t)put;
        count -= (uint64_t)put;
    }
    return 1;
}
int32_t kon_disk_flush(uint64_t file) {
#ifdef __APPLE__
    if (fcntl((int)(file - 2), F_FULLFSYNC) == 0) return 1;
#endif
    return fsync((int)(file - 2)) == 0;
}
int32_t kon_disk_resize(uint64_t file, uint64_t size) { return ftruncate((int)(file - 2), (off_t)size) == 0; }
void kon_disk_close(uint64_t file) { close((int)(file - 2)); }
#endif

/* std/output.kon: text as it is, without a line end. */
int32_t kon_sys_say(const uint8_t *text, uint64_t length, int32_t errors) {
    if (!length) return 1;
#ifdef _WIN32
    if (console_write(text, length, errors ? STD_ERROR_HANDLE : STD_OUTPUT_HANDLE)) return 1;
#endif
    if (errors) fflush(stdout);
    return fwrite(text, 1, (size_t)length, errors ? stderr : stdout) == length;
}
/* std/files.kon: 0 nothing, 1 a file, 2 a folder; when it was changed last, in milliseconds since 1970, and its size. */
int32_t kon_sys_look(int64_t *out) {
#ifdef _WIN32
    const wchar_t *wide = wide_path();
    BY_HANDLE_FILE_INFORMATION told;
    if (!wide) return 0;
    HANDLE file = CreateFileW(wide, FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, NULL);
    if (file == INVALID_HANDLE_VALUE) return 0;
    int good = GetFileInformationByHandle(file, &told);
    CloseHandle(file);
    if (!good) return 0;
    uint64_t ticks = ((uint64_t)told.ftLastWriteTime.dwHighDateTime << 32) | told.ftLastWriteTime.dwLowDateTime;
    out[0] = (int64_t)(ticks / 10000) - 11644473600000LL;
    out[1] = (int64_t)(((uint64_t)told.nFileSizeHigh << 32) | told.nFileSizeLow);
    return told.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY ? 2 : 1;
#else
    struct stat told;
    if (stat(path, &told) != 0) return 0;
#ifdef __APPLE__
    struct timespec changed = told.st_mtimespec;
#else
    struct timespec changed = told.st_mtim;
#endif
    out[0] = (int64_t)changed.tv_sec * 1000 + changed.tv_nsec / 1000000;
    out[1] = (int64_t)told.st_size;
    return S_ISDIR(told.st_mode) ? 2 : 1;
#endif
}
/* std/clock.kon: seconds east of UTC at a moment; 1000000 when the system does not say. */
int64_t kon_sys_local_offset(int64_t seconds) {
    if (seconds < -11644473600LL || seconds > 32536799999LL) return 1000000;
#ifdef _WIN32
    uint64_t ticks = (uint64_t)(seconds + 11644473600LL) * 10000000, there;
    FILETIME from = { (DWORD)ticks, (DWORD)(ticks >> 32) }, to;
    SYSTEMTIME universal, local;
    if (!FileTimeToSystemTime(&from, &universal) || !SystemTimeToTzSpecificLocalTime(NULL, &universal, &local) || !SystemTimeToFileTime(&local, &to)) return 1000000;
    there = ((uint64_t)to.dwHighDateTime << 32) | to.dwLowDateTime;
    return ((int64_t)there - (int64_t)ticks) / 10000000;
#else
    time_t moment = (time_t)seconds;
    struct tm local;
    return localtime_r(&moment, &local) ? (int64_t)local.tm_gmtoff : 1000000;
#endif
}
/* std/secret.kon */
void kon_sys_wipe(uint8_t *bytes, uint64_t length) { for (volatile uint8_t *at = bytes; length--; at++) *at = 0; }

/* Exact IEEE-754 bit patterns for std/binary.kon (I2 derive(Binary)). */
uint64_t kon_sys_f64_bits(double value) { uint64_t bits; memcpy(&bits, &value, sizeof bits); return bits; }
double kon_sys_f64_from_bits(uint64_t bits) { double value; memcpy(&value, &bits, sizeof value); return value; }
uint32_t kon_sys_f32_bits(float value) { uint32_t bits; memcpy(&bits, &value, sizeof bits); return bits; }
float kon_sys_f32_from_bits(uint32_t bits) { float value; memcpy(&value, &bits, sizeof value); return value; }
