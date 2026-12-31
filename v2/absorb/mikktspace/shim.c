// MikkTSpace behind functions that kon anything can call. mikktspace.c is the only file of the project here.
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "mikktspace.h"

typedef struct {
    const float *corners;
    const uint8_t *sides;
    uint32_t *starts;
    uint32_t faces, count;
    uint8_t *out;
} Mesh;

// Where no corner of a mesh may be.
static const float lone[3][8] = { { 2e9f, 0, 0, 0, 0, 1, 0, 0 }, { 3e9f, 0, 0, 0, 0, 1, 1, 0 }, { 2e9f, 1e9f, 0, 0, 0, 1, 0, 1 } };
static const Mesh *mesh_of(const SMikkTSpaceContext *c) { return (const Mesh *)c->m_pUserData; }
static const float *corner_of(const SMikkTSpaceContext *c, int face, int at) {
    const Mesh *m = mesh_of(c);
    return (uint32_t)face == m->faces ? lone[at] : m->corners + 8 * (m->starts[face] + at);
}
#ifdef PLAIN
enum { more = 0 };
#else
enum { more = 1 };
#endif
static int faces(const SMikkTSpaceContext *c) { return (int)mesh_of(c)->faces + more; }
static int sides(const SMikkTSpaceContext *c, const int face) {
    const Mesh *m = mesh_of(c);
    return (uint32_t)face == m->faces ? 3 : m->sides[face];
}
static void position(const SMikkTSpaceContext *c, float out[], const int face, const int at) { memcpy(out, corner_of(c, face, at), 12); }
static void normal(const SMikkTSpaceContext *c, float out[], const int face, const int at) { memcpy(out, corner_of(c, face, at) + 3, 12); }
static void place(const SMikkTSpaceContext *c, float out[], const int face, const int at) { memcpy(out, corner_of(c, face, at) + 6, 8); }
static void found(const SMikkTSpaceContext *c, const float along[], const float up[], const float s, const float t, const tbool direct, const int face, const int at) {
    const Mesh *m = mesh_of(c);
    if ((uint32_t)face == m->faces) return;
    uint8_t *out = m->out + 33 * (m->starts[face] + at);
    memcpy(out, along, 12);
    memcpy(out + 12, up, 12);
    memcpy(out + 24, &s, 4);
    memcpy(out + 28, &t, 4);
    out[32] = direct != 0;
}

// The tangents of a mesh, 33 bytes for each corner. The original leaves the edges of its last corner in the order in which its quicksort
// happens to put them (BuildNeighborsFast sorts each run when the next begins, and none begins after the last), and so can miss a
// neighbour there. So a lone triangle is added at the end, whose edges need no order; PLAIN leaves it out.
static int64_t run(float *corners, uint32_t count, const uint8_t *of, uint32_t total, float angle, uint8_t *out, uint64_t room) {
    SMikkTSpaceInterface calls = { faces, sides, position, normal, place, 0, found };
    if (count > 1u << 30) return -1;
    // The original does not look at its numbers. With minus zero, which of two equal corners it takes decides the sign of a zero.
    for (uint32_t i = 0; i < count * 8; i++) {
        float most = i % 8 >= 3 && i % 8 < 6 ? 2.0f : 1e9f;
        if (!(corners[i] >= -most && corners[i] <= most)) return -1;
        corners[i] += 0.0f;
    }
    uint64_t size = 33ull * count;
    if (size > room) return (int64_t)size;
    uint32_t *starts = malloc((total + 1) * 4ull), start = 0;
    for (uint32_t i = 0; i < total; i++) {
        starts[i] = start;
        start += of[i];
        if (of[i] < 3 || of[i] > 4 || start > count) { free(starts); return -1; }
    }
    if (start != count) { free(starts); return -1; }
    Mesh mesh = { corners, of, starts, total, count, out };
    SMikkTSpaceContext context = { &calls, &mesh };
    genTangSpace(&context, angle);
    free(starts);
    return (int64_t)size;
}

// Faces between a few corners on a grid, so that many share an edge, are folded or have no size. Four bytes for each: its corners, where
// the last says whether it has four.
int64_t shim_grid(const uint8_t *bytes, uint64_t length, uint8_t side, uint8_t bumps, uint8_t angle, uint8_t *out, uint64_t room) {
    uint32_t total = (uint32_t)(length / 4), count = 0;
    float *corners = malloc(total * 128ull + 1);
    uint8_t *of = malloc(total + 1ull);
    for (uint32_t i = 0; i < total; i++) {
        const uint8_t *four = bytes + i * 4;
        of[i] = four[3] % 3 ? 4 : 3;
        for (int k = 0; k < of[i]; k++) {
            uint32_t id = four[k] % (side * side), x = id % side, y = id / side, mix = id * 97u + bumps * 31u;
            float slope = (float)(mix % 5) - 2.0f, lean = (float)(mix / 5 % 5) - 2.0f;
            float by = 1.0f / sqrtf(slope * slope + lean * lean + 16.0f);
            float one[8] = { (float)x, (float)y, bumps ? (float)(mix % 7) * 0.25f : 0.0f, slope * by, lean * by, 4.0f * by, 0, 0 };
            if (!bumps) { one[3] = 0; one[4] = 0; one[5] = 1; }
            one[6] = (float)(bumps % 3 == 2 && x * 2 > side ? side - x : x) / (float)side;
            one[7] = bumps % 5 == 4 ? 0.5f : (float)y / (float)side;
            memcpy(corners + 8 * count++, one, 32);
        }
    }
    int64_t size = run(corners, count, of, total, angle, out, room);
    free(corners);
    free(of);
    return size;
}

// A file: the angle, how many faces, how many sides each has, then eight numbers for each corner.
int64_t shim_file(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    float angle;
    uint32_t total;
    if (length < 8) return -1;
    memcpy(&angle, data, 4);
    memcpy(&total, data + 4, 4);
    if (!(angle >= 0 && angle <= 180) || total > length - 8 || (length - 8 - total) % 32) return -1;
    uint64_t rest = length - 8 - total;
    float *corners = malloc(rest + 1);
    memcpy(corners, data + length - rest, rest);
    int64_t size = run(corners, (uint32_t)(rest / 32), data + 8, total, angle, out, room);
    free(corners);
    return size;
}
