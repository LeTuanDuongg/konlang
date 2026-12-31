// meshoptimizer behind functions that kon anything can call. Only the files named in library.json are of the project.
#include <math.h>
#include <stdint.h>
#include <string.h>
#include <vector>
#include "meshoptimizer.h"

typedef std::vector<uint32_t> Numbers;
typedef std::vector<float> Floats;

struct Out {
    uint8_t *bytes;
    uint64_t room, size;
    void put(const void *from, uint64_t length) {
        if (size + length <= room && length) memcpy(bytes + size, from, length);
        size += length;
    }
    void one(uint32_t x) { put(&x, 4); }
    void one(float x) { put(&x, 4); }
    void all(const Numbers &x) { one((uint32_t)x.size()); put(x.data(), x.size() * 4); }
    void all(const Floats &x) { put(x.data(), x.size() * 4); }
};

struct Job {
    uint32_t what, options, goal;
    float error;
    uint32_t count, width;
    Floats positions, weights, values;
    std::vector<uint8_t> marks;
    Numbers indices;
};

static bool within(const Floats &x, float least, float most) {
    for (size_t i = 0; i < x.size(); i++) if (!(x[i] >= least && x[i] <= most)) return false;
    return true;
}

static int64_t run(Job &j, uint8_t *bytes, uint64_t room) {
    const float largest = 3.4028234663852886e38f;
    Out out = { bytes, room, 0 };
    // The original does not look at what it is given.
    if (!within(j.positions, -1e18f, 1e18f) || !within(j.values, -largest, largest) || !within(j.weights, 0, largest)) return -1;
    if (!(j.error >= 0 && j.error <= largest) || j.indices.size() % 3) return -1;
    for (size_t i = 0; i < j.indices.size(); i++) if (j.indices[i] >= j.count) return -1;
    size_t many = j.indices.size();
    if (j.positions.empty()) j.positions.reserve(3);
    // Never null, so that no mesh is taken for one without indices.
    Numbers to(many + 1);
    const uint32_t *in = j.indices.empty() ? to.data() : j.indices.data();
    const float *at = j.positions.data();
    const uint8_t *marks = j.marks.empty() ? 0 : j.marks.data();
    float error = 0;
    switch (j.what) {
    case 0: {
        if (j.error > 1e6f) return -1;
        size_t wide = 3 + j.width;
        Floats all;
        for (uint32_t i = 0; i < j.count; i++) {
            all.insert(all.end(), at + i * 3, at + i * 3 + 3);
            all.insert(all.end(), j.values.begin() + i * j.width, j.values.begin() + (i + 1) * j.width);
        }
        all.reserve(1);
        Numbers map(j.count, ~0u);
        map.reserve(1);
        uint32_t left = many ? (uint32_t)meshopt_generateVertexRemap(map.data(), in, many, all.data(), j.count, wide * 4) : 0;
        out.all(map);
        out.one(left);
        Floats moved(left * wide);
        moved.reserve(1);
        meshopt_remapVertexBuffer(moved.data(), all.data(), j.count, wide * 4, map.data());
        out.all(moved);
        to.resize(many);
        to.reserve(1);
        meshopt_remapIndexBuffer(to.data(), in, many, map.data());
        out.all(to);
        for (size_t part = 1; part <= wide; part += 2) {
            meshopt_generateShadowIndexBuffer(to.data(), in, many, all.data(), j.count, part * 4, wide * 4);
            out.all(to);
        }
        meshopt_optimizeVertexCacheStrip(to.data(), in, many, j.count);
        out.all(to);
        meshopt_optimizeVertexCacheFifo(to.data(), in, many, j.count, 3 + (j.options & 31));
        out.all(to);
        meshopt_optimizeVertexCache(to.data(), in, many, j.count);
        out.all(to);
        Numbers deep(many);
        deep.reserve(1);
        meshopt_optimizeOverdraw(deep.data(), to.data(), many, at, j.count, 12, j.error);
        out.all(deep);
        left = (uint32_t)meshopt_optimizeVertexFetchRemap(map.data(), deep.data(), many, j.count);
        out.all(map);
        out.one(left);
        if (j.count) meshopt_spatialSortRemap(map.data(), at, j.count, 12);
        out.all(map);
        if (many) meshopt_spatialSortTriangles(to.data(), in, many, at, j.count, 12);
        out.all(to);
        const unsigned batches[] = { 0, 3, 16, 64 }, most[] = { 0, 1, 5, 32 };
        meshopt_VertexCacheStatistics use = meshopt_analyzeVertexCache(in, many, j.count, 3 + (j.options & 31), batches[j.options >> 5 & 3], most[j.options >> 7 & 3]);
        out.one(use.vertices_transformed);
        out.one(use.warps_executed);
        out.one(use.acmr);
        out.one(use.atvr);
        out.one(meshopt_analyzeVertexFetch(in, many, j.count, 1 + (j.options & 255)).overfetch);
        break;
    }
    case 1: case 2: case 3: {
        size_t goal = j.goal < many ? j.goal : many;
        size_t left;
        if (j.what == 1) left = meshopt_simplify(to.data(), in, many, at, j.count, 12, goal, j.error, j.options & 511, &error);
        else if (j.what == 2) left = meshopt_simplifyWithAttributes(to.data(), in, many, at, j.count, 12, j.values.data(), j.width * 4, j.weights.data(), j.width, marks, goal, j.error, j.options & 511, &error);
        else {
            to = j.indices;
            to.reserve(1);
            left = meshopt_simplifyWithUpdate(to.data(), many, j.positions.data(), j.count, 12, j.values.data(), j.width * 4, j.weights.data(), j.width, marks, goal, j.error, j.options & 511, &error);
        }
        to.resize(left);
        out.all(to);
        out.one(error);
        if (j.what == 3) { out.all(j.positions); out.all(j.values); }
        break;
    }
    case 4: {
        size_t goal = j.goal < many ? j.goal : many;
        to.resize(meshopt_simplifySloppy(to.data(), in, many, at, j.count, 12, marks, goal, j.error, &error));
        out.all(to);
        out.one(error);
        break;
    }
    case 5:
        to.resize(meshopt_simplifyPrune(to.data(), in, many, at, j.count, 12, j.error));
        out.all(to);
        break;
    case 6: {
        size_t goal = j.goal < j.count ? j.goal : j.count;
        bool colored = j.width == 3;
        to.assign(j.count + 1, 0);
        to.resize(meshopt_simplifyPoints(to.data(), at, j.count, 12, colored ? j.values.data() : 0, colored ? 12 : 0, j.error, goal));
        out.all(to);
        out.one(meshopt_simplifyScale(at, j.count, 12));
        break;
    }
    default: return -1;
    }
    return (int64_t)out.size;
}

