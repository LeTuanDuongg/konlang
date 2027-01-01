/* OS calls for kon.kon. The toolchain sits compressed at the end of this executable, and the first run unpacks it to
   %LOCALAPPDATA%\Kon\toolchain\<hash>, so a new build never mixes with an old one.

   After the executable: LZMS-compressed archive, then the trailer below. Archive entries: u32 path length, UTF-8 path
   with forward slashes, u64 size, bytes. Unpacking goes to a private folder that is renamed when complete, so a crash
   or a second kon running at the same moment cannot leave a half-made toolchain in use.

   shortcut: Windows only. Linux needs a compressor other than the Windows Compression API. */
#define _WIN32_WINNT 0x0602
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <compressapi.h>
#include <shellapi.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

#define PATH_SIZE 32768
#define MAGIC "KONDIST1"

typedef struct Trailer {
    char magic[8];
    uint64_t compressed;
    uint64_t raw;
    uint64_t hash;
} Trailer;

static wchar_t base[PATH_SIZE], root[PATH_SIZE], output[PATH_SIZE];
static wchar_t application[PATH_SIZE], command[PATH_SIZE];
static size_t command_length;
static int command_too_long;
static wchar_t **args;
static int arg_total = -1;
static uint8_t text[4096];
static size_t text_length;
static wchar_t **tests;
static int test_total, test_capacity;

static void say(const wchar_t *message) {
    HANDLE out = GetStdHandle(STD_ERROR_HANDLE);
    DWORD mode, done;
    DWORD length = (DWORD)wcslen(message);
    if (GetConsoleMode(out, &mode)) {
        WriteConsoleW(out, message, length, &done, NULL);
        return;
    }
    char bytes[PATH_SIZE * 3];
    int count = WideCharToMultiByte(CP_UTF8, 0, message, (int)length, bytes, sizeof bytes, NULL, NULL);
    if (count > 0) WriteFile(out, bytes, (DWORD)count, &done, NULL);
}

static void load_args(void) {
    if (arg_total >= 0) return;
    int count = 0;
    args = CommandLineToArgvW(GetCommandLineW(), &count);
    arg_total = args ? count : 0;
}

static uint64_t fnv(const uint8_t *data, uint64_t size) {
    uint64_t hash = 14695981039346656037ULL;
    for (uint64_t i = 0; i < size; i++) hash = (hash ^ data[i]) * 1099511628211ULL;
    return hash;
}

/* Creates every missing folder above and including path, which is absolute with backslashes. */
static int make_folders(wchar_t *path) {
    for (wchar_t *at = path + (wcsncmp(path, L"\\\\?\\", 4) == 0 ? 7 : 3); *at; at++) {
        if (*at != L'\\') continue;
        *at = 0;
        CreateDirectoryW(path, NULL);
        *at = L'\\';
    }
    return CreateDirectoryW(path, NULL) || GetLastError() == ERROR_ALREADY_EXISTS;
}

static void remove_folder(const wchar_t *path) {
    static wchar_t list[PATH_SIZE + 1];
    wcscpy(list, path);
    list[wcslen(list) + 1] = 0;
    SHFILEOPSTRUCTW operation = {0};
    operation.wFunc = FO_DELETE;
    operation.pFrom = list;
    operation.fFlags = FOF_NO_UI;
    SHFileOperationW(&operation);
}

