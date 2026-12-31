#include <stdint.h>
#ifdef _WIN32
#include <windows.h>
#include <psapi.h>
uint64_t kon_test_peak_rss(void) {
    PROCESS_MEMORY_COUNTERS counters;
    if (!GetProcessMemoryInfo(GetCurrentProcess(), &counters, sizeof(counters))) return 0;
    return (uint64_t)counters.PeakWorkingSetSize;
}
#else
#include <stdio.h>
uint64_t kon_test_peak_rss(void) {
    FILE *file = fopen("/proc/self/status", "r");
    if (!file) return 0;
    char line[128]; unsigned long long kb = 0;
    while (fgets(line, sizeof(line), file)) if (sscanf(line, "VmHWM: %llu kB", &kb) == 1) break;
    fclose(file);
    return (uint64_t)(kb * 1024);
}
#endif