template <class T> static bool take(std::vector<T> &out, uint64_t count, const uint8_t *&data, uint64_t &length) {
    if (count * sizeof(T) > length) return false;
    out.resize(count);
    if (count) memcpy(out.data(), data, count * sizeof(T));
    data += count * sizeof(T);
    length -= count * sizeof(T);
    return true;
}

// A file: what to do, the settings, the goal, the error, how many vertices, how many numbers each has besides its place, whether they have
// marks, and then the places, the weights, the numbers, the marks and the indices.
extern "C" int64_t shim_file(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    Job j;
    uint32_t head[7];
    if (length < 28) return -1;
    memcpy(head, data, 28);
    data += 28;
    length -= 28;
    j.what = head[0];
    j.options = head[1];
    j.goal = head[2];
    memcpy(&j.error, head + 3, 4);
    j.count = head[4];
    j.width = head[5];
    if (j.count > 1u << 24 || j.width > 32 || head[6] > 1) return -1;
    if (!take(j.positions, j.count * 3ull, data, length) || !take(j.weights, j.width, data, length)) return -1;
    if (!take(j.values, (uint64_t)j.count * j.width, data, length) || !take(j.marks, head[6] ? j.count : 0, data, length)) return -1;
    if (length % 4 || !take(j.indices, length / 4, data, length)) return -1;
    return run(j, out, room);
}

// Triangles between a few places on a grid, each of which has two vertices with other numbers, so that there are borders, seams, corners
// and triangles without size of every kind.
extern "C" int64_t shim_grid(const uint8_t *bytes, uint64_t length, uint8_t what, uint8_t side, uint8_t bumps, uint32_t options, uint8_t goal, uint8_t error, uint8_t *out, uint64_t room) {
    const float errors[] = { 0, 1e-3f, 1e-2f, 0.05f, 0.2f, 1, 3, 1e9f };
    uint32_t places = side * side;
    Job j;
    j.what = what;
    j.options = options;
    j.error = errors[error];
    j.count = places * 2;
    j.width = bumps % 4;
    for (uint32_t k = 0; k < j.width; k++) j.weights.push_back(k == 1 && bumps >= 24 ? 0.0f : 0.5f * (float)(k + 1));
    for (uint32_t i = 0; i < j.count; i++) {
        uint32_t id = i % places, mix = id * 97u + bumps * 31u;
        j.positions.push_back((float)(id % side));
        j.positions.push_back((float)(id / side));
        j.positions.push_back(bumps / 4 % 2 ? (float)(mix % 7) * 0.25f : 0.0f);
        for (uint32_t k = 0; k < j.width; k++) j.values.push_back((float)((mix + (i / places) * (k + 1)) % 5) * 0.25f);
        if (bumps >= 16) j.marks.push_back(mix % 11 < 8 ? 0 : (uint8_t)(mix % 8));
    }
    for (uint64_t i = 0; i < length / 3 * 3; i++) j.indices.push_back(bytes[i] % j.count);
    j.goal = (uint32_t)(j.indices.size() * goal / 100);
    return run(j, out, room);
}
