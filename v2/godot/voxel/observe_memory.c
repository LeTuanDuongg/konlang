#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>

void kon_test_allocator_stats(uint64_t *retained, uint64_t *live);
void memory_sample(uint64_t phase);

void kon_voxel_memory_sample(uint64_t phase) {
    uint64_t retained, live;
    kon_test_allocator_stats(&retained, &live);
    printf("ALLOC {\"phase\":%" PRIu64 ",\"retained_small_chunk_bytes\":%" PRIu64
           ",\"live_small_block_bytes\":%" PRIu64 "}\n", phase, retained, live);
    memory_sample(phase);
}