static int write_entry(const wchar_t *folder, const char *name, uint32_t name_length, const uint8_t *data, uint64_t size) {
    static wchar_t path[PATH_SIZE], relative[PATH_SIZE];
    int count = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, name, (int)name_length, relative, PATH_SIZE - 1);
    if (count <= 0) return 0;
    relative[count] = 0;
    if (wcsstr(relative, L"..") || relative[0] == L'/') return 0;
    /* The prefix lifts the 260-character limit, which deep header paths can pass under a long home folder. */
    if (swprintf(path, PATH_SIZE, L"\\\\?\\%ls\\%ls", folder, relative) < 0) return 0;
    for (wchar_t *at = path; *at; at++) if (*at == L'/') *at = L'\\';
    wchar_t *slash = wcsrchr(path, L'\\');
    *slash = 0;
    if (!make_folders(path)) return 0;
    *slash = L'\\';
    HANDLE file = CreateFileW(path, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (file == INVALID_HANDLE_VALUE) return 0;
    int written = 1;
    while (size > 0 && written) {
        DWORD part = size > 0x40000000 ? 0x40000000 : (DWORD)size, done = 0;
        written = WriteFile(file, data, part, &done, NULL) && done == part;
        data += part;
        size -= part;
    }
    return CloseHandle(file) && written;
}

static int unpack_archive(const uint8_t *raw, uint64_t size, const wchar_t *folder) {
    uint64_t at = 0;
    while (at < size) {
        uint32_t name_length;
        uint64_t data_size;
        if (size - at < 4) return 0;
        memcpy(&name_length, raw + at, 4);
        at += 4;
        if (size - at < (uint64_t)name_length + 8) return 0;
        const char *name = (const char *)raw + at;
        at += name_length;
        memcpy(&data_size, raw + at, 8);
        at += 8;
        if (size - at < data_size) return 0;
        if (!write_entry(folder, name, name_length, raw + at, data_size)) return 0;
        at += data_size;
    }
    return 1;
}

