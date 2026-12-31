/* The Node-API side of a bridge made by `kon anything bridge`: opens the DLL of ported Kon functions and calls one with a
   block of arguments. It is C because Node loads addons only as a library with this C interface. It needs no Node
   headers: node.exe exports these functions, and they are looked up in the process that loads the addon. */
#include <stdint.h>
#define WIN32_LEAN_AND_MEAN
#include <windows.h>

typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_callback_info__ *napi_callback_info;
typedef napi_value (*napi_callback)(napi_env, napi_callback_info);

static int (*create_function)(napi_env, const char *, size_t, napi_callback, void *, napi_value *);
static int (*set_named_property)(napi_env, napi_value, const char *, napi_value);
static int (*get_cb_info)(napi_env, napi_callback_info, size_t *, napi_value *, napi_value *, void **);
static int (*get_typedarray_info)(napi_env, napi_value, int *, size_t *, void **, napi_value *, size_t *);
static int (*get_value_bigint_uint64)(napi_env, napi_value, uint64_t *, unsigned char *);
static int (*create_bigint_uint64)(napi_env, uint64_t, napi_value *);
static int (*create_bigint_int64)(napi_env, int64_t, napi_value *);
static int (*throw_error)(napi_env, const char *, const char *);

static napi_value failed(napi_env env, const char *why) {
    throw_error(env, "KON_BRIDGE", why);
    return NULL;
}

/* find(path as UTF-16 with a final zero, name as bytes with a final zero): the function's address. */
static napi_value find(napi_env env, napi_callback_info info) {
    size_t count = 2, length;
    napi_value args[2], result;
    int kind;
    void *path, *name;
    if (get_cb_info(env, info, &count, args, NULL, NULL) || count != 2 ||
        get_typedarray_info(env, args[0], &kind, &length, &path, NULL, NULL) ||
        get_typedarray_info(env, args[1], &kind, &length, &name, NULL, NULL)) return failed(env, "find takes two byte arrays");
    HMODULE library = LoadLibraryW(path);
    if (!library) return failed(env, "the Kon library could not be loaded");
    FARPROC address = GetProcAddress(library, name);
    if (!address) return failed(env, "the Kon library has no such function");
    return create_bigint_uint64(env, (uint64_t)(uintptr_t)address, &result) ? NULL : result;
}

/* call(address, argument block, room for the result): what the function returned. */
static napi_value call(napi_env env, napi_callback_info info) {
    size_t count = 3, in_length, out_length;
    napi_value args[3], result;
    int kind;
    uint64_t address;
    unsigned char lossless;
    void *in, *out;
    if (get_cb_info(env, info, &count, args, NULL, NULL) || count != 3 ||
        get_value_bigint_uint64(env, args[0], &address, &lossless) || !address ||
        get_typedarray_info(env, args[1], &kind, &in_length, &in, NULL, NULL) ||
        get_typedarray_info(env, args[2], &kind, &out_length, &out, NULL, NULL)) return failed(env, "call takes an address and two byte arrays");
    int64_t given = ((int64_t (*)(const void *, uint64_t, void *, uint64_t))(uintptr_t)address)(in, in_length, out, out_length);
    return create_bigint_int64(env, given, &result) ? NULL : result;
}

__declspec(dllexport) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
    HMODULE node = GetModuleHandleW(NULL);
#define LOOK_UP(name) if (!(*(FARPROC *)&name = GetProcAddress(node, "napi_" #name))) return exports
    LOOK_UP(create_function); LOOK_UP(set_named_property); LOOK_UP(get_cb_info); LOOK_UP(get_typedarray_info);
    LOOK_UP(get_value_bigint_uint64); LOOK_UP(create_bigint_uint64); LOOK_UP(create_bigint_int64);
    if (!(*(FARPROC *)&throw_error = GetProcAddress(node, "napi_throw_error"))) return exports;
    napi_value function;
    if (!create_function(env, "find", 4, find, NULL, &function)) set_named_property(env, exports, "find", function);
    if (!create_function(env, "call", 4, call, NULL, &function)) set_named_property(env, exports, "call", function);
    return exports;
}
