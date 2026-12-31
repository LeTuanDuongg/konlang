/* shortcut: `kon build` has no --link or optimization flag yet, so KON_CC points at this program.
   It runs the real Clang (KON_GFX_CLANG) on what kon build passes, adding -O2, the bridge and the
   Windows libraries. Build it once with: clang -O2 kon_link.c -o kon_link.exe */
#include <process.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main(int argc, char **argv) {
    const char *clang = getenv("KON_GFX_CLANG");
    if (!clang || argc > 60) { fputs("kon_link: set KON_GFX_CLANG\n", stderr); return 2; }
    char bridge[2048];
    snprintf(bridge, sizeof bridge, "\"%s", argv[0]);
    char *slash = strrchr(bridge, '\\');
    char *other = strrchr(bridge, '/');
    if (other > slash) slash = other;
    if (!slash) { fputs("kon_link: cannot find my directory\n", stderr); return 2; }
    strcpy(slash + 1, "kon_gfx.c\"");
    const char *arguments[70];
    int count = 0;
    arguments[count++] = "clang";
    arguments[count++] = "-O2";
    for (int i = 1; i < argc; i++) arguments[count++] = argv[i];
    arguments[count++] = bridge;
    arguments[count++] = "-luser32";
    arguments[count++] = "-lgdi32";
    arguments[count++] = "-lwinmm";
    arguments[count] = NULL;
    return (int)_spawnv(_P_WAIT, clang, arguments);
}