static int install(const uint8_t *packed, const Trailer *trailer) {
    say(L"Kon: unpacking the toolchain (first run only)...\n");
    uint8_t *raw = VirtualAlloc(NULL, (SIZE_T)trailer->raw, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    if (!raw) return 0;
    DECOMPRESSOR_HANDLE decompressor;
    SIZE_T made = 0;
    int good = CreateDecompressor(COMPRESS_ALGORITHM_LZMS, NULL, &decompressor);
    if (good) {
        good = Decompress(decompressor, (PVOID)packed, (SIZE_T)trailer->compressed, raw, (SIZE_T)trailer->raw, &made);
        CloseDecompressor(decompressor);
    }
    good = good && made == trailer->raw && fnv(raw, trailer->raw) == trailer->hash;
    static wchar_t folder[PATH_SIZE];
    swprintf(folder, PATH_SIZE, L"%ls.new%lu", root, (unsigned long)GetCurrentProcessId());
    if (good) good = make_folders(folder) && unpack_archive(raw, trailer->raw, folder);
    VirtualFree(raw, 0, MEM_RELEASE);
    if (good) {
        /* A reader without FILE_SHARE_DELETE can briefly prevent renaming
           the complete tree. Retry only publication, never unpacking. */
        for (DWORD delay = 10; ; delay *= 2) {
            if (MoveFileW(folder, root)) return 1;
            DWORD error = GetLastError();
            if (error != ERROR_ACCESS_DENIED && error != ERROR_SHARING_VIOLATION) break;
            if (GetFileAttributesW(root) != INVALID_FILE_ATTRIBUTES || delay > 320) break;
            Sleep(delay);
        }
    }
    /* Another kon may have finished first, which is just as good. */
    remove_folder(folder);
    static wchar_t check[PATH_SIZE];
    swprintf(check, PATH_SIZE, L"%ls\\bin\\kon.exe", root);
    return GetFileAttributesW(check) != INVALID_FILE_ATTRIBUTES;
}

int32_t kon_dist_ready(void) {
    static wchar_t self[PATH_SIZE], check[PATH_SIZE];
    if (!GetModuleFileNameW(NULL, self, PATH_SIZE)) { say(L"Kon: Windows does not say where this kon.exe lies; put it into a folder with a shorter path\n"); return 1; }
    HANDLE file = CreateFileW(self, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
    if (file == INVALID_HANDLE_VALUE) {
        say(L"Kon: cannot read itself, where its toolchain is packed: ");
        say(self);
        say(L"\nLet this user read the file, or install Kon again\n");
        return 1;
    }
    LARGE_INTEGER size;
    Trailer trailer;
    DWORD got = 0;
    LARGE_INTEGER back;
    back.QuadPart = -(LONGLONG)sizeof trailer;
    int found = GetFileSizeEx(file, &size) && size.QuadPart > (LONGLONG)sizeof trailer &&
                SetFilePointerEx(file, back, NULL, FILE_END) && ReadFile(file, &trailer, sizeof trailer, &got, NULL) &&
                got == sizeof trailer && memcmp(trailer.magic, MAGIC, 8) == 0 &&
                trailer.compressed <= (uint64_t)size.QuadPart - sizeof trailer;
    if (!found) {
        CloseHandle(file);
        say(L"Kon: this kon.exe is damaged, it has no toolchain inside it; install Kon again\n");
        return 1;
    }
    wchar_t local[PATH_SIZE];
    DWORD local_length = GetEnvironmentVariableW(L"LOCALAPPDATA", local, PATH_SIZE);
    if (local_length == 0 || local_length >= PATH_SIZE) GetTempPathW(PATH_SIZE, local);
    wchar_t full[PATH_SIZE];
    if (!GetFullPathNameW(local, PATH_SIZE, full, NULL)) {
        CloseHandle(file);
        say(L"Kon: LOCALAPPDATA names no folder; set it to one, for the toolchain to be unpacked there\n");
        return 1;
    }
    size_t full_length = wcslen(full);
    if (full_length && full[full_length - 1] == L'\\') full[full_length - 1] = 0;
    swprintf(base, PATH_SIZE, L"%ls\\Kon", full);
    swprintf(root, PATH_SIZE, L"%ls\\toolchain\\%016llx", base, (unsigned long long)trailer.hash);
    swprintf(output, PATH_SIZE, L"%ls\\run", base);
    swprintf(check, PATH_SIZE, L"%ls\\toolchain", base);
    int ready = make_folders(check) && make_folders(output);
    swprintf(output, PATH_SIZE, L"%ls\\run\\%lu.exe", base, (unsigned long)GetCurrentProcessId());
    swprintf(check, PATH_SIZE, L"%ls\\bin\\kon.exe", root);
    if (ready && GetFileAttributesW(check) == INVALID_FILE_ATTRIBUTES) {
        HANDLE mapping = CreateFileMappingW(file, NULL, PAGE_READONLY, 0, 0, NULL);
        const uint8_t *all = mapping ? MapViewOfFile(mapping, FILE_MAP_READ, 0, 0, 0) : NULL;
        ready = all && install(all + size.QuadPart - sizeof trailer - trailer.compressed, &trailer);
        if (all) UnmapViewOfFile(all);
        if (mapping) CloseHandle(mapping);
    }
    CloseHandle(file);
    if (!ready) say(L"Kon: could not unpack the toolchain\n");
    return ready ? 0 : 1;
}

/* `kon --version`: "kon 2.0.6 (0123456789abcdef)", the release of release.json and the hash of what is packed, a byte at a time;
   -1 behind the last one. */
int32_t kon_dist_release_byte(int32_t index) {
    static char line[128];
    if (!line[0]) {
        static wchar_t path[PATH_SIZE];
        char bytes[512];
        DWORD got = 0;
        swprintf(path, PATH_SIZE, L"%ls\\release.json", root);
        HANDLE file = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
        if (file == INVALID_HANDLE_VALUE) return -1;
        if (!ReadFile(file, bytes, sizeof bytes - 1, &got, NULL)) got = 0;
        CloseHandle(file);
        bytes[got] = 0;
        const char *at = strstr(bytes, "\"version\": \"");
        if (!at) return -1;
        at += 12;
        int length = (int)strcspn(at, "\"");
        snprintf(line, sizeof line, "kon %.*s (%ls)", length > 40 ? 40 : length, at, wcsrchr(root, L'\\') + 1);
    }
    return index >= 0 && line[index] ? (uint8_t)line[index] : -1;
}

/* Where the license texts are kept, and the short version. */
void kon_dist_show_licenses(void) {
    static wchar_t line[PATH_SIZE];
    swprintf(line, PATH_SIZE, L"Kon: MIT or Apache 2.0, as you choose, copyright (c) 2026 DXXNGLE and the Kon contributors. Programs you build are yours.\nThis file also holds LLVM and mingw-w64, under their own terms.\nThe full texts are in %ls\\licenses\n", root);
    say(line);
}

int32_t kon_dist_arg_count(void) {
    load_args();
    return arg_total;
}

/* Exact bytes to standard output: kon fmt --stdout, with no text-mode line ending changes. */
static uint8_t *out_bytes;
static size_t out_length, out_capacity;

void kon_dist_out_reset(void) { out_length = 0; }

void kon_dist_out_byte(uint8_t value) {
    if (out_length == out_capacity) {
        size_t capacity = out_capacity ? out_capacity * 2 : 65536;
        uint8_t *grown = realloc(out_bytes, capacity);
        if (!grown) return;
        out_bytes = grown;
        out_capacity = capacity;
    }
    out_bytes[out_length++] = value;
}

void kon_dist_out_flush(void) {
    DWORD done = 0;
    WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), out_bytes, (DWORD)out_length, &done, NULL);
}

