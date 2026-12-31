/* host.exe GAME.dll STEPS: starts a hot-reload library and steps it. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <windows.h>
typedef struct {
    void *(*allocate)(uint64_t);
    void *(*resize)(void *, uint64_t);
    void (*release)(void *);
} Memory;
static void *allocate(uint64_t n) { return malloc(n ? (size_t)n : 1); }
static void *resize(void *p, uint64_t n) { return realloc(p, n ? (size_t)n : 1); }
int main(int argc, char **argv) {
    HMODULE game = LoadLibraryA(argv[1]);
    if (argc != 3 || !game) return 90;
    void (*init)(void *) = (void (*)(void *))GetProcAddress(game, "kon_hot_init");
    void (*step)(void *, double) = (void (*)(void *, double))GetProcAddress(game, "kon_hot_step");
    void (*attach)(const Memory *) = (void (*)(const Memory *))GetProcAddress(game, "kon_hot_attach");
    if (!init || !step || !attach) return 91;
    Memory memory = {allocate, resize, free};
    attach(&memory);
    void *state = calloc(1, 65536);
    init(state);
    for (int i = 0; i < atoi(argv[2]); ++i) step(state, 0.0);
    return 0;
}
