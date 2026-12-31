// cctz's parse and format, for UTC and fixed distances from it, behind functions that kon anything can call.
#include "cctz/civil_time.h"
#include "cctz/time_zone.h"
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <sstream>
#include <string>

using namespace cctz;

// A moment made from bytes, most of it right and some of it not. port.kon has the same.
static std::string made(const uint8_t *data, uint64_t length) {
    static const char *const joints[4] = { "T", "t", " ", "T" };
    static const char odd[] = "0123456789+-:.TZz ,/";
    auto at = [&](uint64_t i) -> uint32_t { return i < length ? data[i] : 0; };
    auto two = [](uint32_t value) { return std::string{(char)('0' + value / 10 % 10), (char)('0' + value % 10)}; };
    // One in eight is out of range, by a little.
    auto part = [&](uint64_t i, uint32_t first, uint32_t last) { return two(first + at(i) % (last - first + 1 + (at(i) > 223 ? 3 : 0))); };
    std::string text = two(at(0)) + two(at(1)) + "-" + part(2, 1, 12) + "-" + part(3, 1, 31) + joints[at(4) % 4] + part(5, 0, 23) + ":" +
        part(6, 0, 59) + ":" + (at(7) >> 3 == 28 ? "60" : part(7, 0, 59));
    if (at(8) % 3 != 0) {
        text += ".";
        for (uint32_t i = 0; i < at(9) % 13; i++) text += (char)('0' + at(10 + i % 6) % 10);
    }
    if (at(16) % 4 == 0) text += at(17) % 2 ? "Z" : "z";
    else text += (at(17) % 2 ? "+" : "-") + part(18, 0, 23) + ":" + part(19, 0, 59);
    // One in four has one letter changed.
    if (at(20) % 4 == 1) text[at(21) % text.size()] = odd[at(22) % 20];
    if (at(20) % 32 == 2) text.pop_back();
    if (at(20) % 32 == 3) text += "0";
    return text;
}

static bool digit(const std::string &text, size_t at) { return at < text.size() && text[at] >= '0' && text[at] <= '9'; }

// parse takes more forms than RFC 3339 has, such as one digit for a month and spaces before and after. It is asked only about
// text of that shape: 0000-00-00T00:00:00, then the parts of a second, then Z or +00:00.
static bool shaped(const std::string &text) {
    static const char form[] = "0000-00-00T00:00:00";
    for (size_t i = 0; i < 19; i++) {
        if (i >= text.size()) return false;
        if (form[i] == '0' ? !digit(text, i) : form[i] == 'T' ? !std::strchr("Tt ", text[i]) : text[i] != form[i]) return false;
    }
    size_t at = 19;
    if (at < text.size() && text[at] == '.') {
        if (!digit(text, ++at)) return false;
        while (digit(text, at)) at++;
    }
    if (at + 1 == text.size()) return text[at] == 'Z' || text[at] == 'z';
    return at + 6 == text.size() && (text[at] == '+' || text[at] == '-') && digit(text, at + 1) && digit(text, at + 2) &&
        text[at + 3] == ':' && digit(text, at + 4) && digit(text, at + 5);
}

static int64_t read(const std::string &text, uint8_t *out) {
    if (!shaped(text)) return -1;
    std::string plain = text;
    plain[10] = 'T';
    time_point<std::chrono::nanoseconds> unused;
    time_point<seconds> second;
    detail::femtoseconds rest;
    if (!detail::parse("%Y-%m-%dT%H:%M:%E*S%Ez", plain, utc_time_zone(), &second, &rest, nullptr)) return -1;
    int64_t numbers[2] = { second.time_since_epoch().count(), rest.count() / 1000000 };
    std::memcpy(out, numbers, 16);
    return 16;
}

extern "C" {

int64_t shim_read(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t) { return read(made(data, length), out); }

int64_t shim_read_any(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t) {
    // A String is UTF-8, so only its ASCII part is used.
    std::string text;
    for (uint64_t i = 0; i < length; i++) text += (char)(data[i] & 127);
    return read(text, out);
}

// The moment as text, then its ISO week. Only years of four digits, since cctz writes others without zeros.
int64_t shim_write(int64_t value, uint32_t part, int32_t minutes, uint8_t *out, uint64_t) {
    int64_t second = (int64_t)((uint64_t)value % 284012524800u) - 30610224000 + 86400;
    detail::femtoseconds rest((int64_t)(part < 1000000000 ? part : part % 10 * 100000000) * 1000000);
    time_point<seconds> at{seconds(second)};
    time_zone zone = fixed_time_zone(seconds(minutes * 60));
    std::string text = detail::format(minutes == 0 ? "%Y-%m-%dT%H:%M:%E*SZ" : "%Y-%m-%dT%H:%M:%E*S%Ez", at, rest, zone);
    text += detail::format(" %G %V ", at, rest, zone);
    std::ostringstream plain;
    plain << convert(at, zone);
    text += plain.str();
    std::memcpy(out, text.data(), text.size());
    return (int64_t)text.size();
}

}
