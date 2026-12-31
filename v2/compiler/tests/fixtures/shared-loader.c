#include <stdint.h>
#ifdef _WIN32
#include <windows.h>
#else
#include <dlfcn.h>
#endif

int main(int argc, char **argv) {
    if (argc != 2) return 1;
#ifdef _WIN32
    HMODULE library = LoadLibraryA(argv[1]);
    if (!library) return 2;
    int32_t (*answer)(int32_t) = (int32_t (*)(int32_t))GetProcAddress(library, "konAnswer");
#else
    void *library = dlopen(argv[1], RTLD_NOW);
    if (!library) return 2;
    int32_t (*answer)(int32_t) = (int32_t (*)(int32_t))dlsym(library, "konAnswer");
#endif
    if (!answer || answer(40) != 42) return 3;
#ifdef _WIN32
    FreeLibrary(library);
#else
    dlclose(library);
#endif
    return 0;
}
