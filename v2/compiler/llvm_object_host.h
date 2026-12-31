/* Optional ABI adapter to the LLVM C interface already shipped with LLVM-MinGW.
   The caller selects the compiler and owns partitioning and cache policy. */
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <string.h>

typedef void *KvRef;
typedef struct {
    HMODULE library;
    KvRef machine;
    KvRef output;
    KvRef (*GetFirstFunction)(KvRef);
    KvRef (*GetNextFunction)(KvRef);
    KvRef (*GetFirstGlobal)(KvRef);
    KvRef (*GetNextGlobal)(KvRef);
    int (*GetVisibility)(KvRef);
    const char *(*GetValueName2)(KvRef, size_t *);
    void (*SetValueName2)(KvRef, const char *, size_t);
    void (*GetVersion)(unsigned *, unsigned *, unsigned *);
    void (*InitializeX86TargetInfo)(void);
    void (*InitializeX86Target)(void);
    void (*InitializeX86TargetMC)(void);
    void (*InitializeX86AsmPrinter)(void);
    void (*InitializeX86AsmParser)(void);
    int (*GetTargetFromTriple)(const char *, KvRef *, char **);
    KvRef (*CreateTargetMachine)(KvRef, const char *, const char *, const char *, int, int, int);
    void (*DisposeTargetMachine)(KvRef);
    KvRef (*ContextCreate)(void);
    void (*ContextDispose)(KvRef);
    KvRef (*CreateMemoryBufferWithMemoryRangeCopy)(const char *, size_t, const char *);
    int (*ParseIRInContext)(KvRef, KvRef, KvRef *, char **);
    int (*VerifyModule)(KvRef, int, char **);
    int (*TargetMachineEmitToMemoryBuffer)(KvRef, KvRef, int, char **, KvRef *);
    const char *(*GetBufferStart)(KvRef);
    size_t (*GetBufferSize)(KvRef);
    void (*DisposeMemoryBuffer)(KvRef);
    void (*DisposeMessage)(char *);
    void (*DisposeModule)(KvRef);
} KvLlvm;

void kon_cli_llvm_close(void *adapter) {
    KvLlvm *a = adapter;
    if (!a) return;
    if (a->output) a->DisposeMemoryBuffer(a->output);
    if (a->machine) a->DisposeTargetMachine(a->machine);
    if (a->library) FreeLibrary(a->library);
    free(a);
}

void *kon_cli_llvm_open(const char *dll) {
    WCHAR path[4096];
    if (!dll || !MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, dll, -1, path, 4096)) return NULL;
    /* DLL_LOAD_DIR requires a fully qualified native Windows path. */
    for (WCHAR *ch = path; *ch; ++ch) if (*ch == L'/') *ch = L'\\';
    KvLlvm *a = calloc(1, sizeof *a);
    if (!a) return NULL;
    a->library = LoadLibraryExW(path, NULL, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (!a->library) goto fail;
#define KV_BIND(fn) do { FARPROC addr = GetProcAddress(a->library, "LLVM" #fn); \
    if (!addr) goto fail; memcpy(&a->fn, &addr, sizeof addr); } while (0)
    KV_BIND(GetVersion);
    KV_BIND(GetFirstFunction);
    KV_BIND(GetNextFunction);
    KV_BIND(GetFirstGlobal);
    KV_BIND(GetNextGlobal);
    KV_BIND(GetVisibility);
    KV_BIND(GetValueName2);
    KV_BIND(SetValueName2);
    unsigned major = 0, minor = 0, patch = 0;
    a->GetVersion(&major, &minor, &patch);
    if (major != 23) goto fail;
    KV_BIND(InitializeX86TargetInfo);
    KV_BIND(InitializeX86Target);
    KV_BIND(InitializeX86TargetMC);
    KV_BIND(InitializeX86AsmPrinter);
    KV_BIND(InitializeX86AsmParser);
    KV_BIND(GetTargetFromTriple);
    KV_BIND(CreateTargetMachine);
    KV_BIND(DisposeTargetMachine);
    KV_BIND(ContextCreate);
    KV_BIND(ContextDispose);
    KV_BIND(CreateMemoryBufferWithMemoryRangeCopy);
    KV_BIND(ParseIRInContext);
    KV_BIND(VerifyModule);
    KV_BIND(TargetMachineEmitToMemoryBuffer);
    KV_BIND(GetBufferStart);
    KV_BIND(GetBufferSize);
    KV_BIND(DisposeMemoryBuffer);
    KV_BIND(DisposeMessage);
    KV_BIND(DisposeModule);
