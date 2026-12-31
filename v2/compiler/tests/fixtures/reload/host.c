/* Loads a game, plays two ticks, takes another build of it live, and says what came of it:
   host LIVE FIRST NEXT [restart | step]. Linked with the hot host in C or in Kon. */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

void kon_hot_path_byte(uint8_t value);
int32_t kon_hot_guard(void);
int32_t kon_hot_load(void);
int32_t kon_hot_guarded_call(int32_t what, double dt);
int32_t kon_hot_broken(void);
int32_t kon_hot_recover(void);
void kon_hot_close(void);
uint64_t kon_hot_live_blocks(void);
uint32_t kon_hot_notes(void);
int32_t kon_hot_note_why(uint32_t which);
int32_t kon_hot_note_byte(uint32_t which, uint32_t at);

void *kon_v2_alloc(uint64_t bytes) { return malloc(bytes ? bytes : 1); }
void *kon_v2_realloc(void *block, uint64_t bytes) { return realloc(block, bytes ? bytes : 1); }
void kon_v2_free(void *block) { free(block); }

int main(int count, char **values) {
    setvbuf(stdout, NULL, _IONBF, 0);
    for (const char *p = values[1]; *p; ++p) kon_hot_path_byte((uint8_t)*p);
    if (!kon_hot_guard()) return 2;
    if (!CopyFileA(values[2], values[1], FALSE) || kon_hot_load() != 0) return 3;
    kon_hot_guarded_call(0, 1);
    kon_hot_guarded_call(0, 1);
    if (!CopyFileA(values[3], values[1], FALSE)) return 4;
    printf("load %d\n", kon_hot_guarded_call(3, 0));
    for (uint32_t i = 0; i < kon_hot_notes(); ++i) {
        printf("note %d ", kon_hot_note_why(i));
        for (uint32_t k = 0; kon_hot_note_byte(i, k) >= 0; ++k) putchar(kon_hot_note_byte(i, k));
        putchar('\n');
    }
    if (count > 4 && !strcmp(values[4], "step")) kon_hot_guarded_call(0, 1);
    else if (count > 4) printf("restart %d\n", kon_hot_guarded_call(4, 0));
    if (kon_hot_broken()) {
        /* Without an image there is no state to go on with; the memory all comes back. */
        printf("broken\n");
        kon_hot_recover();
    }
    kon_hot_guarded_call(1, 0);
    kon_hot_close();
    printf("blocks %llu\n", (unsigned long long)kon_hot_live_blocks());
    return 0;
}
