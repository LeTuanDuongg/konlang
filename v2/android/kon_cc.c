/* What kon build calls as its C compiler when a build needs more than the compiler's own options: a Clang, an optional
   target, and extra link arguments, through KON_WRAP_CLANG, KON_WRAP_TRIPLE and KON_WRAP_LINK (arguments split by |).
   Used by v2/android/build.js and v2/godot/build.js.
   shortcut: exists because the compiler has no target option and accepts only -l link flags; remove it when it does. */
#include <process.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define LIMIT 256

/* Quoted so that the C runtime's parser gives the other program exactly this text. */
static char *quoted(const char *value) {
    size_t size = strlen(value);
    char *out = malloc(size * 2 + 3);
    if (!out) exit(70);
    char *at = out;
    *at++ = '"';
    for (const char *from = value; ; from++) {
        size_t slashes = 0;
        while (*from == '\\') { slashes++; from++; }
        if (!*from) {
            for (size_t i = 0; i < slashes * 2; i++) *at++ = '\\';
            break;
        }
        size_t count = *from == '"' ? slashes * 2 + 1 : slashes;
        for (size_t i = 0; i < count; i++) *at++ = '\\';
        *at++ = *from;
    }
    *at++ = '"';
    *at = 0;
    return out;
}

int main(int argc, char **argv) {
    const char *clang = getenv("KON_WRAP_CLANG");
    const char *triple = getenv("KON_WRAP_TRIPLE");
    const char *extra = getenv("KON_WRAP_LINK");
    if (!clang) { fputs("kon_cc: run this through a build.js\n", stderr); return 2; }
    const char *arguments[LIMIT];
    int count = 0;
    char target[128];
    arguments[count++] = quoted(clang);
    if (triple && *triple) {
        snprintf(target, sizeof target, "--target=%s", triple);
        arguments[count++] = quoted(target);
        arguments[count++] = quoted("-fPIC");
    }
    arguments[count++] = quoted("-Wno-override-module");
    int linking = 1;
    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "-c") == 0 || strcmp(argv[i], "-S") == 0) linking = 0;
        if (count >= LIMIT - 40) { fputs("kon_cc: too many arguments\n", stderr); return 2; }
        arguments[count++] = quoted(argv[i]);
    }
    if (linking && extra && *extra) {
        char *copy = _strdup(extra);
        for (char *part = strtok(copy, "|"); part && count < LIMIT - 1; part = strtok(NULL, "|")) arguments[count++] = quoted(part);
    }
    arguments[count] = NULL;
    fflush(stdout);
    return (int)_spawnv(_P_WAIT, clang, arguments);
}