void kon_dist_text_reset(void) { text_length = 0; }

void kon_dist_text_byte(uint8_t value) {
    if (text_length < sizeof text) text[text_length++] = value;
}

static const wchar_t *text_wide(void) {
    static wchar_t wide[sizeof text + 1];
    int count = text_length ? MultiByteToWideChar(CP_UTF8, 0, (const char *)text, (int)text_length, wide, sizeof text) : 0;
    wide[count] = 0;
    return wide;
}

int32_t kon_dist_arg_matches(int32_t index) {
    load_args();
    return index >= 0 && index < arg_total && wcscmp(args[index], text_wide()) == 0;
}

int32_t kon_dist_arg_is_flag(int32_t index) {
    load_args();
    return index >= 0 && index < arg_total && args[index][0] == L'-';
}

static void put(wchar_t value) {
    if (command_length + 2 >= PATH_SIZE) { command_too_long = 1; return; }
    command[command_length++] = value;
    command[command_length] = 0;
}

/* One argument, quoted so the other program's parser gets back exactly this text. */
static void add_quoted(const wchar_t *value) {
    if (command_length) put(L' ');
    put(L'"');
    for (const wchar_t *at = value; ; at++) {
        size_t slashes = 0;
        while (*at == L'\\') { slashes++; at++; }
        if (!*at) {
            for (size_t i = 0; i < slashes * 2; i++) put(L'\\');
            break;
        }
        if (*at == L'"') {
            for (size_t i = 0; i < slashes * 2 + 1; i++) put(L'\\');
        } else {
            for (size_t i = 0; i < slashes; i++) put(L'\\');
        }
        put(*at);
    }
    put(L'"');
}

static void begin(const wchar_t *program) {
    wcscpy(application, program);
    command_length = 0;
    command_too_long = 0;
    command[0] = 0;
    add_quoted(program);
}

void kon_dist_compiler_begin(void) {
    static wchar_t compiler[PATH_SIZE];
    swprintf(compiler, PATH_SIZE, L"%ls\\bin\\kon.exe", root);
    begin(compiler);
}

void kon_dist_program_begin(void) { begin(output); }

/* Starts a command line for the toolchain's clang, as kon bindgen's `clang -E -dD`. */
void kon_dist_clang_begin(void) {
    static wchar_t clang[PATH_SIZE];
    swprintf(clang, PATH_SIZE, L"%ls\\bin\\clang.exe", root);
    begin(clang);
}

