/* The same program as voxel.kon, written as plain C with no bounds checks: the speed a safe language aims for. */
#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

enum { CHUNK_SIDE = 16, CHUNK_HEIGHT = 128, WORLD_SIDE = 24 };
static const uint64_t SEED = 2026;

static uint64_t mix(int64_t x, int64_t y, int64_t z) {
    uint64_t h = (uint64_t)x * 11400714819323198485ull;
    h ^= (uint64_t)y * 14029467366897019727ull;
    h ^= (uint64_t)z * 1609587929392839161ull;
    h ^= SEED;
    h ^= h >> 29;
    h *= 9650029242287828579ull;
    h ^= h >> 32;
    return h;
}

static int64_t corner(int64_t x, int64_t y, int64_t z) { return (int64_t)(mix(x, y, z) & 255); }
static int64_t blend(int64_t a, int64_t b, int64_t share) { return a + ((b - a) * share) / 256; }

static int64_t noise2(int64_t x, int64_t z, int64_t cell) {
    int64_t cx = x / cell, cz = z / cell;
    int64_t sx = ((x % cell) * 256) / cell, sz = ((z % cell) * 256) / cell;
    int64_t near_edge = blend(corner(cx, 0, cz), corner(cx + 1, 0, cz), sx);
    int64_t far_edge = blend(corner(cx, 0, cz + 1), corner(cx + 1, 0, cz + 1), sx);
    return blend(near_edge, far_edge, sz);
}

static int64_t noise3(int64_t x, int64_t y, int64_t z, int64_t cell) {
    int64_t cx = x / cell, cy = y / cell, cz = z / cell;
    int64_t sx = ((x % cell) * 256) / cell, sy = ((y % cell) * 256) / cell, sz = ((z % cell) * 256) / cell;
    int64_t low = blend(blend(corner(cx, cy, cz), corner(cx + 1, cy, cz), sx), blend(corner(cx, cy, cz + 1), corner(cx + 1, cy, cz + 1), sx), sz);
    int64_t high = blend(blend(corner(cx, cy + 1, cz), corner(cx + 1, cy + 1, cz), sx), blend(corner(cx, cy + 1, cz + 1), corner(cx + 1, cy + 1, cz + 1), sx), sz);
    return blend(low, high, sy);
}

static int64_t ground_height(int64_t x, int64_t z) {
    int64_t sum = noise2(x, z, 64) * 8 + noise2(x, z, 32) * 4 + noise2(x, z, 16) * 2 + noise2(x, z, 8);
    return 30 + sum / 45;
}

static size_t at(int64_t x, int64_t y, int64_t z) { return (size_t)(x + z * CHUNK_SIDE + y * CHUNK_SIDE * CHUNK_SIDE); }

static void fill(uint8_t *blocks, int64_t chunk_x, int64_t chunk_z) {
    for (int64_t z = 0; z < CHUNK_SIDE; z++) {
        for (int64_t x = 0; x < CHUNK_SIDE; x++) {
            int64_t world_x = chunk_x * CHUNK_SIDE + x, world_z = chunk_z * CHUNK_SIDE + z;
            int64_t top = ground_height(world_x, world_z);
            for (int64_t y = 0; y < CHUNK_HEIGHT; y++) {
                uint8_t block = 0;
                if (y < top) {
                    block = 1;
                    if (y == top - 1) block = 3;
                    else if (y > top - 4) block = 2;
                    if (noise3(world_x, y, world_z, 12) > 180) block = 0;
                }
                blocks[at(x, y, z)] = block;
            }
        }
    }
}

static int is_air(const uint8_t *blocks, int64_t x, int64_t y, int64_t z) {
    if (x < 0 || y < 0 || z < 0) return 1;
    if (x >= CHUNK_SIDE || y >= CHUNK_HEIGHT || z >= CHUNK_SIDE) return 1;
    return blocks[at(x, y, z)] == 0;
}

typedef struct { uint32_t *items; size_t count, capacity; } Faces;

static void add_face(Faces *faces, int64_t x, int64_t y, int64_t z, int64_t side, uint8_t block) {
    if (faces->count == faces->capacity) {
        faces->capacity = faces->capacity ? faces->capacity * 2 : 16;
        faces->items = realloc(faces->items, faces->capacity * sizeof(uint32_t));
        if (!faces->items) exit(70);
    }
    faces->items[faces->count++] = (uint32_t)(x | (y << 4) | (z << 11) | (side << 15) | ((int64_t)block << 18));
}

static void mesh(const uint8_t *blocks, Faces *faces) {
    for (int64_t y = 0; y < CHUNK_HEIGHT; y++) {
        for (int64_t z = 0; z < CHUNK_SIDE; z++) {
            for (int64_t x = 0; x < CHUNK_SIDE; x++) {
                uint8_t block = blocks[at(x, y, z)];
                if (block == 0) continue;
                if (is_air(blocks, x - 1, y, z)) add_face(faces, x, y, z, 0, block);
                if (is_air(blocks, x + 1, y, z)) add_face(faces, x, y, z, 1, block);
                if (is_air(blocks, x, y - 1, z)) add_face(faces, x, y, z, 2, block);
                if (is_air(blocks, x, y + 1, z)) add_face(faces, x, y, z, 3, block);
                if (is_air(blocks, x, y, z - 1)) add_face(faces, x, y, z, 4, block);
                if (is_air(blocks, x, y, z + 1)) add_face(faces, x, y, z, 5, block);
            }
        }
    }
}

int main(void) {
    uint64_t checksum = 14695981039346656037ull, total = 0;
    for (int64_t chunk_z = 0; chunk_z < WORLD_SIDE; chunk_z++) {
        for (int64_t chunk_x = 0; chunk_x < WORLD_SIDE; chunk_x++) {
            uint8_t *blocks = calloc(CHUNK_SIDE * CHUNK_SIDE * CHUNK_HEIGHT, 1);
            if (!blocks) return 70;
            Faces faces = { NULL, 0, 0 };
            fill(blocks, chunk_x, chunk_z);
            mesh(blocks, &faces);
            for (size_t i = 0; i < faces.count; i++) checksum = (checksum ^ faces.items[i]) * 1099511628211ull;
            total += faces.count;
            free(faces.items);
            free(blocks);
        }
    }
    printf("%" PRIu64 "\n%" PRIu64 "\n", checksum, total);
    return 0;
}
