// pocketfft behind functions that kon anything can call: the scalar path on one thread. Both sides make the numbers from a seed, and give the first
// results and a sum over the bits of all of them.
//
// The sines and cosines come from the C library, which is no part of pocketfft and differs from machine to machine. Here they are fdlibm's, as
// in std/fft, so that every bit after them can be compared; benchmarks/v3/absorb/pocketfft.kon counts how far the two are apart.
#define POCKETFFT_NO_MULTITHREADING
#define POCKETFFT_NO_VECTORS
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>
namespace std {
static double kon_sin(double x) {
    double z = x * x, w = z * z;
    double r = 8.33333333332248946124e-03 + z * (-1.98412698298579493134e-04 + z * 2.75573137070700676789e-06) + z * w * (-2.50507602534068634195e-08 + z * 1.58969099521155010221e-10);
    return x + z * x * (-1.66666666666666324348e-01 + z * r);
}
static double kon_cos(double x) {
    double z = x * x, w = z * z;
    double r = z * (4.16666666666666019037e-02 + z * (-1.38888888888741095749e-03 + z * 2.48015872894767294178e-05)) +
        w * w * (-2.75573143513906633035e-07 + z * (2.08757232129817482790e-09 + z * -1.13596475577881948265e-11));
    double half = 0.5 * z, one = 1.0 - half;
    return one + (((1.0 - one) - half) + z * r);
}
}
#define sin kon_sin
#define cos kon_cos
#include "pocketfft_hdronly.h"
#undef sin
#undef cos

using namespace pocketfft;

static uint64_t next(uint64_t &state) {
    state ^= state << 13;
    state ^= state >> 7;
    state ^= state << 17;
    return state * 2685821657736338717ull;
}
// One number of the kind the seed asks for.
static double number(uint64_t &state, unsigned kind, uint64_t place) {
    const uint64_t bits = next(state);
    const double part = (double)(int64_t)(bits >> 11) / 4503599627370496.0 - 1.0;
    switch (kind) {
    case 0: return (double)(int64_t)(bits % 9) - 4.0;
    case 1: return place == 1 ? 1.0 : 0.0;
    case 2: return bits & 1 ? 0.0 : -0.0;
    case 3: return part * (double)(int64_t)(1ull << (bits & 31)) / 65536.0;
    default: return part;
    }
}
struct Sum {
    uint8_t *out;
    uint64_t at = 8, sum = 14695981039346656037ull;
    void put(uint64_t bits) {
        sum = (sum ^ bits) * 1099511628211ull;
        sum ^= sum >> 29;
        if (at < 72) { memcpy(out + at, &bits, 8); at += 8; }
    }
    void put(double x) { uint64_t bits; memcpy(&bits, &x, 8); put(bits); }
    void put(float x) { uint32_t bits; memcpy(&bits, &x, 4); put((uint64_t)bits); }
    int64_t end() { memcpy(out, &sum, 8); return (int64_t)at; }
};
static const uint32_t lengths[] = {1024, 2048, 4096, 8192, 1009, 2003, 4001, 5040, 2310, 14641, 2401, 6561, 3125, 10007, 8190, 1994, 5051, 3721, 2197, 9973};

template<typename T> static int64_t complex_(uint32_t n, uint64_t seed, uint32_t way, uint8_t *out) {
    uint64_t state = seed | 1;
    const unsigned kind = way >> 3;
    std::vector<std::complex<T>> data(n);
    for (uint32_t i = 0; i < n; i++) { const T re = (T)number(state, kind, i), im = (T)number(state, kind, i + 1); data[i] = {re, im}; }
    const T factor = way & 2 ? T(1) / (T)(double)n : way & 4 ? (T)0.7 : T(1);
    c2c<T>({n}, {sizeof(data[0])}, {sizeof(data[0])}, {0}, way & 1, data.data(), data.data(), factor);
    Sum sum{out};
    for (auto &x : data) { sum.put(x.real()); sum.put(x.imag()); }
    return sum.end();
}
template<typename T> static int64_t real_(uint32_t n, uint64_t seed, uint32_t way, uint8_t *out) {
    uint64_t state = seed | 1;
    const unsigned kind = way >> 3;
    std::vector<T> data(n);
    std::vector<std::complex<T>> waves(n / 2 + 1);
    const T factor = way & 2 ? T(1) / (T)(double)n : way & 4 ? (T)0.7 : T(1);
    Sum sum{out};
    if (way & 1) {
        for (uint32_t i = 0; i < n; i++) data[i] = (T)number(state, kind, i);
        r2c<T>({n}, {sizeof(T)}, {sizeof(waves[0])}, 0, true, data.data(), waves.data(), factor);
        for (auto &x : waves) { sum.put(x.real()); sum.put(x.imag()); }
    } else {
        for (uint32_t i = 0; i < n / 2 + 1; i++) { const T re = (T)number(state, kind, i), im = (T)number(state, kind, i + 1); waves[i] = {re, im}; }
        c2r<T>({n}, {sizeof(waves[0])}, {sizeof(T)}, 0, false, waves.data(), data.data(), factor);
        for (auto x : data) sum.put(x);
    }
    return sum.end();
}

extern "C" {
int64_t shim_complex64(uint32_t n, uint64_t seed, uint32_t way, uint8_t *out, uint64_t) { return complex_<double>(n, seed, way, out); }
int64_t shim_complex32(uint32_t n, uint64_t seed, uint32_t way, uint8_t *out, uint64_t) { return complex_<float>(n, seed, way, out); }
int64_t shim_real64(uint32_t n, uint64_t seed, uint32_t way, uint8_t *out, uint64_t) { return real_<double>(n, seed, way, out); }
int64_t shim_real32(uint32_t n, uint64_t seed, uint32_t way, uint8_t *out, uint64_t) { return real_<float>(n, seed, way, out); }
// Longer ones: powers, primes and what lies between.
int64_t shim_large(uint32_t which, uint32_t kind, uint64_t seed, uint32_t way, uint8_t *out, uint64_t) {
    const uint32_t n = lengths[which];
    switch (kind) {
    case 0: return complex_<double>(n, seed, way, out);
    case 1: return complex_<float>(n, seed, way, out);
    case 2: return real_<double>(n, seed, way, out);
    default: return real_<float>(n, seed, way, out);
    }
}
int64_t shim_table(uint32_t width, uint32_t height, uint64_t seed, uint32_t way, uint8_t *out, uint64_t) {
    uint64_t state = seed | 1;
    std::vector<std::complex<double>> data(width * height);
    for (uint32_t i = 0; i < width * height; i++) { const double re = number(state, way >> 3, i), im = number(state, way >> 3, i + 1); data[i] = {re, im}; }
    const double factor = way & 2 ? 0.7 : 1.0;
    const stride_t strides{(ptrdiff_t)(width * sizeof(data[0])), sizeof(data[0])};
    c2c<double>({height, width}, strides, strides, {0, 1}, way & 1, data.data(), data.data(), factor);
    Sum sum{out};
    for (auto &x : data) { sum.put(x.real()); sum.put(x.imag()); }
    return sum.end();
}
int64_t shim_circle(uint32_t n, uint8_t *out, uint64_t) {
    const detail::sincos_2pibyn<double> all(n);
    Sum sum{out};
    for (uint32_t i = 0; i < n; i++) { const auto x = all[i]; sum.put(x.r); sum.put(x.i); }
    return sum.end();
}
uint32_t shim_good_size(uint32_t n) { return (uint32_t)detail::util::good_size_cmplx((uint64_t)n); }
}