/* Starts a command line for this launcher itself, as kon sync before kon lsp. */
void kon_dist_self_begin(void) {
    static wchar_t self[PATH_SIZE];
    if (!GetModuleFileNameW(NULL, self, PATH_SIZE)) self[0] = 0;
    begin(self);
}

void kon_dist_add_text(void) { add_quoted(text_wide()); }

void kon_dist_add_arg(int32_t index) {
    load_args();
    if (index >= 0 && index < arg_total) add_quoted(args[index]);
}

void kon_dist_add_output(void) { add_quoted(output); }

void kon_dist_add_test(int32_t index) {
    if (index >= 0 && index < test_total) add_quoted(tests[index]);
}

static HANDLE log_file;
static int32_t launch_redirected(HANDLE capture);

/* What is started here ends with this program, also when that is stopped from outside: a server of `kon run` would go on
   otherwise. What it started itself and left running stays when all ends as it should. */
static HANDLE bound(void) {
    HANDLE job = CreateJobObjectW(NULL, NULL);
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits = {0};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK;
    if (job && !SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof limits)) { CloseHandle(job); return NULL; }
    return job;
}
/* Ctrl+C and a closed window reach the program that runs too. It may have something to finish, so this one does not go first. */
static BOOL WINAPI stay(DWORD event) {
    if (event != CTRL_C_EVENT && event != CTRL_BREAK_EVENT) Sleep(INFINITE);
    return TRUE;
}
static void unbind(HANDLE job) {
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits = {0};
    if (!job) return;
    SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof limits);
    CloseHandle(job);
}

/* Runs the prepared command in this console and returns its exit code; 126 if it could not start. With a log open
   (kon watch's background steps), its output goes to the log instead. */
int32_t kon_dist_launch(void) {
    if (log_file) return launch_redirected(log_file);
    if (command_too_long) {
        say(L"Kon: command line too long\n");
        return 126;
    }
    SetConsoleCtrlHandler(stay, TRUE);
    STARTUPINFOW startup = {0};
    PROCESS_INFORMATION process;
    startup.cb = sizeof startup;
    if (!CreateProcessW(application, command, NULL, NULL, TRUE, CREATE_SUSPENDED, NULL, NULL, &startup, &process)) {
        say(L"Kon: could not start ");
        say(application);
        say(L"\n");
        return 126;
    }
    HANDLE job = bound();
    if (job) AssignProcessToJobObject(job, process.hProcess);
    ResumeThread(process.hThread);
    CloseHandle(process.hThread);
    WaitForSingleObject(process.hProcess, INFINITE);
    DWORD code = 126;
    GetExitCodeProcess(process.hProcess, &code);
    CloseHandle(process.hProcess);
    unbind(job);
    SetConsoleCtrlHandler(stay, FALSE);
    return (int32_t)code;
}

/* As kon_dist_launch, with no console input or output: a child of kon lsp must not read or write its protocol. */
static int32_t launch_redirected(HANDLE capture) {
    if (command_too_long) return 126;
    SECURITY_ATTRIBUTES inherit = { sizeof inherit, NULL, TRUE };
    HANDLE none = CreateFileW(L"NUL", GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &inherit, OPEN_EXISTING, 0, NULL);
    if (none == INVALID_HANDLE_VALUE) return 126;
    STARTUPINFOW startup = {0};
    PROCESS_INFORMATION process;
    startup.cb = sizeof startup;
    startup.dwFlags = STARTF_USESTDHANDLES;
    startup.hStdInput = none;
    startup.hStdOutput = capture ? capture : none;
    startup.hStdError = capture ? capture : none;
    BOOL started = CreateProcessW(application, command, NULL, NULL, TRUE, CREATE_NO_WINDOW, NULL, NULL, &startup, &process);
    CloseHandle(none);
    if (!started) return 126;
    CloseHandle(process.hThread);
    WaitForSingleObject(process.hProcess, INFINITE);
    DWORD code = 126;
    GetExitCodeProcess(process.hProcess, &code);
    CloseHandle(process.hProcess);
    return (int32_t)code;
}

