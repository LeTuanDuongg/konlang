// picohttpparser behind functions that kon anything can call, with what std/http asks for on top. std/http takes one
// whole message and refuses on purpose what two programs may read in two ways: requests hidden in requests begin there.
// picohttpparser leaves that to its caller. What it takes and std/http does not is written down here, rule by rule:
//   - a line that ends with LF alone, an empty line before the first, more than one space between the parts of the first;
//   - a header that goes on in the next line;
//   - versions other than 1.0 and 1.1, and a target with '#';
//   - bytes that are not UTF-8;
//   - a request of version 1.1 without exactly one Host, or with an empty or impossible one;
//   - two of Content-Length and Transfer-Encoding, a length that is not a number, and codings other than chunked;
//   - a body that is longer or shorter than the message says, and chunks with trailers;
//   - a space after the size of a chunk.
#include "picohttpparser.c"
#include <stdlib.h>

typedef struct { const char *at; size_t length; } Part;

static int utf8(Part p) {
    const unsigned char *s = (const unsigned char *)p.at, *end = s + p.length;
    while (s < end) {
        unsigned c = *s++;
        if (c < 0x80) continue;
        int more = c >= 0xf0 ? 3 : c >= 0xe0 ? 2 : 1;
        if (c < 0xc2 || c > 0xf4 || end - s < more) return 0;
        if ((c == 0xe0 && *s < 0xa0) || (c == 0xed && *s > 0x9f) || (c == 0xf0 && *s < 0x90) || (c == 0xf4 && *s > 0x8f)) return 0;
        for (; more; more--) if ((*s++ & 0xc0) != 0x80) return 0;
    }
    return 1;
}

static int same(Part p, const char *word) {
    if (p.length != strlen(word)) return 0;
    for (size_t i = 0; i < p.length; i++) if ((p.at[i] >= 'A' && p.at[i] <= 'Z' ? p.at[i] + 32 : p.at[i]) != word[i]) return 0;
    return 1;
}

static int target(Part p) {
    for (size_t i = 0; i < p.length; i++) if ((unsigned char)p.at[i] <= ' ' || p.at[i] == '\177' || p.at[i] == '#') return 0;
    return p.length > 0 && utf8(p);
}

// Lines end with CR LF, and one space stands between the first three parts.
static int plain(const char *s, size_t head) {
    if (*s == '\r' || *s == '\n') return 0;
    for (size_t i = 0; i < head; i++) if (s[i] == '\n' && s[i - 1] != '\r') return 0;
    return 1;
}

static void put(uint8_t *out, size_t *n, const void *from, size_t length) { memcpy(out + *n, from, length); *n += length; }

// A chunked body that ends where the message ends. The original decodes it in place.
static int64_t chunks(const uint8_t *data, uint64_t length, uint64_t most, uint8_t *out) {
    // A size is followed by CR or by ';'.
    size_t at = 0;
    for (;;) {
        uint64_t size = 0;
        size_t digits = 0;
        for (; at < length && decode_hex(data[at]) >= 0; at++, digits++) size = size * 16 + decode_hex(data[at]);
        if (digits == 0 || digits > 16 || at == length || (data[at] != '\r' && data[at] != ';')) return -1;
        while (at < length && data[at] != '\n') at++;
        if (size == 0 || at == length || size > length - at) break;
        at += 1 + size + 2;
        if (at >= length) break;
    }
    char *copy = malloc(length + 1);
    memcpy(copy, data, length);
    struct phr_chunked_decoder decoder = { 0 };
    size_t size = length;
    ssize_t rest = phr_decode_chunked(&decoder, copy, &size);
    int64_t result = -1;
    if (rest == 2 && data[length - 2] == '\r' && data[length - 1] == '\n' && size <= most) {
        memcpy(out, copy, size);
        result = size;
    }
    free(copy);
    return result;
}

int64_t shim_chunked(const uint8_t *data, uint64_t length, uint64_t most, uint8_t *out, uint64_t room) {
    if (length > room) return -1;
    return chunks(data, length, most, out);
}

// The headers and the body: "name:value" and LF for each, then LF and the body.
static int64_t rest(const uint8_t *data, uint64_t length, int head, int minor, struct phr_header *headers, size_t count, int response, uint8_t *out, size_t n) {
    int hosts = 0, chunked = 0;
    int64_t size = -1;
    for (size_t i = 0; i < count; i++) {
        Part name = { headers[i].name, headers[i].name_len }, value = { headers[i].value, headers[i].value_len };
        if (!name.at || !utf8(value)) return -1;
        if (same(name, "host")) {
            hosts++;
            if (!response && !target(value)) hosts = 2;
        } else if (same(name, "content-length")) {
            if (chunked || size >= 0 || value.length == 0) return -1;
            size = 0;
            for (size_t k = 0; k < value.length; k++) {
                int digit = value.at[k] - '0';
                if (digit < 0 || digit > 9 || size > (INT64_MAX - digit) / 10) return -1;
                size = size * 10 + digit;
            }
        } else if (same(name, "transfer-encoding")) {
            if (chunked || size >= 0 || !same(value, "chunked")) return -1;
            chunked = 1;
        }
        put(out, &n, name.at, name.length);
        put(out, &n, ":", 1);
        put(out, &n, value.at, value.length);
        put(out, &n, "\n", 1);
    }
    if (!response && minor == 1 && hosts != 1) return -1;
    put(out, &n, "\n", 1);
    const uint8_t *body = data + head;
    uint64_t there = length - head;
    if (chunked) {
        int64_t got = chunks(body, there, UINT64_MAX, out + n);
        return got < 0 ? -1 : (int64_t)n + got;
    }
    if (size >= 0 ? (uint64_t)size != there : !response && there != 0) return -1;
    put(out, &n, body, there);
    return n;
}

enum { Most = 4096 };

int64_t shim_request(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    static struct phr_header headers[Most];
    const char *s = (const char *)data;
    Part method, path;
    int minor;
    size_t count = Most, n = 0;
    // Each header gets at most one byte more than it had.
    if (length * 2 + 16 > room) return -1;
    int head = phr_parse_request(s, length, &method.at, &method.length, &path.at, &path.length, &minor, headers, &count, 0);
    if (head < 0 || minor > 1 || !plain(s, head) || !target(path)) return -1;
    if (path.at != method.at + method.length + 1 || path.at[path.length + 1] != 'H') return -1;
    put(out, &n, method.at, method.length);
    put(out, &n, " ", 1);
    put(out, &n, path.at, path.length);
    put(out, &n, "\n", 1);
    return rest(data, length, head, minor, headers, count, 0, out, n);
}

int64_t shim_response(const uint8_t *data, uint64_t length, uint8_t *out, uint64_t room) {
    static struct phr_header headers[Most];
    const char *s = (const char *)data;
    Part said;
    int minor, status;
    size_t count = Most, n = 0;
    if (length * 2 + 16 > room) return -1;
    int head = phr_parse_response(s, length, &minor, &status, &said.at, &said.length, headers, &count, 0);
    // "HTTP/1.1 200 " and the reason, which may be missing and may begin with a space.
    if (head < 0 || minor > 1 || !plain(s, head) || s[9] == ' ' || s[12] != ' ') return -1;
    said.length += said.at - (s + 13);
    said.at = s + 13;
    if (!utf8(said)) return -1;
    put(out, &n, s + 9, 3);
    put(out, &n, " ", 1);
    put(out, &n, said.at, said.length);
    put(out, &n, "\n", 1);
    return rest(data, length, head, minor, headers, count, 1, out, n);
}
