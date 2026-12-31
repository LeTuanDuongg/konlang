// earcut.hpp behind functions that kon anything can call. It is the only file of the project here.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>
// Holes that begin at one corner in one direction are equal to the original's std::sort, which may leave them in any
// order. A stable sort is one of those orders, and always the same one.
#define sort stable_sort
#include "earcut.hpp"
#undef sort

using Point = std::array<double, 2>;

// Outline and holes cut into triangles, then the same triangles refined: two lists of numbers, one after the other.
static int64_t cut(const std::vector<Point> &points, const std::vector<uint32_t> &holes, uint8_t *out, uint64_t room) {
    uint32_t before = 0;
    for (uint32_t hole : holes) {
        if (hole < before || hole > points.size()) return -1;
        before = hole;
    }
    // The original does not look at its numbers; with these its result is not defined.
    for (const Point &p : points) for (double v : p) if (!(std::abs(v) < 1e75)) return -1;
    std::vector<std::vector<Point>> rings;
    for (size_t i = 0; i <= holes.size(); i++) {
        rings.emplace_back(points.begin() + (i ? holes[i - 1] : 0), i < holes.size() ? points.begin() + holes[i] : points.end());
    }
    std::vector<uint32_t> corners = mapbox::earcut<uint32_t>(rings);
    std::vector<uint32_t> better = corners;
    mapbox::refine(better, points);
    uint64_t size = corners.size() * 4;
    if (size * 2 <= room && size) {
        std::memcpy(out, corners.data(), size);
        std::memcpy(out + size, better.data(), size);
    }
    return static_cast<int64_t>(size * 2);
}

// Corners on a small grid, one byte each for x and y, so that many are in a line, at one place or on another edge. Each
// byte of `holes` is the size of one, taken from the end.
extern "C" int64_t shim_grid(const uint8_t *bytes, uint64_t length, const uint8_t *sizes, uint64_t count, uint8_t side,
                             uint8_t *out, uint64_t room) {
    std::vector<Point> points;
    for (uint64_t i = 0; i + 1 < length; i += 2) points.push_back({ double(bytes[i] % side), double(bytes[i + 1] % side) });
    std::vector<uint32_t> holes;
    uint64_t end = points.size();
    for (uint64_t i = 0; i < count; i++) {
        end -= std::min<uint64_t>(sizes[i] % 9, end);
        holes.push_back(static_cast<uint32_t>(end));
    }
    std::reverse(holes.begin(), holes.end());
    return cut(points, holes, out, room);
}

// A file: how many holes, where each begins, then x and y of every corner.
extern "C" int64_t shim_file(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    uint32_t count;
    if (length < 4) return -1;
    std::memcpy(&count, data, 4);
    if (count > (length - 4) / 4) return -1;
    std::vector<uint32_t> holes(count);
    if (count) std::memcpy(holes.data(), data + 4, count * 4ull);
    uint64_t rest = length - 4 - count * 4ull;
    if (rest % 16) return -1;
    std::vector<Point> points(rest / 16);
    if (rest) std::memcpy(points.data(), data + (length - rest), rest);
    return cut(points, holes, out, room);
}