int32_t kon_dist_launch_quiet(void) { return launch_redirected(NULL); }

int32_t kon_dist_doc_folder(void) {
    static wchar_t folder[PATH_SIZE];
    load_args();
    if (arg_total != 5 || !args[4][0]) return 0;
    DWORD n = GetFullPathNameW(args[4], PATH_SIZE, folder, NULL);
    return n && n < PATH_SIZE && make_folders(folder);
}

// A sibling of the documented module preserves relative imports. Never
// overwrite a file left by a user or a previous invocation.
static wchar_t example[PATH_SIZE];
int32_t kon_dist_doc_source(uint64_t size) {
    if (!text_length || text_length >= sizeof text || size != out_length || size > UINT32_MAX) return 0;
    const wchar_t *file = text_wide();
    if (!*file) return 0;
    swprintf(example, PATH_SIZE, L"%ls.doc-%lu.kon", file, (unsigned long)GetCurrentProcessId());
    HANDLE f = CreateFileW(example, GENERIC_WRITE, 0, NULL, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, NULL);
    if (f == INVALID_HANDLE_VALUE) return 0;
    DWORD done = 0;
    BOOL ok = WriteFile(f, out_bytes, (DWORD)size, &done, NULL);
    CloseHandle(f);
    if (!ok || done != size) { DeleteFileW(example); return 0; }
    add_quoted(example);
    return 1;
}
int32_t kon_dist_doc_remove(void) { return DeleteFileW(example); }

// One check can report multiple primary errors. Match a whole diagnostic
// code at the start of any line, including across read boundaries.
int32_t kon_dist_doc_expect(void) {
    static wchar_t log[PATH_SIZE];
    if (!text_length || text_length >= sizeof text || wcslen(output) + 5 >= PATH_SIZE) return 1;
    swprintf(log, PATH_SIZE, L"%ls.log", output);
    SECURITY_ATTRIBUTES inherit = { sizeof inherit, NULL, TRUE };
    HANDLE capture = CreateFileW(log, GENERIC_READ | GENERIC_WRITE, 0, &inherit, CREATE_NEW,
                                 FILE_ATTRIBUTE_TEMPORARY | FILE_FLAG_DELETE_ON_CLOSE, NULL);
    if (capture == INVALID_HANDLE_VALUE) return 1;
    int32_t status = launch_redirected(capture);
    uint8_t bytes[sizeof text + 1];
    DWORD n = 0;
    LARGE_INTEGER start = {0};
    size_t prefix = 0;
    int matched = 0;
    BOOL ok = SetFilePointerEx(capture, start, NULL, FILE_BEGIN);
    while (ok) {
        ok = ReadFile(capture, bytes, sizeof bytes, &n, NULL);
        if (!ok || !n) break;
        for (DWORD i = 0; i < n; i++) {
            if (bytes[i] == '\n') prefix = 0;
            else if (prefix < text_length && bytes[i] == text[prefix]) prefix++;
            else {
                if (prefix == text_length && bytes[i] == ':') matched = 1;
                prefix = text_length + 1;
            }
        }
    }
    int passed = ok && status > 0 && status < 126 && matched &&
                 !(text_length == 10 && !memcmp(text, "K2-RELATED", 10));
    if (!passed && SetFilePointerEx(capture, start, NULL, FILE_BEGIN) &&
        ReadFile(capture, bytes, sizeof bytes, &n, NULL) && n) {
        DWORD done;
        WriteFile(GetStdHandle(STD_ERROR_HANDLE), bytes, n, &done, NULL);
    }
    CloseHandle(capture);
    return passed ? 0 : 1;
}

