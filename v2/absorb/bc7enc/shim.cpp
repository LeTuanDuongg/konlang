// bc7enc and its companions behind functions that kon anything can call. Blocks are made from a seed here and in port.kon alike.
// rdo_bc_encoder.cpp is taken in whole, for a function of it that no header names. The four small things it asks of utils.cpp are written here, so that
// utils.cpp and the LodePNG it needs stay out.
#include "rdo_bc_encoder.cpp"
#define STB_DXT_IMPLEMENTATION
#include "stb_dxt.h"
#include <cstdint>
#include <cstring>

namespace utils {
bool save_png(const char *, const image_u8 &, bool) { return false; }
float compute_block_max_std_dev(const color_quad_u8 *pixels, uint32_t width, uint32_t height, uint32_t channels) {
    float most = 0;
    for (uint32_t c = 0; c < channels; c++) {
        tracked_stat all;
        for (uint32_t i = 0; i < width * height; i++) all.update(pixels[i].m_c[c]);
        most = std::max(most, all.get_std_dev());
    }
    return most;
}
uint32_t image_u8::flood_fill(int x, int y, const color_quad_u8 &c, const color_quad_u8 &b, std::vector<pixel_coord> *all) {
    std::vector<pixel_coord> left(1, pixel_coord(x, y));
    uint32_t count = 0;
    while (left.size()) {
        const pixel_coord at = left.back();
        left.pop_back();
        const int ax = at.m_x, ay = at.m_y;
        if (ax < 0 || ay < 0 || ax >= (int)width() || ay >= (int)height() || !((*this)(ax, ay) == b)) continue;
        (*this)(ax, ay) = c;
        all->push_back(at);
        count++;
        left.push_back(pixel_coord(ax - 1, ay)); left.push_back(pixel_coord(ax + 1, ay));
        left.push_back(pixel_coord(ax, ay - 1)); left.push_back(pixel_coord(ax, ay + 1));
    }
    return count;
}
}

// A second decoder that only checks the first; nothing here asks it.
namespace bc7decomp_ref { bool unpack_bc7(const void *, bc7decomp::color_rgba *) { return false; } }

typedef uint8_t u8;

struct Seed {
    uint64_t at;
    uint32_t next(uint32_t limit) { at = at * 6364136223846793005ull + 1442695040888963407ull; return (uint32_t)((at >> 33) % limit); }
};

static u8 held(int x) { return (u8)(x < 0 ? 0 : x > 255 ? 255 : x); }

// Sixteen colors: noise, steps between two colors, two or three colors with edges, one color, near one color, two near each other; and alpha of its own.
static void made(Seed &s, u8 *out) {
    const uint32_t look = s.next(8), alpha = s.next(6), spread = 1 + s.next(48);
    int a[4], b[4], c[4];
    for (int i = 0; i < 4; i++) { a[i] = s.next(256); b[i] = s.next(256); c[i] = s.next(256); }
    const uint32_t mask = s.next(65536);
    for (int i = 0; i < 16; i++) {
        const int step = look == 1 ? i % 4 * 5 + i / 4 : (int)s.next(16);
        for (int k = 0; k < 4; k++) {
            int value;
            if (look == 0) value = s.next(256);
            else if (look < 3) value = a[k] + (b[k] - a[k]) * step / 18 + (look == 2 ? (int)s.next(spread) : 0);
            else if (look == 3) value = mask >> i & 1 ? a[k] : b[k];
            else if (look == 4) value = (i % 4 > 1 ? a[k] : i > 7 ? b[k] : c[k]) + (int)s.next(spread);
            else if (look == 5) value = a[k];
            else if (look == 6) value = a[k] + (int)s.next(4);
            // Two colors apart in a direction that the search for one starts at a right angle to.
            else value = a[k] + (mask >> i & 1 ? (k == 0 ? 10 : k == 1 ? -9 : 0) : 0);
            if (k == 3 && alpha < 3) value = 255;
            if (k == 3 && alpha == 3) value = mask >> i & 1 ? 255 : 0;
            if (k == 3 && alpha == 4) value = a[3];
            out[i * 4 + k] = held(value);
        }
    }
}

static bc7enc_compress_block_params settings(uint32_t how) {
    static bool ready;
    if (!ready) bc7enc_compress_block_init();
    ready = true;
    bc7enc_compress_block_params p;
    bc7enc_compress_block_params_init(&p);
    p.m_uber_level = how % 5;
    const uint32_t splits[4] = { 64, 0, 16, 35 };
    p.m_max_partitions = splits[how / 5 % 4];
    if (!(how / 20 & 1)) bc7enc_compress_block_params_init_linear_weights(&p);
    if (how / 40 & 1) p.m_mode_mask = 1 << 6;
    if (how / 80 & 1) {
        // What rdo_bc_encoder.cpp sets to make the blocks more alike.
        p.m_mode17_partition_estimation_filterbank = false;
        p.m_pbit1_weight = 1.3f;
        p.m_mode6_error_weight = .4f;
        p.m_low_frequency_partition_weight = .9999f;
        p.m_quant_mode6_endpoints = true;
    }
    return p;
}

