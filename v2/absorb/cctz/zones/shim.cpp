// cctz's time zones behind a function that kon anything can call: a zone file and many questions about it, all answers in one sum.
#include "cctz/civil_time.h"
#include "cctz/time_zone.h"
#include "cctz/zone_info_source.h"
#include "time_zone_info.h"
#include <algorithm>
#include <cstdint>
#include <cstring>
#include <memory>
#include <string>

using namespace cctz;

static const uint8_t *file;
static size_t left;

struct Source : ZoneInfoSource {
    std::size_t Read(void *to, std::size_t size) override {
        size = std::min(size, left);
        std::memcpy(to, file, size);
        file += size;
        left -= size;
        return size;
    }
    int Skip(std::size_t size) override {
        size = std::min(size, left);
        file += size;
        left -= size;
        return 0;
    }
};

static std::unique_ptr<ZoneInfoSource> give(const std::string &, const std::function<std::unique_ptr<ZoneInfoSource>(const std::string &)> &) {
    return std::unique_ptr<ZoneInfoSource>(new Source);
}

static int64_t number(const uint8_t *at, int size) {
    uint64_t value = at[0] > 127 ? ~0ull : 0;
    for (int i = 0; i < size; i++) value = value << 8 | at[i];
    return (int64_t)value;
}

static int64_t parts(const uint8_t *at, int size) {
    return number(at + 32, 4) * (size + 1) + number(at + 36, 4) * 6 + number(at + 40, 4) + number(at + 28, 4) * (size + 4) + number(at + 24, 4) + number(at + 20, 4);
}

// cctz makes room for as much as the file says it has before it looks for it. A file with less is refused here, as cctz would after that.
static bool whole(const uint8_t *at, int64_t length) {
    for (int size = 4; ; size = 8) {
        if (length < 44) return false;
        for (int i = 20; i < 44; i += 4) if (number(at + i, 4) < 0) return false;
        int64_t need = 44 + parts(at, size);
        if (length < need) return false;
        if (size == 8 || !at[4]) return true;
        at += need;
        length -= need;
    }
}

// The questions. port.kon has the same.
struct Asker {
    const TimeZoneInfo &zone;
    uint64_t sum = 0;

    void add(int64_t value) {
        sum = (sum ^ (uint64_t)value) * 1099511628211u;
        sum ^= sum >> 29;
    }
    int32_t at(int64_t t) {
        auto found = zone.BreakTime(time_point<seconds>(seconds(t)));
        add(found.cs - civil_second());
        add(found.offset);
        add(found.is_dst);
        for (const char *c = found.abbr; *c; c++) add(*c);
        return found.offset;
    }
    void moments(int64_t shown) {
        auto found = zone.MakeTime(civil_second() + shown);
        add(found.kind == time_zone::civil_lookup::UNIQUE ? 0 : found.kind == time_zone::civil_lookup::SKIPPED ? 1 : 2);
        add(found.pre.time_since_epoch().count());
        add(found.trans.time_since_epoch().count());
        add(found.post.time_since_epoch().count());
        // What cctz's convert gives.
        add((found.kind == time_zone::civil_lookup::SKIPPED ? found.trans : found.pre).time_since_epoch().count());
    }
    void around(int64_t change) {
        int32_t before = at(change - 1), after = at(change);
        at(change + 12345);
        for (int64_t k = -26; k <= 26; k++) moments(change + k * 3600);
        for (int64_t k = -2; k <= 1; k++) {
            moments(change + before + k);
            moments(change + after + k);
        }
    }
    void year(int64_t year) {
        int64_t from = civil_second(year) - civil_second();
        int32_t last = at(from);
        for (int week = 1; week < 54; week++) {
            int64_t to = from + 604800;
            int32_t now = at(to);
            moments(to);
            if (now != last) {
                int64_t low = from, high = to;
                while (high - low > 1) {
                    int64_t middle = low + (high - low) / 2;
                    if (at(middle) == last) low = middle; else high = middle;
                }
                around(high);
            }
            from = to;
            last = now;
        }
    }
};

extern "C" int64_t shim_zone(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t) {
    if (length < 1 || (uint64_t)data[0] + 1 > length) return -1;
    const uint8_t *start = data + 1 + data[0];
    file = start;
    left = (size_t)(length - 1 - data[0]);
    if (!whole(file, (int64_t)left)) return -1;
    cctz_extension::zone_info_source_factory = give;
    auto zone = TimeZoneInfo::Make("a file");
    if (!zone) return -1;
    // The changes in the file, which cctz has found to be right.
    int size = 4;
    const uint8_t *at = start;
    if (at[4]) {
        at += 44 + parts(at, 4);
        size = 8;
    }
    int64_t count = number(at + 32, 4);
    // std/zone takes no times beyond 18 billion years.
    for (int64_t i = 0; i < count; i++) if (number(at + 44 + i * size, size) < -(1ll << 59) || number(at + 44 + i * size, size) > 1ll << 59) return -1;
    Asker asker{*zone};
    for (int64_t i = 0; i < count; i++) asker.around(number(at + 44 + i * size, size));
    for (int64_t year : { -500, 1900, 2024, 2025, 2100, 2400, 30000 }) asker.year(year);
    std::memcpy(out, &asker.sum, 8);
    return 8;
}