void kon_dist_remove_output(void) {
    DeleteFileW(output);
    /* The development compiler publishes a PDB alongside the private run EXE.
       Never derive this path from a user's build output. */
    wchar_t symbols[PATH_SIZE];
    if (wcslen(output) + 5 <= PATH_SIZE) {
        swprintf(symbols, PATH_SIZE, L"%ls.pdb", output);
        DeleteFileW(symbols);
    }
}

static int ends_with(const wchar_t *value, const wchar_t *ending) {
    size_t a = wcslen(value), b = wcslen(ending);
    return a >= b && wcscmp(value + a - b, ending) == 0;
}

/* What kon test and kon bench look for. */
static const wchar_t *wanted_suffix = L"_test.kon";

static int find_in(const wchar_t *folder) {
    wchar_t *pattern = malloc(PATH_SIZE * sizeof(wchar_t));
    if (!pattern) return 0;
    swprintf(pattern, PATH_SIZE, L"%ls\\*", folder);
    WIN32_FIND_DATAW found;
    HANDLE search = FindFirstFileW(pattern, &found);
    int good = 1;
    if (search != INVALID_HANDLE_VALUE) {
        do {
            const wchar_t *name = found.cFileName;
            swprintf(pattern, PATH_SIZE, L"%ls\\%ls", folder, name);
            if (found.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
                /* Hidden folders and build output hold no tests of the project. */
                if (name[0] != L'.' && wcscmp(name, L"target") != 0 && wcscmp(name, L"build") != 0) good = find_in(pattern) && good;
            } else if (ends_with(name, wanted_suffix)) {
                if (test_total == test_capacity) {
                    int capacity = test_capacity ? test_capacity * 2 : 16;
                    wchar_t **grown = realloc(tests, (size_t)capacity * sizeof *grown);
                    if (!grown) { good = 0; break; }
                    tests = grown;
                    test_capacity = capacity;
                }
                tests[test_total] = _wcsdup(pattern);
                if (!tests[test_total]) { good = 0; break; }
                test_total++;
            }
        } while (FindNextFileW(search, &found));
        FindClose(search);
    }
    free(pattern);
    return good;
}

int32_t kon_dist_find_tests(int32_t root_arg) {
    load_args();
    const wchar_t *folder = root_arg >= 0 && root_arg < arg_total ? args[root_arg] : L".";
    if (GetFileAttributesW(folder) == INVALID_FILE_ATTRIBUTES) {
        say(L"Kon: no such folder: ");
        say(folder);
        say(L"\n");
        return -1;
    }
    return find_in(folder) ? test_total : -1;
}

void kon_dist_report_test(int32_t index, int32_t status) {
    static wchar_t line[PATH_SIZE];
    if (status == 0) swprintf(line, PATH_SIZE, L"ok    %ls\n", tests[index]);
    else swprintf(line, PATH_SIZE, L"FAIL  %ls (exit %d)\n", tests[index], status);
    say(line);
}

void kon_dist_report_total(int32_t total, int32_t failed) {
    wchar_t line[128];
    swprintf(line, 128, L"%d tests, %d failed\n", total, failed);
    say(line);
}

/* ---- kon watch and kon bench ---------------------------------------------------- */

/* Sends this process's output, and that of every command it launches, to the file named by the text buffer,
   replacing it. kon watch starts its background steps this way, since they have no console. */
int32_t kon_dist_log_open(void) {
    SECURITY_ATTRIBUTES inherit = { sizeof inherit, NULL, TRUE };
    HANDLE file = CreateFileW(text_wide(), GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &inherit, CREATE_ALWAYS,
        FILE_ATTRIBUTE_NORMAL, NULL);
    if (file == INVALID_HANDLE_VALUE) return 0;
    log_file = file;
    SetStdHandle(STD_OUTPUT_HANDLE, file);
    SetStdHandle(STD_ERROR_HANDLE, file);
    return 1;
}