// A picture of slopes, noise, even areas and shapes.
static void draw(Seed &s, int width, int height, u8 *out) {
    const uint32_t alpha = s.next(3), strong = s.next(3), noise = 1 + strong * s.next(9);
    int from[4], across[4], down[4], shape[3][8];
    for (int k = 0; k < 4; k++) { from[k] = s.next(256); across[k] = (int)s.next(5) - 2; down[k] = (int)s.next(5) - 2; }
    for (int i = 0; i < 3; i++) for (int k = 0; k < 8; k++) shape[i][k] = s.next(k < 4 ? 160 : 256);
    for (int y = 0; y < height; y++) for (int x = 0; x < width; x++, out += 4) {
        int color[4];
        for (int k = 0; k < 4; k++) color[k] = from[k] + (across[k] * x + down[k] * y) / 4 + (int)s.next(noise);
        for (int i = 0; i < 3; i++) {
            const int dx = x - shape[i][0], dy = y - shape[i][1];
            if (dx * dx + dy * dy < shape[i][2] * shape[i][3] / 8) for (int k = 0; k < 4; k++) color[k] = i == 2 && k < 3 ? shape[i][4 + k] / 128 : shape[i][4 + k];
        }
        if (alpha) color[3] = 255;
        for (int k = 0; k < 4; k++) out[k] = held(color[k]);
    }
}

// The same rule for Bc1 and Bc3: no pixel may become a hole.
static bool colors_of(const void *block, ert::color_rgba *pixels, uint32_t, void *) {
    const bool three = rgbcx::unpack_bc1(block, pixels, true, rgbcx::bc1_approx_mode::cBC1Ideal);
    if (three) for (int i = 0; i < 16; i++) if (((const rgbcx::bc1_block *)block)->get_selector(i & 3, i >> 2) == 3) return false;
    return true;
}

static bool one_of(const void *block, ert::color_rgba *pixels, uint32_t, void *) {
    memset(pixels, 0, 64);
    rgbcx::unpack_bc4(block, (u8 *)pixels, 4);
    return true;
}

// As postprocess_rdo of rdo_bc_encoder.cpp sets it for a channel alone and for colors.
static void lessen(u8 *blocks, uint32_t count, uint32_t stride, const std::vector<ert::color_rgba> &pixels, float lambda, std::vector<float> *scales) {
    ert::reduce_entropy_params p;
    p.m_lambda = lambda;
    p.m_lookback_window_size = 128;
    p.m_try_two_matches = true;
    p.m_smooth_block_max_mse_scale = scales ? utils::lerp(15.0f, 50.0f, std::min(1.0f, lambda / 8.0f)) : utils::lerp(10.0f, 30.0f, std::min(1.0f, lambda / 4.0f));
    for (int i = scales ? 3 : 1; i < 4; i++) p.m_color_weights[i] = 0;
    if (scales) for (float &s : *scales) if (s > 0) s = std::max(p.m_smooth_block_max_mse_scale, s * std::min(lambda, 3.0f));
    uint32_t changed = 0;
    ert::reduce_entropy(blocks, count, stride, 8, 4, 4, scales ? 3 : 1, pixels.data(), p, changed,
        scales ? colors_of : one_of, nullptr, scales);
}