#undef KV_BIND
    a->InitializeX86TargetInfo();
    a->InitializeX86Target();
    a->InitializeX86TargetMC();
    a->InitializeX86AsmPrinter();
    a->InitializeX86AsmParser();
    const char *triple = "x86_64-w64-windows-gnu";
    KvRef target = NULL;
    char *error = NULL;
    if (a->GetTargetFromTriple(triple, &target, &error)) {
        if (error) a->DisposeMessage(error);
        goto fail;
    }
    /* LLVMCodeGenLevelNone, LLVMRelocPIC, LLVMCodeModelDefault */
    a->machine = a->CreateTargetMachine(target, triple, "x86-64", "", 0, 2, 0);
    if (a->machine) return a;
fail:
    kon_cli_llvm_close(a);
    return NULL;
}

/* Give the formerly internal symbols a private namespace at the COFF boundary.
   Refuse any input already occupying it rather than accepting LLVM auto-renames.
   The struct-passing bridges (abi_v2.kon) are hidden too, but their other half is in
   the generated C file, which Clang compiles separately, so they keep their names. */
static int kv_symbols(KvLlvm *a, KvRef module) {
    const char prefix[] = "__kon.hot.";
    const char bridge[] = "kon_v2_abi_";
    for (int rename_symbols = 0; rename_symbols < 2; ++rename_symbols) {
        for (int globals = 0; globals < 2; ++globals) {
            KvRef v = globals ? a->GetFirstGlobal(module) : a->GetFirstFunction(module);
            for (; v; v = globals ? a->GetNextGlobal(v) : a->GetNextFunction(v)) {
                size_t size = 0;
                const char *name = a->GetValueName2(v, &size);
                if (!rename_symbols) {
                    if (size >= sizeof prefix - 1 && !memcmp(name, prefix, sizeof prefix - 1)) return 0;
                } else if (a->GetVisibility(v) == 1 && !(size >= sizeof bridge - 1 && !memcmp(name, bridge, sizeof bridge - 1))) {
                    char buf[1024];
                    if (!size || size > sizeof buf - sizeof prefix) return 0;
                    memcpy(buf, prefix, sizeof prefix - 1);
                    memcpy(buf + sizeof prefix - 1, name, size);
                    a->SetValueName2(v, buf, size + sizeof prefix - 1);
                }
            }
        }
    }
    return 1;
}

uint64_t kon_cli_llvm_object(void *adapter, const uint8_t *ir, uint64_t length) {
    KvLlvm *a = adapter;
    if (!a || !ir || length > SIZE_MAX) return 0;
    if (a->output) { a->DisposeMemoryBuffer(a->output); a->output = NULL; }
    KvRef context = a->ContextCreate(), module = NULL;
    if (!context) return 0;
    char *error = NULL;
    size_t size = 0;
    KvRef input = a->CreateMemoryBufferWithMemoryRangeCopy((const char *)ir, (size_t)length, "module.ll");
    /* ParseIRInContext consumes input, including on parse failure. */
    if (!input || a->ParseIRInContext(context, input, &module, &error)) goto done;
    /* An assembler error can be fatal inside LLVM. Keep inline assembly
       on the isolated Clang path, including invalid constraints. */
    for (uint64_t i = 0; i + 5 <= length; ++i) {
        if (ir[i] == ' ' && !memcmp(ir + i, " asm ", 5)) goto done;
    }
    if (!kv_symbols(a, module) || a->VerifyModule(module, 2, &error)) goto done;
    if (error) { a->DisposeMessage(error); error = NULL; }
    if (a->TargetMachineEmitToMemoryBuffer(a->machine, module, 1, &error, &a->output)) goto done;
    size = a->GetBufferSize(a->output);
done:
    if (error) a->DisposeMessage(error);
    if (module) a->DisposeModule(module);
    a->ContextDispose(context);
    return size;
}

int32_t kon_cli_llvm_copy(void *adapter, uint8_t *bytes, uint64_t size) {
    KvLlvm *a = adapter;
    if (!a || !a->output || !bytes || a->GetBufferSize(a->output) != size) return -1;
    memcpy(bytes, a->GetBufferStart(a->output), (size_t)size);
    return 0;
}
#else
void *kon_cli_llvm_open(const char *dll) { (void)dll; return NULL; }
void kon_cli_llvm_close(void *adapter) { (void)adapter; }
uint64_t kon_cli_llvm_object(void *a, const uint8_t *ir, uint64_t n) {
    (void)a; (void)ir; (void)n;
    return 0;
}
int32_t kon_cli_llvm_copy(void *a, uint8_t *p, uint64_t n) {
    (void)a; (void)p; (void)n;
    return -1;
}
#endif
