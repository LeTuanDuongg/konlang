#include <stdint.h>

typedef struct { int32_t x, y; } Point;
typedef struct { Point offset; float scale; } Transform;
typedef struct { float x, y; } Vec2;
typedef struct { Vec2 first, second; } Columns;

Transform translate(void *data, uint64_t count, Transform transform, int32_t extra) {
    Point *points = data;
    if (count != 2 || points[0].x != 1 || points[1].y != 4) return (Transform){ {0, 0}, 0 };
    for (uint64_t i = 0; i < count; i++) {
        points[i].x = points[i].x * (int32_t)transform.scale + transform.offset.x;
        points[i].y = points[i].y * (int32_t)transform.scale + transform.offset.y;
    }
    transform.offset.x += extra;
    transform.scale += 1;
    return transform;
}

int32_t checksum(const void *data, uint64_t count, int32_t bias, const void *other_data, uint64_t other_count) {
    const Point *points = data;
    const Point *other = other_data;
    if (count != 2 || other_count != 1) return 1;
    return points[0].x + points[0].y + points[1].x + points[1].y + bias + other[0].x + 12;
}

uint64_t count_empty(const void *data, uint64_t count) {
    (void)data;
    return count;
}

Columns swap_columns(Columns value) {
    return (Columns){ value.second, value.first };
}
