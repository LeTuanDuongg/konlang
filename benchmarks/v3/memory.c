#include <windows.h>
#include <psapi.h>
#include <stdio.h>
#include <stdint.h>
void memory_sample(uint64_t phase) {
    PROCESS_MEMORY_COUNTERS_EX m={0}; m.cb=sizeof(m);
    if (!GetProcessMemoryInfo(GetCurrentProcess(),(PROCESS_MEMORY_COUNTERS*)&m,sizeof(m))) abort();
    printf("MEM {\"phase\":%llu,\"working_set_bytes\":%llu,\"private_bytes\":%llu}\n",
        (unsigned long long)phase,(unsigned long long)m.WorkingSetSize,(unsigned long long)m.PrivateUsage);
}
