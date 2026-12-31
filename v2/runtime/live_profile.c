/* std/profiler.kon where the live profile is not made (spec 26.65): it cannot listen. Windows has it in Kon,
   v2/runtime/kon/live_profile.kon. */
#include <stdint.h>

int32_t kon_live_profile_start(uint32_t port) {
    (void)port;
    return -1;
}
void kon_live_profile_stop(void) {}