// A picture packed: kind 0 Bc1, 1 Bc3, 2 Bc4, 3 Bc5, 4 Bc7; `smaller` in quarters.
static int64_t pack_picture(const u8 *colors, int width, int height, u8 kind, u8 level, u8 smaller, bool seen, u8 *out) {
    image_u8 picture(width, height);
    memcpy(&picture(0, 0), colors, width * height * 4);
    const float lambda = smaller / 4.0f;
    if (kind == 4) {
        rdo_bc::rdo_bc_params p;
        p.m_status_output = false;
        p.m_dxgi_format = DXGI_FORMAT_BC7_UNORM;
        p.m_bc7_uber_level = level;
        p.m_perceptual = seen;
        p.m_rdo_lambda = lambda;
        p.m_bc7enc_reduce_entropy = lambda > 0;
        p.m_rdo_max_threads = 1;
        p.m_rdo_multithreading = false;
        rdo_bc::rdo_bc_encoder e;
        if (!e.init(picture, p) || !e.encode()) return -1;
        memcpy(out, e.get_blocks(), e.get_total_blocks_size_in_bytes());
        return e.get_total_blocks_size_in_bytes();
    }
    picture.crop_dup_borders((width + 3) & ~3, (height + 3) & ~3);
    const uint32_t wide = (width + 3) / 4, count = wide * ((height + 3) / 4), size = kind == 1 || kind == 3 ? 16 : 8;
    std::vector<ert::color_rgba> pixels(count * 16), first(count * 16), second(count * 16);
    for (uint32_t i = 0; i < count; i++) {
        color_quad_u8 block[16];
        picture.get_block(i % wide, i / wide, 4, 4, block);
        u8 one[16], two[32];
        for (int k = 0; k < 16; k++) {
            const u8 *c = block[k].m_c;
            memcpy(pixels[i * 16 + k].m_c, c, 4);
            memset(&first[i * 16 + k], 0, 4); memset(&second[i * 16 + k], 0, 4);
            first[i * 16 + k].m_c[0] = kind == 1 ? c[3] : c[0];
            second[i * 16 + k].m_c[0] = c[1];
            one[k] = c[0]; two[k * 2] = c[0]; two[k * 2 + 1] = c[1];
            // stb_dxt takes alpha for a part of the color when it asks whether a block has only one.
            if (kind == 0) block[k].m_c[3] = 255;
        }
        u8 *to = out + i * size;
        if (kind < 2) stb_compress_dxt_block(to, block[0].m_c, kind, level ? STB_DXT_HIGHQUAL : STB_DXT_NORMAL);
        if (kind == 2) stb_compress_bc4_block(to, one);
        if (kind == 3) stb_compress_bc5_block(to, two);
    }
    if (lambda > 0) {
        std::vector<float> scales = rdo_bc::compute_block_mse_scales(picture, wide, count / wide, count, false);
        if (kind) lessen(out, count, size, first, lambda, nullptr);
        if (kind < 2) lessen(out + size - 8, count, size, pixels, lambda, &scales);
        if (kind == 3) lessen(out + 8, count, size, second, lambda, nullptr);
    }
    return count * size;
}

extern "C" {

// `count` blocks one after another, each packed and unpacked again.
int64_t shim_pack(uint64_t seed, uint32_t how, u8 count, u8 *out, uint64_t room) {
    if (room < count * 80u) return -1;
    Seed s = { seed };
    const bc7enc_compress_block_params p = settings(how);
    for (int i = 0; i < count; i++, out += 80) {
        u8 pixels[64];
        made(s, pixels);
        bc7enc_compress_block(out, pixels, &p);
        bc7decomp::unpack_bc7(out, (bc7decomp::color_rgba *)(out + 16));
    }
    return count * 80;
}

int64_t shim_unpack(const u8 *data, uint64_t length, u8 *out, uint64_t room) {
    if (length < 16 || room < length / 16 * 64) return -1;
    for (uint64_t i = 0; i + 16 <= length; i += 16, out += 64) {
        memset(out, 0, 64);
        bc7decomp::unpack_bc7(data + i, (bc7decomp::color_rgba *)out);
    }
    return length / 16 * 64;
}

int64_t shim_picture(uint64_t seed, u8 width, u8 height, u8 kind, u8 level, u8 smaller, u8 *out, uint64_t room) {
    if (!width || !height || room < 65536) return -1;
    Seed s = { seed };
    std::vector<u8> colors(width * height * 4);
    draw(s, width, height, colors.data());
    return pack_picture(colors.data(), width, height, kind, level, smaller, level & 1, out);
}

// Any 8 or 16 bytes read as each kind.
int64_t shim_show(uint64_t seed, u8 kind, u8 *out, uint64_t room) {
    if (room < 64) return -1;
    Seed s = { seed };
    u8 block[16];
    for (int i = 0; i < 16; i++) { const bool some = s.next(4); block[i] = some ? s.next(256) : 0; }
    // rgbcx reads the colors of Bc3 as those of Bc1 and says it failed when that is not the same.
    if (kind == 1 && (block[8] | block[9] << 8) <= (block[10] | block[11] << 8)) { block[9] = 255; block[11] = 0; }
    for (int i = 0; i < 16; i++) { out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = 0; out[i * 4 + 3] = 255; }
    if (kind == 0) rgbcx::unpack_bc1(block, out);
    if (kind == 1) rgbcx::unpack_bc3(block, out);
    if (kind == 2) rgbcx::unpack_bc4(block, out);
    if (kind == 3) rgbcx::unpack_bc5(block, out);
    if (kind == 4) { memset(out, 0, 64); bc7decomp::unpack_bc7(block, (bc7decomp::color_rgba *)out); }
    return 64;
}

}