/* The path of this launcher as UTF-8, a byte at a time: -1 past the end. */
int32_t kon_dist_self_byte(int32_t index) {
    static char self[PATH_SIZE * 3];
    static int length = -1;
    if (length < 0) {
        wchar_t wide[PATH_SIZE];
        DWORD got = GetModuleFileNameW(NULL, wide, PATH_SIZE);
        length = got ? WideCharToMultiByte(CP_UTF8, 0, wide, (int)got, self, sizeof self, NULL, NULL) : 0;
        if (length < 0) length = 0;
    }
    return index >= 0 && index < length ? (uint8_t)self[index] : -1;
}

/* As kon_dist_launch_quiet, timing the run with the performance counter. */
static int64_t elapsed_micros;

int32_t kon_dist_launch_timed(void) {
    LARGE_INTEGER frequency, start, end;
    QueryPerformanceFrequency(&frequency);
    QueryPerformanceCounter(&start);
    int32_t code = launch_redirected(NULL);
    QueryPerformanceCounter(&end);
    elapsed_micros = (int64_t)((end.QuadPart - start.QuadPart) * 1000000 / frequency.QuadPart);
    return code;
}

int64_t kon_dist_elapsed_micros(void) { return elapsed_micros; }

/* Files under a folder whose names end with the text buffer, such as _bench.kon; listed like the tests. */

int32_t kon_dist_find_named(int32_t root_arg) {
    static wchar_t ending[sizeof text + 1];
    wcscpy(ending, text_wide());
    wanted_suffix = ending;
    test_total = 0;
    int32_t found = kon_dist_find_tests(root_arg);
    wanted_suffix = L"_test.kon";
    return found;
}

/* Adds a file of the unpacked toolchain's runtime folder, named by the text buffer. */
void kon_dist_add_runtime(void) {
    static wchar_t file[PATH_SIZE];
    swprintf(file, PATH_SIZE, L"%ls\\bin\\runtime\\%ls", root, text_wide());
    add_quoted(file);
}

/* kon bench --allocs: the counting allocator writes its totals to this file when the program ends. */
static wchar_t allocs_file[PATH_SIZE];

void kon_dist_allocs_begin(void) {
    swprintf(allocs_file, PATH_SIZE, L"%ls\\run\\%lu.allocs", base, (unsigned long)GetCurrentProcessId());
    DeleteFileW(allocs_file);
    SetEnvironmentVariableW(L"KON_BENCH_ALLOCS", allocs_file);
}

/* Field 0 allocations, 1 frees, 2 reallocations from the last run; -1 if it wrote nothing. */
int64_t kon_dist_allocs_read(int32_t field) {
    FILE *file = _wfopen(allocs_file, L"rb");
    if (!file) return -1;
    unsigned long long values[3] = {0, 0, 0};
    int got = fscanf(file, "%llu %llu %llu", &values[0], &values[1], &values[2]);
    fclose(file);
    if (got != 3 || field < 0 || field > 2) return -1;
    return (int64_t)values[field];
}

void kon_dist_allocs_end(void) {
    DeleteFileW(allocs_file);
    SetEnvironmentVariableW(L"KON_BENCH_ALLOCS", NULL);
}

/* The path of a file kon_dist_find_named listed, as UTF-8, a byte at a time: -1 past the end. */
int32_t kon_dist_found_byte(int32_t index, int32_t at) {
    static char path[PATH_SIZE * 3];
    static const wchar_t *cached;
    static int length;
    if (index < 0 || index >= test_total) return -1;
    if (cached != tests[index]) {
        length = WideCharToMultiByte(CP_UTF8, 0, tests[index], -1, path, sizeof path, NULL, NULL) - 1;
        if (length < 0) length = 0;
        cached = tests[index];
    }
    return at >= 0 && at < length ? (uint8_t)path[at] : -1;
}

/* kon watch reports as it goes; a pipe or file would otherwise get its lines only when stdio's buffer fills. */
void kon_dist_flush(void) { fflush(stdout); }
