// cctz's civil times behind functions that kon anything can call. Each number that comes out takes eight bytes.
#include "cctz/civil_time.h"
#include <cstdint>
#include <cstring>

using namespace cctz;

// Numbers of any size, brought to one of four sizes by `scale`, so that both our own years and distant ones come up. port.kon has
// the same.
static const int64_t limits[4] = { 100, 3000, 1000000, 1000000000000 };

static int64_t sized(int64_t value, uint8_t scale) { return value % limits[scale % 4]; }

static civil_day day(uint8_t scale, int64_t y, int64_t m, int64_t d) {
    return civil_day(sized(y, scale) + 1970, sized(m, scale), sized(d, scale));
}

struct Out {
    uint8_t *to;
    int64_t size = 0;
    void add(int64_t value) {
        std::memcpy(to + size, &value, 8);
        size += 8;
    }
    void add(civil_day d) {
        add(d.year());
        add(d.month());
        add(d.day());
    }
    void add(civil_second s) {
        add(civil_day(s));
        add(s.hour());
        add(s.minute());
        add(s.second());
    }
};

extern "C" {

int64_t shim_carry(uint8_t scale, int64_t y, int64_t m, int64_t d, int64_t hh, int64_t mm, int64_t ss, uint8_t *to, uint64_t) {
    Out out{to};
    civil_second at(sized(y, scale) + 1970, sized(m, scale), sized(d, scale), sized(hh, scale), sized(mm, scale), sized(ss, scale));
    out.add(at);
    // Only what needs no carrying is a date.
    int64_t month = sized(m, scale), date = sized(d, scale);
    civil_day whole(sized(y, scale) + 1970, month, date);
    out.add(whole.month() == month && whole.day() == date);
    return out.size;
}

int64_t shim_facts(uint8_t scale, int64_t y, int64_t m, int64_t d, uint8_t *to, uint64_t) {
    Out out{to};
    civil_day at = day(scale, y, m, d);
    out.add(at - civil_day());
    out.add((int64_t)get_weekday(at));
    out.add(get_yearday(at));
    out.add(civil_day(civil_month(at) + 1) - civil_day(civil_month(at)));
    for (int i = 0; i < 7; i++) {
        out.add(next_weekday(at, (weekday)i));
        out.add(prev_weekday(at, (weekday)i));
    }
    return out.size;
}

int64_t shim_steps(uint8_t scale, int64_t y, int64_t m, int64_t d, int64_t count, uint8_t *to, uint64_t) {
    Out out{to};
    civil_day at = day(scale, y, m, d);
    int64_t n = sized(count, scale);
    out.add(at + n);
    // cctz would carry a day the month does not have; std/date takes the last one.
    civil_month there = civil_month(at) + n;
    civil_day last = civil_day(there + 1) - 1;
    out.add(at.day() > last.day() ? last : civil_day(there.year(), there.month(), at.day()));
    there = civil_month(at.year() + n, at.month());
    last = civil_day(there + 1) - 1;
    out.add(at.day() > last.day() ? last : civil_day(there.year(), there.month(), at.day()));
    return out.size;
}

int64_t shim_between(uint8_t scale, int64_t y, int64_t m, int64_t d, int64_t y2, int64_t m2, int64_t d2, uint8_t *to, uint64_t) {
    Out out{to};
    civil_day a = day(scale, y, m, d), b = day(scale, y2, m2, d2);
    out.add(b - a);
    out.add(civil_month(b) - civil_month(a));
    out.add(a < b ? -1 : a == b ? 0 : 1);
    return out.size;
}

// Of any 64-bit number but the last few of each end, which std/date cannot count back from.
int64_t shim_seconds(uint8_t scale, int64_t value, int64_t more, uint8_t *to, uint64_t) {
    Out out{to};
    int64_t n = scale % 4 == 3 ? value / 4 : sized(value, scale) * 1000;
    civil_second at = civil_second() + n;
    out.add(at);
    out.add(at - civil_second());
    out.add(at + (scale % 4 == 3 ? more / 4 : sized(more, scale)));
    return out.size;
}

}
