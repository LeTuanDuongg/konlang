'use strict';
// node v2/absorb/test.js KON CLANG [--only qoi,... [--changes FROM-TO | --corpora DIR]]
// The absorbed libraries against the C they were written after: each pack records, takes in a corpus made here from a seed
// (whole files, and files cut short, padded or with false sizes) and passes its gate at O0, --release and --kon-opt.
// Then one thing at a time is changed in the Kon version, and each change must be found. --changes tries only some of them, by number.
// The C sources are not in the repository: this needs target/absorb/src (docs/v3/roadmap/ABSORPTION_WAVE.md 8.5).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const [kon, clang] = process.argv.slice(2, 4).map(file => path.resolve(file));
const only = process.argv[4] === '--only' ? process.argv[5].split(',') : null;
const some = process.argv[6] === '--changes' ? process.argv[7].split('-').map(Number) : null;
const fetched = require('./sources.js')();
assert(fetched, 'this needs the fetched sources in target/absorb/src');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/absorb-test-'));
const env = { ...process.env, KON_CC: clang, LOCALAPPDATA: path.join(work, 'local'), KON_ABSORB_SOURCES: fetched };
fs.mkdirSync(env.LOCALAPPDATA);

function random(seed) {
    let state = seed;
    return limit => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return Math.floor(state / 4294967296 * limit); };
}

// ---- The corpora ----
// Bytes to compress: one value, noise, few values, words, and a part that comes again.
const plains = next => [
    () => Buffer.alloc(next(3000), next(256)),
    () => Buffer.from(Array.from({ length: next(3000) }, () => next(256))),
    () => Buffer.from(Array.from({ length: next(6000) }, () => 97 + next(4) * next(5))),
    () => Buffer.from(Array.from({ length: next(400) }, () => ['the ', 'quick ', 'brown ', 'fox ', '\n', 'jumps '][next(6)]).join('')),
    () => { const part = Buffer.from(Array.from({ length: 1 + next(500) }, () => next(256))); return Buffer.concat(Array.from({ length: 1 + next(12) }, () => part)); },
];

// What std/compress and std/archive write for `count` such files, and lz4's own blocks of them when `c` names its source.
async function compressed(folder, next, count, c) {
    const plain = plains(next), inputs = path.join(work, `plain-${c ? 'lz4' : 'zlib'}`);
    fs.mkdirSync(inputs);
    for (let n = 0; n < count; n++) fs.writeFileSync(path.join(inputs, `plain-${n}`), n ? plain[n % 5]() : '');
    const programs = [['build', path.join(root, 'v2/absorb/write.kon'), '-o', path.join(work, 'write.exe'), '--release']];
    for (const args of programs) assert.equal((await run(kon, args)).status, 0);
    const wrote = await run(path.join(work, 'write.exe'), [inputs]);
    assert.equal(wrote.status, 0, `std/compress does not read what it writes: ${wrote.status} ${wrote.out}`);
    if (c) {
        for (const file of JSON.parse(fs.readFileSync(path.join(root, 'v2/absorb/lz4/library.json'))).files) {
            assert.equal(createHash('sha256').update(fs.readFileSync(path.join(c, file.path))).digest('hex'), file.sha256);
        }
        const built = await run(clang, ['-O1', '-I', c, path.join(root, 'v2/absorb/lz4/write.c'), '-o', path.join(work, 'write-c.exe')]);
        assert.equal(built.status, 0, built.out);
        assert.equal((await run(path.join(work, 'write-c.exe'), [inputs])).status, 0);
    }
    return inputs;
}

const corpora = {
    quirc(folder) {
        const next = random(10108);
        let count = 0;
        const save = (name, ...parts) => fs.writeFileSync(path.join(folder, `${name}-${count++}`), Buffer.concat(parts.map(part => Buffer.from(part))));
        // The two tables of std/qr: bytes for correction in each block and blocks, by level (L, M, Q, H) and version, each letter less 40.
        const table = name => fs.readFileSync(path.join(__dirname, '../lib/qr.kon'), 'utf8').match(new RegExp(`func ${name}\\(\\): str {\\s*return """\\s*(\\S+)\\s*"""`))[1];
        const checkTable = table('checkTable'), blockTable = table('blockTable');
        const power = [], log = [];
        for (let i = 0, value = 1; i < 510; i++) { power.push(value); if (i < 255) log[value] = i; value = value << 1 ^ (value > 127 ? 0x11d : 0); }
        const product = (a, b) => a && b ? power[log[a] + log[b]] : 0;
        const masked = [(x, y) => (x + y) % 2, (x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + (y >> 1)) % 2,
            (x, y) => x * y % 2 + x * y % 3, (x, y) => (x * y % 2 + x * y % 3) % 2, (x, y) => ((x + y) % 2 + x * y % 3) % 2];
        const shape = version => {
            const size = version * 4 + 17, places = version > 1 ? (version / 7 | 0) + 2 : 0;
            const step = version === 32 ? 26 : ((version * 4 + places * 2 + 1) / (places * 2 - 2) | 0) * 2;
            const checks = rank => checkTable.charCodeAt(rank * 40 + version - 1) - 40, blocks = rank => blockTable.charCodeAt(rank * 40 + version - 1) - 40;
            let squares = (16 * version + 128) * version + 64;
            if (places) squares -= (25 * places - 10) * places - 55 + (version > 6 ? 36 : 0);
            return { size, places, step, checks, blocks, total: squares >> 3 };
        };
        const room = (version, rank) => { const s = shape(version); return s.total - s.checks(rank) * s.blocks(rank); };
        // A code that holds these bytes. `spoil` may change the drawn bytes, and `wrong` turns bits of the number beside the marks.
        const make = (version, rank, mask, content, spoil = () => {}, wrong = [0, 0]) => {
            const { size, places, step, checks, blocks, total } = shape(version), grid = Array.from({ length: size }, () => Array(size).fill(-1));
            const put = (x, y, dark) => { grid[y][x] = dark ? 1 : 0; };
            for (let i = 0; i < size; i++) { put(6, i, i % 2 === 0); put(i, 6, i % 2 === 0); }
            const at = i => i ? version * 4 + 10 - step * (places - 1 - i) : 6;
            for (let i = 0; i < places; i++) for (let j = 0; j < places; j++) {
                if (i === 0 && (j === 0 || j === places - 1) || j === 0 && i === places - 1) continue;
                for (let y = -2; y < 3; y++) for (let x = -2; x < 3; x++) put(at(i) + x, at(j) + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
            }
            for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) for (let y = -4; y < 5; y++) for (let x = -4; x < 5; x++) {
                const far = Math.max(Math.abs(x), Math.abs(y));
                if (cx + x >= 0 && cy + y >= 0 && cx + x < size && cy + y < size) put(cx + x, cy + y, far !== 2 && far !== 4);
            }
            const number = (rank ^ 1) << 3 | mask;
            let rest = number;
            for (let i = 0; i < 10; i++) rest = rest << 1 ^ (rest >> 9) * 0x537;
            const bits = (number << 10 | rest) ^ 0x5412;
            for (let i = 0; i < 15; i++) {
                const one = bits >> i & 1 ^ wrong[0] >> i & 1, two = bits >> i & 1 ^ wrong[1] >> i & 1;
                if (i < 8) { put(8, i < 6 ? i : i + 1, one); put(size - 1 - i, 8, two); } else { put(i === 8 ? 7 : 14 - i, 8, one); put(8, size - 15 + i, two); }
            }
            put(8, size - 8, 1);
            if (version > 6) {
                let more = version;
                for (let i = 0; i < 12; i++) more = more << 1 ^ (more >> 11) * 0x1f25;
                for (let i = 0; i < 18; i++) { const on = (version << 12 | more) >> i & 1; put(size - 11 + i % 3, i / 3 | 0, on); put(i / 3 | 0, size - 11 + i % 3, on); }
            }
            let divisor = [1];
            for (let i = 0; i < checks(rank); i++) {
                const longer = [...divisor, 0];
                divisor.forEach((value, j) => { longer[j + 1] ^= product(value, power[i]); });
                divisor = longer;
            }
            const n = blocks(rank), c = checks(rank), short = n - total % n, each = Math.floor(total / n) - c, drawn = Buffer.alloc(total), held = total - c * n;
            for (let b = 0, from = 0; b < n; b++) {
                const length = each + (b >= short), work = [...Array.from({ length }, (_, i) => content[from + i] ?? [0xec, 0x11][i & 1]), ...Array(c).fill(0)];
                from += length;
                for (let i = 0; i < length; i++) drawn[i === each ? i * n + b - short : i * n + b] = work[i];
                for (let i = 0; i < length; i++) { const lead = work[i]; divisor.forEach((value, j) => { work[i + j] ^= product(value, lead); }); }
                for (let i = 0; i < c; i++) drawn[held + i * n + b] = work[length + i];
            }
            spoil(drawn, n, held);
            for (let right = size - 1, k = 0, up = true; right > 0; right -= 2, up = !up) {
                if (right === 6) right = 5;
                for (let i = 0; i < size; i++) for (const x of [right, right - 1]) {
                    const y = up ? size - 1 - i : i;
                    if (grid[y][x] >= 0) continue;
                    put(x, y, (k < total * 8 ? drawn[k >> 3] >> 7 - k % 8 & 1 : 0) ^ (masked[mask](x, y) === 0));
                    k++;
                }
            }
            return grid;
        };
        // The parts of a text, bit by bit.
        const bits = () => {
            const all = [];
            const w = { put(value, width) { for (let i = width - 1; i >= 0; i--) all.push(Math.floor(value / 2 ** i) % 2); return w; }, length: () => all.length,
                bytes() { const out = Buffer.alloc(Math.ceil(all.length / 8)); all.forEach((bit, i) => { out[i >> 3] |= bit << 7 - i % 8; }); return out; } };
            return w;
        };
        const width = (mode, version) => ({ 1: [10, 12, 14], 2: [9, 11, 13], 4: [8, 16, 16], 8: [8, 10, 12] })[mode][version < 10 ? 0 : version < 27 ? 1 : 2];
        const part = (w, version, mode, length, lie = 0) => {
            w.put(mode, 4).put(Math.max(0, length + lie), width(mode, version));
            if (mode === 1) for (let left = length; left > 0; left -= 3) { const few = Math.min(left, 3); w.put(next(10 ** few), few * 3 + 1); }
            if (mode === 2) for (let left = length; left > 0; left -= 2) { const few = Math.min(left, 2); w.put(next(45 ** few), few * 5 + 1); }
            if (mode === 4) for (let i = 0; i < length; i++) w.put(next(3) ? 32 + next(95) : next(256), 8);
            if (mode === 8) for (let i = 0; i < length; i++) { const low = next(400) ? next(188) : next(192); w.put(next(42) * 192 + (low === 63 && next(9) ? 62 : low), 13); }
        };
        const cost = { 1: 10 / 3, 2: 5.5, 4: 8, 8: 13 };
        const words = (version, rank) => {
            const w = bits(), most = room(version, rank) * 8;
            for (let n = 1 + next(3); n > 0; n--) {
                const mode = [1, 2, 4, 4, 8][next(5)], fits = Math.floor((most - w.length() - 20 - 20) / cost[mode]);
                if (fits < 1) break;
                if (next(6) === 0) { w.put(7, 4); [() => w.put(next(128), 8), () => w.put(0x8000 | next(16384), 16), () => w.put(0xc00000 | next(1000000), 24)][next(3)](); if (w.length() + 40 > most) break; continue; }
                part(w, version, mode, next(Math.min(fits, 2 + next(400)) + 1));
            }
            if (w.length() + 4 <= most) w.put(0, 4);
            return w.bytes().subarray(0, most / 8);
        };
        const squares = grid => {
            const size = grid.length, out = Buffer.alloc(Math.ceil(size * size / 8));
            grid.forEach((row, y) => row.forEach((dark, x) => { const i = y * size + x; out[i >> 3] |= dark << i % 8; }));
            return [[1, size], out];
        };
        const some = () => 1 + next(next(3) ? 8 : 40);

        // ---- Squares alone ----
        for (let version = 1; version <= 40; version++) for (let rank = 0; rank < 4; rank++) save('whole', ...squares(make(version, rank, (version + rank) % 8, words(version, rank))));
        for (let n = 0; n < 700; n++) {
            const version = some(), rank = next(4), each = shape(version).checks(rank), wrong = next(3) ? Math.floor(each / 2) : Math.floor(each / 2) + 1 + next(2);
            const spoil = (drawn, blocks) => { for (let i = 0; i < wrong; i++) { const at = next(Math.floor(drawn.length / blocks)) * blocks + (next(2) ? n % 2 * (blocks - 1) : next(blocks)); drawn[at] ^= 1 + next(255); } };
            save('dirty', ...squares(make(version, rank, next(8), words(version, rank), spoil)));
        }
        // Four wrong bytes where three can be put right: once in 256 times the shortest rule finds them all the same.
        for (let n = 0; n < 1200; n++) save('beyond', ...squares(make(1, 0, next(8), words(1, 0), drawn => { const from = next(26); for (let i = 0; i < 4; i++) drawn[(from + i * 5) % 26] ^= 1 + next(255); })));
        const flips = n => { let out = 0; while (n > 0) { const bit = 1 << next(15); if (!(out & bit)) { out |= bit; n--; } } return out; };
        for (let n = 0; n < 200; n++) save('number', ...squares(make(1 + next(3), next(4), next(8), words(1, 3), () => {}, [flips(next(6)), flips(next(6))])));
        for (let n = 0; n < 600; n++) {
            const version = [1, 5, 9, 10, 20, 26, 27, 33][next(8)], rank = next(4), most = room(version, rank) * 8, w = bits(), mode = [1, 2, 4, 8][next(4)];
            [
                // A count that says more than there is, or a little less.
                () => part(w, version, mode, next(20), next(2) ? 1 + next(3) : 200 + next(50)),
                // Kinds nobody knows, and those of several codes and of GS1.
                () => { part(w, version, mode, next(5)); w.put([3, 5, 6, 9, 10, 11, 12, 13, 14, 15][next(10)], 4).put(next(65536), 16); },
                // Groups no writer makes.
                () => { const few = 1 + next(3); w.put(1, 4).put(few, width(1, version)).put([0, 10, 100, 1000][few] - 1 + next(3), few * 3 + 1); },
                () => { const few = 1 + next(2); w.put(2, 4).put(few, width(2, version)).put([0, 45, 2025][few] - 1 + next(3), few * 5 + 1); },
                () => w.put(7, 4).put([127, 128, 191, 192, 223, 224, 255][next(7)], 8).put(next(65536), 16),
                // Full to the last bit, or nearly.
                () => { while (most - w.length() > 60) part(w, version, 4, Math.min(200, Math.floor((most - w.length() - 40) / 8))); while (most - w.length() > next(12)) w.put(next(2), 1); },
                () => { while (most - w.length() > 60) part(w, version, 4, Math.min(200, Math.floor((most - w.length() - 40) / 8))); while (most - w.length() > 4 + next(30)) w.put(0, 1); w.put([1, 2, 4, 7, 8][next(5)], 4); },
                () => { while (w.length() < most) w.put(next(2), 1); },
                // Bytes that leave four bits, and in those the kind of a part that is not there.
                () => { const small = Math.min(255, (most - 16) / 8); part(w, version, 4, version < 10 ? small : 5); w.put(next(16), 4); },
            ][next(9)]();
            save('odd', ...squares(make(version, rank, next(8), w.bytes().subarray(0, most / 8))));
        }
        for (const size of [17, 20, 21, 22, 25, 177, 181, 255]) save('size', [1, size], Buffer.alloc(Math.ceil(size * size / 8), next(256)));

        // ---- Pictures ----
        // From the unit square to four corners, and what lies at a place then.
        const seen = corner => {
            const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = corner, dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
            const det = dx1 * dy2 - dx2 * dy1, g = (sx * dy2 - dx2 * sy) / det, h = (dx1 * sy - sx * dy1) / det;
            const m = [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
            const adj = [m[4] - m[5] * m[7], m[2] * m[7] - m[1], m[1] * m[5] - m[2] * m[4], m[5] * m[6] - m[3], m[0] - m[2] * m[6], m[2] * m[3] - m[0] * m[5], m[3] * m[7] - m[4] * m[6], m[1] * m[6] - m[0] * m[7], m[0] * m[4] - m[1] * m[3]];
            return (x, y) => { const w = adj[6] * x + adj[7] * y + adj[8]; return [(adj[0] * x + adj[1] * y + adj[2]) / w, (adj[3] * x + adj[4] * y + adj[5]) / w]; };
        };
        const blank = (wide, high, light) => { const p = Buffer.alloc(wide * high, light); p.wide = wide; p.high = high; return p; };
        const draw = (picture, grid, corner, dark, light, fine = 2) => {
            const back = seen(corner), size = grid.length, quiet = 4 / size;
            const xs = corner.map(c => c[0]), ys = corner.map(c => c[1]), edge = (Math.max(...xs) - Math.min(...xs)) * quiet * 1.5;
            for (let y = Math.max(0, Math.floor(Math.min(...ys) - edge)); y < Math.min(picture.high, Math.max(...ys) + edge); y++) {
                for (let x = Math.max(0, Math.floor(Math.min(...xs) - edge)); x < Math.min(picture.wide, Math.max(...xs) + edge); x++) {
                    let sum = 0, inside = 0;
                    for (let j = 0; j < fine; j++) for (let i = 0; i < fine; i++) {
                        const [u, v] = back(x + (i + 0.5) / fine, y + (j + 0.5) / fine);
                        if (!(u > -quiet && v > -quiet && u < 1 + quiet && v < 1 + quiet)) continue;
                        inside++;
                        sum += grid[Math.floor(v * size)]?.[Math.floor(u * size)] ? dark : light;
                    }
                    if (inside) picture[y * picture.wide + x] = (sum + picture[y * picture.wide + x] * (fine * fine - inside)) / (fine * fine);
                }
            }
        };
        const spin = (cx, cy, side, angle, tilt = 0) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => {
            const px = (x * Math.cos(angle) - y * Math.sin(angle)) * side / 2, py = (x * Math.sin(angle) + y * Math.cos(angle)) * side / 2;
            return [cx + px + (next(1001) / 500 - 1) * tilt * side, cy + py + (next(1001) / 500 - 1) * tilt * side];
        });
        const photo = (name, picture) => save(name, [0, picture.wide & 255, picture.wide >> 8], picture);
        const noise = (picture, much) => { for (let i = 0; i < picture.length; i++) picture[i] = Math.max(0, Math.min(255, picture[i] + next(much * 2 + 1) - much)); };
        const code = version => { const rank = next(4); return make(version, rank, next(8), words(version, rank)); };
        const mirror = grid => grid[0].map((_, x) => grid.map(row => row[x]));
        // Whole pixels for each square, turned by quarters.
        for (let n = 0; n < 40; n++) {
            const version = 1 + n % 14, grid = n % 5 === 4 ? mirror(code(version)) : code(version), one = 1 + n % 4, side = grid.length * one;
            const picture = blank(side + 8 * one, side + 8 * one + next(9), 255);
            draw(picture, grid, spin(picture.wide / 2, picture.wide / 2, side, (n >> 2) % 4 * Math.PI / 2), 0, 255, 1);
            photo('plain', picture);
        }
        // Large codes, whose own squares make more regions than quirc counts if it is not told to.
        for (let version = 17; version <= 40; version++) {
            const grid = code(version), side = grid.length * (version % 3 ? 2 : 2.3), picture = blank(Math.ceil(side + 24), Math.ceil(side + 24), 230);
            draw(picture, grid, spin(picture.wide / 2, picture.high / 2, side, version % 3 ? version % 4 * Math.PI / 2 : next(100) / 1000, version % 3 ? 0 : 0.01), 20, 230);
            photo('large', picture);
        }
        for (let n = 0; n < 700; n++) {
            const version = next(3) ? 1 + next(6) : 1 + next(16), grid = next(8) ? code(version) : mirror(code(version)), one = 1.6 + next(300) / 100, side = grid.length * one;
            const picture = blank(Math.ceil(side * 1.5) + 12 & ~next(2), Math.ceil(side * 1.5) + 8 + next(9), 90 + next(166));
            draw(picture, grid, spin(picture.wide / 2, picture.high / 2, side, next(6284) / 1000, [0, 0.02, 0.06, 0.12][next(4)]), next(70), 130 + next(126));
            if (next(3) === 0) noise(picture, 1 + next(60));
            // Torn, or something lies on it.
            if (next(4) === 0) { const x = next(picture.wide), y = next(picture.high), w = 1 + next(20), h = 1 + next(20), value = next(256); for (let j = y; j < Math.min(y + h, picture.high); j++) picture.fill(value, j * picture.wide + x, j * picture.wide + Math.min(x + w, picture.wide)); }
            if (next(6) === 0) { const top = next(picture.high >> 1), part = blank(picture.wide, picture.high - top, 0); picture.copy(part, 0, top * picture.wide); photo('cut', part); continue; }
            photo('photo', picture);
        }
        for (let n = 0; n < 60; n++) {
            const picture = blank(220 + next(60), 170 + next(60), 200);
            for (let i = 0; i < 2 + next(3); i++) draw(picture, code(1 + next(3)), spin(50 + i % 2 * 110 + next(10), 45 + (i >> 1) * 90 + next(10), 55 + next(12), next(6284) / 1000, 0.02), next(60), 170 + next(80));
            photo('several', picture);
        }
        // Corner marks without codes: many of them, and shapes that wind.
        for (let n = 0; n < 60; n++) {
            const picture = blank(60 + next(180), 60 + next(180), 255), ring = [[1, 1, 1, 1, 1, 1, 1], [1, 0, 0, 0, 0, 0, 1], [1, 0, 1, 1, 1, 0, 1], [1, 0, 1, 1, 1, 0, 1], [1, 0, 1, 1, 1, 0, 1], [1, 0, 0, 0, 0, 0, 1], [1, 1, 1, 1, 1, 1, 1]];
            const free = next(2);
            for (let i = 0; i < 3 + next(40); i++) {
                const one = 1 + next(3), x = free ? next(picture.wide - 7 * one) : i % 8 * 24 % (picture.wide - 21), y = free ? next(picture.high - 7 * one) : (i >> 3) * 24 % (picture.high - 21);
                for (let v = 0; v < 7 * one; v++) for (let u = 0; u < 7 * one; u++) picture[(y + v) * picture.wide + x + u] = ring[v / one | 0][u / one | 0] ? 0 : 255;
            }
            photo('marks', picture);
        }
        // One mark more than are looked at; the last three alone could be a code.
        for (let n = 30; n < 34; n++) {
            const picture = blank(350, 150, 255), mark = (x, y) => { for (let v = 0; v < 7; v++) for (let u = 0; u < 7; u++) if (Math.max(Math.abs(u - 3), Math.abs(v - 3)) !== 2) picture[(y + v) * 350 + x + u] = 0; };
            for (let i = 0; i < n - 3; i++) mark(1 + i * 9, 2);
            mark(300, 100); mark(330, 100); mark(300, 130);
            photo('last', picture);
        }
        // Marks in rows, of which more codes can be made than are looked at.
        for (let n = 0; n < 6; n++) {
            const far = 15 + n * 3, wide = far * 8 + 10, picture = blank(wide, far * 4 + 10, 255);
            for (let i = 0; i < 32; i++) for (let v = 0; v < 7; v++) for (let u = 0; u < 7; u++) if (Math.max(Math.abs(u - 3), Math.abs(v - 3)) !== 2) picture[((i >> 3) * far + 2 + v) * wide + (i & 7) * far + 2 + u] = 0;
            photo('rows', picture);
        }
        // The small mark at the edge of the picture, or beyond it.
        for (let n = 0; n < 120; n++) {
            const version = 2 + next(5), size = version * 4 + 17, fine = 2 + next(3), whole = blank((size + 4) * fine, (size + 4) * fine, 255), grid = make(version, next(4), next(8), words(version, 0));
            for (let y = 0; y < size * fine; y++) for (let x = 0; x < size * fine; x++) if (grid[Math.floor(y / fine)][Math.floor(x / fine)]) whole[(y + 2 * fine) * whole.wide + x + 2 * fine] = 0;
            const low = (size - 7 + 2) * fine + next(4 * fine) - fine, right = next(2) ? whole.wide : (size - 7 + 2) * fine + next(4 * fine) - fine, [wide, high] = next(2) ? [right, low] : [low, right], picture = blank(wide, high, 255);
            for (let y = 0; y < high; y++) whole.copy(picture, y * wide, y * whole.wide, y * whole.wide + wide);
            photo('edges', picture);
        }
        for (let n = 0; n < 60; n++) {
            const wide = 1 + next(90), high = 1 + next(90), picture = blank(wide, high, 255), kind = n % 5, step = 2 + next(3);
            for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) {
                const comb = y % step === 0 || (Math.floor(y / step) % 2 ? x === 0 : x === wide - 1);
                picture[y * wide + x] = [next(256), next(2) * 255, comb ? 0 : 255, (x + y) % 4 < 2 ? 0 : 255, 80 + next(3)][kind];
            }
            photo('noise', picture);
        }
        for (const [wide, high] of [[1, 1], [1, 40], [300, 1], [7, 7], [8, 2]]) for (const value of [0, 255]) photo('edge', blank(wide, high, value));
        save('width', [0, 7, 0], Buffer.alloc(50));
        save('width', [0, 0, 0], Buffer.alloc(50));
        save('width', [2, 5, 0], Buffer.alloc(50));
    },
    dr_flac(folder) {
        const next = random(10107);
        let count = 0;
        const save = (name, data) => fs.writeFileSync(path.join(folder, `${name}-${count++}`), data);
        // Bits from the highest on. A number may have up to 53 of them.
        const writer = () => {
            const bits = [];
            return { bits, put(value, size) { for (let v = BigInt.asUintN(64, BigInt(value)), i = size - 1; i >= 0; i--) bits.push(Number(v >> BigInt(i) & 1n)); }, unary(n) { for (let i = 0; i < n; i++) bits.push(0); bits.push(1); },
                bytes() { while (bits.length % 8) bits.push(0); const out = Buffer.alloc(bits.length / 8); bits.forEach((bit, i) => { out[i >> 3] |= bit << 7 - i % 8; }); return out; } };
        };
        const crc = (data, poly, size) => { let x = 0; for (const byte of data) { x ^= byte << size - 8; for (let i = 0; i < 8; i++) x = (x >> size - 1 & 1 ? x << 1 ^ poly : x << 1) & (1 << size) - 1; } return x; };
        const fit = (value, bits) => value >= -(2 ** (bits - 1)) && value < 2 ** (bits - 1);
        // What is left over after a prediction, in parts that each choose how to be written.
        const residual = (w, left, size, order) => {
            const how = next(3) === 0 ? 1 : 0;
            let parts = next(7);
            while (size % (1 << parts) || size >> parts < order) parts--;
            w.put(how, 2); w.put(parts, 4);
            for (let p = 0, at = 0; p < 1 << parts; p++) {
                const some = left.slice(at, at += (size >> parts) - (p ? 0 : order));
                const most = some.reduce((n, v) => Math.max(n, Math.abs(v)), 0), mean = some.reduce((n, v) => n + Math.abs(v), 0) / (some.length || 1);
                if (next(6) === 0 && most < 2 ** 29) {
                    const plain = most ? Math.ceil(Math.log2(most + 1)) + 1 : next(2);
                    w.put(how ? 31 : 15, 4 + how); w.put(plain, 5);
                    for (const v of some) if (plain) w.put(v, plain);
                    continue;
                }
                const low = Math.min(how ? 30 : 14, Math.max(0, Math.round(Math.log2(mean + 1)) + next(3) - 1, Math.ceil(Math.log2(most / 200 + 1))));
                w.put(low, 4 + how);
                for (const v of some) { const folded = v < 0 ? -2 * v - 1 : 2 * v; w.unary(Math.floor(folded / 2 ** low)); if (low) w.put(folded % 2 ** low, low); }
            }
        };
        const fixed = [[], [1], [2, -1], [3, -3, 1], [4, -6, 4, -1]];
        const channel = (w, samples, bits) => {
            let spare = 0;
            while (spare < bits - 1 && samples.every(v => v % 2 ** (spare + 1) === 0)) spare++;
            if (samples.every(v => v === 0)) spare = 0;
            if (next(3) === 0) spare = 0;
            const wide = bits - spare, part = samples.map(v => v / 2 ** spare), size = part.length;
            const head = kind => { w.put(kind << 1 | (spare ? 1 : 0), 8); if (spare) w.unary(spare - 1); };
            if (part.every(v => v === part[0]) && next(4)) { head(0); w.put(part[0], wide); return; }
            for (let turn = 0; turn < 4; turn++) {
                const lpc = next(2), order = Math.min(size, lpc ? 1 + next(next(3) ? 12 : 32) : next(5)), precision = lpc ? 3 + next(13) : 0, shift = lpc ? next(precision) : 0;
                if (lpc && !order) continue;
                // Weights near those of a fixed one, so that what is left stays small, with some noise.
                const base = fixed[Math.min(order, 1 + next(2))] || [], weights = lpc ? Array.from({ length: order }, (_, i) => Math.max(-(2 ** (precision - 1)), Math.min(2 ** (precision - 1) - 1, Math.round((base[i] || 0) * 2 ** shift) + next(3) - 1))) : fixed[order];
                const left = [];
                for (let i = order; i < size; i++) left.push(part[i] - Math.floor(weights.reduce((sum, c, k) => sum + c * part[i - 1 - k], 0) / 2 ** shift));
                if (left.some(v => Math.abs(v) >= 2 ** 30) || left.reduce((n, v) => Math.max(n, Math.abs(v)), 0) > 2 ** (wide + 3)) continue;
                head(lpc ? 31 + order : 8 + order);
                for (let i = 0; i < order; i++) w.put(part[i], wide);
                if (lpc) { w.put(precision - 1, 4); w.put(shift, 5); for (const c of weights) w.put(c, precision); }
                residual(w, left, size, order);
                return;
            }
            head(1);
            for (const v of part) w.put(v, wide);
        };
        const frame = (sound, from, size, number, bits, variable) => {
            const w = writer(), count = sound.length;
            let kind = count === 2 ? [1, 1, 8, 9, 10][next(5)] : count - 1;
            const sizes = { 192: 1, 576: 2, 1152: 3, 2304: 4, 4608: 5, 256: 8, 512: 9, 1024: 10, 2048: 11, 4096: 12 }[size];
            const code = sizes && next(4) ? sizes : size <= 256 ? 6 + next(2) : 7, rate = next(15), deep = next(3) ? { 8: 1, 12: 2, 16: 4, 20: 5, 24: 6, 32: 7 }[bits] || 0 : bits === 32 ? 7 : 0;
            w.put(0x7ffc, 15); w.put(variable, 1); w.put(code, 4); w.put(rate, 4); w.put(kind, 4); w.put(deep, 3); w.put(0, 1);
            const n = variable ? from : number;
            if (n < 128) w.put(n, 8);
            else { let more = 1; while (n >= 2 ** (5 * more + 6)) more++; w.put(256 - 2 ** (7 - more), 8); w.bits.splice(w.bits.length - 6 + more); w.put(Math.floor(n / 64 ** more), 6 - more); for (let i = more - 1; i >= 0; i--) { w.put(2, 2); w.put(Math.floor(n / 64 ** i) % 64, 6); } }
            if (code === 6) w.put(size - 1, 8); if (code === 7) w.put(size - 1, 16);
            if (rate === 12) w.put(next(256), 8); if (rate > 12) w.put(next(65536), 16);
            w.put(crc(w.bytes(), 7, 8), 8);
            const parts = sound.map(all => all.slice(from, from + size));
            if (kind > 7) { const [a, b] = parts, side = a.map((v, i) => v - b[i]); if (kind === 8) parts[1] = side; if (kind === 9) parts[0] = side; if (kind === 10) { parts[0] = a.map((v, i) => Math.floor((v + b[i]) / 2)); parts[1] = side; } }
            parts.forEach((part, c) => channel(w, part, bits + (kind === 9 && c === 0 || (kind === 8 || kind === 10) && c === 1 ? 1 : 0)));
            const all = w.bytes(), sum = crc(all, 0x8005, 16);
            return Buffer.concat([all, Buffer.from([sum >> 8, sum & 255])]);
        };
        const block = (type, last, data) => Buffer.concat([Buffer.from([type | (last ? 128 : 0), data.length >> 16, data.length >> 8 & 255, data.length & 255]), data]);
        const file = (sound, bits, sizes, { rate = 44100, total = sound[0].length, extra = 0, before = null } = {}) => {
            const w = writer();
            w.put(16, 16); w.put(65535, 16); w.put(0, 48); w.put(rate, 20); w.put(sound.length - 1, 3); w.put(bits - 1, 5); w.put(total, 36);
            const parts = [before || Buffer.alloc(0), Buffer.from('fLaC'), block(0, !extra, Buffer.concat([w.bytes(), Buffer.alloc(16, 7)]))];
            for (let i = 1; i <= extra; i++) parts.push(block([4, 1, 2, 6, 3][next(5)], i === extra, Buffer.alloc(next(5) * 18, i)));
            const variable = next(2);
            for (let from = 0, number = next(5) ? 0 : next(100000); from < sound[0].length; number++) { const size = Math.min(sizes(), sound[0].length - from); parts.push(frame(sound, from, size, number, bits, variable)); from += size; }
            return Buffer.concat(parts);
        };
        // Sounds: a tone with noise, silence, noise alone, steps, and the loudest there is.
        const voice = (size, bits, kind, quiet) => {
            const top = 2 ** (bits - 1), a = next(100) / 100, f = next(1000) / 3000, grain = 2 ** next(Math.max(1, bits - 4));
            return Array.from({ length: size }, (_, i) => {
                const v = kind === 0 ? a * top * Math.sin(i * f) + next(grain) - grain / 2 : kind === 1 ? 0 : kind === 2 ? next(2 ** 26) / 2 ** 26 * 2 * top - top : kind === 3 ? Math.floor(i / 50) * top / 40 % top : next(2) ? top - 1 : -top;
                return Math.max(-top, Math.min(top - 1, Math.floor(v / quiet) * quiet));
            });
        };
        for (let n = 0; n < 420; n++) {
            const bits = [16, 16, 16, 24, 24, 8, 12, 20, 32, 4 + next(29)][next(10)], channels = [1, 2, 2, 2, 2, 1 + next(8)][next(6)], length = 1 + next(n % 20 ? 1500 : 9000);
            const kind = [0, 0, 0, 1, 2, 3, 4][next(7)], quiet = next(4) ? 1 : 2 ** next(bits - 1), one = voice(length, bits, kind, quiet);
            const sound = Array.from({ length: channels }, (_, c) => c && next(3) ? one.map(v => Math.max(-(2 ** (bits - 1)), Math.min(2 ** (bits - 1) - 1, v + quiet * (next(9) - 4)))) : c ? voice(length, bits, next(5), quiet) : one);
            const how = next(4), sizes = () => (how === 0 ? 1 + next(300) : how === 1 ? [192, 576, 1152, 2304, 4608, 256, 512, 1024, 2048, 4096][next(10)] : how === 2 ? 4096 : 16 * (1 + next(40)));
            const id3 = next(8) ? null : Buffer.concat([Buffer.from([73, 68, 51, 4, 0, 0, 0, 0, 1, 2]), Buffer.alloc(130, 1)]);
            const whole = file(sound, bits, sizes, { rate: [44100, 48000, 8000, 96000, 655350, 1][next(6)], total: next(6) ? length : 0, extra: next(4) ? 0 : 1 + next(3), before: id3 });
            save('flac', whole);
            const known = file(sound.map(all => all.slice(0, 400)), bits, sizes, { extra: next(2), before: id3 }), broken = Buffer.from(known);
            broken[next(3) ? next(known.length) : next(Math.min(60, known.length))] ^= 1 << next(8);
            save('damaged', broken);
            if (n % 3 === 0) save('short', known.subarray(0, next(known.length)));
            if (n % 3 === 1) save('long', Buffer.concat([known, Buffer.alloc(1 + next(128), 84)]));
        }
        // One bit changed in the first frame, and its checksums made right again. Most are numbers nobody writes.
        for (let n = 0; n < 1200; n++) {
            const bits = [16, 24, 8][n % 3], length = 1 + next(n % 5 ? 40 : 300), one = voice(length, bits, next(5), 1 << next(6)), whole = file(next(2) ? [one, one.map(v => Math.max(-(2 ** (bits - 1)), v - next(3)))] : [one], bits, () => 300);
            const part = whole.subarray(42, -2), sizes = part[2] >> 4, rate = part[2] & 15;
            const end = 5 + (sizes === 6 ? 1 : sizes === 7 ? 2 : 0) + (rate === 12 ? 1 : rate > 12 ? 2 : 0) + (part[4] > 127 ? Math.clz32(~part[4] << 24) - 1 : 0);
            const at = n % 4 === 0 ? 2 + next(2) : n % 4 === 1 ? end + 1 + next(Math.min(8, part.length - end - 1)) : end + 1 + next(part.length - end - 1);
            part[at] ^= 1 << next(8);
            // Kinds 16 to 31 are reserved. dr_flac looks at one bit less and takes 24 to 28 for 8 to 12.
            if (at === end + 1 && (part[at] & 0x60) === 0x20) part[at] ^= 0x20;
            if (n % 4 === 0) { const more = part[2] >> 4, faster = part[2] & 15; if ((more === 7 ? 2 : more === 6 ? 1 : 0) + (faster === 12 ? 1 : faster > 12 ? 2 : 0) !== (sizes === 7 ? 2 : sizes === 6 ? 1 : 0) + (rate === 12 ? 1 : rate > 12 ? 2 : 0)) part[3] ^= next(2) << 1 + next(3); }
            part[end] = crc(part.subarray(0, end), 7, 8);
            whole.writeUInt16BE(crc(part, 0x8005, 16), whole.length - 2);
            save('mended', whole);
        }
        // The same by hand: a head with each of its numbers, before silence.
        for (let sizes = 0; sizes < 16; sizes++) for (const [rate, kind, deep, last] of [[0, 0, 0, 0], [15, 0, 0, 0], [12, 0, 0, 0], [0, 0, 3, 0], [0, 0, 1, 0], [0, 0, 2, 0], [0, 0, 0, 1], [0, 11, 0, 0], [13, 0, 1, 0]]) {
            const w = writer();
            w.put(0x7ffc, 15); w.put(0, 1); w.put(sizes, 4); w.put(rate, 4); w.put(kind, 4); w.put(deep, 3); w.put(last, 1); w.put(0, 8);
            if (sizes === 6) w.put(99, 8); if (sizes === 7) w.put(rate ? 65535 : 99, 16);
            if (rate === 12) w.put(8, 8); if (rate > 12) w.put(8000, 16);
            w.put(crc(w.bytes(), 7, 8), 8); w.put(0, 16);
            const all = w.bytes(), size = sizes === 7 && rate ? 65536 : [192, 192, 576, 1152, 2304, 4608, 100, 100, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768][sizes];
            const h = writer();
            h.put(16, 16); h.put(65535, 16); h.put(0, 48); h.put(8000, 20); h.put(0, 3); h.put(7, 5); h.put(size, 36);
            const sum = Buffer.alloc(2);
            sum.writeUInt16BE(crc(all, 0x8005, 16));
            save('head', Buffer.concat([Buffer.from('fLaC'), block(0, true, Buffer.concat([h.bytes(), Buffer.alloc(16)])), all, sum]));
        }
        // Blocks no encoder writes, whose bits come out even all the same.
        const hand = (name, size, body, wrong = 0) => {
            const w = writer(), h = writer(), sum = Buffer.alloc(2);
            w.put(0x7ffc, 15); w.put(0, 1); w.put(6, 4); w.put(0, 4); w.put(0, 4); w.put(0, 4); w.put(0, 8); w.put(size - 1, 8);
            w.put(crc(w.bytes(), 7, 8) ^ wrong, 8);
            body(w);
            h.put(16, 16); h.put(65535, 16); h.put(0, 48); h.put(8000, 20); h.put(0, 3); h.put(7, 5); h.put(size, 36);
            sum.writeUInt16BE(crc(w.bytes(), 0x8005, 16));
            save(name, Buffer.concat([Buffer.from('fLaC'), block(0, true, Buffer.concat([h.bytes(), Buffer.alloc(16)])), w.bytes(), sum]));
        };
        const rice = (w, parts) => { w.put(0, 2); w.put(Math.log2(parts.length), 4); for (const n of parts) { w.put(0, 4); for (let i = 0; i < n; i++) w.unary(i); } };
        for (const wrong of [0, 1]) hand('hand', 4, w => { w.put(0, 8); w.put(5, 8); }, wrong);
        for (const parts of [[5], [2, 2], [2, 3], [1, 1, 1, 1]]) hand('hand', 5, w => { w.put(8 << 1, 8); rice(w, parts); });
        for (const parts of [[1], [0, 2], [0, 1]]) hand('hand', 4, w => { w.put(11 << 1, 8); w.put(0x010203, 24); rice(w, parts); });
        for (let spare = 1; spare < 10; spare++) hand('hand', 4, w => { w.put(1, 8); w.unary(spare - 1); if (spare < 8) w.put(1, 8 - spare); });
        for (let order = 0; order < 8; order++) hand('hand', 12, w => { w.put(8 + order << 1, 8); for (let i = 0; i < order; i++) w.put(i, 8); rice(w, [12 - order]); });
        for (const precision of [1, 15, 16]) hand('hand', 6, w => { w.put(32 << 1, 8); w.put(9, 8); w.put(precision - 1, 4); w.put(0, 5); w.put(0, precision); rice(w, [5]); });
        for (const flag of [0, 16]) for (const more of [0, 10]) save('notes', file([voice(100, 16, 0, 1)], 16, () => 100, { before: Buffer.concat([Buffer.from([73, 68, 51, 4, 0, flag, 0, 0, 0, 20]), Buffer.alloc(20 + more, 1)]) }));
        // A block before the sound that is longer than the file, with another to come and as the last one.
        for (const kind of [4, 132]) {
            const whole = file([voice(100, 16, 0, 1)], 16, () => 100), head = Buffer.from(whole.subarray(0, 42));
            head[4] &= 127;
            for (const size of [0, 5, 200, 0xffffff]) save('blocks', Buffer.concat([head, Buffer.from([kind, size >> 16, size >> 8 & 255, size & 255]), whole.subarray(42)]));
        }
        // More samples said than there are, fewer than the last block has, and two files in one.
        const quiet = [voice(1000, 16, 0, 1), voice(1000, 16, 0, 1)];
        for (const total of [999, 1001, 512, 1, 2000, 2 ** 36 - 1]) save('total', file(quiet, 16, () => 500, { total }));
        save('twice', Buffer.concat([file(quiet, 16, () => 500), file(quiet, 16, () => 500)]));
    },
    dr_wav(folder) {
        const next = random(10105);
        let count = 0;
        const save = (name, data) => fs.writeFileSync(path.join(folder, `${name}-${count++}`), data);
        const u16 = value => Buffer.from([value & 255, value >> 8 & 255]);
        const u32 = value => Buffer.from([value & 255, value >> 8 & 255, value >> 16 & 255, value >>> 24]);
        const chunk = (name, data) => Buffer.concat([Buffer.from(name), u32(data.length), data, Buffer.alloc(data.length & 1)]);
        const file = (...chunks) => { const all = Buffer.concat(chunks); return Buffer.concat([Buffer.from('RIFF'), u32(all.length + 4), Buffer.from('WAVE'), all]); };
        const noise = size => Buffer.from(Array.from({ length: size }, () => next(256)));
        const format = (kind, bits, channels, rate, how) => {
            const front = [u16(how ? 0xfffe : kind), u16(channels), u32(rate), u32(rate * channels * bits / 8), u16(channels * bits / 8), u16(bits)];
            // The long form: 22 bytes with the valid bits, the loudspeakers and the name of the format.
            if (how) front.push(u16(22), u16(bits), u32(next(64)), u16(kind), Buffer.from('000000001000800000aa00389b71', 'hex'));
            return chunk('fmt ', Buffer.concat(front));
        };
        const kinds = [[1, 8], [1, 16], [1, 24], [1, 32], [3, 32], [3, 64], [6, 8], [7, 8]];
        for (let n = 0; n < 480; n++) {
            const [kind, bits] = kinds[n % 8], channels = 1 + next(n % 40 ? 3 : 20), size = next(40) * channels * bits / 8;
            let data = noise(size);
            // Numbers a mix can hold, and now and then one that is none.
            if (kind === 3 && n % 3) for (let i = 0; i + bits / 8 <= size; i += bits / 8) { const value = next(20) ? next(20001) / 10000 - 1 : [NaN, Infinity, -Infinity, -0, 1e-310][next(5)]; if (bits === 32) data.writeFloatLE(value, i); else data.writeDoubleLE(value, i); }
            const parts = [format(kind, bits, channels, [8000, 44100, 48000, 1, 192000][next(5)], next(3) === 0), chunk('data', data)];
            if (next(3) === 0) parts.splice(next(3), 0, chunk('LIST', noise(next(9))));
            if (next(4) === 0) parts.splice(1, 0, chunk('fact', u32(next(100))));
            const whole = file(...parts), broken = Buffer.from(whole);
            save('wav', whole);
            broken[next(next(2) ? 60 : whole.length) % whole.length] ^= 1 << next(8);
            save('damaged', broken);
            if (n % 4 === 0) save('short', whole.subarray(0, next(whole.length)));
            if (n % 4 === 1) save('long', Buffer.concat([whole, noise(1 + next(9))]));
        }
        // Every byte of the two laws, kinds of samples nobody has, and headers that are given twice or in the wrong order.
        const all = Buffer.from(Array.from({ length: 256 }, (_, i) => i)), one = format(1, 16, 1, 8000), data = chunk('data', noise(8));
        for (const kind of [6, 7]) save('law', file(format(kind, 8, 1, 8000), chunk('data', all)));
        for (const kind of [0, 2, 3, 4, 6, 7, 17, 0xfffe]) for (const bits of [0, 8, 12, 16, 24, 32, 40, 64]) save('kind', file(format(kind, bits, 1, 8000), data));
        for (const some of [[one, one, data], [one, data, data], [data, one], [one], [data], [one, data, one], [chunk('LIST', noise(3)), one, chunk('junk', noise(1)), data, chunk('id3 ', noise(7))]]) save('order', file(...some, chunk('junk', Buffer.alloc(40))));
        // The long form cut short, and with another size for what follows.
        for (const size of [16, 17, 18, 26, 39, 40, 41]) save('long-form', file(chunk('fmt ', format(1, 16, 1, 8000, true).subarray(8, 8 + size)), data));
        for (const size of [0, 21, 23]) { const head = format(1, 16, 1, 8000, true); head[24] = size; save('long-form', file(head, data)); }
    },
    libdeflate(folder) {
        const next = random(10103);
        let count = 0;
        const save = (name, data) => fs.writeFileSync(path.join(folder, `${name}-${count++}`), data);
        const noise = (size, few = 256) => Buffer.from(Array.from({ length: size }, () => next(few)));
        const words = Array.from({ length: 400 }, () => String.fromCharCode(...Array.from({ length: 1 + next(9) }, () => 97 + next(26) * next(2) + next(5))));
        const text = size => { let out = ''; while (out.length < size) out += words[next(400) * next(100) / 100 | 0] + ' \n,.'[next(9) < 6 ? 0 : next(4)]; return Buffer.from(out.slice(0, size)); };
        const table = size => Buffer.from(Array.from({ length: size }, (_, i) => i % 12 < 3 ? i >> (i % 12) * 8 & 255 : i % 12 < 6 ? next(3) : i % 12 === 7 ? next(256) : 0));
        const runs = size => { const out = Buffer.alloc(size); for (let at = 0; at < size;) { const end = at + 1 + next(600), one = next(256); for (; at < end && at < size; at++) out[at] = one; } return out; };
        const kinds = [text, table, runs, noise, size => noise(size, 2 + next(6))];
        for (const plain of plains(next)) for (let n = 0; n < 30; n++) save('plain', plain());
        // Sizes where something else begins: data kept as it is, matches at the end, blocks.
        for (let size = 0; size < 70; size++) save('small', [noise(size, 3), Buffer.alloc(size, 65), text(size)][size % 3]);
        for (const size of [511, 512, 513, 4095, 4096, 4097, 9999, 10000, 10001, 65535, 65536, 131070, 131071]) for (const kind of [kinds[0], kinds[3]]) save('size', kind(size));
        // A match just inside and just outside of the window, and short ones near the distances where they stop to pay.
        for (const far of [4095, 4096, 4097, 8191, 8192, 8193, 32766, 32767, 32768, 32769]) for (const length of [3, 4, 5, 40]) {
            const part = noise(length), rest = noise(far - length, 200);
            save('far', Buffer.concat([part, rest, part, noise(300, 200)]));
        }
        // What the data is like changes, which ends a block, and changes nearly where the data ends.
        for (let n = 0; n < 60; n++) save('changes', Buffer.concat(Array.from({ length: 2 + next(4) }, () => kinds[next(5)](3000 + next(n % 10 ? 12000 : 60000)))));
        // Three bytes that match as far away as they may.
        for (const far of [4096, 8192]) for (let n = 0; n < 24; n++) { const part = noise(3); save('three', Buffer.concat([noise(50, 100), part, noise(far - 3, 100), part, noise(300, 100)])); }
        // More matches than a block holds, and blocks that end because they are long.
        const steps = Buffer.alloc(330000);
        for (let at = 0; at < steps.length; at++) steps[at] = at % 5 > 2 ? next(256) : 97 + at % 5;
        for (let n = 0; n < 16; n++) save('steps', steps.subarray(next(1000)));
        for (const size of [304999, 305000, 305001, 900000]) save('same', Buffer.alloc(size, size & 7));
        for (const kind of [text, table]) save('long', kind(700000));
        // Frequencies that make a tree deeper than a code may be.
        for (let n = 0; n < 8; n++) {
            const parts = [];
            let a = 1, b = 1;
            for (let i = 0; i < 17 + n % 3; i++) { parts.push(Buffer.alloc(a, 33 + i)); [a, b] = [b, a + b]; }
            const deep = Buffer.concat(parts);
            for (let i = deep.length - 1; i > 0; i--) { const k = next(i + 1), was = deep[i]; deep[i] = deep[k]; deep[k] = was; }
            save('deep', deep);
        }
    },
    async cctz(folder) {
        const zones = path.join(fetched, 'cctz/testdata');
        const made = await run(process.execPath, [path.join(root, 'v2/zones/tables.js'), path.join(zones, 'zoneinfo'), fs.readFileSync(path.join(zones, 'version'), 'utf8').trim(), '--check']);
        assert.equal(made.status, 0, made.out);
        const next = random(10170);
        const one = list => list[next(list.length)];
        let count = 0;
        const save = (kind, name, data) => fs.writeFileSync(path.join(folder, `${kind}-${count++}`), Buffer.concat([Buffer.from([name.length]), Buffer.from(name), data]));
        // Every zone that a program carries, by its name: std/zone must say the same from what it carries as from the file.
        (function walk(at, name) {
            for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
                if (entry.isDirectory()) { walk(path.join(at, entry.name), `${name}${entry.name}/`); continue; }
                const data = fs.readFileSync(path.join(at, entry.name));
                if (data.toString('latin1', 0, 4) === 'TZif') save('zone', name + entry.name, data);
            }
        })(path.join(zones, 'zoneinfo'), '');
        assert(count > 500);
        // Files as zic could make them, with stranger clocks.
        const names = ['AAA', 'BBBB', 'CCCCC', '+07', '-0330', 'DDD'];
        const clock = seconds => `${seconds < 0 ? '-' : one(['', '+'])}${Math.floor(Math.abs(seconds) / 3600)}${seconds % 3600 ? `:${String(Math.floor(Math.abs(seconds) / 60) % 60).padStart(2, '0')}` : ''}${seconds % 60 ? `:${String(Math.abs(seconds) % 60).padStart(2, '0')}` : ''}`;
        const word = name => /^[A-Z]+$/.test(name) && next(4) ? name : `<${name}>`;
        const day = () => [`M${1 + next(12)}.${1 + next(5)}.${next(7)}`, `M${1 + next(12)}.${1 + next(5)}.${next(7)}`, `J${1 + next(365)}`, `${next(366)}`][next(4)];
        const time = () => ['', '', '/0', '/24', '/3', '/-1', '/26:30:15', '/167', '/-100', `/${next(24)}:${10 + next(50)}`][next(10)];
        const offset = () => (next(27) - 12) * 3600 + one([0, 0, 0, 1800, 2700, -1800, 17]);
        const block = (size, kinds, changes, marks) => {
            const letters = kinds.map(kind => kind.name + '\0').join('');
            const out = Buffer.alloc(44 + changes.length * (size + 1) + kinds.length * (6 + (marks ? 2 : 0)) + letters.length);
            out.write('TZif', 0, 'latin1');
            [marks ? kinds.length : 0, marks ? kinds.length : 0, 0, changes.length, kinds.length, letters.length].forEach((value, i) => out.writeUInt32BE(value, 20 + i * 4));
            let at = 44, letter = 0;
            for (const change of changes) { size === 8 ? out.writeBigInt64BE(BigInt(change[0]), at) : out.writeInt32BE(change[0], at); at += size; }
            for (const change of changes) out[at++] = change[1];
            for (const kind of kinds) { out.writeInt32BE(kind.offset, at); out[at + 4] = kind.summer; out[at + 5] = letter; letter += kind.name.length + 1; at += 6; }
            out.write(letters, at, 'latin1');
            return out;
        };
        // cctz loses the rule of a file without changes: it adds a change in 2038 that does nothing, and goes on from there.
        const file = (first, step, rule, version = one([0x32, 0x33, 0x34, 0]), some = 1 + next(14) * next(2)) => {
            const kinds = Array.from({ length: 1 + next(6) }, (_, i) => ({ name: names[i], offset: offset(), summer: next(2) }));
            const changes = [];
            for (let at = first; changes.length < some; at += 1 + step()) changes.push([at, next(kinds.length)]);
            const last = kinds[changes.length ? changes[changes.length - 1][1] : 0];
            const data = block(8, kinds, changes, next(2));
            const small = changes.filter(([at]) => Math.abs(at) < 2 ** 31);
            if (!version) return block(4, kinds, small, next(2));
            data[4] = version;
            const before = next(2) ? block(4, kinds, small, next(2)) : block(4, kinds.slice(0, 1), [], 0);
            before[4] = version;
            return Buffer.concat([before, data, Buffer.from(`\n${rule(last)}\n`)]);
        };
        const flat = last => word(last.name) + clock(-last.offset);
        const yearly = () => {
            const normal = offset(), summer = normal + one([3600, 3600, 3600, 1800, 7200, -3600, 5400]);
            const plain = summer - normal === 3600 && next(2);
            if (Math.abs(normal) > 86400 || Math.abs(summer) > 86400) return 'AAA3BBB,M3.2.0,M11.1.0';
            return `${word(one(names))}${clock(-normal)}${word(one(names))}${plain ? '' : clock(-summer)},${day()}${time()},${day()}${time()}`;
        };
        const mild = () => (next(4) ? 86400 * (1 + next(4000)) : 600 * next(400));
        for (let n = 0; n < 500; n++) {
            const zone = file(one([-2, -1, 0, 0, 0.5]) * 1e9 + next(1e6), mild, n % 5 === 0 ? flat : n % 10 === 1 ? () => '' : yearly);
            save('made', '', zone);
            if (n % 4 === 0) {
                const damaged = Buffer.from(zone);
                damaged[next(zone.length)] ^= 1 << next(7);
                save('damaged', '', damaged);
            }
            if (n % 25 === 0) save('short', '', zone.subarray(0, next(zone.length)));
            if (n % 50 === 0) save('after', '', Buffer.concat([zone, Buffer.from('more')]));
        }
        // Summer time that never ends, as zic writes it.
        for (const rule of ['AAA3BBB4,0/0,J365/23', 'AAA3BBB,0/0,J365/25', 'AAA3BBB2:30,0/0,J365/24:30', 'AAA3BBB,0/0,J365/23', 'AAA3BBB,0/0,J365/24', 'AAA3BBB2:30,0/0,J365/23:30', 'AAA3BBB,1/0,J365/23']) for (const offset of [-7200, -9000, -14400]) for (const summer of [0, 1]) {
            const kinds = [{ name: 'BBB', offset, summer }];
            const data = block(8, kinds, [[5e8, 0]], 0), before = block(4, kinds, [], 0);
            data[4] = before[4] = 0x33;
            save('always', '', Buffer.concat([before, data, Buffer.from(`\n${rule}\n`)]));
        }
        // Changes whose order the clocks turn around, by a second more or less.
        for (const step of [3599, 3600, 3601, 7199, 7200, 7201]) for (const go of [3600, 7200]) {
            const kinds = [{ name: 'AAA', offset: 0, summer: 0 }, { name: 'BBB', offset: go, summer: 1 }];
            const data = block(8, kinds, [[1e9, 1], [1e9 + step, 0]], 0), before = block(4, kinds, [], 0);
            data[4] = before[4] = 0x32;
            save('order', '', Buffer.concat([before, data, Buffer.from('\nAAA0\n')]));
        }
        // One past what is allowed: two changes in the same second, a name that begins where the names end, and the older form one byte short.
        for (const marks of [0, 1]) for (const [step, back] of [[0, 0], [1, 0], [0, 1]]) {
            const kinds = [{ name: 'AAA', offset: 0, summer: 0 }, { name: 'BBB', offset: 3600, summer: 1 }];
            const data = block(4, kinds, [[1e9, 0], [1e9 + step, 1]], marks);
            save('edge', '', data.subarray(0, data.length - back));
            const late = Buffer.from(data);
            late[44 + 2 * 5 + 5] = 8 - back;
            save('edge', '', late);
        }
        // Every place of each part of a rule.
        for (const rule of ['AAA-1BBB,M1.1.0/-30,M7.5.6', 'AAA-1BBB,M12.5.6/167,M6.1.1', 'AAA-1BBB,J59,J200', 'AAA-1BBB,J60/1,J300', 'AAA-1BBB,J60/1,J366', 'AAA-1BBB,100/2,100/3:59', 'AAA-1BBB,100/2,100/4', 'AAA-1BBB,100/2,100/4:01', 'AAA-1BBB,59,60/3', 'AAA-1BBB,365,100', 'AAA24BBB,M2.5.1,M8.2.3',
            'AAA25BBB,M2.5.1,M8.2.3', 'AAA-24:59:59BBB,M2.5.1,M8.2.3', 'AAA1BBB,M0.1.1,M2.1.1', 'AAA1BBB,M13.1.1,M2.1.1', 'AAA1BBB,M1.0.1,M2.1.1', 'AAA1BBB,M1.6.1,M2.1.1', 'AAA1BBB,M1.1.7,M2.1.1', 'AA1BBB,M1.1.1,M2.1.1',
            'AAA1BB,M1.1.1,M2.1.1', 'AAA1:60BBB,M1.1.1,M2.1.1', 'AAA1BBB,M1.1.1/168,M2.1.1', 'AAA1BBB,M1.1.1/-167,M2.1.1', 'AAA1BBB,M1.1.1,M2.1.1,', 'AAA1BBB,M1.1.1,M2.1.1x', '<AAA1BBB,M1.1.1,M2.1.1', ':AAA1BBB,M1.1.1,M2.1.1', 'AAA1BBB,J0,M2.1.1', 'AAA1BBB,366,M2.1.1'])
            for (const first of [-1e9, 1.2e9]) save('rule', '', file(first, mild, () => rule, 0x33, 2));
    },
    qoi(folder) {
        const next = random(10120);
        let count = 0;
        const save = (name, data) => { fs.writeFileSync(path.join(folder, `${name}-${count++}`), data); };
        // Pictures as they are met: smooth with a little noise, flat areas with edges, transparent edges, noise.
        for (let n = 0; n < 160; n++) {
            const width = 1 + next(40), height = 1 + next(n % 20 ? 40 : 400), pixels = Buffer.alloc(width * height * 4);
            for (let i = 0; i < pixels.length; i += 4) {
                const x = i / 4 % width, y = Math.floor(i / 4 / width);
                const color = [
                    () => [x * 3 + next(4), y * 2 + next(4), x + y + next(8), 255],
                    () => (x % 9 < 2 ? [20, 20, 24, 255] : [(y >> 3) * 40, 90, 200, 255]),
                    () => [255, 0, x * 9, Math.min(255, x * y)],
                    () => [next(256), next(256), next(256), next(256)],
                ][n % 4]();
                color.forEach((value, k) => { pixels[i + k] = value & 255; });
            }
            save('picture', pixels);
        }
        // Whole files of random chunks, and the same ones damaged.
        for (let n = 0; n < 240; n++) {
            const chunks = [];
            let pixels = 0;
            for (let k = 1 + next(n % 10 ? 60 : 3000); k > 0; k--) {
                const op = n % 40 ? [0xfe, 0xff, next(64), 0x40 + next(64), 0x80 + next(64), 0xc0 + next(62)][next(6)] : 0xfd;
                chunks.push(op);
                for (let more = op === 0xff ? 4 : op === 0xfe ? 3 : op >> 6 === 2 ? 1 : 0; more > 0; more--) chunks.push(next(256));
                pixels += op >> 6 === 3 && op < 0xfe ? (op & 63) + 1 : 1;
            }
            const file = Buffer.concat([Buffer.from('qoif'), Buffer.alloc(8), Buffer.from([3 + next(2), next(2)]), Buffer.from(chunks), Buffer.from([0, 0, 0, 0, 0, 0, 0, 1])]);
            let width = 1 + next(20);
            if (pixels % width) width = 1;
            file.writeUInt32BE(width, 4);
            file.writeUInt32BE(pixels / width, 8);
            save('file', file);
            const damaged = Buffer.from(file);
            const at = 14 + next(chunks.length);
            switch (n % 8) {
                case 0: save('short', file.subarray(0, next(file.length))); break;
                case 1: save('long', Buffer.concat([file, Buffer.from([next(256)])])); break;
                case 2: damaged.writeUInt32BE(0xffffffff, 4); damaged.writeUInt32BE(0xffffffff, 8); save('huge', damaged); break;
                case 3: damaged.writeUInt32BE(pixels / width + 1, 8); save('more', damaged); break;
                case 4: if (pixels > width) { damaged.writeUInt32BE(pixels / width - 1, 8); save('fewer', damaged); } break;
                case 5: damaged[next(14)] ^= 1 << next(8); save('header', damaged); break;
                case 6: damaged[at] = 0xff; save('chunk', damaged); break;
                case 7: save('hole', Buffer.concat([file.subarray(0, at), file.subarray(at + 1)])); break;
            }
        }
    },
    xxhash(folder) {
        // Around every length where another algorithm begins, a block ends or a stream's buffer is full.
        const next = random(10140);
        const lengths = new Set();
        for (const edge of [0, 4, 8, 16, 32, 64, 96, 128, 144, 160, 192, 224, 240, 256, 320, 512, 1024, 1088, 2048, 4096, 65536]) for (const by of [-1, 0, 1]) if (edge + by >= 0) lengths.add(edge + by);
        for (let n = 0; n < 60; n++) lengths.add(next(5000));
        for (const length of lengths) {
            const data = Buffer.alloc(length);
            for (let i = 0; i < length; i++) data[i] = next(256);
            fs.writeFileSync(path.join(folder, `bytes-${length}`), data);
        }
    },
    expat(folder) {
        const next = random(10181), pick = list => list[next(list.length)];
        let count = 0;
        const save = (name, text) => fs.writeFileSync(path.join(folder, `${name}-${count++}`), text);
        const names = ['a', 'b', 'svg:rect', '_x', ':', 'data-1', 'tên', '名前', 'a.b', 'xml', 'x\u0301', 'A'];
        const space = () => pick([' ', ' ', ' ', '\n', '\t', '\r\n', '\r', '  ']), maybe = () => next(4) ? '' : space();
        const reference = () => pick(['&lt;', '&gt;', '&amp;', '&quot;', '&apos;', '&#65;', '&#x1F600;', '&#x20ac;', '&#10;', '&#13;', '&#9;', '&#32;', '&#x10FFFF;', '&#00000000000000000000065;']);
        const bad = () => pick(['&', '&;', '&nbsp;', '&lt', '&#0;', '&#x110000;', '&#xD800;', '&#xFFFE;', '&#99999999999999999999;', '&#x;', '&#;', '&#6a;', '&#X41;', '&LT;', '&ltx;', '&#1;', '&#x100000041;', '&amp', '&a', '& amp;', '&#65']);
        const word = () => pick(['hi', 'chào', '日本', '😀', '1.5', ']', ']]', '>', '-', '--', '?>', 'a b', "'", '"', '\n', '\r\n', '\r', '\t', '\u007f', '\u0085', '\u2028', '\ufffd', '\ue000', '\ufeff', '=', '/', '%', ';']);
        const words = more => Array.from({ length: next(more) }, () => next(4) ? word() : reference()).join('');
        const attribute = used => { let name; do name = pick(names) + (next(3) ? '' : next(30)); while (used.has(name) && next(30)); used.add(name); const quote = pick(['"', "'"]); return `${space()}${name}${maybe()}=${maybe()}${quote}${words(5).replaceAll(quote, '')}${quote}`; };
        const aside = () => pick([() => `<!--${words(4).replace(/-/g, '')}-->`, () => `<?${pick(['go', 'xmlx', 'php', 'xm'])}${next(3) ? space() + words(4).replaceAll('?>', '') : ''}?>`])();
        const element = deep => {
            const name = pick(names), used = new Set(), attributes = Array.from({ length: next(12) ? next(4) : 6 + next(8) }, () => attribute(used)).join('');
            if (next(4) === 0) return `<${name}${attributes}${maybe()}/>`;
            const inside = Array.from({ length: next(deep > 4 ? 2 : 6) }, () => pick([() => words(4), () => words(4), () => element(deep + 1), () => element(deep + 1), aside, () => `<![CDATA[${words(5).replaceAll(']]>', '')}]]>`])()).join('');
            return `<${name}${attributes}${maybe()}>${inside.replaceAll(']]>', next(20) ? ']] >' : ']]>')}</${name}${maybe()}>`;
        };
        const start = () => next(2) ? '' : `<?xml${space()}version${maybe()}=${maybe()}"1.0"${next(2) ? `${space()}encoding='${pick(['UTF-8', 'utf-8', 'latin1', 'x'])}'` : ''}${next(3) ? '' : `${space()}standalone="${pick(['yes', 'no'])}"`}${maybe()}?>`;
        const type = () => next(3) ? '' : `<!DOCTYPE${space()}${pick(names)}${pick(['', `${space()}SYSTEM${space()}"a'b"`, `${space()}PUBLIC${space()}'-//W3C//DTD x'${space()}"x.dtd"`])}${maybe()}>`;
        const document = () => `${start()}${maybe()}${next(5) ? '' : aside()}${type()}${maybe()}${next(5) ? '' : aside()}${element(0)}${maybe()}${next(5) ? '' : aside()}`;
        for (let i = 0; i < 300; i++) save('whole', document());
        for (let i = 0; i < 400; i++) {
            const text = document(), at = next(text.length), what = next(6);
            if (what === 0) save('cut', text.slice(0, at));
            else if (what === 1) save('without', text.slice(0, at) + text.slice(at + 1));
            else if (what === 2) save('bad', text.slice(0, at) + bad() + text.slice(at));
            else save('changed', text.slice(0, at) + pick(['<', '>', '&', '"', "'", '/', '=', ' ', '!', '?', '-', '[', ']', '\0', '\u0001', '\u001f', '\ufffe', '\uffff', 'x', '<!', '<!--', '-->', '</', '<?xml ?>', ']]>', '\n', '<![CDATA[', '<a/>', ':', '1', '×']) + text.slice(at + (what === 3 ? 0 : 1)));
        }
        for (const one of [...Array.from({ length: 40 }, () => bad())]) { save('reference', `<a>${one}</a>`); save('reference', `<a b="${one}"/>`); }
        // The first and last characters of each range that names may have, and those beside them.
        const edges = [0x2d, 0x2e, 0x2f, 0x30, 0x39, 0x3a, 0x3b, 0x40, 0x41, 0x5a, 0x5b, 0x5f, 0x60, 0x61, 0x7a, 0x7b, 0xb6, 0xb7, 0xb8, 0xbf, 0xc0, 0xd6, 0xd7, 0xd8, 0xf6, 0xf7, 0xf8, 0x2ff, 0x300, 0x36f, 0x370, 0x37d, 0x37e, 0x37f, 0x1fff, 0x2000, 0x200b, 0x200c, 0x200d, 0x200e, 0x203e, 0x203f, 0x2040, 0x2041, 0x206f, 0x2070, 0x218f, 0x2190, 0x2bff, 0x2c00, 0x2fef, 0x2ff0, 0x3000, 0x3001, 0xd7ff, 0xe000, 0xf8ff, 0xf900, 0xfdcf, 0xfdd0, 0xfdef, 0xfdf0, 0xfffd, 0xfffe, 0xffff, 0x10000, 0xeffff, 0xf0000, 0x10ffff];
        for (const c of edges) for (const form of [c => `<${c}/>`, c => `<a${c}/>`, c => `<a>${c}</a>`]) save('edge', form(String.fromCodePoint(c)));
        for (const c of [...edges, 8, 9, 10, 11, 12, 13, 14, 31, 32, 0xd800, 0xdfff, 0x110000]) save('number', `<a>&#${c};&#x${c.toString(16)};</a>`);
        for (const depth of [255, 256, 257, 300]) for (const last of ['', '<b/>', 'x']) save('deep', '<a>'.repeat(depth) + last + '</a>'.repeat(depth));
        // Beginnings, ends and document types, right and just wrong.
        for (const text of ['', ' ', '\ufeff<a/>', '\ufeff\ufeff<a/>', '\ufeff', '\ufeff <a/>', ' \ufeff<a/>', '\ufeff<?xml version="1.0"?><a/>', ' <?xml version="1.0"?><a/>', '<?xml?><a/>', '<?xml ?><a/>', '<?XML version="1.0"?><a/>', '<a><?xMl x?></a>', '<?xml-x?><a/>',
            '<?xml version="1.0" version="1.0"?><a/>', '<?xml encoding="x"?><a/>', '<?xml version="1."?><a/>', '<?xml version="1.12"?><a/>', '<?xml version="1.1x"?><a/>', '<?xml version="2.0"?><a/>', '<?xml version=""?><a/>', '<?xml version="1.0"encoding="a"?><a/>', '<?xml version="1.0" encoding=""?><a/>', '<?xml version="1.0" encoding="1a"?><a/>', '<?xml version="1.0" encoding="_"?><a/>', '<?xml version="1.0" encoding="a:"?><a/>',
            '<?xml version="1.0" standalone="yes" encoding="a"?><a/>', '<?xml version="1.0" standalone="maybe"?><a/>', '<?xml version="1.0" standalone="yesx"?><a/>', '<?xml version="1.0" standalone="YES"?><a/>', '<?xml version=\'1.0"?><a/>', '<?xml version="1.0" ? ><a/>', '<?xml version="1.0"', '<?xml', '<?xml ', '<?xml versio="1.0"?><a/>', '<?xml version "1.0"?><a/>',
            '<!DOCTYPE>', '<!DOCTYPE a><a/>', '<!DOCTYPE a>', '<!DOCTYPEa><a/>', '<!doctype a><a/>', '<!DOCTYPE a><!DOCTYPE a><a/>', '<a/><!DOCTYPE a>', '<a><!DOCTYPE a></a>', '<!DOCTYPE a []><a/>', '<!DOCTYPE a [<!ENTITY b "c">]><a>&b;</a>', '<a>&#x100000041;</a>', '<a>&#4294967361;</a>', '<!DOCTYPE a [<a/>', '<!DOCTYPE a SYSTEM "x" [ <a/>', '<!DOCTYPE a SYSTEM><a/>', '<!DOCTYPE a SYSTEM "x"><a>&b;</a>', '<!DOCTYPE a SYSTEM "x"><a b="&b;"/>', '<!DOCTYPE a SYSTEM"x"><a/>', '<!DOCTYPE a SYSTEM "x""y"><a/>', '<!DOCTYPE a SYSTEM "x" "y"><a/>', '<!DOCTYPE a SYSTEM "x" y><a/>', '<!DOCTYPE a SYSTEMX "x"><a/>', '<!DOCTYPE a PUBLIC "x"><a/>', '<!DOCTYPE a PUBLIC "x""y"><a/>', '<!DOCTYPE a PUBLIC "{" "y"><a/>', '<!DOCTYPE a PUBLIC "a\tb" "y"><a/>', '<!DOCTYPE a PUBLIC "a\nb" "y"><a/>', '<!DOCTYPE a PUBLIC "é" "y"><a/>', '<!DOCTYPE a PUBLIC \'a"b\' "y"><a/>', '<!DOCTYPE a SYSTEM "x" []><a/>', '<!DOCTYPE a SYSTEM "x"[]><a/>', '<!DOCTYPE a[]><a/>', '<!DOCTYPE 1><a/>', '<!DOCTYPE a b><a/>', '<!DOCTYPE a ><a/>', '<!DOCTYPE a SYSTEM "x>',
            '<a/>x', '<a/>&#32;', '<a/><b/>', '<a></a></a>', '</a>', '<a/><![CDATA[]]>', '<![CDATA[]]><a/>', 'x<a/>', '<a><![CDATA[</a>', '<a><![cdata[]]></a>', '<a><![CDATA[]]]]></a>', '<a><![CDATA[]]]></a>', '<a>]]&gt;</a>', '<a>]]></a>', '<a>]>]</a>', '<a><!- x --></a>', '<a><!--x---></a>', '<a><!----></a>', '<a><!--->--></a>', '<a><!-- -- --></a>', '<a><??></a>', '<a><?b??></a>', '<a><?b ??></a>', '<a><?b?x?></a>', '<a><? b?></a>', '<a b/>', '<a b=/>', '<a b="1"c="2"/>', '<a b="1" b="1"/>', '<a b="<"/>', '<a b=">"/>', '<a / >', '<a/ >', '< a/>', '<a></ a>', '<a></a b="">', '<a></A>', '<a></ab>', '<ab></a>', '<a \t\r\n/>', '<a b="\r\n\n\r\t"/>', '<a>\r\r\n\n\r</a>', '<a><![CDATA[\r\n\r&lt;]]>\r</a>', '<a>x<!--y-->z</a>', '<a>x<?y?>z<![CDATA[w]]></a>', '<a><![CDATA[]]></a>',
            `<a ${Array.from({ length: 9 }, (_, i) => `b${i}=''`).join(' ')} b8=''/>`, `<a ${Array.from({ length: 8 }, (_, i) => `b${i}=''`).join(' ')} b0=''/>`, `<a ${Array.from({ length: 12 }, (_, i) => `b${i}=''`).join(' ')}/>`]) save('form', text);
    },
    nanopb(folder) {
        const next = random(10171);
        let count = 0;
        const save = (name, ...parts) => fs.writeFileSync(path.join(folder, `${name}-${count++}`), Buffer.concat(parts.map(part => Buffer.from(part))));
        // A number in as few bytes as it needs, now and then in more.
        const varint = (value, more = next(12) ? 0 : 1 + next(3)) => {
            const out = [];
            let left = BigInt.asUintN(64, BigInt(value));
            do { out.push(Number(left & 127n) | 128); left >>= 7n; } while (left);
            for (let i = 0; i < more && out.length < 10; i++) out.push(128);
            out[out.length - 1] &= 127;
            return Buffer.from(out);
        };
        const number = () => [() => next(3), () => next(128), () => 1n << BigInt(next(64)), () => (1n << BigInt(next(64))) - 1n, () => -1 - next(300), () => BigInt(next(2 ** 31)) * BigInt(next(2 ** 31))][next(6)]();
        const bytes = size => Buffer.from(Array.from({ length: size }, () => next(3) ? next(256) : 0));
        const tag = (field, kind) => varint(BigInt(field) << 3n | BigInt(kind));
        const long = (field, data) => Buffer.concat([tag(field, 2), varint(data.length), data]);
        const row = make => Buffer.concat(Array.from({ length: next(5) ? next(6) : 40 + next(40) }, make));
        const inner = () => row(() => [() => Buffer.concat([tag(1, 0), varint(number())]), () => Buffer.concat([tag(2, 0), varint(number())]), () => long(2, row(() => varint(number()))), () => unknown()][next(4)]());
        const unknown = () => { const field = [6, 13, 14, 16, 2047, 2048, 536870910][next(7)]; return [() => Buffer.concat([tag(field, 0), varint(number())]), () => Buffer.concat([tag(field, 1), bytes(8)]), () => long(field, bytes(next(20))), () => Buffer.concat([tag(field, 5), bytes(4)])][next(4)](); };
        const fields = [
            () => Buffer.concat([tag([1, 2, 536870911][next(3)], 0), varint(number())]), () => Buffer.concat([tag(3, 5), bytes(4)]), () => Buffer.concat([tag(4, 1), bytes(8)]),
            () => long(5, bytes(next(9) ? next(12) : 126 + next(4))), () => long(7, inner()), () => long(7, inner()), () => long(8, row(() => varint(number()))), () => Buffer.concat([tag(8, 0), varint(number())]),
            () => Buffer.concat([tag(9, 5), bytes(4)]), () => Buffer.concat([tag(10, 1), bytes(8)]), () => long(11, bytes(4 * next(5) + (next(8) ? 0 : 1 + next(3)))), () => Buffer.concat([tag(11, 5), bytes(4)]),
            () => long(12, bytes(8 * next(5) + (next(8) ? 0 : 4))), () => Buffer.concat([tag(12, 1), bytes(8)]), () => long(15, inner()), () => long(15, inner()), unknown,
        ];
        const message = () => Buffer.concat(Array.from({ length: next(12) }, () => fields[next(fields.length)]()));
        for (let i = 0; i < 400; i++) save('whole', message());
        for (let i = 0; i < 300; i++) {
            const data = message(), what = next(3);
            if (!data.length) continue;
            if (what === 0) save('cut', data.subarray(0, next(data.length)));
            else if (what === 1) save('extra', data, [next(256)]);
            else { data[next(data.length)] = [0, 0x80, 0xff, 0x7f, next(256)][next(5)]; save('changed', data); }
        }
        // No field has number 0, and what is inside a message does not go on after it.
        for (const data of [[0, 1], [1, 1, 2, 3, 4, 5, 6, 7, 8], [2, 0], [2, 1, 9], [5, 1, 2, 3, 4], [58, 2, 18, 3, 8, 1, 8, 1], [58, 2, 18, 5, 8, 1, 8, 1, 8, 1], [58, 1, 8, 1], [122, 3, 13, 1, 2, 3, 4, 5]]) save('small', data);
        // Every field as every type.
        for (const field of [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 15]) for (let kind = 0; kind < 8; kind++) for (const data of [[0], [8, 1, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0, 0]]) save('type', tag(field, kind), data);
        // Numbers of 9, 10 and 11 bytes, as a value, a length, a tag and in a row.
        for (const end of [[127], [128, 1], [128, 2], [255, 1], [128, 0], [255, 127], [128, 128, 0]]) for (const fill of [128, 255]) {
            const long = [...Array(8).fill(fill), ...end];
            save('long', [8], long); save('long', [104], long); save('long', [42], long); save('long', long, [1]); save('long', [66, long.length], long);
        }
        // Tags and lengths about 32 bits, and those that are a negative number of 32.
        for (const value of [0xffffffffn, 0xfffffff8n, 0x100000000n, 0x100000008n, 0x7ffffff8n, -8n, -1n, 0xffffffff80000000n, 0xffffffff7ffffff8n, 0n, 7n]) { save('wide', varint(value, 0), [1, 0, 0, 0, 0, 0, 0, 0]); save('wide', [42], varint(value, 0), [1, 2]); save('wide', [106], varint(value, 0)); }
    },
    msgpack(folder) {
        const next = random(10161);
        let count = 0;
        const save = (name, ...parts) => fs.writeFileSync(path.join(folder, `${name}-${count++}`), Buffer.concat(parts.map(part => Buffer.from(part))));
        const big = (value, size) => { const out = Buffer.alloc(8); out.writeBigUInt64BE(BigInt.asUintN(64, BigInt(value))); return out.subarray(8 - size); };
        // A first byte and a number after it, sometimes a longer one than it must be. `firsts` are those of 1, 2 and 4 bytes.
        const sized = (value, small, firsts) => {
            if (small !== null && next(6)) return [small | value];
            const fits = [1, 2, 4].map((size, i) => [size, firsts[i]]).filter(([size, first]) => first && value < 256 ** size);
            const [size, first] = fits[next(5) ? 0 : next(fits.length)];
            return Buffer.concat([[first], big(value, size)].map(part => Buffer.from(part)));
        };
        const words = ['', 'k', 'key', 'kon', 'ê', 'chào', '日本', '😀', 'a'.repeat(31), 'b'.repeat(32), 'c'.repeat(300)];
        const text = () => { const data = next(8) ? Buffer.from(words[next(words.length)]) : Buffer.from([next(256), next(256)]); return [sized(data.length, data.length < 32 ? 0xa0 : null, [0xd9, 0xda, 0xdb]), data]; };
        const bytes = size => Buffer.from(Array.from({ length: size }, () => next(3) ? next(256) : 0));
        const value = deep => {
            const kind = next(deep > 5 ? 9 : 12);
            if (kind === 0) return [[[next(128), 224 + next(32), 0xc0, 0xc2, 0xc3][next(5)]]];
            if (kind < 3) { const size = [1, 2, 4, 8][next(4)]; return [[(next(2) ? 0xcc : 0xd0) + Math.log2(size)], next(3) ? bytes(size) : Buffer.from([[0x80, 0x7f, 0xff, 0][next(4)], ...Array(size - 1).fill([0, 255][next(2)])])]; }
            if (kind === 3) return next(2) ? [[0xca], bytes(4)] : [[0xcb], next(2) ? bytes(8) : (() => { const out = Buffer.alloc(8); out.writeDoubleBE([0.5, -0, 1e40, 1 / 3, Infinity, NaN, 16777217][next(7)]); return out; })()];
            if (kind < 6) return text();
            if (kind === 6) { const data = bytes(next(5) ? next(40) : 256 + next(9)); return [sized(data.length, null, [0xc4, 0xc5, 0xc6]), data]; }
            if (kind === 7) {
                const size = [1, 2, 4, 8, 16][next(5)], open = next(2), length = open ? next(20) : size;
                return [open ? sized(length, null, [0xc7, 0xc8, 0xc9]) : [0xd4 + Math.log2(size)], [next(256)], bytes(length)];
            }
            // Times, right and with too many parts of a second, short and longer than they must be.
            if (kind === 8) {
                const nanos = [0, 1, 999999999, 1000000000, next(1e9)][next(5)], seconds = [0, 1, 2 ** 32 - 1, 2 ** 32, 2 ** 34 - 1, next(2 ** 31)][next(6)];
                const how = next(3);
                if (how === 0) return [[0xd6, 255], big(seconds % 2 ** 32, 4)];
                if (how === 1) return [[0xd7, 255], big(BigInt(nanos) << 34n | BigInt(seconds), 8)];
                return [[0xc7, 12, 255], big(nanos, 4), next(2) ? big(-seconds - 1, 8) : big(next(2) ? seconds : 2 ** 34 + seconds, 8)];
            }
            const map = kind > 10, size = next(9) ? next(6) : 15 + next(3), inside = [];
            for (let i = 0; i < size; i++) inside.push(...map ? next(4) ? text() : value(deep + 1) : [], ...value(deep + 1));
            return [sized(size, size < 16 ? map ? 0x80 : 0x90 : null, map ? [0, 0xde, 0xdf] : [0, 0xdc, 0xdd]), ...inside];
        };
        const whole = () => Buffer.concat([[0x93], ...value(1), ...value(0), ...value(0)].map(part => Buffer.from(part)));
        for (let i = 0; i < 160; i++) save('whole', ...value(0));
        for (let i = 0; i < 100; i++) save('three', whole());
        for (let i = 0; i < 160; i++) {
            const data = whole(), what = next(3);
            if (what === 0) save('cut', data.subarray(0, next(data.length)));
            else if (what === 1) save('extra', data, [next(256)]);
            else { data[next(data.length)] = [0xc1, 0xdd, 0xdf, 0xc9, 0xdb, 0x9f, 0x8f, next(256)][next(8)]; save('changed', data); }
        }
        // One inside the other, as deep as is read and one more, and an empty one inside those.
        for (const size of [255, 256, 257]) for (const open of [[0x91], [0x81, 1], [0x81], [0xdc, 0, 1]]) for (const last of [[1], [0x90], [0x80]]) save('deep', ...Array(size).fill(open), last, ...open.length === 1 && open[0] === 0x81 ? Array(size).fill([2]) : []);
        for (const first of [0xdd, 0xdf, 0xc6, 0xc9, 0xdb]) for (const size of [[255, 255, 255, 255], [128, 0, 0, 0], [0, 0, 0, 4], [0, 0, 0, 3], [0, 0, 0, 2], [0, 0, 0, 1], [0, 0, 0, 0]]) save('huge', [first], size, [0, 0, 0]);
        for (let first = 0; first < 256; first++) save('first', [first], bytes(next(12)));
        for (const number of [0, 1, 126, 127, 128, 129, 254, 255]) save('number', [0xd4, number, 7]);
    },
    md4c(folder) {
        // The tables are still those of its source.
        if (folder) execFileSync(process.execPath, [path.join(__dirname, 'md4c/tables.js'), fetched, '--check']);
        const next = random(10198), pick = list => list[next(list.length)], many = (count, make) => Array.from({ length: count }, make);
        const words = ['a', 'b', 'foo', 'é', '日本', 'x1', 'ß', '😀', '«', '—', '1', 'http://a.b', 'A', 'SS'];
        const marks = ['*', '**', '***', '_', '__', '___', '*', '**', '_', ' ', ' ', ' ', '.', ',', '(', ')', '"', "'", '~~', '~', '-', '\\*', '\\_', '\\a', '\\\\', '&', '&amp;', '&copy;', '&#65;', '&#x1F600;', '&#0;', '&nope;', '&ngE;', '&lt;b&gt;',
            '`', '``', '` `', '<b>', '</b>', '<b c="d">', '<b c>', '<!-- d -->', '<!-->', '<?e?>', '<!F g>', '<![CDATA[h]]>', '<', '>', '<a:b>', '<http://a.b?c=d&e>', '<a@b.c>', '<a@b_c>', '[', ']', '![', '](', '](/u)', '](/u "t")', "](/u 't')", '](/u (t))',
            '](<u v>)', ']()', '](<>)', '](a(b)c)', '](a\\)b)', '](u"t")', '][foo]', '][]', '[foo]', '[Foo]', '![foo]', '[ẞ]', '[ss]', '[no]', '!', '#', '  \n', '\\\n', '\n', '\n', '\t', '\u00a0', '=', '+', ':', '/', '%20', '"&quot;'];
        const line = (size = 1 + next(9)) => many(size, () => next(2) ? pick(words) : pick(marks)).join('');
        const flat = size => line(size).replace(/\n/g, ' ');
        // A block as lines, so that others can hold it.
        const block = depth => pick([
            () => line().split('\n'), () => line().split('\n'), () => line(14).split('\n'),
            () => [pick(['#', '##', '######', '#######', '# ', '#\t']) + ' ' + flat() + pick(['', '', ' #', ' ##  ', '#', ' \\#'])],
            () => [...line().split('\n'), pick(['===', '=', '---', '-', '--- ', '   ===', '    ===', '== =', '- - -'])],
            () => [pick(['***', '---', '___', ' * * *', '- - -', '_ _ _ _', '**', '--', '+++', '   ***', '    ***', '***a', '*-*'])],
            () => many(1 + next(4), () => next(5) ? '    ' + pick(['a', ' b', '*c*', '<d>', '- e', '&amp;']) : pick(['', '  ', '      '])),
            () => { const mark = pick(['```', '~~~', '````', ' ~~~', '  ```']); return [mark + pick(['', '', 'js', ' a b', ' &amp;\\*', ' a`b', ' é']), ...many(next(4), () => pick(['a', '', '  b', '    c', '~~~a', '``', '<&>', '> d'])), ...next(5) ? [pick([mark, mark, mark + ' ', mark + '~', '    ' + mark, mark.trim().slice(1), mark + 'x'])] : []]; },
            () => pick([['<div>', '*a*', '</div>'], ['<div', 'a>'], ['<!-- a', '', '*b* -->', 'c'], ['<pre>', '', 'a', '</pre> b'], ['<script>', 'a', '', '</script>'], ['<?a', '', '?>'], ['<!A', '>'], ['<![CDATA[', '', ']]>'], ['<b>', '*a*'], ['<b> c', '*a*'], ['</b >'], ['a', '<b>'], ['a', '<div>'], ['  <!-- a -->*b*'], ['<TEXTAREA>', '', 'x</style>'], ['<h1/>', 'a'], ['<hr2>'], ['<a href="b">'], ['</pre>', 'a', '', 'b'], ['    <div>']]),
            () => [pick(['[foo]: /url', '[foo]: <my url> "a"', "[foo]:\n/url\n'a\nb'", '[Foo]: /two', '[ẞ]: /s', '[foo]: /url "a" b', '[foo]: /url\n"a" b', '[bar]: #\n[foo]: x', '[no\\]: a', '[]: a', '[foo]:', '[foo]: <>', '[a\nb]: c', '[foo]: a\\*b&amp;"c"', ' [foo] : /url', '   [foo]: /url', '[foo]: /u (t\\)t)', '[foo]: /url\n===', '[foo]: /url\nb\n===', '[[foo]: a'])].flatMap(text => text.split('\n')),
            () => { const count = 1 + next(4), cells = () => many(count, () => ' ' + many(1 + next(3), () => pick(['a', 'b', '*c*', '**d**', 'é', '\\|', '&amp;', '-'])).join('') + ' ').join('|'); const edge = pick([['|', '|'], ['|', '|'], ['', count > 1 ? '' : '|'], ['|', '']]);
                return [edge[0] + cells() + edge[1], edge[0] + many(count, () => pick(['-', '---', ':--', '--:', ':-:', ' --- '])).join('|') + edge[1], ...many(next(4), () => pick([edge[0] + cells() + edge[1], cells(), 'a', '| a', '|', '| | |', '- b', '> c', '|a|b|c|d|e|f|']))]; },
            () => depth > 3 ? ['a'] : blocks(depth + 1).map(text => (next(12) ? pick(['> ', '> ', '> ', '>', ' > ', '   > ']) : '') + text),
            ...Array(3).fill(() => {
                if (depth > 3) return ['b'];
                const kind = pick(['-', '-', '*', '+', '1.', '1)', '7.', '0.', '123456789.', '1234567890.']), out = [];
                for (let i = 1 + next(4); i; i--) {
                    const mark = next(9) ? kind : pick(['-', '*', '2.', '1)']), gap = pick([1, 1, 1, 1, 2, 3, 4, 5, 6]), pad = next(12) ? mark.length + (gap > 4 ? 1 : gap) : next(6), start = pick(['', '', '', ' ', '  ']);
                    const inner = next(12) ? blocks(depth + 1) : [''];
                    if (!next(4)) inner[0] = pick(['[ ] ', '[x] ', '[X] ', '[x]', '[ ]', '[y] ', '  [x] ', '[x]  ', '[ ]\t']) + inner[0];
                    inner.forEach((text, j) => out.push(j ? text && start + ' '.repeat(pad) + text : start + mark + ' '.repeat(gap) + text));
                    if (!next(3)) out.push('');
                    if (!next(20)) out.push('', '');
                }
                return out;
            }),
        ])();
        const blocks = depth => { const out = []; for (let i = 1 + next(depth ? 3 : 5); i; i--) { out.push(...block(depth)); if (next(3)) out.push(next(9) ? '' : pick(['  ', '\t', '    '])); } return out; };
        const document = () => blocks(0).join('\n') + (next(3) ? '\n' : '');
        const letters = [...Buffer.from('*_`~[]()<>!&;#-+=|:>"\'\\ \t\n\n  1.a/@')];
        const made = [];
        // In these an empty item stands right under a paragraph, or `[X]` alone in a list with empty lines, which md4c takes otherwise than
        // CommonMark. What it does otherwise more often, its shim refuses.
        const strange = ['made-267', 'made-331', 'made-560', 'soup-103'];
        const save = (name, data) => { if (!strange.includes(name)) made.push([name, Buffer.from(data)]); };
        for (let n = 0; n < 900; n++) {
            let text = document();
            if (n % 9 === 1) text = text.replace(/\n/g, '\r\n');
            if (n % 9 === 2) text = text.replace(/\n/g, () => pick(['\n', '\r', '\r\n']));
            if (n % 9 === 3) text = text.replace(/^ {4}/gm, '\t');
            let data = Buffer.from(text);
            if (n % 3 === 0) for (let i = 1 + next(3); i > 0 && data.length; i--) {
                const at = next(data.length), kind = next(3), byte = pick(letters);
                if (kind === 0) data = Buffer.concat([data.subarray(0, at), data.subarray(at + 1)]); else if (kind === 1) data[at] = byte; else data = Buffer.concat([data.subarray(0, at), Buffer.from([byte]), data.subarray(at)]);
            }
            save('made-' + n, data);
        }
        for (let n = 0; n < 500; n++) save('line-' + n, line(2 + next(12)) + (next(2) ? '\n\n[foo]: /url "t"\n[ẞ]: s' : ''));
        for (let n = 0; n < 300; n++) save('soup-' + n, Buffer.from(many(1 + next(30), () => pick(letters))));
        // Each kind of thing alone.
        [
            '#', '# ', '#a', '# a #', '# a#', '# a \\#', '####### a', 'a\n=', 'a\n-', 'a\n = =', 'a\nb\n===', '> a\n===', '- a\n===', '> a\nb', '> - a\nb', '> a\n- b', '>     a\n    b', '- a\n- b', '- a\n\n- b', '- a\n\n  b', '- a\n b', '-a',
            '-  a\n\n  b', '-  a\n\n   b', '- a\n  - b\n    - c\n\n      d\n  e', '- a\n+ b\n* c', '1. a\n2) b', 'a\n1. b', 'a\n2. b', 'a\n- b', '1. a\n1. b\n\n\n1. c', '0. a', '1234567890. a', '- - a', '- 1. - a', '-\n  a', '-\n\n  a',
            '- a\n-\n- b', '* * *', '- * * *', 'a\n***', '--', '    a\n\n\n    b\n\n', '    a\n  b', '\ta', '  \ta', 'a\n    b', '- a\n\n      b', '~~~\na\n~~', '~~~\na\n~~~~', '~~~~\na\n~~~', '~~~ a\nb\n~~~ c', '~~~', '  ~~~\n   a\n a\n ~~~',
            '~~~\na\n    ~~~', '``` a`b\n```', '~~~ a`b ~\n~~~', '<div>\na\n\nb', '<!-- a\n\nb --> c\nd', 'a\n<div>', 'a\n<b>', '<b>\n\na', '<b> a', '</pre>\n\na', '<details>\na', '<detail>\na', '<!A\n\n>a\nb', '<?\n\n?>a\nb', '<![CDATA[\n\n]]>a\nb',
            '[a]: b\n[a]: c\n\n[a]', "[a]: b 'c\nd'\n\n[a]", "[a]: b 'c\n\nd'\n\n[a]", "[a]: b\n'c' d\n\n[a]", "[a]: b 'c' d\n\n[a]", '[a]: <b\n\n[a]', "[a]: b'c'\n\n[a]", 'x\n[a]: b\n\n[a]', '[A  b]: c\n\n[a\nB]', '[ΑΓΩ]: b\n\n[αγω]', '[\\]]: b\n\n[\\]]',
            '[a]\n\n[a]: b', '[a][]\n\n[a]: b', '[a][b]\n\n[a]: c', '[a][b][c]\n\n[b]: d\n[c]: e', '[a] [b]\n\n[b]: c', '[a](\n\n[a]: b', '[a](b c)\n\n[a]: d', '[a]: b\n===\n[a]', '[a]: b\nc\n===\n[a]', '- [a]: b\n\n- [a]',
            ...[997, 998, 999, 1000].map(size => `[${'a'.repeat(size)}]: b\n\n[${'a'.repeat(size)}]`), ...[31, 32, 33].map(size => `[a](${'('.repeat(size)}${')'.repeat(size)})`),
            '[a](b)', "[a](b 'c')", "[a](b\n'c'\n)", '[a](<b c>)', '[a](<b\nc>)', '[a](b(c(d)))', '[a](b(c)', '[a](b\\\\)', '[a](b&auml;)', '[a](bä"\'<)', '[a](b [c)', '[[a](b)](c)', '[![a](b)](c)', '![[a](b)](c)', "![a[b](c)*d*\ne](f 'g')",
            '[a [b](c) d](e)', "[a](b 'c'd')", '[a](b (c(d))', '[a](b (c\\)d))', '[a]()', '[a](<>)', '[a](  b  )', "[a](b'c')", '*[a*](b)', '[*a](b*)', '[a`](b)`', "[a<b c='](d)'>", '[a](b\\)', '[a](b\\*\\a%20%&"[]`|^{}~)', '[a](<b\\>c>)', '[a](<b<c>)',
            '*a*', '**a**', '***a***', '****a****', '*a**', '**a*', '*a **b***', '**a *b***', '***a* b**', '***a** b*', '*a*b*', 'a*b*', 'a_b_', '_a_b', '_a_.', '._a_', '*(a)*', '**"a"**b', '* a*', '*a *', '*a\nb*', '*a_b*c_', '**a*b**c*', '*a**b*',
            '**a*b*c**', '*a**b**c*', 'a**"b"**', '*£*a.', '*$*a', '**a ** b**', '_a __b_ c__', '*\u00a0a*', '***a*', '*a***', '*****a*****', '*[a**](b)**', '**a [*b](c)*', '*a _b*_', '__a__b', 'a__"b"__',
            '`a`', '`` a`b ``', '` `` `', '` `', '`a\n  b`', '`a``', '`` ` ` ``', '*a`*`', '\\`a`', '``a` b`` c`', '`a', '`a`` `b``', '`*a*`', '`&amp;`', '`<b>`', '`a\\`', 'a  \nb', 'a \nb', 'a\\\nb', 'a\\', 'a  ', '# a  ', '# a\\', 'a  \n   b', '*a  \nb*', '\\a\\!\\\\',
            '&amp;', '&amp', '&AMP;', '&Amp;', '&CounterClockwiseContourIntegral;', '&acE;', '&zwnj;', '&AElig;', '&#1234567;', '&#12345678;', '&#xabcdef;', '&#x1234567;', '&#x;', '&#;', '&#x110000;', '&#xd800;', '&#x10FFFF;', '&a;', '&zzz;', '&ThickSpace;x', '&amp;amp;',
            '<a@b.c>', '<a@b-.c>', '<a@-b.c>', '<a@b.>', ...[63, 64].map(size => `<a@${'b'.repeat(size)}>`), '<ab:>', '<a:>', '<a+.-1:b>', ...[31, 33].map(size => `<${'a'.repeat(size)}:b>`), '<a:b c>', '<ab:b<c>', '<AB:\\b>', '<a>', '<a/>', '<a />', '<a b=c/>',
            "<a b = 'c'\nd>", "<a b='c'd>", '<1>', '<a-1>', '</a >', '</a b>', '<a_b>', '<a :b_.-c=d>', '<a\n b>', 'a<!--b-->c', 'a<!-- b -- c -->', 'a<!--->b-->', 'a<!---->b', 'a<!-- b\nc -->', 'a<?b?c?>', 'a<!B c>d', 'a<![CDATA[b]]]>c', 'a<!-- b', 'a<!-- b\n<!-- c -->',
            'a|b\n-|-', '|a|\n|-|\n|b|c|', '|a|\n|-|\n\nb', 'a\nb|c\n-|-', '|a|b|\n|:-|-:|\n|c', '|a|\n|:-:|\nb\n> c', '|a|\n-', 'a\n|-|', '|a\\|b|\n|-|', '|a\\\\|b|\n|-|-|', '|a|\n|--:|\n|b|\n|c|', '- |a|\n  |-|\n  |b|\nc', '|*a|b*|\n|-|-|', '|a|\n|- -|', '|a|b|\n|- -|', 'a|b\n- -|-', 'a\n:-:', 'a\n:-', 'a\n-:',
            '|a|\n|:|', '|a|\n| :-- |', '|a|\n|-|\nb\n---', '~~a~~', '~a~', '~~a~', '~~~a~~~', 'a ~~b c~~ d', 'a ~~~b~~~', 'a***b***c', '**a*b* c*', '~~a\nb~~', '*~~a~~*', '~~a *b~~ c*', '~a ~~b~ c~~', '~a ~b~', '- [ ] a', '- [x] a', '- [X]  a', '- [y] a', '- [x]a', '- [x]', '1. [x] a\n2. b',
            '[x] a', '- a\n- [x] b\n\n- [ ] c', '- b\n\n  [x] a', '- # [x] a', '-   [x] a', '-\n  [x] a', 'a\n<details>\nb', `[${'é'.repeat(600)}]: b\n\n[${'é'.repeat(600)}]`, "[a]: <b>'c'\n\n[a]", "[a](<b>'c')", ...['\u1680', '\u2000', '\u200a', '\u202f', '\u205f', '\u3000'].flatMap(white => [`*${white}a*`, `*a${white}*`]),
            'a\0b', 'a\r\rb', 'a\r\nb', '- a\n\n\tb', '>\ta', 'é*a*é', 'a*é*', 'a\u2028b', '', '\n', ' \n ',
        ].forEach((text, n) => save('kind-' + n, text));
        for (const [name, data] of made) if (folder) fs.writeFileSync(path.join(folder, name), data);
        return made;
    },
    libyaml(folder) {
        const next = random(10191), pick = list => list[next(list.length)];
        const plains = ['a', 'b c', '12', '-7', '+3', '0x1F', '0o17', '012', '1.5', '-1.25e+3', '.5', '5.', '1e9', '1e400', '.inf', '-.Inf', '+.INF', '.nan', '.NaN', 'true', 'False', 'TRUE', 'null', '~', 'Null', 'no', 'yes', 'nUll', '1_0', '0x', '0o8', '0xg', '1e', '1e+', '-', '--', '-a', '?a', ':a', 'a:b', 'a#b', 'a - b', "it's", 'a"b', 'é', '日本', '😀', 'http://x.y/z?a=b&c', '9223372036854775807', '9223372036854775808', '-9223372036854775808', '-9223372036854775809', '18446744073709551616', '0x7fffffffffffffff', '0x8000000000000000', '0x20000000000001', '0x20000000000003', '9007199254740993', '...a', '---a', '1..2', '+.5', '-.5e-3', '0.1', 'a%b', 'a@b', 'a!b', 'a&b', 'a*b', 'a|b', 'a>b', 'a\\b'];
        const names = ['a', 'b', 'x-1', 'Y_2', '0'];
        const tags = ['!', '!!str', '!!int', '!!null', '!!float', '!!bool', '!!map', '!a', '!a/b?c=d', '!<tag:x,2000:y>', '!<!z>', '!a%20b', '!%C3%A9', '!%c3x', '!k!z', '!!', '!<>', '!%zz', '!%c0%80', '!a,b'];
        const comment = () => next(6) ? '' : pick([' # note', ' #', ' # a: b', '  # é']);
        const quoted = () => next(2)
            ? "'" + pick(['', 'a', "a''b", 'a: b', ' a ', '#', "''", 'a\n\n  b', 'a\n b', ' \n a', 'é', '\\n', 'a \n  b ', '12', 'true']) + "'"
            : '"' + pick(['', 'a', '\\n\\t', '\\"', '\\\\', '\\x41\\u00e9\\U0001F600', '\\0', '\\a\\b\\e\\f\\v\\r\\ \\/', '\\N\\_\\L\\P', 'a\\\n   b', 'a\n b', 'a\n\n\n b', ' a \n  b ', '\\u2028x', 'a \\\n b', 'a\\\n\n b', '12', '\\x7f', '\\ud800', '\\U00110000', '\\q', '\\x4', "'"]) + '"';
        const props = () => next(8) ? '' : pick([() => '&' + pick(names) + ' ', () => pick(tags) + ' ', () => '&' + pick(names) + ' ' + pick(tags) + ' ', () => pick(tags) + ' &' + pick(names) + ' '])();
        const flow = depth => {
            const kind = next(depth > 3 ? 5 : 9), sp = () => pick(['', '', ' ', ' ', '\n ', '  ', ' #c\n  ', '\t']);
            if (kind < 3) return props() + pick(plains.filter(t => !/^[-?:]?$/.test(t)));
            if (kind === 3) return props() + quoted();
            if (kind === 4) return next(3) ? pick(plains) : '*' + pick(names);
            const items = Array.from({ length: next(4) }, () => kind < 7 && next(4) ? flow(depth + 1) : pick([() => flow(depth + 1) + pick([':', ': ', ' : ', ':\n  ']) + pick(['', ' ' + flow(depth + 1)]), () => '? ' + flow(depth + 1) + ' : ' + flow(depth + 1), () => '? ' + flow(depth + 1), () => flow(depth + 1)])());
            const end = items.length && !next(4) ? ',' : '';
            return props() + (kind < 7 ? '[' : '{') + sp() + items.join(sp() + ',' + sp()) + end + sp() + (kind < 7 ? ']' : '}');
        };
        // Lines of a block scalar, sometimes with a number, sometimes with blanks before or after them.
        const scalar = indent => {
            const more = 1 + next(3), pad = ' '.repeat(indent + more), sign = pick(['', '', '-', '+']), digit = next(5) ? '' : String(next(5) ? more : next(4));
            const lines = Array.from({ length: next(6) }, () => pick(['a', 'b c', '', '', ' x', '\ty', '- z', '# no', 'k: v', ' ', '  ', 'é']));
            return pick(['|', '>']) + pick([sign + digit, digit + sign]) + comment() + '\n' + lines.map(line => line === '' && next(3) ? '' : pad + line).join('\n') + (next(6) ? '\n' : '');
        };
        const block = (indent, depth, inMap) => {
            const kind = next(depth > 4 ? 6 : 12), pad = ' '.repeat(indent);
            if (kind < 3) return ' ' + props() + pick(plains) + (next(9) ? '' : '\n' + pad + '  ' + pick(['more', 'd e', '# c', '- f'])) + comment() + '\n';
            if (kind === 3) return ' ' + props() + quoted() + comment() + '\n';
            if (kind === 4) return ' ' + props() + scalar(indent - 1 + next(2));
            if (kind === 5) return next(2) ? ' ' + flow(0) + comment() + '\n' : next(2) ? ' *' + pick(names) + '\n' : comment() + '\n';
            const count = 1 + next(4), isList = kind < 9, at = isList && inMap && next(2) && indent >= 2 ? indent - 2 : indent, inner = ' '.repeat(at), deeper = at + 2 + (next(5) ? 0 : 1);
            let out = '';
            for (let i = 0; i < count; i++) {
                if (!next(8)) out += pick(['\n', inner + '# c\n', '  \n', '# d\n']);
                out += inner;
                if (isList) out += '-' + (next(6) ? block(deeper, depth + 1, false) : '\n');
                else if (!next(6)) out += '?' + block(deeper, depth + 1, true) + (next(3) ? inner + ':' + block(deeper, depth + 1, true) : '');
                else out += props() + (next(4) ? pick(['a', 'b', 'key', 'long key', '12', 'null', 'é', 'a-b', '*a ', '"q"', "'r'", '[f, g]', '{h: i}', '<<']) : pick(plains)) + pick([':', ':', ':', ' :']) + (next(7) ? block(deeper, depth + 1, true) : '\n');
            }
            // The first item on the line of what is around it, for some.
            return at === indent && !inMap && depth && !next(3) ? ' ' + out.slice(at) : pick(['', '', ' ' + props()]) + comment() + '\n' + out;
        };
        const start = () => pick(['---', '---', '--- ', '%YAML 1.1\n---', '%YAML 1.2 # c\n---', '%YAML 1.3\n---', '%TAG !k! tag:k:\n---', '%TAG ! !m\n---', '%TAG !! tag:n%20:\n%TAG !k! !p\n---', '%TAG !k! a\n%TAG !k! b\n---', '%YAML 1.1\n%YAML 1.1\n---', '%FOO x\n---', '%TAG k a\n---', '%YAML 01.1\n---', '%YAML 1.1x\n---', '%YAML 0000000001.1\n---']);
        const document = () => { const text = next(4) ? block(0, 0, false) : next(2) ? ' ' + flow(0) + '\n' : ' ' + pick(plains) + '\n'; return text.replace(/^ (?=\S)/, () => next(2) ? '' : ' '); };
        const stream = () => {
            let out = next(12) ? '' : '\ufeff';
            out += next(3) ? '' : start();
            out += document();
            while (!next(5)) out += pick(['...\n', '...\n...\n', '... # c\n', '']) + pick([start(), start(), '', '---\n']) + pick([document(), document(), '\n', '']);
            return out;
        };
        const save = (name, data) => fs.writeFileSync(path.join(folder, name), data);
        for (let n = 0; n < 700; n++) {
            let text = stream();
            if (n % 9 === 1) text = text.replace(/\n/g, '\r\n');
            if (n % 9 === 2) text = text.replace(/\n/g, () => pick(['\n', '\r', '\r\n', '\x85', '\u2028', '\u2029']));
            let data = Buffer.from(text);
            if (n % 3 === 0) for (let i = 1 + next(2); i > 0 && data.length; i--) {
                const at = next(data.length), kind = next(3), byte = pick([...Buffer.from('-?:,[]{}#&*!|>\'"%@\` \t\n\\a0'), 0x80, 0xef]);
                if (kind === 0) data = Buffer.concat([data.subarray(0, at), data.subarray(at + 1)]); else if (kind === 1) data[at] = byte; else data = Buffer.concat([data.subarray(0, at), Buffer.from([byte]), data.subarray(at)]);
            }
            save('made-' + n, data);
        }
        // Most long ones are refused for something, so each form also stands alone.
        for (let n = 0; n < 500; n++) save('short-' + n, pick([() => props() + quoted(), () => '- ' + props() + quoted() + '\n- ' + props() + pick(plains), () => 'k: ' + props() + scalar(0), () => flow(2), () => 'k:' + block(2, 3, true), () => block(0, 3, false)])());
        // A key is at most 1024 characters long, and on one line.
        for (const size of [1022, 1023, 1024, 1025]) for (const letter of ['k', 'é']) for (const [i, form] of [k => k + ': v', k => '? ' + k + '\n: v', k => '[' + k + ': v]', k => 'a: b\n' + k + ': v', k => '"' + k.slice(2) + '": v', k => '- ' + k + ' : v'].entries()) save('key-' + size + '-' + (letter === 'k' ? 0 : 1) + '-' + i, form(letter.repeat(size)));
        for (const depth of [254, 255, 256, 257]) for (const [i, form] of [d => '['.repeat(d) + ']'.repeat(d), d => '- '.repeat(d) + 'a', d => '- [ '.repeat(d / 2) + ']'.repeat(d / 2), d => Array.from({ length: d }, (_, i) => ' '.repeat(i) + 'a:').join('\n'), d => '{a: '.repeat(d) + 'b' + '}'.repeat(d), d => '- '.repeat(d - 100) + '['.repeat(100) + ']'.repeat(100), d => '? '.repeat(d) + 'a'].entries()) save('deep-' + depth + '-' + i, form(depth));
        // Names: used before they are there, twice, inside themselves, and one of another document.
        ['&a a\n', '- &a x\n- *a', '- *a\n- &a x', '&a [*a]', '- &a x\n- &a y\n- *a', '- &a [&b b, *b]\n- *a\n- *b', '&a a: *a', '&a\na: *a', '- &a\n- *a', '- &a x\n- &a [*a]\n- *a', '--- &a x\n--- *a', '- &a !b\n- *a', '- &a {b: &c [1, 2]}\n- [*a, *c]\n- *a : *c', '- &a x\n- *a y', '- &a x\n- &b *a', '- &a x\n- !b *a', '- &a &b x', '- !a !b x', '*a : b', '- &a a\n- {*a : b, *a: c}',
            'a: |', 'a: >', '|', '>\n', '|\n\n\n', '|+\n\n\n', '|-\n\n a\n\n', '>+\n a\n\n b\n\n\n', '|1\n a', '|1\n  a', '|2\n a', '|0\n a', '|+0\n a', '|10\n a', '|--\n a', '|+1-\n a', '|1+1\n a', 'a:\n  - |\n   x\n    y\n  - z', '|\n\t\n a', '|\n  \n a', '|\n   \n  a', '>\n a\n  b\n c', '>\n a\n\tb\n c', '>\n\n\n a\n\n\n  b\n\n\n c\n', '|\n a\n#b', '|\n a\n---\nb', '|\n---\nb', "'a\n---\nb'", "'a\n--- b'", "'a\n---b'", '"a\n...\nb"', 'a\n---\nb', 'a\n...\nb', 'a\n--- b', 'a\n#b\nc', 'a #b\nc', 'a\n\n\nb', 'a\n\tb', '- a\n\tb', '- a\n \tb', 'a: b\n\tc', 'a:\tb', '-\ta', '-\t- a', '?\ta', '- \t- a', '\ta', 'a:\n\tb', '[\n\ta\n]', '[a\n---\nb]', '[a,\n---\nb]',
            '[?\n a : b]', '{?\n a : b}', '&a? b', '&a?b', '[&a?b]', '&a:b', '[? a, b]', '[? a : b]', '[?]', '[? ]', '[? , a]', '[? : a]', '[: a]', '[a: ]', '[a:]', '[a: , b]', '["a":b]', '["a" :b]', '[[a]:b]', '[a : b, c : d]', '[a, , b]', '[, a]', '[a,]', '[,]', '{,}', '{a, b}', '{a: b c: d}', '{a:}', '{a: }', '{: a}', '{? }', '{?}', '{? : a}', '{? a}', '{? a, ? b : c}', '{a: b: c}', '{a}: b', '[a]: b', '[a]: [b]: c', '{a: b', '[a', 'a]', ']', '}', ',', '[a}', '{a]', '[-]', '[- a]', '[-a]', '[a: b: c]', '[a\nb: c]', '[a\n: c]', '{a\n: c}', '{"a"\n: c}', "{'a'\n:c}", '[http://a.b]', '[a:b]', '[a:,b]', '{a:,b: c}', '[a:?]', '[a:[b]]', '[|, >]', '[%a]', '[a %b]', '[@]', '[#a\n]', '[a#b]', '[a #b\n]',
            'a:\n  b: [c\nd, e]', 'a:\n- b\n-\nc: d', '!!int "12"', '!!null ""', "!!bool 'true'", '"\\_"', 'a: b\n c: d', 'a: b: c', 'a:\n- b\n- c\nd: e', 'a:\n - b\n- c', '- a\n b: c', '- a\nb: c', '- a: b\n  c: d\n -  e', '- a: b\n   c: d', 'a:\n  b: c\n d: e', 'a:\nb:\n', 'a\nb: c', 'a: "b"\n"c": d', "'a' b: c", '"a": b', '"a"b: c', '? a\n? b\n', '? a\n: b\n? c', ': a', ': a\n: b', '? - a\n  - b\n: - c', '? a: b\n: c: d', '?', '? \n: ', '? |\n a\n: |\n b', '- - - a\n    - b\n  - c\n- d', '-\n- a\n-\n', '- -', '- ?', '- :', '- ? a\n  : b', 'a: - b', 'a: ? b', '- a: - b', 'a: &b\n  c: d', 'a: &b\n- c', '&a - b', '&a\n- b', '!a\n- b', '!a - b', '&a b: c', '&a [b]: c', 'a: !b', 'a: !b\nc: d', '!a', '&a', '&a &b c', 'a: &b c: d',
            '%', '%YAML', '%YAML 1', '%YAML 1.', '%YAML 1.1', '%YAML 1.1\na', '%YAML 1.1\n--- a\n%YAML 1.1\n---\nb', 'a\n%YAML 1.1\n---\nb', '%TAG', '%TAG !', '%TAG ! ', '%TAG !a a\n---', '%TAG !a! \n---', '%TAG !a! b c\n---', '%TAG !a! b #c\n---\n!a!d e', '%TAG ! a\n---\n- !b c\n- !<!b> c\n- ! c', '--- |\n a\n...\n', '---a', '--- a\n---\n--- b', '---\n---\n', '---\n...\n---\n', '...', '...\n...', '... a', '---\n... \n', '--- - a', '--- a: b', '--- # c\na', '...\na', '\ufeffa', '\ufeff\ufeffa', 'a\n\ufeffb', 'a\n---\n\ufeffb', '\ufeff%YAML 1.1\n---\na', ' \ufeffa', '\x07', 'a\x7f', '\x85', '\x80', '\ufffe', '\uffff', '\u2028a', 'a\u2028b', 'a\u2028\u2029b', '"a\u2028\u2029b"', '|\n a\u2028 b\u2029\n', '>\n a\u2028 b\n c\u2029 d', 'a\x85b', '', '\n', '#', '# a', ' ', '\r', '\r\n', 'a\rb', '-', '--', '?a', ':a', '-a', '@', '\`', '%a', ' %a', '#a\n%YAML 1.1\n---\nb'].forEach((text, n) => save('case-' + n, text));
    },
    yyjson(folder) {
        const next = random(10156), pick = list => list[next(list.length)];
        const space = () => next(5) ? '' : pick([' ', '\n', '\t', '\r', '  \n', ' \r\n\t']);
        const whole = [0n, 1n, 9n, 10n, 2n ** 53n - 1n, 2n ** 53n, 2n ** 53n + 1n, 2n ** 63n - 1n, 2n ** 63n, 2n ** 63n + 1n, 2n ** 64n - 1n, 2n ** 64n, 10n ** 19n, 10n ** 20n, 99999999999999999999n];
        const number = () => pick([
            () => `${next(2) ? '-' : ''}${pick(whole)}${pick(['', '', '', '.0', 'e0', 'e1', '.5'])}`,
            () => `${next(2) ? '-' : ''}${next(1000)}`,
            () => `${next(2) ? '-' : ''}${next(20)}.${next(100000)}${next(3) ? '' : `${pick(['e', 'E'])}${pick(['', '+', '-'])}${next(320)}`}`,
            () => pick(['0.0', '-0', '-0.0', '1e308', '1.8e308', '1e309', '-1e400', '1e-400', '5e-324', '1e00', '01', '1.', '.5', '1e', '1e+', '+1', '-', '- 1', '0x1', '00', '1.e5', 'NaN', 'Infinity', '-01', '0e']),
        ])();
        const letters = ['a', 'b', '"', '\\', '/', '~', '0', '1', '\b', '\f', '\n', '\r', '\t', '\0', '\x01', '\x1f', '\x7f', 'é', '\u2028', '\uffff', '😀', '\ud7ff', '\ue000'];
        const escaped = c => {
            const u = c => Array.from({ length: c.length }, (_, i) => { const h = c.charCodeAt(i).toString(16).padStart(4, '0'); return `\\u${next(2) ? h : h.toUpperCase()}`; }).join('');
            const short = { '"': '\\"', '\\': '\\\\', '/': '\\/', '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t' }[c];
            if (short && next(4)) return short;
            return c < ' ' || '"\\'.includes(c) || !next(4) ? u(c) : c;
        };
        const quoted = () => `"${Array.from({ length: next(next(4) ? 4 : 20) }, () => escaped(pick(letters))).join('')}"`;
        const value = depth => {
            const kind = next(depth > 5 ? 5 : 8);
            if (kind < 2) return number();
            if (kind === 2) return pick(['true', 'false', 'null']);
            if (kind < 5) return quoted();
            const open = kind === 5, count = next(5);
            const items = Array.from({ length: count }, () => `${space()}${open ? '' : `${quoted()}${space()}:${space()}`}${value(depth + 1)}${space()}`);
            return `${open ? '[' : '{'}${count ? items.join(',') : space()}${open ? ']' : '}'}`;
        };
        // Half of them are right; a number that is none makes the rest wrong, so most take only right ones.
        const good = text => { try { JSON.parse(text); return true; } catch { return false; } };
        const made = () => { let text; do { text = `${space()}${value(0)}${space()}`; } while (next(8) && (!good(text) || text.length < 8)); return text; };
        const wrong = ['', ' ', '[', ']', '{', '}', '[1,]', '{"a":1,}', '{"a"}', '{"a":}', '{,}', '[,]', '[1 2]', '1 2', '[]]', 'tru', 'truex', 'nul', 'True', '"', '"\\', '"\\x"', '"\\u12"', '"\\u12G4"', '"\\ud800"', '"\\udc00"',
            '"\\ud800\\u0041"', '"\\ud800x"', '"\\ud83d\\ude00"', '"a\nb"', '"\t"', '//1\n1', '/**/1', "'a'", '\ufeff1', '{a:1}', '{"a":1 "b":2}', '{"a" 1}', '{1:1}', '1\0', '\v1', '"\x7f"', '"\x1f"', '"\x01"',
            '"\\ud800\\udb00"', '"\\ud800\\udbff"', '"\\udbff\\udfff"', '"\\ud800\\ue000"', ...whole.flatMap(n => [`${n}`, `-${n}`])];
        wrong.forEach((text, n) => fs.writeFileSync(path.join(folder, `wrong-${n}`), text));
        for (const [n, bytes] of [[0x22, 0xff, 0x22], [0x22, 0xc0, 0x80, 0x22], [0x22, 0xed, 0xa0, 0x80, 0x22], [0x22, 0xf4, 0x90, 0x80, 0x80, 0x22], [0x22, 0xe2, 0x82, 0x22]].entries()) fs.writeFileSync(path.join(folder, `bytes-${n}`), Buffer.from(bytes));
        for (const depth of [255, 256, 257, 300]) for (const [open, close] of [['[', ']'], ['{"a":', '}']]) fs.writeFileSync(path.join(folder, `deep-${depth}-${close === ']' ? 0 : 1}`), `${open.repeat(depth)}1${close.repeat(depth)}`);
        for (let n = 0; n < 260; n++) {
            const text = made();
            let data = Buffer.from(text);
            if (n % 4 === 0) for (let i = 1 + next(2); i > 0 && data.length; i--) {
                const at = next(data.length);
                if (next(2)) data = Buffer.concat([data.subarray(0, at), data.subarray(at + 1)]); else data[at] = pick([0x22, 0x5c, 0x2c, 0x3a, 0x5b, 0x5d, 0x7b, 0x7d, 0x30, 0x65, 0x20, 0x80]);
            }
            fs.writeFileSync(path.join(folder, `json-${n}`), data);
        }
        // Pointers: to every value of a document, and then a little wrong.
        for (let n = 0; n < 60; n++) {
            let text; do { text = value(0); } while (!good(text) || typeof JSON.parse(text) !== 'object' || text.length < 12 || text.length > 3000);
            const all = [];
            const walk = (v, at) => { all.push(at); if (v && typeof v === 'object') for (const key of Object.keys(v)) walk(v[key], `${at}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`); };
            walk(JSON.parse(text), '');
            const paths = new Set(Array.from({ length: 5 }, () => pick(all)));
            for (const one of [...paths]) paths.add(pick([one + '/', one + '/0', one + '/00', one + '/-', one + '/99999999999999999999', one.replace('/', ''), one + '/~', one + '/~2', one.replace(/~1/, '/'), one + '/1a', one.slice(0, -1)]));
            [...paths].forEach((one, i) => fs.writeFileSync(path.join(folder, `pointer-${n}-${i}`), `${one}\n${text}`));
        }
        // Behind a digit less than 0 there is a value too, in a list as long as this.
        ['/-', '/.', '/255', '/299', '/300'].forEach((one, i) => fs.writeFileSync(path.join(folder, `long-${i}`), `${one}\n[${Array.from({ length: 300 }, (_, i) => i)}]`));
        ['/a/00', '/a/0', '/a/01', '/a/2', '/a/', '', '/', '/~', '/a/~0', '/~01', '/~1', '/a/18446744073709551616', '/a/-', 'a'].forEach((one, i) => fs.writeFileSync(path.join(folder, `path-${i}`), `${one}\n{"a":[10,11,12],"":1,"~1":2,"/":3}`));
    },
    simdutf(folder) {
        // Text of scalars near the edges of each length, in each encoding, whole and then damaged in one or a few places.
        const next = random(10153), edges = [0, 0x7f, 0x80, 0xff, 0x100, 0x7ff, 0x800, 0xd7ff, 0xe000, 0xfffd, 0xffff, 0x10000, 0x10ffff];
        const scalar = kind => {
            if (kind === 0) return 32 + next(95);
            if (kind === 1) return next(256);
            if (kind === 2) return edges[next(edges.length)];
            const c = next([0x800, 0x10000, 0x110000][next(3)]);
            return c >= 0xd800 && c < 0xe000 ? 0x20ac : c;
        };
        const words = (list, size, big) => {
            const out = Buffer.alloc(list.length * size);
            list.forEach((n, i) => size === 2 ? out[big ? 'writeUInt16BE' : 'writeUInt16LE'](n, i * 2) : out[big ? 'writeUInt32BE' : 'writeUInt32LE'](n, i * 4));
            return out;
        };
        const units = text => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
        // Where a byte at the start of a sequence, or the half of a pair, or a high byte stands wrong.
        const bad = [0x80, 0xbf, 0xc0, 0xc1, 0xc2, 0xe0, 0xed, 0xf0, 0xf4, 0xf5, 0xff, 0xd8, 0xdc, 0x9f, 0xa0, 0x8f, 0x90, 0x11];
        for (let n = 0; n < 400; n++) {
            const text = Array.from({ length: next(n % 4 ? 40 : 300) }, () => String.fromCodePoint(scalar(next(6) ? n % 4 : next(4)))).join('');
            const scalars = Array.from(text, c => c.codePointAt(0)), kind = (n >> 2) % 5;
            let data = [() => Buffer.from(text), () => words(units(text), 2), () => words(units(text), 2, true), () => words(scalars, 4), () => words(scalars, 4, true)][kind]();
            if (n % 3 === 0 && next(2)) data = Buffer.concat([[Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from([0xff, 0xfe]), Buffer.from([0xfe, 0xff]), Buffer.from([0xff, 0xfe, 0, 0]), Buffer.from([0, 0, 0xfe, 0xff])][kind], data]);
            for (let i = n % 3; i > 0 && data.length; i--) {
                const at = next(data.length);
                if (kind > 2 && data.length > 3 && next(2)) words([[0x110000, 0xd800, 0xdfff, 0x10ffff, 0xffffffff][next(5)]], 4, kind > 3).copy(data, at & ~3);
                else if (next(3) === 0) data = Buffer.concat([data.subarray(0, at), data.subarray(at + 1 + next(3))]); else data[at] = bad[next(bad.length)];
            }
            fs.writeFileSync(path.join(folder, `text-${n}`), data);
        }
        [[0xff, 0xfe, 0, 0], [0xff, 0xfe, 0], [0xff, 0xfe], [0xfe, 0xff], [0xfe], [0xef, 0xbb, 0xbf], [0xef, 0xbb], [0, 0, 0xfe, 0xff], [0, 0, 0xfe], [0xc4, 0x80], [0xc3, 0xbf], []].forEach((one, n) => fs.writeFileSync(path.join(folder, `mark-${n}`), Buffer.from(one)));
        // Every beginning of two bytes, with what makes three and four of them, then a letter.
        for (let first = 0xc0; first < 0x100; first++) {
            const parts = [];
            for (const second of [0x20, 0x7f, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0]) for (const more of [[], [0x80], [0xbf, 0xbf], [0x80, 0xc0], [0x7f]]) parts.push(first, second, ...more, 97);
            parts.push(first);
            fs.writeFileSync(path.join(folder, `starts-${first}`), Buffer.from(parts));
        }
    },
    fast_float(folder) {
        // One number in a line. What is hard are the middles between two floats, which only all digits decide.
        const next = random(10151);
        const whole = bits => { let n = 0n; for (let i = 0; i < bits; i++) n = n * 2n + BigInt(next(2)); return n; };
        // n * 2^e in all its digits, and moved along by a power of ten.
        const plain = (n, e) => {
            if (e >= 0) return (n << BigInt(e)).toString();
            const all = (n * 5n ** BigInt(-e)).toString().padStart(1 - e, '0');
            return `${all.slice(0, e)}.${all.slice(e)}`;
        };
        const moved = text => {
            const [before, after = ''] = text.split('.'), digits = (before + after).replace(/^0+(?=.)/, '');
            const at = next(digits.length + 1), power = digits.length - at - after.length;
            return `${digits.slice(0, at)}.${digits.slice(at)}${'eE'[next(2)]}${power >= 0 ? ['', '+'][next(2)] : ''}${power}`;
        };
        // A little less, the same with zeros, and a little more, far behind.
        const beside = text => {
            const last = text.search(/[1-9]\D*0*$/), point = text.includes('.');
            const less = `${text.slice(0, last)}${text[last] - 1}${text.slice(last + 1)}${point ? '' : '.'}${'9'.repeat(1 + next(40))}`;
            const zeros = `${text}${point ? '' : '.'}${'0'.repeat(next(900))}`;
            return [text, less, zeros, `${zeros}1`, `${zeros.slice(0, 760 + next(20))}1`];
        };
        const lines = [];
        const middle = (bits, power) => {
            const text = plain(whole(bits - 1) * 2n + (1n << BigInt(bits)) + 1n, power);
            for (const one of beside(text)) lines.push(one, moved(one));
        };
        // f64 has 53 bits and ends at 2^-1074, f32 24 and 2^-149; below the normal ones there are fewer.
        for (let i = 0; i < 60; i++) {
            middle(53, next(2045) - 1075);
            middle(24, next(253) - 150);
            middle(1 + next(52), -1075);
            middle(1 + next(23), -150);
            // Where the product with a power of five is exact, and a tie shows in it.
            middle(53, next(12) - 3);
            middle(24, next(40) - 20);
        }
        for (const [bits, power] of [[53, 971], [24, 104]]) for (const n of [(1n << BigInt(bits + 1)) - 1n, (1n << BigInt(bits + 1)) - 3n]) {
            for (const one of beside(plain(n, power - 1))) lines.push(one, moved(one));
        }
        for (const one of beside(plain(1n, -1075))) lines.push(one, moved(one));
        const digits = count => Array.from({ length: count }, () => next(10)).join('');
        for (let i = 0; i < 3000; i++) {
            const before = digits(next(6) ? next(12) : next(60)), after = digits(next(6) ? next(20) : next(60));
            lines.push(`${['', '-', '+'][next(3)]}${'0'.repeat(next(8) ? 0 : next(30))}${before}${next(3) ? '.' : ''}${after}${next(2) ? '' : `e${next(700) - 360}`}`);
        }
        // Many zeros made up for by the power, and what is no number or ends early.
        for (let i = 0; i < 60; i++) {
            const zeros = next(1200);
            lines.push(`0.${'0'.repeat(zeros)}${digits(5)}e${zeros + next(9)}`, `${1 + next(9)}${digits(20)}${'0'.repeat(zeros)}e-${zeros + next(300)}`);
        }
        // Just past what an f64 holds exactly, where two roundings may differ from one.
        for (let more = 0; more < 8; more++) for (const power of [-22, -9, -1, 0, 1, 2, 9, 22]) lines.push(`${2n ** 53n + BigInt(more)}e${power}`);
        for (const one of ['', '.', '-', '+', '+-1', '1e308', '0.1e309', '1e309', '9e307', '-.5', '5.', 'e5', '.e5', '1e', '1e+', '1e-x', '1.5.5', '1e5.5', '1e+-5', 'inf', '-inf', 'nan', 'infinity', '-nan', '0x10', '1 2', '1_0', '12a', '0e999999999999999999999', '1e999999999999999999999', '1e-999999999999999999999', '-0', '-0.0e5',
            '0'.repeat(50), `${'0'.repeat(30)}.${'0'.repeat(30)}`, `${'0'.repeat(30)}1`, '1\r', '12345678', '1.12345678', '1.1234567a', '1.1234567:', '1.1234567/', '1.123456789012345678901', '12345678901.12345678', '123456789012.12345678', '9999999999999999999', '99999999999999999999', '18446744073709551616']) lines.push(one);
        for (let from = 0, n = 0; from < lines.length; from += 40, n++) fs.writeFileSync(path.join(folder, `numbers-${n}`), lines.slice(from, from + 40).join('\n'));
    },
    crc32c(folder) {
        const next = random(10170);
        const lengths = new Set([1000, 4099, 65536 + 13]);
        for (let length = 0; length < 100; length++) lengths.add(length);
        for (const edge of [256, 272, 512, 1024]) for (const by of [-1, 0, 1]) lengths.add(edge + by);
        for (const length of lengths) fs.writeFileSync(path.join(folder, `bytes-${length}`), Buffer.from(Array.from({ length }, () => next(256))));
    },
    http(folder) {
        const next = random(10180);
        const one = list => list[next(list.length)];
        let count = 0;
        const save = (name, data) => fs.writeFileSync(path.join(folder, `${name}-${count++}`), Buffer.from(data, 'latin1'));
        const word = () => Array.from({ length: 1 + next(12) }, () => one('abcXYZ019-_.!#$%&\'*+^`|~')).join('');
        const text = () => Array.from({ length: next(30) }, () => one('abc XYZ,;=/\t"()')).join('');
        const chunks = () => {
            let out = '';
            for (let k = next(4); k > 0; k--) {
                const body = text() || 'x', size = body.length.toString(16);
                out += `${one([size, size.toUpperCase(), '000' + size])}${one(['', '', ';a=b', '; q="1 2"', ';'])}\r\n${body}\r\n`;
            }
            return `${out}${one(['0', '000', '0;end'])}\r\n\r\n`;
        };
        const headers = body => {
            const all = [`${one(['Host', 'host', 'HOST'])}:${one([' ', '', '\t '])}${word().replace('#', '')}${one(['', ' '])}`];
            for (let k = next(8); k > 0; k--) all.splice(next(all.length + 1), 0, `${word()}:${one([' ', '', '  '])}${text()}`);
            const chunked = next(3) === 0;
            const sent = chunked ? chunks() : body;
            if (chunked) all.push(`${one(['Transfer-Encoding', 'transfer-encoding'])}: ${one(['chunked', 'Chunked'])}`);
            else if (body || next(2)) all.push(`Content-Length: ${body.length}`);
            return `${all.join('\r\n')}\r\n\r\n${sent}`;
        };
        for (let n = 0; n < 500; n++) {
            const body = next(2) ? text() : '';
            const start = n % 2 ? `HTTP/1.${next(2)} ${100 + next(500)} ${one(['OK', '', 'Not Found', ' two', '\xc3\xa9'])}` : `${one(['GET', 'POST', word()])} /${text().replace(/[\s]/g, '')} HTTP/1.${next(2)}`;
            const whole = `${start}\r\n${headers(body)}`;
            save('message', whole);
            if (n % 5 === 0) save('joined', `${whole}GET /hidden HTTP/1.1\r\nHost: a\r\n\r\n`);
            save('chunks', chunks());
            // One thing wrong: where two programs read the same bytes in two ways, one message can hide another.
            const from = n % 4 < 2 ? whole : chunks(), at = next(from.length), more = from.slice(at);
            save('damaged', from.slice(0, at) + [
                () => more.slice(1), () => one(['\n', '\r', '\0', ' ', '\t', ':', ';', '\x7f', '\xff', '\r\n']) + more, () => '',
                () => more.replace('\r\n', '\n'), () => more.replace('\r\n', '\r\n '), () => more.replace(' ', '  '),
                () => more.replace('\r', '\r\r'), () => one(['+', '-', '0x', '_', 'g']) + more,
            ][next(8)]());
        }
        for (const [name, from, to] of [
            ['version', 'HTTP/1.1', 'http/1.1'], ['version', 'HTTP/1.1', 'HTTP/1.2'], ['version', 'HTTP/1.1', 'HTTP/2.0'], ['twice', '\r\n\r\n', '\r\nHost: b\r\n\r\n'],
            ['length', '\r\n\r\n', '\r\nContent-Length: 0\r\nContent-Length: 0\r\n\r\n'], ['length', '\r\n\r\n', '\r\nContent-Length: +0\r\n\r\n'],
            ['both', '\r\n\r\n', '\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n'], ['coding', '\r\n\r\n', '\r\nTransfer-Encoding: gzip, chunked\r\n\r\n0\r\n\r\n'],
            ['length', '\r\n\r\n', '\r\nContent-Length: 18446744073709551616\r\n\r\n'], ['fold', '\r\n\r\n', '\r\n b\r\n\r\n'], ['space', 'Host:', 'Host :'],
        ]) for (const message of ['GET /a?b HTTP/1.1\r\nHost: a\r\n\r\n', 'HTTP/1.1 200 OK\r\nHost: a\r\n\r\n']) save(name, message.replace(from, to));
        for (const wire of ['1;a\nb\r\nx\r\n0\r\n\r\n', '1;a\rb\r\nx\r\n0\r\n\r\n', '1\r\nx\r\n0;\n\r\n\r\n', '1 \r\nx\r\n0\r\n\r\n', '1;\rax\r\n0\r\n\r\n', '1;\n\nx\r\n0\r\n\r\n', '00000000000000001\r\nx\r\n0\r\n\r\n', '0000000000000001\r\nx\r\n0\r\n\r\n', 'ffffffffffffffff\r\nx\r\n0\r\n\r\n', '0\r\nA: b\r\n\r\n']) save('wire', wire);
    },
    async zlib(folder) {
        const zlib = require('node:zlib');
        const next = random(10190);
        let count = 0;
        const save = (name, data) => fs.writeFileSync(path.join(folder, `${name}-${count++}`), data);
        const plain = plains(next);
        const { Z_DEFAULT_STRATEGY, Z_FILTERED, Z_HUFFMAN_ONLY, Z_RLE, Z_FIXED } = zlib.constants;
        for (let n = 0; n < 420; n++) {
            const data = plain[n % 5]();
            const options = { level: next(10), memLevel: 1 + next(9), strategy: [Z_DEFAULT_STRATEGY, Z_FILTERED, Z_HUFFMAN_ONLY, Z_RLE, Z_FIXED][next(5)], windowBits: 9 + next(7) };
            const file = [zlib.deflateRawSync, zlib.deflateSync, zlib.gzipSync][n % 3](data, options);
            save('stream', file);
            const at = next(file.length), broken = Buffer.from(file);
            broken[n % 6 < 3 ? next(Math.min(60, file.length)) : at] ^= 1 << next(8);
            save('damaged', broken);
            if (n % 4 === 0) save('short', file.subarray(0, at));
            if (n % 4 === 1) save('long', Buffer.concat([file, Buffer.from([next(256), next(256)])]));
        }
        // Codes no compressor writes: too many or too few of a length, none at all, no end, one alone.
        const tree = (codes, literals, distances, symbols, high = 0, far = 0) => {
            const out = [];
            const put = (value, bits) => { for (let i = 0; i < bits; i++) out.push(value >> i & 1); };
            // The bits of a code go out from its highest on.
            const code = (lengths, symbol) => {
                let value = 0;
                const size = lengths[symbol] || 0;
                for (let bits = 1; bits <= size; bits++) { value <<= 1; lengths.forEach((at, i) => { if (at === bits && (bits < size || i < symbol)) value++; }); }
                for (let i = size - 1; i >= 0; i--) put(value >> i & 1, 1);
            };
            put(1, 1); put(codes ? 2 : 1, 2);
            if (codes) {
                put(high || literals.length - 257, 5); put(far || distances.length - 1, 5); put(15, 4);
                for (const symbol of [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]) put(codes[symbol] || 0, 3);
                // A pair is a repeat: its code, and how often beyond the least.
                for (const length of [...literals, ...distances]) { const [which, more = 0] = [length].flat(); code(codes, which); if (which > 15) put(more, [2, 3, 7][which - 16]); }
            }
            for (const [which, symbol, value = 0, bits = 0] of symbols) { code(which ? distances : literals, symbol); put(value, bits); }
            while (out.length % 8) out.push(0);
            for (let i = 0; i < 16; i++) out.push(0);
            return Buffer.from(Array.from({ length: out.length / 8 }, (_, i) => out.slice(i * 8, i * 8 + 8).reduce((sum, bit, k) => sum | bit << k, 0)));
        };
        const four = Array(16).fill(4);
        const lengths = (size, ...some) => { const all = Array(size).fill(0); for (const [symbol, length] of some) all[symbol] = length; return all; };
        const good = lengths(258, [65, 2], [66, 2], [256, 2], [257, 2]), text = [[0, 65], [0, 66], [0, 257], [1, 0], [0, 256]];
        const trees = {
            good: [four, good, [1, 1], text],
            alone: [four, good, [1], text], none: [four, good, [0], text], unused: [four, good, [0], [[0, 65], [0, 256]]],
            longer: [four, good, [2], text], unusedLonger: [four, good, [2], [[0, 65], [0, 256]]], second: [four, good, [0, 1], [[0, 65], [0, 66], [0, 257], [1, 1], [0, 256]]],
            few: [four, good, [1, 2], text], many: [four, good, [1, 1, 1], text], two: [four, good, [2, 2], text],
            fewLiterals: [four, lengths(257, [65, 2], [256, 2]), [1, 1], [[0, 65], [0, 256]]],
            manyLiterals: [four, lengths(257, [65, 1], [66, 1], [256, 1]), [1, 1], [[0, 65], [0, 256]]],
            oneMissing: [four, lengths(257, [65, 1], [66, 2], [256, 3]), [1, 1], [[0, 65], [0, 256]]],
            onlyEnd: [four, lengths(257, [256, 1]), [0], [[0, 256]]], onlyEndLonger: [four, lengths(257, [256, 2]), [0], [[0, 256]]],
            noEnd: [four, lengths(257, [65, 1], [66, 1]), [1, 1], [[0, 65], [0, 66]]], noLiterals: [four, lengths(257), [1, 1], []],
            noCodes: [[], good, [1, 1], text], oneCode: [[1], good, [1, 1], text], fewCodes: [Array(15).fill(4), good, [1, 1], text], manyCodes: [Array(17).fill(4), good, [1, 1], text],
            literals286: [four, [...good, ...Array(28).fill(0)], [1, 1], text], literals287: [four, [...good, ...Array(29).fill(0)], [1, 1], text],
            distances30: [four, good, [1, 1, ...Array(28).fill(0)], text], distances31: [four, good, [1, 1, ...Array(29).fill(0)], text], distances32: [four, good, [1, 1, ...Array(30).fill(0)], text],
        };
        // Repeats that end with the tables, run past them, or have nothing before them. 258 literals and 4 distances.
        const some = lengths(19, [0, 2], [1, 2], [2, 3], [16, 3], [17, 3], [18, 3]);
        const front = [[18, 54], 1, [18, 127], [18, 41], 1];
        const repeats = {
            end: [...front, 0, 2, [16, 0]], one: [...front, 0, 2, [16, 1]], more: [...front, 0, 2, [16, 3]], zeros: [...front, [17, 0], 0, 0], zerosMore: [...front, 0, 2, [17, 1]],
            many: [[18, 127], [18, 127]], first: [[16, 0], ...front, 0, 2, [16, 0]], after: [[17, 0], [16, 0], [18, 48], ...front.slice(1), 0, 2, [16, 0]],
        };
        // The two bits after the tables are 65 and the end.
        for (const name of Object.keys(repeats)) save(`repeat-${name}`, tree(some, repeats[name], [], [[0, -1, 2, 2]], 1, 3));
        // The fixed codes have numbers that mean nothing: literals 286 and 287, distances 30 and 31. And matches from before the start.
        const fixed = Array.from({ length: 288 }, (_, i) => i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8);
        for (const [literal, distance] of [[257, 0], [257, 1], [285, 0], [286, 0], [287, 0], [257, 29], [257, 30], [257, 31]]) {
            for (const tail of [0, 300]) save('fixed', tree(null, fixed, Array(32).fill(5), [[0, 65], [0, literal], [1, distance, 0, Math.max(0, (distance >> 1) - 1)], [0, 66], ...Array(tail).fill([0, 67]), [0, 256]]));
        }
        for (const name of Object.keys(trees)) save(`tree-${name}`, tree(...trees[name]));
        // A header that names a smaller window than the stream looks back into, by one byte and by many, and the largest sums.
        for (const far of [256, 257, 511, 512, 513, 1024, 1025, 4096, 4097, 20000]) {
            const noise = Buffer.from(Array.from({ length: far }, () => next(256)));
            const file = zlib.deflateSync(Buffer.concat([noise, noise.subarray(0, 200)]), { level: 9 });
            for (let bits = 0; bits < 16; bits++) {
                const small = Buffer.from(file);
                small[0] = bits << 4 | 8;
                small[1] = (31 - (small[0] * 256) % 31) % 31;
                save('window', small);
            }
        }
        // The same with enough behind it that it is read in the middle of the data.
        for (const far of [257, 513, 1025]) for (const bits of [0, 1, 2]) {
            const noise = Buffer.from(Array.from({ length: far + 600 }, () => next(256)));
            const small = zlib.deflateSync(Buffer.concat([noise.subarray(0, far), noise.subarray(0, 200), noise.subarray(far)]), { level: 9 });
            small[0] = bits << 4 | 8;
            small[1] = (31 - (small[0] * 256) % 31) % 31;
            save('window', small);
        }
        // Lengths from 115 to 162 behind one literal, both short enough to be read together, which is done where 2048 bytes follow.
        for (let n = 0; n < 12; n++) {
            const base = Buffer.from(Array.from({ length: 200 }, () => next(256))), parts = [base];
            for (let i = 0; i < 300; i++) { const from = next(30); parts.push(Buffer.from([next(8) ? 1 : 2]), base.subarray(from, from + 115 + next(48))); }
            parts.push(Buffer.from(Array.from({ length: 1500 }, () => next(256))));
            save('joined', zlib.deflateRawSync(Buffer.concat(parts), { level: 9 }));
        }
        // A stream that needs a dictionary nobody has.
        save('dictionary', zlib.deflateSync(Buffer.from('a dictionary'), { dictionary: Buffer.from('dictionary') }));
        for (const size of [5551, 5552, 5553, 8000, 12000]) save('sum', Buffer.alloc(size, 255));
        // What Kon writes: zlib itself must read it, and the packs do too.
        const inputs = await compressed(folder, next, 150);
        for (let n = 0; n < 150; n++) {
            const data = fs.readFileSync(path.join(inputs, `plain-${n}`));
            const [z, gz] = ['zlib', 'gz'].map(end => fs.readFileSync(path.join(inputs, `plain-${n}.${end}`)));
            assert(zlib.inflateSync(z).equals(data) && zlib.gunzipSync(gz).equals(data), `zlib reads something else in plain-${n}`);
            save('kon', z);
            save('kon', gz);
        }
        // gzip's header with each of its parts, and bytes hidden between the data and the checksum.
        const data = Buffer.from('a member of a file'), body = zlib.deflateRawSync(data), end = zlib.gzipSync(data).subarray(-8);
        for (let flags = 0; flags < 64; flags++) {
            const head = [Buffer.from([31, 139, 8, flags, 1, 2, 3, 4, 0, 3])];
            if (flags & 4) head.push(Buffer.from([3, 0, 65, 66, 67]));
            if (flags & 8) head.push(Buffer.from('name\0'));
            if (flags & 16) head.push(Buffer.from('comment\0'));
            const sum = zlib.crc32(Buffer.concat(head));
            if (flags & 2) head.push(Buffer.from([sum & 255, sum >> 8 & 255]));
            save('member', Buffer.concat([...head, body, end]));
            if (flags & 2) save('member', Buffer.concat([...head.slice(0, -1), Buffer.from([sum & 255, (sum >> 8 & 255) ^ 1]), body, end]));
        }
        const head = Buffer.from([31, 139, 8, 0, 0, 0, 0, 0, 0, 3]);
        save('hidden', Buffer.concat([head, body, Buffer.from('x'), end]));
        save('hidden', Buffer.concat([head, body, body, end]));
        save('members', Buffer.concat([head, body, end, head, body, end]));
        for (const flags of [4, 8, 16, 28]) save('cut', Buffer.concat([Buffer.from([31, 139, 8, flags, 0, 0, 0, 0, 0, 3]), Buffer.from([255, 255, 1, 1, 1, 1, 1, 1, 1, 1])]));
    },
    async lz4(folder) {
        const next = random(10195);
        let count = 0;
        const save = (name, data) => fs.writeFileSync(path.join(folder, `${name}-${count++}`), data);
        const inputs = await compressed(folder, next, 250, path.join(env.KON_ABSORB_SOURCES, 'lz4/lib'));
        for (const file of fs.readdirSync(inputs).filter(name => name.endsWith('.lz4'))) {
            const block = fs.readFileSync(path.join(inputs, file));
            save(file.endsWith('.c.lz4') ? 'lz4' : 'kon', block);
            const broken = Buffer.from(block), at = next(block.length);
            broken[next(2) ? at : next(Math.min(40, block.length))] ^= 1 << next(8);
            save('damaged', broken);
            save('short', block.subarray(0, at));
        }
        // The last match ends 0 to 13 bytes before the end, and long lengths of every size of their own.
        // A match of 4 to 8 bytes: with the short ones it is the 12 bytes from its beginning that decide.
        for (let size = 0; size < 5; size++) {
            for (let last = 0; last < 14; last++) save('end', Buffer.concat([Buffer.from([0x10 | size, 65, 1, 0, last << 4]), Buffer.alloc(last, 66)]));
        }
        for (const size of [14, 15, 16, 269, 270, 271, 524, 525, 526]) {
            const long = n => (n < 15 ? [] : [...Array(Math.floor((n - 15) / 255)).fill(255), (n - 15) % 255]);
            save('long', Buffer.from([Math.min(15, size) << 4 | Math.min(15, size), ...long(size), ...Array(size).fill(67), 1, 0, ...long(size), 0x50, 1, 2, 3, 4, 5]));
        }
    },
    png(folder) {
        const zlib = require('node:zlib');
        const next = random(10160);
        const one = list => list[next(list.length)];
        let count = 0;
        const save = (name, ...parts) => fs.writeFileSync(path.join(folder, `${name}-${count++}`), Buffer.concat(parts));
        const start = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
        const chunk = (name, data = [], sum = 0) => {
            const all = Buffer.concat([Buffer.alloc(4), Buffer.from(name, 'latin1'), Buffer.from(data), Buffer.alloc(4)]);
            all.writeUInt32BE(all.length - 12, 0);
            all.writeUInt32BE((zlib.crc32(all.subarray(4, -4)) ^ sum) >>> 0, all.length - 4);
            return all;
        };
        const head = (width, height, kind, depth = 8, packing = 0, filter = 0, lace = 0) => {
            const data = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, depth, kind, packing, filter, lace]);
            data.writeUInt32BE(width, 0);
            data.writeUInt32BE(height, 4);
            return chunk('IHDR', data);
        };
        const bytes = (length, most = 256) => Buffer.from(Array.from({ length }, () => next(most)));
        // Rows of any filter. What they mean does not matter: every byte is a possible difference.
        const rows = (width, height, kind, colours = 256, depth = 8, lace = 0) => {
            const smooth = next(2), passes = lace ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
            return Buffer.concat(passes.flatMap(([x, y, across, down]) => {
                const w = Math.ceil((width - x) / across), h = Math.ceil((height - y) / down);
                return w <= 0 || h <= 0 ? [] : Array.from({ length: h }, () => {
                    const filter = kind === 3 ? 0 : next(5);
                    if (depth < 8 && kind === 3) {
                        const row = Buffer.alloc(1 + Math.ceil(w * depth / 8));
                        for (let i = 0; i < w; i++) row[1 + (i * depth >> 3)] |= next(Math.min(colours, 1 << depth)) << 8 - depth - i * depth % 8;
                        return row;
                    }
                    return Buffer.from([filter, ...Array.from({ length: Math.ceil(w * channels[kind] * depth / 8) }, () => kind === 3 ? next(colours) : smooth ? next(4) : next(256))]);
                });
            }));
        };
        const end = chunk('IEND');
        const small = () => 1 + next(20);
        for (let n = 0; n < 400; n++) {
            const kind = one([0, 2, 3, 4, 6]), width = small(), height = small(), depth = one(kind === 3 ? [1, 2, 4, 8, 8] : kind ? [8, 8, 16] : [1, 2, 4, 8, 16]), lace = next(3) ? 0 : 1, colours = 1 + next(1 << Math.min(8, depth));
            const before = [], packed = zlib.deflateSync(rows(width, height, kind, colours, depth, lace), { level: next(10), windowBits: 9 + next(7) });
            if (next(3) === 0) before.push(chunk(one(['tEXt', 'zzZz', 'abCd']), bytes(next(20), 128)));
            if (kind === 3 || (next(4) === 0 && (kind === 2 || kind === 6))) before.push(chunk('PLTE', bytes(3 * colours)));
            if (kind === 3 && next(2)) before.push(chunk('tRNS', bytes(1 + next(colours))));
            if (kind === 0 && next(2)) before.push(chunk('tRNS', [depth === 16 ? next(4) : 0, next(next(9) ? Math.min(4, 1 << depth) : 256)]));
            if (kind === 2 && next(2)) before.push(chunk('tRNS', depth === 16 && next(2) ? [next(2), next(2), next(2), next(2), next(2), next(2)] : [0, next(2), 0, next(2), 0, next(2)]));
            // The data in one chunk or many, some of them empty.
            const data = [];
            for (let at = 0; at < packed.length;) { const size = one([packed.length, 1 + next(50), 0]); data.push(chunk('IDAT', packed.subarray(at, at + size))); at += size; }
            const parts = [start, head(width, height, kind, depth, 0, 0, lace), ...before, ...data, end];
            save('file', ...parts);
            const whole = Buffer.concat(parts), broken = Buffer.from(whole);
            broken[n % 2 ? next(whole.length) : next(Math.min(whole.length, 80))] ^= 1 << next(8);
            save('damaged', broken);
            if (n % 4 === 0) save('short', whole.subarray(0, next(whole.length)));
            if (n % 4 === 1) save('after', whole, bytes(1 + next(30)));
            // The same chunks without one, with one twice, or with two in each other's place.
            const wrong = parts.slice(1), at = next(wrong.length), other = next(wrong.length);
            if (n % 3 === 0) wrong.splice(at, 1);
            if (n % 3 === 1) wrong.splice(at, 0, wrong[other]);
            if (n % 3 === 2) [wrong[at], wrong[other]] = [wrong[other], wrong[at]];
            save('order', start, ...wrong);
        }
        // Numbers of 16 bits that are 0 to 3 in each byte, so that some are the clear colour; and the smallest pictures of seven passes.
        for (let n = 0; n < 60; n++) {
            const kind = one([0, 2]), part = Buffer.from(Array.from({ length: 5 }, () => [0, ...Array.from({ length: 8 * channels[kind] }, () => [0, next(2)]).flat()]).flat());
            save('clear16', start, head(8, 5, kind, 16), chunk('tRNS', Array.from({ length: channels[kind] }, () => [0, next(2)]).flat()), chunk('IDAT', zlib.deflateSync(part)), end);
        }
        for (let w = 1; w < 10; w++) for (let h = 1; h < 10; h++) { const kind = one([0, 2, 6]), depth = kind ? 8 : one([1, 2, 4, 8]); save('laced', start, head(w, h, kind, depth, 0, 0, 1), chunk('IDAT', zlib.deflateSync(rows(w, h, kind, 256, depth, 1))), end); }
        const file = (raw, kind = 0, width = 3, height = 2, ...before) => [start, head(width, height, kind), ...before, chunk('IDAT', zlib.deflateSync(raw)), end];
        const plain = Buffer.from([0, 1, 2, 3, 0, 4, 5, 6]), colours = chunk('PLTE', bytes(9)), packed = zlib.deflateSync(plain);
        for (let filter = 0; filter < 256; filter = filter < 8 ? filter + 1 : filter * 2) save('filter', ...file(Buffer.from([0, 1, 2, 3, filter, 4, 5, 6])));
        for (const size of [0, 1, 4, 7, 9, 12, 71, 72, 73, 100]) save('rows', ...file(Buffer.concat([plain, Buffer.alloc(200)]).subarray(0, size)));
        for (const length of [1, 2, 5]) save('extra', start, head(3, 2, 0), chunk('IDAT', Buffer.concat([packed, bytes(length)])), end);
        for (const length of [1, 2, 3, 4, 5]) save('sum', start, head(3, 2, 0), chunk('IDAT', packed.subarray(0, packed.length - length)), end);
        save('sum', start, head(3, 2, 0), chunk('IDAT', Buffer.concat([packed.subarray(0, -1), Buffer.from([packed[packed.length - 1] ^ 1])])), end);
        save('extra', start, head(3, 2, 0), chunk('IDAT', packed), chunk('IDAT', packed), end);
        save('extra', start, head(3, 2, 0), chunk('IDAT', packed), chunk('IDAT'), end);
        for (const index of [2, 3, 4, 255]) save('colour', ...file(Buffer.from([0, 1, 2, index, 0, 0, 1, 2]), 3, 3, 2, colours));
        for (const depth of [0, 1, 2, 4, 7, 9, 16]) for (const kind of [0, 1, 2, 3, 4, 5, 6, 7]) save('depth', start, head(3, 2, kind, depth), colours, chunk('IDAT', packed), end);
        // The same with as many bytes as each would need.
        for (const depth of [0, 1, 2, 3, 4, 6, 8, 12, 16, 32]) for (const kind of [0, 2, 3, 4, 6]) save('depth', start, head(8, 2, kind, depth), colours, chunk('IDAT', zlib.deflateSync(Buffer.alloc(2 * (1 + Math.ceil(depth * channels[kind]))))), end);
        for (const kind of [1, 5, 7]) save('kind', start, head(3, 2, kind), chunk('IDAT', packed), end);
        for (const [a, b, c] of [[1, 0, 0], [0, 1, 0], [0, 64, 0], [0, 0, 1], [0, 0, 2]]) save('method', start, head(3, 2, 0, 8, a, b, c), chunk('IDAT', packed), end);
        for (const [w, h] of [[0, 2], [3, 0], [0, 0], [0x80000000, 1], [1, 0x80000000], [0x7fffffff, 1], [0x7fffffff, 0x7fffffff], [0xffffffff, 0xffffffff]]) save('size', start, head(w, h, 0), chunk('IDAT', packed), end);
        for (const size of [0, 1, 2, 3, 4, 6, 7, 256, 257]) {
            for (const kind of [0, 2, 3, 4, 6]) save('clear', ...file(rows(3, 2, kind, 3), kind, 3, 2, colours, chunk('tRNS', Buffer.alloc(size))));
            save('clear', ...file(rows(3, 2, 0), 0, 3, 2, chunk('tRNS', Buffer.alloc(size))));
        }
        for (const high of [1, 255]) save('clear', ...file(plain, 0, 3, 2, chunk('tRNS', [high, 2])));
        for (const size of [0, 1, 2, 3, 768, 769, 771]) for (const kind of [0, 2, 3, 6]) save('colours', ...file(rows(3, 2, kind, 1), kind, 3, 2, chunk('PLTE', Buffer.alloc(size))));
        for (const name of ['QQQQ', 'qQQQ', 'qQqQ', 'q1QQ', 'IDAt', 'IDAT']) save('unknown', ...file(plain, 0, 3, 2, chunk(name, [1])));
        for (const name of ['tEXt', 'zzZz']) save('sum', ...file(plain, 0, 3, 2, chunk(name, [65, 0, 65], 1)));
        save('end', start, head(3, 2, 0), chunk('IDAT', packed), chunk('IEND', [1]));
        save('end', start, head(3, 2, 0), chunk('IDAT', packed));
        for (const size of [0x7fffffff, 0x80000000, 0xffffffff, 0xfffffff4]) { const bad = chunk('IDAT', packed); bad.writeUInt32BE(size, 0); save('length', start, head(3, 2, 0), bad, end); }
        for (let at = 0; at < 8; at++) { const bad = Buffer.concat(file(plain)); bad[at] ^= 32; save('sign', bad); }
    },
    qrcodegen(folder) {
        const next = random(10135);
        // The most that fits for each way of writing and level, and one more.
        const most = [2953, 2331, 1663, 1273, 4296, 3391, 2420, 1852, 7089, 5596, 3993, 3057];
        for (const length of [0, 1, 17, 106, 271, 1000, 32768, ...most.flatMap(size => [size, size + 1])]) {
            fs.writeFileSync(path.join(folder, `${length}`), Buffer.from(Array.from({ length }, () => next(256))));
        }
        // One letter again and again has the longest runs.
        for (const length of [20, 300, 2953]) fs.writeFileSync(path.join(folder, `same-${length}`), Buffer.alloc(length, 65));
    },
    tinycbor(folder) {
        const next = random(10143);
        let count = 0;
        const save = (name, ...parts) => fs.writeFileSync(path.join(folder, `${name}-${count++}`), Buffer.concat(parts.map(part => Buffer.from(part))));
        // The first byte of a value and its number, sometimes longer than it must be.
        const head = (major, value) => {
            const least = value < 24 ? 0 : value < 256 ? 1 : value < 65536 ? 2 : 4;
            const size = [0, 1, 2, 4, 8].filter(each => each >= least)[next(6) ? 0 : next([5, 4, 3, 2][[0, 1, 2, 4].indexOf(least)])];
            const number = Buffer.alloc(8);
            number.writeBigUInt64BE(BigInt(value));
            return size ? Buffer.concat([Buffer.from([major << 5 | 24 + Math.log2(size)]), number.subarray(8 - size)]) : Buffer.from([major << 5 | value]);
        };
        const words = ['', 'k', 'key', 'kon', 'ê', 'chào', '日本', '😀', 'a'.repeat(30), 'b'.repeat(300)];
        const text = major => {
            const data = major === 3 || next(2) ? Buffer.from(words[next(words.length)]) : Buffer.from(Array.from({ length: next(40) }, () => next(256)));
            if (next(4)) return [head(major, data.length), data];
            const half = major === 3 ? 0 : next(data.length + 1);
            return [[major << 5 | 31], head(major, half), data.subarray(0, half), head(major, data.length - half), data.subarray(half), [255]];
        };
        const value = deep => {
            const kind = next(deep > 5 ? 8 : 12);
            if (kind < 2) return [head(kind, [next(24), next(256), next(65536), next(2 ** 31)][next(4)])];
            if (kind < 4) return text(kind);
            if (kind === 4) return [[0xf4 + next(4)]];
            if (kind === 5) return [next(2) ? [0xe0 + next(20)] : [0xf8, 32 + next(224)]];
            if (kind === 6) return [[0xf9 + next(3)]].map(([first]) => Buffer.from([first, ...Array.from({ length: 2 << first - 0xf9 }, () => next(3) ? next(256) : 0)]));
            if (kind === 7) return [head(6, [0, 1, 32, 55799][next(4)]), ...value(deep + 1)];
            const map = kind > 9, size = next(6), open = next(3) === 0, inside = [];
            for (let i = 0; i < size; i++) inside.push(...map ? next(4) ? text(3) : value(deep + 1) : [], ...value(deep + 1));
            return [open ? [map ? 0xbf : 0x9f] : head(map ? 5 : 4, size), ...inside, ...open ? [[255]] : []];
        };
        const map = () => { const size = next(5); return [head(5, size), ...Array.from({ length: size }, () => [...next(5) ? text(3) : value(3), ...value(2)]).flat()]; };
        for (let i = 0; i < 120; i++) save('whole', ...value(0));
        for (let i = 0; i < 120; i++) save('map', ...map());
        for (let i = 0; i < 150; i++) {
            const data = Buffer.concat(map().map(part => Buffer.from(part)));
            const cut = next(3);
            if (cut === 0) save('cut', data.subarray(0, next(data.length)));
            else if (cut === 1) save('extra', data, [next(256)]);
            else { data[next(data.length)] = [0xff, 0xbf, 0x9f, 0x5f, 0x7f, next(256)][next(6)]; save('changed', data); }
        }
        // One inside the other, as deep as is read and one more.
        for (const size of [255, 256, 257]) for (const [open, end] of [[[0x81], []], [[0x9f], [255]], [[0xc1], []], [[0xa1, 0], []], [[0xbf, 0], [255]]]) {
            save('deep', ...Array(size).fill(open), [0], ...Array(size).fill(end));
            if (end.length || open[0] === 0x81) save('deep-empty', ...Array(size - 1).fill(open), [open[0] & 0xf0 | (end.length ? 15 : 0)], ...Array(end.length ? size : 0).fill(end));
        }
        for (let i = 0; i < 256; i++) save('simple', [0xf8, i]);
        for (let i = 0; i < 6; i++) for (const text of [0, 1]) save('open-map', [0xbf], ...Array(i).fill(text ? [0x61, 107] : [i]), [255]);
        // What claims to be huge, and the text that is just not UTF-8.
        for (const major of [2, 3, 4, 5]) for (const size of [[27, 255, 255, 255, 255, 255, 255, 255, 255], [27, 128, 0, 0, 0, 0, 0, 0, 0], [26, 255, 255, 255, 255], [26, 128, 0, 0, 0]]) save('huge', [major << 5 | size[0], ...size.slice(1)], [0, 0, 0]);
        for (const bad of [[0xc1, 0xbf], [0xc2], [0xe0, 0x9f, 0xbf], [0xe0, 0xa0, 0x80], [0xed, 0xa0, 0x80], [0xed, 0x9f, 0xbf], [0xf0, 0x8f, 0xbf, 0xbf], [0xf0, 0x90, 0x80, 0x80], [0xf4, 0x8f, 0xbf, 0xbf], [0xf4, 0x90, 0x80, 0x80], [0xf5, 0x80, 0x80, 0x80], [0xe2, 0x82], [0xe2, 0x82, 0xc2], [0xf0, 0x90, 0x80, 0x41], [0x80]]) {
            save('text', head(3, bad.length), bad);
            save('text', [0x7f], head(3, bad.length), bad, [255]);
        }
        for (let first = 0; first < 256; first++) save('first', [first], [24, 32, 0, 0, 0, 0, 0, 0, 0].slice(0, next(10)));
    },
    libunibreak(folder) {
        // Every two of the 123 scalars after each other, alone and with a space between, and each at the end of a text.
        const space = 5, all = Array.from({ length: 123 }, (_, i) => i);
        for (const one of all) {
            fs.writeFileSync(path.join(folder, `pairs-${one}`), Buffer.from(all.flatMap(two => [one, two])));
            fs.writeFileSync(path.join(folder, `apart-${one}`), Buffer.from(all.flatMap(two => [one, space, two, space])));
            fs.writeFileSync(path.join(folder, `end-${one}`), Buffer.from([40, space, one]));
        }
        // Rules that look at three or four of them: numbers, apostrophes in words, quotes between wide ones, and aksaras.
        const next = random(10153);
        const sets = [[5, 9, 10, 12, 13, 14, 15, 16, 17, 18, 18, 20], [5, 7, 11, 14, 16, 18, 19, 20, 21, 39, 39, 94], [5, 12, 13, 20, 32, 60, 61, 87, 90, 92, 97], [5, 20, 51, 51, 52, 53, 55, 56, 78]];
        for (const [i, set] of sets.entries()) for (let n = 0; n < 30; n++) fs.writeFileSync(path.join(folder, `set-${i}-${n}`), Buffer.from(Array.from({ length: 150 }, () => set[next(set.length)])));
    },
    utf8proc(folder) {
        const next = random(10115);
        const read = file => JSON.parse(fs.readFileSync(path.join(root, 'v2/unicode/generated', file), 'utf8'));
        const data = read('normal.json'), tables = read('tables.json');
        let count = 0;
        const save = (name, bytes) => fs.writeFileSync(path.join(folder, `${name}-${count++}`), bytes);
        // utf8proc knows Unicode 18, where these three became linkers. What 18 added is in none of our tables.
        const later = new Set([0x1cf5, 0x1cf6, 0x11a3a]);
        const text = scalars => Buffer.from(scalars.filter(c => !later.has(c)).map(c => String.fromCodePoint(c)).join(''));
        const known = new Set(), marks = [];
        for (const rows of [tables.grapheme_break, tables.indic_conjunct_break, tables.extended_pictographic, data.combining_class]) {
            // Of the longest runs, the syllables and what is not assigned, the beginning is enough.
            for (const [first, last] of rows) for (let c = first; c <= last && c < first + 600; c++) known.add(c);
        }
        for (const [first, last] of data.combining_class) for (let c = first; c <= last; c++) marks.push(c);
        for (const rows of [data.canonical, data.compatible, data.fold, data.compose]) for (const row of rows) row.forEach(c => known.add(c));
        // Reserved places that only Unicode 18 fills are pictures or marks there.
        const every = [...known].filter(c => (c < 0xd800 || c > 0xdfff) && !/\p{Cn}/u.test(String.fromCodePoint(c))).sort((a, b) => a - b);
        for (let i = 0; i < every.length; i += 64) {
            const block = every.slice(i, i + 64);
            save('every', text(block));
            save('between', text(block.flatMap(c => [0x65, 0x301, c, 0x323, 0x301])));
        }
        for (let i = 0; i < data.compose.length; i += 16) save('joins', text(data.compose.slice(i, i + 16).flatMap(([a, b, c]) => [a, b, 0x20, a, 0x323, b, 0x20, c, b, 0x20, a, b, b, 0x20])));
        const letters = [...data.canonical, ...data.compatible, ...data.compose].map(row => row[0]);
        const others = Array.from('aeiouyđơưxAE \r\n\u200d\u200c\u{1f468}\u{1f3fb}\ufe0f\u{1f1fb}\u{1f1f3}\u0915\u094d\u0600가각', c => c.codePointAt(0));
        const pools = [marks, letters, others, others, Array.from({ length: 256 }, (_, i) => 0x1100 + i)];
        const mixed = length => Array.from({ length }, () => { const pool = pools[next(5)]; return pool[next(pool.length)]; });
        for (let n = 0; n < 300; n++) save('mixed', text(mixed(1 + next(120))));
        // Only what the rules of clusters look at, so that every short order of it comes up.
        const ruled = Array.from('a\u200d\u200d\u200c\u{1f468}\u{1f468}\u{1f3fb}\ufe0f\u{1f1fb}\u{1f1fb}\u0915\u0915\u094d\u0600가\u1161\u11a8', c => c.codePointAt(0));
        for (let n = 0; n < 100; n++) save('ruled', text(Array.from({ length: 150 }, () => ruled[next(ruled.length)])));
        // Many marks on one letter: more than are put in order one by one.
        for (let n = 0; n < 30; n++) save('marks', text([0x61, ...Array.from({ length: 10 + next(n % 10 ? 60 : 900) }, () => marks[next(marks.length)]), 0x62]));
        const line = 'Tất cả mọi người đều sinh ra có quyền bình đẳng. ẮẰẲẴẶ ẤẦẨẪẬ ẾỀỂỄỆ ỐỒỔỖỘ ỚỜỞỠỢ ỨỪỬỮỰ ỲÝỶỸỴ Đ';
        for (const form of ['NFC', 'NFD']) save('vietnamese', Buffer.from(line.normalize(form)));
        for (let n = 0; n < 60; n++) {
            const broken = text(mixed(1 + next(20)));
            broken[next(broken.length)] ^= 1 << next(8);
            save('damaged', broken);
        }
    },
    // Meshes: what to do with one, the settings, the goal, the error, and then the places, weights, numbers, marks and indices.
    meshoptimizer(folder) {
        const next = random(10181);
        const part = (low, high) => low + next(1 << 24) / (1 << 24) * (high - low);
        const pick = list => list[next(list.length)];
        const save = (name, { what, options = 0, goal, error, points, weights = [], values = [], marks = [], indices }) => {
            const head = Buffer.alloc(28);
            [what, options, Math.floor(goal), 0, points.length, weights.length, marks.length ? 1 : 0].forEach((x, i) => head.writeUInt32LE(x, i * 4));
            head.writeFloatLE(error, 12);
            const floats = list => Buffer.from(new Float32Array(list.flat()).buffer);
            fs.writeFileSync(path.join(folder, name), Buffer.concat([head, floats(points), floats(weights), floats(values), Buffer.from(marks), Buffer.from(new Uint32Array(indices).buffer)]));
        };
        // A sheet, a bumpy one, a ball, a ring, a folded one, crumbs or noise, with one number or more for each vertex. Where those differ at
        // one place, the place has a vertex for each.
        const mesh = (kind, wide, high, width, seams) => {
            const points = [], values = [], indices = [], known = new Map(), size = pick([1, 1, 1, 100, 1e-3, 1e6]), move = pick([0, 0, 5]);
            const bumps = Array.from({ length: 400 }, () => part(-0.3, 0.3));
            const vertex = (i, j, side) => {
                const round = kind === 2 || kind === 3, a = (round ? i % wide : i) / wide * 2 * Math.PI, b = (kind === 3 ? j % high : j) / high * Math.PI;
                const bump = bumps[(j * (wide + 1) + i) % 400];
                const at = [[i, j, 0], [i, j, bump], [Math.cos(a) * Math.sin(b), j === 0 ? 1 : j === high ? -1 : Math.cos(b), Math.sin(a) * Math.sin(b)],
                    [Math.cos(a) * (3 + Math.cos(2 * b)), Math.sin(2 * b), Math.sin(a) * (3 + Math.cos(2 * b))], [i, j, Math.abs(i - (wide >> 1)) * 3],
                    [i * 9 + bump, j * 9 + bump, bump], [bump, bumps[(i * 7 + j) % 400], bumps[(i + j * 11) % 400]]][kind].map(x => x * size + move * size);
                const own = Array.from({ length: width }, (_, k) => k === 0 ? side : k === 1 ? i / wide : Math.sin(i * k + j));
                const name = [...at, ...own].map(x => Math.fround(x)).join();
                if (!known.has(name)) { known.set(name, points.length); points.push(at); values.push(own); }
                return known.get(name);
            };
            const two = next(3), across = next(2);
            for (let i = 0; i < wide; i++) for (let j = 0; j < high; j++) {
                if (kind === 5) { const o = known.size; for (const [x, y] of [[0, 0], [1, 0], [0, 1]]) { known.set(`${o}-${x}-${y}`, points.length); points.push([(i * 9 + x * bumps[(i + j * wide) % 400] * 9) * size, (j * 9 + y) * size, bumps[(i * 3 + j) % 400] * size]); values.push(Array(width).fill(i % 2)); indices.push(points.length - 1); } continue; }
                const side = seams ? (i * 2 >= wide ? 1 : 0) + (two === 0 && j * 2 >= high ? 2 : 0) : 0;
                const four = [vertex(i, j, side), vertex(i + 1, j, side), vertex(i + 1, j + 1, side), vertex(i, j + 1, side)];
                if (across && (i + j) % 2) four.push(four.shift());
                indices.push(four[0], four[1], four[2], four[0], four[2], four[3]);
            }
            return { points, values: width ? values : [], indices };
        };
        const bend = i => Math.sin(i * 5) * 0.05;
        const errors = [0, 1e-3, 1e-2, 0.05, 0.1, 0.3, 1, 1e9];
        const make = (name, what, most) => {
            const width = what === 1 || what === 4 || what === 5 ? 0 : what === 6 ? pick([0, 3, 3]) : pick([0, 1, 1, 2, 3, 5]);
            const m = mesh(next(7), 1 + next(most), 1 + next(most), width, next(2));
            m.weights = Array.from({ length: width }, () => pick([0, 0.01, 0.5, 1, 3]));
            if (what !== 1 && next(3) === 0) m.marks = m.points.map(() => next(6) ? 0 : next(8));
            // Holes, a triangle twice or turned over, one without size, and any order.
            const faces = [];
            for (let i = 0; i < m.indices.length; i += 3) if (faces.length < 3 || next(3) || next(5)) faces.push(m.indices.slice(i, i + 3));
            if (next(3) === 0) for (const face of faces.slice(0, 5)) faces.push(next(2) ? face.slice() : face.slice().reverse());
            if (next(3) === 0) for (const face of faces) if (next(20) === 0) face[next(3)] = face[next(3)];
            if (next(3)) for (let i = faces.length - 1; i > 0; i--) { const j = next(i + 1); [faces[i], faces[j]] = [faces[j], faces[i]]; }
            m.indices = faces.flat();
            if (next(5) === 0) for (const p of m.points) p.forEach((x, k) => { if (x === 0 && next(2)) p[k] = -0; });
            // Every setting alone and any of them together.
            const options = what === 0 ? next(512) : pick([0, 0, 1 << next(9), 1 << next(9), next(512)]);
            const all = what === 6 ? m.points.length : m.indices.length;
            save(name, { what, options, goal: pick([0, all, all * part(0, 1), all / 2, all / 4, all / 10]), error: what === 0 ? pick([1, 1.05, 1.5, 3, 0]) : what === 6 ? pick([0, 1, 5]) : pick(errors), ...m });
        };
        for (let n = 0; n < 700; n++) make(`mesh-${n}`, [0, 1, 2, 2, 3, 3, 4, 5, 6][n % 9], 14);
        for (let n = 0; n < 27; n++) make(`large-${n}`, [0, 1, 2, 2, 3, 3, 4, 5, 6][n % 9], 60);
        // Whole sheets of two halves, made as small as they go: what stays are the ends of the seam.
        for (let n = 0; n < 40; n++) save(`halves-${n}`, { what: 2 + n % 2, goal: 0, error: 1e9, ...mesh(pick([0, 1, 4]), 2 + next(5), 2 + next(5), 1, 1), weights: [1] });
        // A bumpy sheet with crumbs around it, which go before the sheet is as small as it should be.
        for (let n = 0; n < 80; n++) {
            const width = n % 2 * (1 + next(2)), own = n % 4 === 1, m = mesh(1, (own ? 12 : 5) + next(9), (own ? 12 : 5) + next(9), width, 0), all = m.indices.length;
            const size = Math.max(...m.points.map(p => Math.abs(p[0] - m.points[0][0])));
            for (let i = 0; i < 20; i++) {
                const at = m.points[next(m.points.length)], crumb = size * part(0.0005, own ? 0.004 : 0.02);
                for (const [x, y] of [[0, 0], [1, 0], [0, 1]]) { m.indices.push(m.points.length); m.points.push([at[0] + x * crumb, at[1] + y * crumb, at[2] + size]); m.values.push(Array(width).fill(0)); }
            }
            // Those of every other pair may not move, so they go as a whole or not at all.
            const marks = own ? m.points.map((_, i) => i < m.points.length - 60 ? 0 : 1) : [];
            save(`crumbs-${n}`, { what: width ? 2 + next(2) : 1, options: 8, goal: all * (own ? part(0.05, 0.3) : part(0.05, 0.8)), error: 1e9, ...m, values: width ? m.values : [], weights: Array(width).fill(0.01), marks });
        }
        // Numbers without any order, with much weight, on sheets from nearly flat to bumpy: they pull the vertices away.
        for (let n = 0; n < 60; n++) {
            const m = mesh(1, 3 + next(6), 3 + next(6), 2, 0), flat = pick([1e-4, 1e-2, 0.3, 1, 3]), low = m.points[0][2];
            save(`pulled-${n}`, { what: 3, goal: m.indices.length * part(0.3, 0.9), error: 1e9, ...m, points: m.points.map(([x, y, z]) => [x, y, low + (z - low) * flat]), values: m.values.map(() => [part(-1, 1), part(-1, 1)]), weights: pick([[3, 3], [1, 1], [0.3, 0.3]]) });
        }
        // The same on a sheet that is very small beside the whole mesh, where a step can be longer than the triangles.
        for (let n = 0; n < 60; n++) {
            const m = mesh(1, 3 + next(4), 3 + next(4), 2, 0), far = pick([300, 1000, 5000, 20000]) * Math.abs(m.points.at(-1)[0] - m.points[0][0]);
            for (const [x, y] of [[0, 0], [1, 0], [0, 1]]) { m.indices.push(m.points.length); m.points.push([m.points[0][0] + far * (1 + x / 9), m.points[0][1] + far * y / 9, m.points[0][2]]); m.values.push([0, 0]); }
            save(`tiny-${n}`, { what: 3, goal: m.indices.length * part(0.3, 0.95), error: 1e9, ...m, values: m.values.map(() => [part(-1, 1), part(-1, 1)]), weights: pick([[3, 3], [1, 1], [0.03, 0.03], [1e-3, 1e-3]]) });
        }
        // Vertices at one place with both forms of 0. Only among many does that lead to another place in the table.
        for (let n = 0; n < 12; n++) {
            const m = n < 10 ? mesh(0, 2 + 2 * next(4), 2 + 2 * next(4), 1, 1) : mesh(0, 140, 120, 1, 1);
            save(`zeros-${n}`, { what: 1 + n % 3, goal: m.indices.length * part(0, 0.7), error: 1e9, ...m, points: m.points.map(([x, y], i) => [x - m.points[0][0], y - m.points[0][1], i && next(2) ? -0 : 0]), values: n % 3 ? m.values : [], weights: n % 3 ? [1] : [] });
        }
        // Long strips, finer than the coarsest grid the error asks for, and noise, where a finer grid can leave less.
        for (let n = 0; n < 20; n++) { const m = mesh(1, 120 + next(200), 1, 0, 0); save(`strip-${n}`, { what: 4, goal: m.indices.length * part(0.1, 1), error: pick([0, 1e-3, 3e-3]), ...m }); }
        for (let n = 0; n < 60; n++) { const m = mesh(6, 12 + next(24), 12 + next(24), 0, 0); save(`noise-${n}`, { what: 4, goal: m.indices.length * part(0.05, 0.95), error: 1, ...m }); }
        // One or two points left of many.
        for (let n = 0; n < 30; n++) { const m = mesh(6, 2 + next(5), 2 + next(5), 3, 0); save(`few-${n}`, { what: 6, goal: 1 + next(2), error: pick([0.1, 0.3, 1]), ...m, weights: [1, 1, 1] }); }
        // Files that are refused: cut short, an index too far, a number that is none or endless or too large, settings that make no sense.
        const good = { what: 2, goal: 3, error: 0.1, points: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], weights: [1], values: [0, 0, 1, 1], indices: [0, 1, 2, 0, 2, 3] };
        for (let what = 0; what < 8; what++) {
            const one = { ...good, what };
            save(`good-${what}`, one);
            save(`empty-${what}`, { ...one, points: [], values: [], indices: [] });
            save(`unused-${what}`, { ...one, indices: [] });
            save(`index-${what}`, { ...one, indices: [0, 1, 4] });
            save(`corners-${what}`, { ...one, indices: [0, 1, 2, 3] });
            for (const bad of [NaN, Infinity, 1.1e18, -1.1e18, 9e17]) save(`place-${what}-${bad}`, { ...one, points: [...one.points.slice(0, 3), [0, bad, 0]] });
            for (const bad of [NaN, -Infinity, 1e30]) save(`value-${what}-${bad}`, { ...one, values: [0, bad, 1, 1] });
            for (const bad of [NaN, Infinity, -1, 1e30]) { save(`weight-${what}-${bad}`, { ...one, weights: [bad] }); save(`error-${what}-${bad}`, { ...one, error: bad }); }
            save(`goal-${what}`, { ...one, goal: 4000000000 });
        }
        const whole = fs.readFileSync(path.join(folder, 'good-2'));
        for (let cut = 1; cut < whole.length; cut += 5) fs.writeFileSync(path.join(folder, `cut-${cut}`), whole.subarray(0, whole.length - cut));
        // More crumbs on sheets without numbers.
        for (let n = 0; n < 80; n++) {
            const m = mesh(1, 5 + next(9), 5 + next(9), 0, 0), all = m.indices.length, size = Math.max(...m.points.map(p => Math.abs(p[0] - m.points[0][0])));
            for (let i = 0; i < 20; i++) {
                const at = m.points[next(m.points.length)], crumb = size * part(0.0005, 0.02);
                for (const [x, y] of [[0, 0], [1, 0], [0, 1]]) { m.indices.push(m.points.length); m.points.push([at[0] + x * crumb, at[1] + y * crumb, at[2] + size]); }
            }
            save(`more-${n}`, { what: 1, options: 8, goal: all * part(0.05, 0.8), error: 1e9, ...m, values: [] });
        }
        // A disc with two sides and one slit through both, from the middle to the rim: the middle has a vertex for each side, and the open edges
        // of both go to one place.
        for (let n = 0; n < 12; n++) {
            const many = 4 + n, points = [[0, 0, 0], [0, 0, 0]], values = [[0], [1]], indices = [];
            for (const side of [0, 1]) for (let i = 0; i <= many; i++) {
                const a = i % many / many * 2 * Math.PI;
                points.push([Math.cos(a), Math.sin(a), n % 3 ? bend(i % many) : 0]);
                values.push([side * 2 + (i === many ? 1 : 0)]);
            }
            for (let i = 0; i < many; i++) indices.push(0, 2 + i, 3 + i, 1, 4 + many + i, 3 + many + i);
            save(`slit-${n}`, { what: 2 + n % 2, goal: n % 2 * 3, error: 1e9, points, values, weights: [n % 4 < 2 ? 1 : 0.01], indices });
        }
    },
    // Meshes: how far two directions may differ, how many sides each face has, and the eight numbers of each corner.
    mikktspace(folder) {
        const next = random(10180);
        const part = (low, high) => low + next(1 << 24) / (1 << 24) * (high - low);
        const unit = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
        const save = (n, angle, faces) => {
            const head = Buffer.alloc(8 + faces.length), corners = faces.flat();
            head.writeFloatLE(angle, 0);
            head.writeUInt32LE(faces.length, 4);
            faces.forEach((face, i) => { head[8 + i] = face.length; });
            fs.writeFileSync(path.join(folder, `mesh-${n}`), Buffer.concat([head, Buffer.from(new Float32Array(corners.flat()).buffer)]));
        };
        for (let n = 0; n < 500; n++) {
            const kind = next(7), size = [1, 1, 100, 1e-3, 1e6][next(5)];
            const wide = kind === 6 ? 20 + next(30) : 1 + next(14), high = kind === 6 ? 2 : 1 + next(14);
            // A sheet, a bumpy sheet, a tube, a ball, a ring, noise, or a fan round one corner; then its texture straight, mirrored, turned, folded, flat, noise or tiny.
            const texture = next(8), turn = part(0, 6), bumps = Array.from({ length: 300 }, () => part(-0.4, 0.4));
            const corner = (i, j) => {
                const s = i / wide * 2 * Math.PI, t = j / high * Math.PI, bump = bumps[(j * (wide + 1) + i) % 300];
                const at = [[i, j, 0], [i, j, bump], [Math.cos(s), j, Math.sin(s)], [Math.cos(s) * Math.sin(t), Math.cos(t), Math.sin(s) * Math.sin(t)],
                    [Math.cos(s) * (3 + Math.cos(2 * t)), Math.sin(2 * t), Math.sin(s) * (3 + Math.cos(2 * t))], [bump, bumps[(i * 7 + j) % 300], bumps[(i + j * 11) % 300]],
                    [Math.cos(s) * j, Math.sin(s) * j, bump * j]][kind];
                const normal = kind < 1 || kind === 6 ? [0, 0, 1] : kind === 1 ? unit([bump, -bump, 1]) : kind === 2 ? [Math.cos(s), 0, Math.sin(s)] : unit(at);
                const u = i / wide, v = j / high;
                const uv = [[u, v], [Math.abs(u * 2 - 1), v], [u * Math.cos(turn) - v * Math.sin(turn), u * Math.sin(turn) + v * Math.cos(turn)],
                    [Math.abs(u - 0.5), Math.abs(v - 0.5)], [u, 0.5], [bump, bumps[(i * 5 + j * 3) % 300]], [u * 8, v * 1e-4], [u * 1e-18, v * 1e-20]][texture];
                if (kind === 6 && j === 0) uv.fill(0.5);
                return [...at.map(x => x * size), ...normal, ...uv];
            };
            let faces = [];
            for (let i = 0; i < wide; i++) for (let j = 0; j < high; j++) {
                const four = [corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)];
                if (next(3)) faces.push(four); else faces.push([four[0], four[1], four[2]], [four[0], four[2], four[3]]);
            }
            // Hard edges, a corner moved onto another, a face twice or turned over, and faces in any order from any corner.
            if (next(3) === 0) for (const face of faces) if (next(4) === 0) { const hard = unit([part(-1, 1), part(-1, 1), part(-1, 1)]); face.forEach(c => c.splice(3, 3, ...hard)); }
            if (next(3) === 0) for (const face of faces) if (next(6) === 0) face[next(face.length)] = [...face[next(face.length)]];
            if (next(3) === 0) for (const face of faces.slice(0, 9)) faces.push(next(2) ? face.slice() : face.slice().reverse());
            if (next(3) === 0) for (const face of faces) for (const c of face) c.forEach((x, k) => { if (x === 0) c[k] = -0; });
            if (next(2)) { for (let i = faces.length - 1; i > 0; i--) { const j = next(i + 1); [faces[i], faces[j]] = [faces[j], faces[i]]; } faces = faces.map(f => { const k = next(f.length); return [...f.slice(k), ...f.slice(0, k)]; }); }
            save(n, next(2) ? 180 : [0, 5, 30, 60, 90, 120, part(0, 180)][next(7)], faces);
        }
        // Zeros of both signs, which are the same number, in corners that faces share.
        const zero = k => k % 2 ? 0 : -0;
        save('zeros', 90, Array.from({ length: 9 }, (_, i) => [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y], k) => {
            const at = [i % 3 + x, Math.floor(i / 3) + y];
            return [at[0] || zero(i), at[1] || zero(i + k), zero(i * 2 + k), zero(i), zero(i + 1), 1, at[0] / 3 || zero(k), at[1] / 3 || zero(i)];
        })));
        // Files that are refused: cut short, numbers that are none or too large, faces of other sizes, one face too many.
        const good = fs.readFileSync(path.join(folder, 'mesh-0')), total = good.readUInt32LE(4);
        const spoil = (name, change) => { const data = Buffer.from(good); fs.writeFileSync(path.join(folder, `bad-${name}`), change(data) || data); };
        spoil('empty', () => Buffer.alloc(0));
        spoil('cut', data => data.subarray(0, data.length - 5));
        spoil('corner', data => data.subarray(0, data.length - 32));
        spoil('more', data => Buffer.concat([data, data.subarray(data.length - 32)]));
        for (const [name, value] of [['nan', NaN], ['endless', Infinity], ['large', 1.1e9]]) for (const at of [0, 4, 7]) spoil(`${name}-${at}`, data => { data.writeFloatLE(value, 8 + total + at * 4); });
        for (const sides of [0, 2, 5]) spoil(`sides-${sides}`, data => { data[8] = sides; });
        spoil('none', () => Buffer.alloc(8));
    },
    // Points: x and y of each.
    delaunator(folder) {
        const next = random(10181);
        const part = (low, high) => low + (next(1 << 20) + next(1 << 20) / (1 << 20)) / (1 << 20) * (high - low);
        const save = (name, points) => fs.writeFileSync(path.join(folder, name), Buffer.from(new Float64Array(points.flat()).buffer));
        for (let n = 0; n < 600; n++) {
            const size = next(3) ? next(60) : next(900), kind = next(9), wide = 1 + next(20), k = part(-3, 3), away = [0, 0, part(-9, 9), 1e6][next(4)];
            const by = [1, 1, 0.1, 1 / 3, 1e-9, 1e-14, 1e12, 1e70, 1e-70][next(9)];
            let points = Array.from({ length: size }, (_, i) => [
                // A cloud, a grid, a ring, rings, a line, a line that is all but one, a spiral, a corner of a circle, and heaps.
                () => [part(0, 1), part(0, 1)], () => [i % wide, Math.floor(i / wide)], () => [Math.cos(i * 6.283185307179586 / size), Math.sin(i * 6.283185307179586 / size)],
                () => [Math.cos(i) * (i % 4), Math.sin(i) * (i % 4)], () => [i, i * k], () => [part(0, 1), k + part(0, 1e-15)],
                () => [Math.cos(i / 9) * i, Math.sin(i / 9) * i], () => [Math.cos(i / size), Math.sin(i / size)], () => [next(3) + part(0, 1e-3), next(3) + part(0, 1e-3)],
            ][kind]());
            if (next(4) === 0) points = points.concat(points.slice(0, next(20)));
            if (next(3) === 0) for (let i = points.length - 1; i > 0; i--) { const j = next(i + 1); [points[i], points[j]] = [points[j], points[i]]; }
            save(`points-${n}`, points.map(([x, y]) => [x * by + away, y * by + away]));
        }
        // Points whose order takes the original's quicksort as many steps as there are pairs: each time it asks for the middle of three, two
        // of the smallest are among them. After McIlroy, who settles a value only when it is asked for.
        const many = 3000, value = Array(many).fill(many), ids = Array.from(value, (_, i) => i);
        let settled = 0, last = 0;
        const above = (a, b) => {
            if (value[a] === many && value[b] === many) value[a === last ? a : b] = settled++;
            if (value[a] === many) last = a; else if (value[b] === many) last = b;
            return value[a] > value[b];
        };
        const swap = (a, b) => { [ids[a], ids[b]] = [ids[b], ids[a]]; };
        const sort = (left, right) => {
            if (right - left <= 20) { for (let i = left + 1; i <= right; i++) for (let j = i; j > left && above(ids[j - 1], ids[j]); j--) swap(j - 1, j); return; }
            let i = left + 1, j = right;
            swap(left + right >> 1, i);
            for (const [a, b] of [[left, right], [i, right], [left, i]]) if (above(ids[a], ids[b])) swap(a, b);
            const middle = ids[i];
            for (;;) {
                do i++; while (above(middle, ids[i]));
                do j--; while (above(ids[j], middle));
                if (j < i) break;
                swap(i, j);
            }
            swap(left + 1, j);
            sort(i, right);
            sort(left, j - 1);
        };
        sort(0, many - 1);
        save('slow', value.map(k => k < 3 ? [Math.cos(k * 2.1) / 2, Math.sin(k * 2.1) / 2] : [Math.cos(k * 2.4) * (3 + k / 100), Math.sin(k * 2.4) * (3 + k / 100)]));
        // Numbers that are refused, half a point, half a number, and none.
        const some = [[0, 0], [1, 0], [0, 1], [1, 1]];
        for (const [i, wrong] of [NaN, Infinity, -Infinity, 1e75, -1e76].entries()) for (const at of [0, 1]) save(`bad-${i}-${at}`, some.with(i % 4, at ? [wrong, 0] : [0, wrong]));
        save('small', [[1e-300, 0], [1, 5e-324], [0, 1], [1, -1e-76]]);
        save('half', [[0, 0], [1, 0], [0, 1], [1]]);
        fs.writeFileSync(path.join(folder, 'cut'), Buffer.alloc(21));
        save('none', []);
    },
    earcut(folder) {
        const next = random(10160);
        const part = () => next(1 << 20) / (1 << 20);
        let count = 0;
        const save = (name, rings) => {
            const starts = [];
            let at = rings[0].length;
            for (const ring of rings.slice(1)) { starts.push(at); at += ring.length; }
            const head = Buffer.alloc(4 + starts.length * 4);
            [starts.length, ...starts].forEach((value, i) => head.writeUInt32LE(value, i * 4));
            const points = Buffer.alloc(at * 16);
            rings.flat(2).forEach((value, i) => points.writeDoubleLE(value, i * 8));
            const file = Buffer.concat([head, points]);
            fs.writeFileSync(path.join(folder, `${name}-${count++}`), file);
            return file;
        };
        const around = (n, x, y, size, rough, twist = 1) => Array.from({ length: n }, (_, i) => {
            const angle = i * twist / n * 2 * Math.PI, far = size * (1 - rough * part());
            return [x + Math.cos(angle) * far, y + Math.sin(angle) * far];
        });
        // Corners at whole numbers along straight sides: a row of slots, and holes with a corner at every step.
        const box = (x, y, w, h, from) => {
            const ring = [];
            for (let i = 0; i < w; i++) ring.push([x + i, y]);
            for (let i = 0; i < h; i++) ring.push([x + w, y + i]);
            for (let i = w; i > 0; i--) ring.push([x + i, y + h]);
            for (let i = h; i > 0; i--) ring.push([x, y + i]);
            return [...ring.slice(from), ...ring.slice(0, from)];
        };
        for (let n = 0; n < 300; n++) {
            const rings = [box(0, 0, 60, 60, next(100))];
            for (let k = 0; k < 9; k++) {
                const w = 1 + next(14), h = 1 + next(14);
                rings.push(box(2 + k % 3 * 19 + next(4), 2 + Math.floor(k / 3) * 19 + next(4), w, h, next(w + h)));
                // One corner less, so that a ring has an odd number of them too.
                if (next(2)) rings.at(-1).pop();
                if (next(2)) rings.at(-1).reverse();
            }
            save('straight', rings);
        }
        // Found by `kon anything diff --search`: a hole on the outline takes corners away while others are still to be
        // joined, and the box of the block before them must grow to the left, down, right and up. Corners and sizes of holes
        // as in shim_grid.
        for (const [corners, sizes, side] of [
            ['6161616161616161616161616161616161616161616161616161616161616161bebe393637362c3961323038343838bebebe3537362c39613230382c303135323339333730613331312e33363839333637346137', '616e6e656155', 149],
            ['61616161616161616161616161616161616161616161616161616161616161610001615f614e61533b613520', '2f2e2e', 98],
            ['ffff616161726161612e61616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161ff7171717171717171717171717161616161616161616161', '326566', 5],
            ['617374756161616161616161616161616161616161616161616161616161616161616161747576616161616161616161616161616161616161616161616174757661', 'fefffeff0380', 8],
        ]) {
            const bytes = [...Buffer.from(corners, 'hex')], rings = [];
            for (const size of Buffer.from(sizes, 'hex')) rings.unshift(bytes.splice(Math.max(0, (bytes.length >> 1) - size % 9) * 2));
            rings.unshift(bytes);
            save('touching', rings.map(ring => Array.from({ length: ring.length >> 1 }, (_, i) => [ring[i * 2] % side, ring[i * 2 + 1] % side])));
        }
        for (let n = 0; n < 400; n++) {
            const size = [1, 1000, 1e-9, 1e12, 1e-305, 1e70][n % 6];
            const corners = 3 + next(n % 10 ? 120 : 1500);
            // One turn round, or more, which crosses itself all over.
            const rings = [around(corners, 0, 0, size, [0, 0.1, 0.8][next(3)], n % 7 ? 1 : 2 + next(3))];
            if (n % 2) {
                // Holes that lie apart, on a grid inside, or anywhere, over each other and the outline.
                const side = 1 + next(6), tidy = next(3) > 0;
                for (let k = 0; k < side * side; k++) {
                    const x = tidy ? (k % side + 0.5) / side - 0.5 : part() * 2 - 1, y = tidy ? (Math.floor(k / side) + 0.5) / side - 0.5 : part() * 2 - 1;
                    rings.push(around(1 + next(12), x * 0.6 * size, y * 0.6 * size, size * 0.25 / side, 0.5));
                }
                if (next(3) === 0) rings.push(rings[1], []);
            }
            for (const ring of rings) if (next(2)) ring.reverse();
            const file = save('polygon', rings);
            if (n % 20) continue;
            const damaged = Buffer.from(file);
            switch (n / 20 % 5) {
                case 0: damaged.writeUInt32LE(0xffffffff, 0); break;
                case 1: damaged.writeDoubleLE(NaN, file.length - 8); break;
                case 2: damaged.writeDoubleLE(n % 200 < 100 ? 1e76 : -1e76, file.length - 16); break;
                case 3: damaged.writeUInt32LE(1, 0); damaged.writeUInt32LE(0x7fffffff, 4); break;
                case 4: damaged.writeUInt32LE(2, 0); break;
            }
            fs.writeFileSync(path.join(folder, `damaged-${count++}`), damaged);
        }
    },
    // FBX: whole scenes with everything the reader looks at, in text and in binary, some of them damaged.
    ufbx(folder) {
        const next = random(10140), one = list => list[next(list.length)], part = (low, high) => low + next(1 << 20) / (1 << 20) * (high - low), many = (count, make) => Array.from({ length: count }, (_, i) => make(i));
        const zlib = require('node:zlib');
        const node = (name, values = [], children = []) => ({ name, values, children: children.flat(9).filter(Boolean) });
        // A value is a string, or a number of a type, or an array of them.
        const S = v => ({ k: 'S', v }), L = v => ({ k: 'L', v }), I = v => ({ k: 'I', v }), D = v => ({ k: 'D', v });
        const array = (type, name, v) => node(name, [{ k: type, v, array: true }]);
        const bits = new DataView(new ArrayBuffer(8));
        const asFloat = v => { bits.setInt32(0, v); return bits.getFloat32(0); };
        const number = v => Object.is(v, -0) ? '-0' : Number.isInteger(v) && Math.abs(v) < 1e15 ? `${v}` : `${v}`.replace('e+', 'e');
        const text = (all, version) => {
            const out = one([`; FBX ${version / 1000 | 0}.${version / 100 % 10}.0 project file\n; ----\n\n`, `; FBX ${version / 1000 | 0}.${version / 100 % 10}.0 project file\n`, `; FBX ${version / 1000 | 0}.${version / 100 % 10}.0 project file\n; Created by Blender\n\n`, '', '; made by hand, without a version\n']);
            const write = (each, depth) => {
                const tabs = '\t'.repeat(depth);
                const values = each.values.map(value => value.array
                    ? `*${value.v.length} {\n${tabs}\ta: ${value.v.map(v => value.k === 'f' && version < 7200 ? number(asFloat(v)) : number(v)).join(next(9) ? ',' : ' ,\n')}\n${tabs}}`
                    : value.k === 'S' ? `"${value.v.replace(/"/g, '&quot;').split('\0\x01').reverse().join('::')}"` : value.k === 'R' ? `"${value.v.toString('base64')}"` : value.k === 'C' ? value.letter || one(value.v ? ['Y', 'T'] : ['N', 'F']) : number(value.v));
                const inner = each.children.length || each.open ? ` {\n${each.children.map(child => write(child, depth + 1)).join('')}${tabs}}` : '';
                return `${tabs}${each.name}: ${each.name === 'Content' ? `,\n${tabs}\t` : ''}${values.join(', ')}${inner}\n${next(30) ? '' : `${tabs}; a word\n`}`;
            };
            return Buffer.from(out + all.map(each => write(each, 0)).join(''), 'utf8');
        };
        const binary = (all, version, big) => {
            const wide = version >= 7500;
            const u32 = v => { const b = Buffer.alloc(4); big ? b.writeUInt32BE(v >>> 0) : b.writeUInt32LE(v >>> 0); return b; };
            const place = v => { if (!wide) return u32(v); const b = Buffer.alloc(8); big ? b.writeBigUInt64BE(BigInt(v)) : b.writeBigUInt64LE(BigInt(v)); return b; };
            const plain = (k, v) => {
                if (k === 'b' || k === 'C') return Buffer.from([v ? 1 : 0]);
                const b = Buffer.alloc({ Y: 2, i: 4, I: 4, f: 4, F: 4, l: 8, L: 8, d: 8, D: 8 }[k]);
                const end = big ? 'BE' : 'LE';
                if (k === 'Y') b[`writeInt16${end}`](v); else if (k === 'i' || k === 'I') b[`writeInt32${end}`](v); else if (k === 'l' || k === 'L') b[`writeBigInt64${end}`](BigInt(v)); else if (k === 'f') b[`writeInt32${end}`](v); else if (k === 'F') b[`writeFloat${end}`](v); else b[`writeDouble${end}`](v);
                return b;
            };
            const value = each => {
                if (each.array) {
                    const data = Buffer.concat(each.v.map(v => plain(each.k, v))), packed = next(2) ? zlib.deflateSync(data) : null;
                    return Buffer.concat([Buffer.from(each.k), u32(each.v.length + (next(1500) ? 0 : 1)), u32(packed ? 1 : 0), u32((packed || data).length), packed || data]);
                }
                if (each.k === 'S' || each.k === 'R') { const data = Buffer.from(each.v); return Buffer.concat([Buffer.from(each.k), u32(data.length), data]); }
                if (each.raw) return each.raw;
                if (each.letter) return Buffer.from(`C${each.letter}`);
                // A number may be of any type that holds it.
                const k = each.k === 'D' ? one(['D', 'D', 'D', 'F']) : each.k === 'I' && Math.abs(each.v) < 30000 ? one(['I', 'I', 'Y', 'L', 'D']) : each.k;
                return Buffer.concat([Buffer.from(k), plain(k, each.v)]);
            };
            const empty = Buffer.alloc(wide ? 25 : 13);
            const write = (each, at) => {
                const values = Buffer.concat(each.values.map(value)), start = at + (wide ? 25 : 13) + each.name.length;
                const inner = [];
                let end = start + values.length;
                if (each.children.length || each.open) {
                    for (const child of each.children) { inner.push(write(child, end)); end += inner.at(-1).length; }
                    inner.push(empty);
                    end += empty.length;
                }
                return Buffer.concat([place(end), place(each.values.length), place(values.length + (each.lies ? 1000000 : 0)), Buffer.from([each.name.length]), Buffer.from(each.name), values, ...inner]);
            };
            const parts = [Buffer.from('Kaydara FBX Binary  \0\x1a', 'latin1'), Buffer.from([big ? 1 : 0]), u32(version)];
            let at = 27;
            for (const each of all) { parts.push(write(each, at)); at += parts.at(-1).length; }
            return Buffer.concat([...parts, empty, Buffer.alloc(next(40))]);
        };

        const scene = (version, lively, torn) => {
            const objects = [], wires = [];
            let id = 0;
            const p = (name, type, flags, ...values) => node('P', [S(name), S(type), S(type === 'Vector3D' ? 'Vector' : ''), S(flags), ...values.map(v => typeof v === 'string' ? S(v) : Number.isInteger(v) && type !== 'Number' ? I(v) : D(v))]);
            const three = (low, high) => many(3, () => next(5) ? part(low, high) : next(3) - 1);
            const some = (chance, make) => next(chance) ? null : make(), most = (chance, make) => next(chance) ? make() : null;
            const add = (kind, name, type, sub, children = []) => { id += 1 + next(5); objects.push(node(kind, [L(id), S(`${name}\0\x01${type}`), S(sub)], children)); objects.at(-1).open = true; return id; };
            const join = (from, to, prop) => { if (next(80)) wires.push(node('C', prop ? [S('OP'), L(from), L(to), S(prop)] : [S('OO'), L(from), L(to)])); };
            const names = ['Hip', 'Leg', 'a b', 'Größe', '', 'x"y', 'Hip'];
            const models = [], moved = [];
            const props = list => node('Properties70', [], list);
            for (let i = 0; i < 1 + next(7); i++) {
                const kind = one(['Null', 'LimbNode', 'Mesh', 'Mesh', 'Light', 'Camera']);
                const at = add('Model', one(names), 'Model', kind, [node('Version', [I(232)]), props([
                    some(3, () => p('RotationOrder', 'enum', '', next(8))), some(3, () => p('RotationActive', 'bool', '', next(2))), some(3, () => p('InheritType', 'enum', '', next(4))),
                    some(2, () => p('Lcl Translation', 'Lcl Translation', one(['A', 'A+', '', 'AL5', 'M9U', 'AHL2M3']), ...three(-9, 9))), some(2, () => p('Lcl Rotation', 'Lcl Rotation', 'A', ...three(-200, 200))), some(2, () => p('Lcl Scaling', 'Lcl Scaling', 'A', ...three(0.2, 2))),
                    ...['RotationOffset', 'RotationPivot', 'ScalingOffset', 'ScalingPivot', 'PreRotation', 'PostRotation', 'GeometricTranslation', 'GeometricRotation'].map(name => some(5, () => p(name, 'Vector3D', '', ...three(-30, 30)))),
                    some(5, () => p('GeometricScaling', 'Vector3D', '', ...three(0.2, 2))), some(4, () => p('Visibility', 'Visibility', 'A', next(2))), some(4, () => p('size', 'Number', 'AU', part(0, 9))), some(4, () => p('note', 'KString', 'UH', one(['', 'hello', 'a "b"']))),
                    some(9, () => p('RotationSpaceForLimitOnly', 'bool', '', next(2))), some(9, () => p('Lcl Scaling', 'Lcl Scaling', 'A', ...three(0.5, 1.5))),
                ]), node('Shading', [{ k: 'C', v: next(2) }])]);
                join(at, models.length && next(3) ? one(models) : 0);
                models.push(at);
                for (let k = 0; k < 2; k++) moved.push([at, one(['Lcl Translation', 'Lcl Rotation', 'Lcl Scaling', 'PreRotation', 'RotationPivot'])]);
                if (kind === 'Light' || kind === 'Camera' || kind === 'LimbNode') join(add('NodeAttribute', one(names), 'NodeAttribute', kind, [props([p('Color', 'ColorRGB', '', ...three(0, 1)), p('Intensity', 'Number', 'A', part(0, 200))])]), at);
            }

            const videos = many(next(5), i => add('Video', `v${i}`, 'Video', 'Clip', [node('Type', [S('Clip')]), node(one(['Filename', 'FileName']), [S(one(['C:\\art\\a.png', 'C:\\art\\b.png', '/home/a.png', '']))]), some(2, () => node(one(['RelativeFilename', 'RelativeFileName']), [S(one(['a.png', '..\\b.png', '\\c.png', '']))])), some(2, () => node('Content', [{ k: 'R', v: Buffer.from(many(1 + next(40), () => next(256))) }]))]));
            const textures = many(next(4), i => add('Texture', `t${i}`, 'Texture', '', [
                node(one(['FileName', 'Filename']), [S(one(['C:\\art\\a.png', 'C:\\art\\sub\\b.png', 'D:\\a.png', '/home/x/a.png', '']))]), some(2, () => node('RelativeFilename', [S(one(['a.png', 'sub\\b.png', '//c.png', '']))])),
                props([some(2, () => p('UVSet', 'KString', '', one(['map1', 'default']))), some(3, () => p('WrapModeU', 'enum', '', next(3))), some(3, () => p('WrapModeV', 'enum', '', next(3))), some(4, () => p('UVSwap', 'bool', '', next(2))), some(4, () => p('Texture alpha', 'Number', 'A', part(0, 1))), some(4, () => p('BlendMode', 'enum', '', next(34))),
                    ...[['Translation', 'Vector', -1, 1], ['Rotation', 'Vector', -90, 90], ['Scaling', 'Vector', 0.3, 3], ['TextureRotationPivot', 'Vector3D', 0, 1], ['TextureScalingPivot', 'Vector3D', 0, 1]].map(([name, type, low, high]) => some(3, () => p(name, type, 'A', ...three(low, high))))]),
            ]));
            for (const texture of textures) if (videos.length && next(3)) join(one(videos), texture, next(4) ? undefined : 'X');
            if (textures.length && next(3) === 0) {
                const layered = add('LayeredTexture', 'coats', 'LayeredTexture', '', [some(3, () => array('i', 'BlendModes', many(1 + next(3), () => next(40) - 2))), some(3, () => array('d', 'Alphas', many(1 + next(3), () => part(0, 1))))]);
                for (let i = 0; i < 1 + next(3); i++) join(one(textures), layered);
                textures.push(layered);
            }
            const materials = many(next(4), i => add('Material', `m${i}`, 'Material', '', [most(6, () => node('ShadingModel', [S(one(['phong', 'Lambert', 'unknown', '']))])), props([p('DiffuseColor', 'Color', 'A', ...three(0, 1)), some(2, () => p('Opacity', 'double', '', part(0, 1)))])]));
            for (const material of materials) for (const texture of textures) if (next(2)) join(texture, material, one(['DiffuseColor', 'NormalMap', 'Bump', 'DiffuseColor']));

            const shapes = [];
            for (let i = 0; i < next(3); i++) {
                const count = 3 + next(9), sides = [], from = [];
                for (let f = 0; f < 1 + next(5); f++) { const around = one([3, 3, 4, 4, 5, 1, 2]); from.push(sides.length); for (let k = 0; k < around; k++) sides.push(k === around - 1 ? ~next(count) : next(count)); }
                const corners = sides.length, faces = from.length;
                const layer = (kind, name, which, width, extra = []) => {
                    const by = one(['ByPolygonVertex', 'ByPolygonVertex', 'ByVertice', 'ByVertex', 'ByPolygon', 'AllSame', 'ByEdge']), needed = { ByPolygonVertex: corners, ByVertice: count, ByVertex: count, ByPolygon: next(3) ? faces : corners, AllSame: 1, ByEdge: 1 }[by];
                    const indexed = next(2), values = indexed ? 1 + next(5) : next(12) ? needed : needed + next(3) - 1;
                    return node(kind, [I(next(3))], [node('Version', [I(101)]), node('Name', [S(one(['map1', 'other', '']))]), node('MappingInformationType', [S(by)]), node('ReferenceInformationType', [S(indexed ? 'IndexToDirect' : 'Direct')]),
                        array('d', name, many(values * width + (next(150) ? 0 : 1), () => part(-1, 1))), indexed && array('i', which, many(next(12) ? needed : needed + next(3) - 1, () => next(20) ? next(values) : next(9) - 3)), ...extra]);
                };
                const index = [...sides];
                if (!next(10)) index[next(index.length)] = next(99) - 9;
                if (!next(10)) index.pop();
                const skins = [];
                const mesh = add('Geometry', 'g', 'Geometry', 'Mesh', [
                    array('d', 'Vertices', many(count * 3 + (next(20) ? 0 : 1), () => next(60) ? part(-5, 5) : -0)), array('i', 'PolygonVertexIndex', index), some(4, () => array('i', 'Edges', many(next(4), () => next(corners)))),
                    ...many(next(3), () => layer('LayerElementNormal', 'Normals', 'NormalsIndex', 3)), ...many(next(3), () => layer('LayerElementUV', 'UV', 'UVIndex', 2)),
                    some(3, () => layer('LayerElementTangent', 'Tangents', 'TangentsIndex', 3)), some(3, () => layer('LayerElementBinormal', 'Binormals', 'BinormalsIndex', 3)), some(3, () => layer('LayerElementColor', 'Colors', 'ColorIndex', 4)),
                    some(2, () => { const by = one(['AllSame', 'ByPolygon']); return node('LayerElementMaterial', [I(0)], [node('MappingInformationType', [S(by)]), array('i', 'Materials', many(by === 'AllSame' ? 1 + next(3) : faces, () => next(5) - 1))]); }),
                ]);
                for (const at of models) if (!next(models.length)) { join(mesh, at); for (const material of materials) if (next(2)) join(material, at); }
                for (let k = 0; k < next(3); k++) {
                    const skin = add('Deformer', '', 'Deformer', 'Skin', [some(2, () => node('SkinningType', [S(one(['Linear', 'Rigid', 'DualQuaternion', 'Blend']))])), some(4, () => array('i', 'Indexes', many(count, i => i))), some(4, () => array('d', 'BlendWeights', many(count, () => part(0, 1))))]);
                    join(skin, mesh);
                    for (let c = 0; c < next(4); c++) {
                        const weights = next(count + 2), matrix = () => [...many(12, i => i % 5 ? part(-0.3, 0.3) : 1).map((v, i) => i % 4 === 3 ? 0 : v), ...three(-3, 3), 1];
                        const cluster = add('Deformer', '', 'SubDeformer', 'Cluster', [weights && array('i', 'Indexes', many(weights, () => next(40) ? next(count) : next(99) - 9)), weights && array('d', 'Weights', many(next(30) ? weights : weights + 1, () => part(0, 1))), most(9, () => array('d', 'Transform', matrix())), next(9) && array('d', 'TransformLink', matrix())]);
                        join(cluster, skin);
                        if (next(9)) join(one(models), cluster);
                    }
                    skins.push(skin);
                }
                if (next(2)) {
                    const blend = add('Deformer', '', 'Deformer', 'BlendShape');
                    join(blend, mesh);
                    for (let c = 0; c < next(4); c++) {
                        const keys = next(4), channel = add('Deformer', `c${c}`, 'SubDeformer', 'BlendShapeChannel', [node('DeformPercent', [D(part(0, 100))]), most(4, () => array('d', 'FullWeights', many(keys, i => next(9) ? (i + 1) * 100 / keys : part(0, 100)))), some(2, () => props([p('DeformPercent', 'Number', 'A', part(-20, 130))]))]);
                        join(channel, blend);
                        moved.push([channel, 'DeformPercent']);
                        for (let k = 0; k < keys; k++) {
                            const points = next(count + 1), shape = add('Geometry', `s${k}`, 'Geometry', 'Shape', [array('i', 'Indexes', many(points, () => next(30) ? next(count) : next(99) - 9)), array('d', 'Vertices', many(points * 3, () => part(-1, 1))), some(2, () => array('d', 'Normals', many(points * 3, () => part(-1, 1))))]);
                            join(shape, channel);
                            shapes.push(shape);
                        }
                    }
                }
            }
            if (next(4) === 0) add('Pose', 'bind', 'Pose', one(['BindPose', 'RestPose']), many(next(4), () => node('PoseNode', [], [node('Node', [L(next(9) ? one(models) : 99999)]), array('d', 'Matrix', many(16, i => i % 5 ? i > 11 ? part(-4, 4) : 0 : 1))])));

            const second = 46186158000, layers = [];
            for (let i = lively ? 2 : next(3); i > 0; i--) {
                const stack = add('AnimationStack', `take${i}`, 'AnimStack', '', [props([some(2, () => p('LocalStart', 'KTime', '', next(1000) * 1539538600)), some(2, () => p('LocalStop', 'KTime', '', next(5000) * 1539538600)), p('ReferenceStart', 'KTime', '', 0), most(4, () => p('ReferenceStop', 'KTime', '', second))].map(each => { if (each) each.values.at(-1).k = 'L'; return each; }))]);
                for (let k = 0; k < 1 + next(2); k++) {
                    const layer = add('AnimationLayer', `layer${k}`, 'AnimLayer', '', [props([some(3, () => p('Weight', 'Number', 'A', part(0, 120)))])]);
                    join(layer, stack);
                    layers.push(layer);
                }
            }
            for (const layer of layers) for (let i = lively ? 12 : next(7); i > 0; i--) {
                const [target, prop] = one(moved), weigh = prop === 'DeformPercent', axes = weigh ? [prop] : ['X', 'Y', 'Z'];
                const track = add('AnimationCurveNode', one(['T', 'R', 'S']), 'AnimCurveNode', '', [props(axes.map(axis => most(5, () => p(`d|${axis}`, 'Number', 'A', part(-5, 5)))))]);
                join(track, layer);
                join(track, target, prop);
                for (const axis of axes) if (next(4)) {
                    const count = next(9) ? 1 + next(12) : next(2), keys = [], groups = [], still = !next(15);
                    let time = (next(40) - 20) * second / 24;
                    for (let k = 0; k < count; k++) { keys.push(Math.round(time)); time += next(25) && !still ? (1 + next(20)) * second / one([24, 30]) : 0; }
                    for (let left = count; left > 0;) { const size = Math.min(left, next(3) ? 1 : 1 + next(4)); groups.push(size); left -= size; }
                    if (!next(1000)) groups.splice(next(groups.length + 1), 0, -next(2));
                    if (torn) groups.unshift(0);
                    const floats = v => { bits.setFloat32(0, v); return bits.getInt32(0); };
                    const flags = groups.map(() => one([0x2, 0x102, 0x4, 0x8, 0x108, 0x208, 0x408, 0x808, 0x1008, 0x3008, 0x2108, 0x4008, 0x5108, 0x6108, 0xc08, 0]) | (next(3) ? 0 : 0x1000000) | (next(3) ? 0 : 0x2000000));
                    const about = flags.flatMap(flag => flag & 0x200 ? [...three(-1, 1).map(floats), 0] : [floats(next(6) ? part(-40, 40) : part(-900, 900)), floats(next(4) ? part(-40, 40) : 0), next(10000) | next(10000) << 16, 0]);
                    const edge = name => node(name, [], [node('Type', [{ k: 'C', letter: one(['C', 'K', 'M', 'R', 'A', 'X']) }]), some(2, () => node('Repetition', [I(one([-3, -1, 0, 1, 2, 3]))]))]);
                    const curve = add('AnimationCurve', '', 'AnimCurve', '', [node('Default', [D(0)]), array('l', 'KeyTime', keys), array(one(['f', 'd']), 'KeyValueFloat', []), array('i', 'KeyAttrFlags', flags), array(version < 7200 ? 'f' : one(['i', 'f']), 'KeyAttrDataFloat', about), array('i', 'KeyAttrRefCount', groups), some(2, () => edge('Pre-Extrapolation')), some(2, () => edge('Post-Extrapolation'))]);
                    const values = objects.at(-1).children[2].values[0];
                    values.v = many(count + (next(2000) ? 0 : 1), () => next(5) ? part(-20, 20) : 3);
                    if (values.k === 'f') values.v = values.v.map(floats);
                    join(curve, track, `d|${axis}`);
                }
            }
            join(models[0], 0);
            if (!next(40)) join(0, one(models));
            // Some programs hang everything on the root.
            if (!next(6)) for (const at of [...materials, ...textures]) join(at, 0);
            // Links between any two, also in a ring or to nothing.
            for (let i = 0; i < next(4); i++) { const a = next(id + 3), b = next(id + 3); next(2) ? join(a, b) : join(a, b, one(['size', 'X', 'Lcl Rotation'])); }
            if (!next(3)) { const [a, b] = [one(models), one(models)]; wires.push(node('C', [S(one(['PP', 'PO'])), L(a), S('size'), L(b), S('size')])); }

            const axis = () => { const order = one([[1, 2, 0], [2, 1, 0], [0, 1, 2], [2, 0, 1], [1, 1, 0], [5, 2, 0]]); return ['UpAxis', 'FrontAxis', 'CoordAxis'].flatMap((name, i) => [p(name, 'int', '', order[i]), p(`${name}Sign`, 'int', '', one([1, 1, -1]))]); };
            return [
                node('FBXHeaderExtension', [], [node('FBXHeaderVersion', [I(one([1003, 1003, 1004]))]), node('FBXVersion', [I(version)]), some(2, () => node('OtherFlags', [], [node('TCDefinition', [I(one([127, 0]))])])), node('Creator', [S(one(['FBX SDK/FBX Plugins', 'Blender (stable FBX IO) - 2.93.1 - 4.22.0', 'Blender (stable FBX IO) - 4.0 (sub 3)']))]),
                    some(2, () => node('SceneInfo', [S('GlobalInfo\0\x01SceneInfo'), S('UserData')], [props([p('DocumentUrl', 'KString', '', one(['C:\\art\\files\\it.fbx', '/home/x/y/it.fbx', 'C:\\it.fbx', 'it.fbx']))])]))]),
                node('GlobalSettings', [], [props([...axis(), p('UnitScaleFactor', 'double', '', one([1, 100, 2.54])), some(2, () => p('TimeMode', 'enum', '', next(20))), some(3, () => p('CustomFrameRate', 'double', '', part(1, 90)))])]),
                some(3, () => Object.assign(node('Many', many(12, i => I(i))), { lies: !next(20) })),
                node('Documents', [], [node('Document', [L(7), S(''), S('Scene')], [node('RootNode', [L(0)])])]),
                node('Definitions', [], [['Model', 'FbxNode', [p('Lcl Scaling', 'Lcl Scaling', 'A', 1, 1, 1), p('Visibility', 'Visibility', 'A', 1), p('InheritType', 'enum', '', next(3)), p('size', 'Number', 'A', 2.5)]], ['Material', 'FbxSurfacePhong', [p('DiffuseFactor', 'Number', 'A', 1), p('DiffuseColor', 'Color', 'A', 0.8, 0.8, 0.8)]], ['Texture', 'FbxFileTexture', [p('WrapModeU', 'enum', '', 0), p('UVSet', 'KString', '', 'default')]], ['AnimationCurveNode', 'FbxAnimCurveNode', [p('d', 'Compound', '')]]].map(([kind, name, list]) => most(3, () => node('ObjectType', [S(kind)], [node('Count', [I(1)]), node('PropertyTemplate', [S(name)], [props(list)])])))),
                Object.assign(node('Objects', [], objects), { open: true }),
                Object.assign(node('Connections', [], wires), { open: true }),
                some(4, () => node('Takes', [], [node('Current', [S('take0')]), node('Take', [S('take0')], [node('FileName', [S('take0.tak')]), node('LocalTime', [L(0), L(second)]), node('ReferenceTime', [L(0), L(second)])])])),
            ].filter(Boolean);
        };
        const save = (name, data) => fs.writeFileSync(path.join(folder, name), data);
        // The last ones move much.
        for (let n = 0; n < 340; n++) {
            const version = one([7100, 7200, 7300, 7400, 7400, 7500, 7700]), all = scene(version, n >= 300, n === 338);
            // The most letters a name can have, and one more, which only text can say.
            if (n % 20 === 1) all.splice(1, 0, node('x'.repeat(n % 40 > 20 ? 256 : 255), [I(1)]));
            const file = n % 2 ? text(all, version) : binary(all, version, n % 10 === 0);
            save(`scene-${n}`, file);
            if (n % 3 === 0) {
                const damaged = Buffer.from(file), lines = file.toString('latin1').split('\n');
                for (let k = 0; k < 1 + next(3); k++) damaged[next(file.length)] = next(2) ? next(256) : damaged[next(file.length)];
                save(`damaged-${n}`, damaged);
                // Text also by the line: one is lost, comes twice, or has another number.
                for (let k = 0; k < 1 + next(3); k++) { const at = next(lines.length), what = next(4); if (what === 0 && !/[{}]/.test(lines[at])) lines.splice(at, 1); else if (what === 1 && !/[{}]/.test(lines[at])) lines.splice(at, 0, lines[at]); else lines[at] = lines[at].replace(/\d+/, () => `${next(300)}`); }
                if (n % 2) save(`changed-${n}`, Buffer.from(lines.join('\n'), 'latin1'));
            }
            if (n % 10 === 0) save(`short-${n}`, file.subarray(0, next(file.length)));
            // Text that ends with a line, but within a node.
            if (n % 10 === 5) save(`short-${n}`, file.subarray(0, file.indexOf(10, next(file.length - 9)) + 1));
        }
        // Only the first eight values of a node are read, so what the ninth is does not matter.
        const ninth = scene(7400);
        ninth.splice(1, 0, node('Many', [...many(8, i => I(i)), { raw: Buffer.from('?') }]));
        save('ninth', binary(ninth, 7400));
    },
};

// The tests of the library itself, run in every build.
const own = { quirc: ['qr_test.kon'], dr_flac: ['flac_test.kon'], libdeflate: ['deflate_test.kon'], dr_wav: ['audio_test.kon'], md4c: ['markdown_test.kon'], libyaml: ['yaml_test.kon'], expat: ['xml_test.kon'], nanopb: ['protobuf_test.kon'], msgpack: ['msgpack_test.kon'], yyjson: ['json_test.kon'], simdutf: ['utf_test.kon'], fast_float: ['number_test.kon', 'toml_test.kon', 'text_test.kon'], ufbx: ['fbx_tree_test.kon', 'fbx_test.kon'], meshoptimizer: ['mesh_order_test.kon', 'mesh_simplify_test.kon'], bc7enc: ['bc_test.kon'], delaunator: ['delaunay_test.kon'], mikktspace: ['tangents_test.kon'], cctz: ['date_test.kon', 'zone_test.kon'], tinycbor: ['cbor_test.kon'], libunibreak: ['breaks_test.kon'], qrcodegen: ['qr_test.kon'], qoi: ['image_test.kon'], xxhash: ['xxhash_test.kon'], crc32c: ['crc_test.kon'], xoshiro: ['xoshiro_test.kon'], pcg: ['pcg_test.kon'], http: ['http_test.kon'], zlib: ['compress_test.kon', 'archive_test.kon'], lz4: ['compress_test.kon'], regex: ['regex_lite_test.kon'], png: ['image_test.kon'], utf8proc: ['unicode_test.kon'], earcut: ['earcut_test.kon'] };

// How many new cases a change gets, where 3,000 take long: the C needs milliseconds for a large code.
const fuzz = { quirc: '300', dr_flac: '3000', dr_wav: '4000', libdeflate: '3000', ufbx: '300', meshoptimizer: '1000', qrcodegen: '400', bc7enc: '1500' };

// ---- What must be found: [file, what is right, what is wrong] ----
const mutants = {
    dr_flac: [
        ['flac.kon', 'if low != plain {', 'if low != 15 {'],
        ['flac.kon', 'let wide = 4 + how', 'let wide: u64 = 4'],
        ['flac.kon', ' || size & ((1 << parts) - 1) != 0', ''],
        ['flac.kon', ' || size >> parts < order', ''],
        ['flac.kon', 'if count == 0 { 0 } else { b.signed(data, count) }', 'b.signed(data, count)'],
        ['flac.kon', 'if few == 8 { break }', ''],
        ['flac.kon', 'let most = low + 8', 'let most = low'],
        ['flac.kon', 'data.length - at < 8 { break }', 'data.length - at < 9 { return false }'],
        ['flac.kon', 'weights[1] = -3', 'weights[1] = -2'],
        ['flac.kon', 'weights[3] = -1', 'weights[3] = 1'],
        ['flac.kon', 'if order <= 4 {', 'if order <= 5 {'],
        ['flac.kon', 'spare >= bits', 'spare > bits'],
        ['flac.kon', 's[i] << spare as i64', 's[i]'],
        ['flac.kon', 'kind >= 8 && kind <= 12', 'kind >= 8 && kind <= 13'],
        ['flac.kon', 'if order > size { return err(FlacError.Corrupt) }', ''],
        ['flac.kon', 'precision == 16 || ', ''],
        ['flac.kon', ' || shift < 0', ''],
        ['flac.kon', 'if frame.kind == 9 && c == 0 || (frame.kind == 8 || frame.kind == 10) && c == 1 { 1 }', 'if frame.kind == 9 && c == 0 || frame.kind == 8 && c == 1 { 1 }'],
        ['flac.kon', 'right = a - (b >> 1)', 'right = a - b / 2'],
        ['flac.kon', 'left = a + b', 'left = a - b'],
        ['flac.kon', '!= (data[end] as u64) << 8 | data[end + 1] as u64', '== 65536'],
        ['flac.kon', 'if sum8(data, from, end) != data[end] as u64 {', 'if false {'],
        ['flac.kon', 'sizes == 0 || ', ''],
        ['flac.kon', 'rate == 15 || ', ''],
        ['flac.kon', 'if size == 65535 { return err(FlacError.Corrupt) }', ''],
        ['flac.kon', 'if rate == 12 { 1 }', 'if rate == 12 { 0 }'],
        ['flac.kon', 'if data[at + 5] & 16 != 0 { size += 10 }', ''],
        ['flac.kon', 'if total == 0 { at < data.length }', 'if total == 0 { false }'],
        ['flac.kon', 'if size > data.length - at { return err(FlacError.Truncated) }\n        at += size\n    }\n    let t', 'at += size\n    }\n    let t'],
    ],
    dr_wav: [
        ['audio.kon', 'at.formatSize < 40 || ', ''],
        ['audio.kon', 'readU16LE(data, at.format + 16) != 22', 'false'],
        ['audio.kon', 'at.format + 24)', 'at.format + 26)'],
        ['audio.kon', '|| bits == 24 || bits == 32) || kind == 3', '|| bits == 32) || kind == 3'],
        ['audio.kon', '(bits == 32 || bits == 64) ||', 'bits == 32 ||'],
        ['audio.kon', '(kind == 6 || kind == 7) && bits == 8', '(kind == 6 || kind == 7)'],
        ['audio.kon', 'bits & 0x7f800000 == 0x7f800000', 'bits & 0x7fffffff == 0x7f800000'],
        ['audio.kon', 'bits & 0x7ff0000000000000 == 0x7ff0000000000000', 'false'],
        ['audio.kon', 'loud == 0 { part + 8 }', 'loud == 0 { part }'],
        ['audio.kon', '<< (loud - 1)', '<< loud'],
        ['audio.kon', '(part >> 1) + 132) <<', '(part >> 1) + 128) <<'],
        ['audio.kon', '!= 0) == mu', '== 0) == mu'],
        ['audio.kon', 'as u32) << 24 | (readU16LE(bytes, at) as u32) << 8', 'as u32) << 16 | readU16LE(bytes, i * 3) as u32'],
        ['audio.kon', 'readU32LE(bytes, i * 8 + 4)', 'readU32LE(bytes, i * 8)'],
        ['audio.kon', 'if samples != 0 || format == 0 {', 'if format == 0 {'],
        ['audio.kon', 'perSecond != alignment * (rate as u64)', 'false'],
    ],
    libdeflate: [
        ['deflate.kon', 'codes[leaf + 1] >> 10 <= codes[inner] >> 10', 'codes[leaf + 1] >> 10 < codes[inner] >> 10'],
        ['deflate.kon', 'codes[inner + 1] >> 10 < codes[leaf] >> 10', 'codes[inner + 1] >> 10 <= codes[leaf] >> 10'],
        ['deflate.kon', 'depth = longest - 1\n', 'depth = longest - 2\n'],
        ['deflate.kon', 'if from == end { return }', 'if from + 1 >= end { return }'],
        ['deflate.kon', 'if self.fresh < 512 ||', 'if self.fresh < 513 ||'],
        ['deflate.kon', 'self.fresh * 200 / 512 *', 'self.fresh * 201 / 512 *'],
        ['deflate.kon', 'if size < 10000 && self', 'if size < 11000 && self'],
        ['deflate.kon', 'if one.length >= 9 { 9 }', 'if one.length >= 10 { 9 }'],
        ['deflate.kon', 'value >> 5 & 6 | value & 1', 'value >> 5 & 6'],
        ['deflate.kon', 'while end - from >= 11 {', 'while end - from >= 12 {'],
        ['deflate.kon', '} else if end - from >= 4 {', '} else if end - from >= 5 {'],
        ['deflate.kon', 'if stored <= dynamic', 'if stored < dynamic'],
        ['deflate.kon', 'if near <= at { return best }', 'if near < at { return best }'],
        ['deflate.kon', 'if first <= at { return best }', 'if first < at { return best }'],
        ['deflate.kon', 'if length >= nice { return best }', 'if length > nice { return best }'],
        ['deflate.kon', 'if count + 5 > data.length - from { return }', 'if count + 6 > data.length - from { return }'],
        ['deflate.kon', 'if size < 512 { return', 'if size < 513 { return'],
        ['deflate.kon', 'b.counts[i] > all >> 10', 'b.counts[i] >= all >> 10'],
        ['deflate.kon', '4 * (next.length - now.length) +', '3 * (next.length - now.length) +'],
        ['deflate.kon', 'tries: 35, nice: 65', 'tries: 34, nice: 65'],
        ['deflate.kon', 'tries: 100, nice: 130', 'tries: 90, nice: 130'],
        ['deflate.kon', 'tries: 600', 'tries: 500'],
        ['deflate.kon', 'if end - at < LARGE + SMALL {', 'if end - at <= LARGE + SMALL {'],
        ['deflate.kon', 'b.steps.length < MATCHES && !b.ends(at - from, end - at) {\n        let', 'b.steps.length <= MATCHES && !b.ends(at - from, end - at) {\n        let'],
        ['deflate.kon', 'b.steps.length < MATCHES && !b.ends(at - from, end - at) {\n            if', 'b.steps.length <= MATCHES && !b.ends(at - from, end - at) {\n            if'],
        ['deflate.kon', 'now.distance <= 4096', 'now.distance < 4096'],
        ['deflate.kon', 'now.distance > 8192', 'now.distance >= 8192'],
        ['deflate.kon', 'again += least(end - again, at - from)', 'again += least(end - again, 10000)'],
        ['deflate.kon', 'how.tries >> 1)', 'how.tries)'],
        ['deflate.kon', 'better(next, now, 6)', 'better(next, now, 5)'],
        ['deflate.kon', 'data.length <= 55 -', 'data.length < 55 -'],
    ],
    md4c: [
        ['markdown.kon', 'byte > 32 && byte < 127 && !isDigit(byte)', 'byte > 31 && byte < 127 && !isDigit(byte)'],
        ['markdown.kon', 'scalar == 0 || scalar > 0x10ffff ||', 'scalar > 0x10ffff ||'],
        ['markdown.kon', 'scalar == 0xa0 || scalar == 0x1680', 'scalar == 0x1680'],
        ['markdown.kon', 'scalar == 0x205f || scalar == 0x3000', 'scalar == 0x3000'],
        ['markdown.kon', 'if byte == 47 { return if byteAt(data, at + 1, end) == 62 { at + 2 } else { 0 } }', 'if byte == 47 { return at + 2 }'],
        ['markdown.kon', 'if at == start || !(isLetter(byte)', 'if !(isLetter(byte)'],
        ['markdown.kon', 'if byteAt(data, sign, end) != 61 { continue }\n        at = spaceEnd(data, sign + 1, end)', 'if byteAt(data, sign, end) != 61 { continue }\n        at = sign + 1'],
        ['markdown.kon', 'data[at] != 61 && data[at] != 60 && data[at] != 62 && data[at] != 96', 'data[at] != 61 && data[at] != 60 && data[at] != 62'],
        ['markdown.kon', ' details dialog ', ' dialog '],
        ['markdown.kon', 'let whole = tagEnd(data, from, end)\n    return if whole > 0 && spaceEnd(data, whole, end) == end { 7 }', 'let whole = tagEnd(data, from, end)\n    return if whole > 0 { 7 }'],
        ['markdown.kon', 'if isEnd && next != 47 {', 'if isEnd {'],
        ['markdown.kon', 'return if isEmpty { 0 } else { at + 1 }', 'return at + 1'],
        ['markdown.kon', 'if size > 999 { return 0 }', 'if size > 998 { return 0 }'],
        ['markdown.kon', 'if data[at] & 0xc0 != 0x80 { size += 1 }', 'size += 1'],
        ['markdown.kon', 'if byte == 60 || byte == 10 { return from }', 'if byte == 10 { return from }'],
        ['markdown.kon', 'if open > 32 { return from }', 'if open > 31 { return from }'],
        ['markdown.kon', 'return if open > 0 { from } else { at }', 'return at'],
        ['markdown.kon', 'if byte == 40 && quote == 40 { return 0 }', ''],
        ['markdown.kon', 'column += if self.doc.data[at] == 9 { 4 - column % 4 } else { 1 }', 'column += if self.doc.data[at] == 9 { 4 } else { 1 }'],
        ['markdown.kon', 'self.doc.nodes[node].lastLine = if here.last == 0 { here.firstLine } else { self.doc.nodes[here.last].lastLine }', ''],
        ['markdown.kon', 'if self.isApart(item) { isTight = false }', ''],
        ['markdown.kon', 'if self.isApart(inner) { isTight = false }', ''],
        ['markdown.kon', 'here.kind == Kind.CodeBlock && open.mark == 0 || here.kind == Kind.HtmlBlock', 'here.kind == Kind.HtmlBlock'],
        ['markdown.kon', 'if mark != 32 && mark | 32 != 120 { return }', 'if mark != 32 && mark != 120 { return }'],
        ['markdown.kon', 'item.firstLine != here.firstLine || item.task', 'item.task'],
        ['markdown.kon', 'if whole > 0 { stop = whole } else { titleTo = 0 }', 'stop = whole'],
        ['markdown.kon', 'let titleFrom = spaceEnd(data, to, end)\n            var titleTo: u64 = if titleFrom > to {', 'let titleFrom = spaceEnd(data, to, end)\n            var titleTo: u64 = if titleFrom >= to {'],
        ['markdown.kon', 'if self.labels.get(view name).isNone() {', 'if true {'],
        ['markdown.kon', 'if at == start || isHex && at - start > 6 ||', 'if at == start ||'],
        ['markdown.kon', 'while at < end && at - start < 7 {', 'while at < end && at - start < 8 {'],
        ['markdown.kon', 'if found >> 32 != 0 { addLetter(edit self.doc.data, (found >> 32) as u32) }', ''],
        ['markdown.kon', 'return unicode.caseFold(view name)', 'return take name'],
        ['markdown.kon', 'if self.matched < self.open.length && !self.isEmpty && self.tip() == Kind.Paragraph {', 'if false {'],
        ['markdown.kon', 'if here.first == 0 { return 0 }', ''],
        ['markdown.kon', 'if self.indent < open.indent { return 0 }', 'if self.indent + 1 < open.indent { return 0 }'],
        ['markdown.kon', 'if at - self.nextAt >= open.count {', 'if at - self.nextAt == open.count {'],
        ['markdown.kon', 'if self.indent < 4 && self.byte(self.nextAt) == open.mark {', 'if self.byte(self.nextAt) == open.mark {'],
        ['markdown.kon', 'self.skip(if self.indent < open.indent { self.indent } else { open.indent })', ''],
        ['markdown.kon', 'return if self.isEmpty && open.html > 5 { 0 } else { 1 }', 'return if self.isEmpty { 0 } else { 1 }'],
        ['markdown.kon', 'if self.tip() == Kind.Paragraph { return 0 }\n            self.skip(4)', 'self.skip(4)'],
        ['markdown.kon', 'if at - from < 7 && (at == end', 'if at - from < 8 && (at == end'],
        ['markdown.kon', 'if byte == 96 { for i in at..end { if self.doc.data[i] == 96 { isRight = false } } }', ''],
        ['markdown.kon', 'if kind > 0 && (kind < 7 ||', 'if kind > 0 && (kind < 8 ||'],
        ['markdown.kon', 'if close == from || isBlank(self.doc.data[close - 1]) { to = close }', 'to = close'],
        ['markdown.kon', 'at - from < 9 {\n                number', 'at - from < 10 {\n                number'],
        ['markdown.kon', 'isOrdered && number != 1 ||', 'false ||'],
        ['markdown.kon', '|| top.mark != mark ||', '||'],
        ['markdown.kon', 'if !hasPipe { return false }', ''],
        ['markdown.kon', 'let isMarked = !isEscaped && byte == 92', 'let isMarked = byte == 92'],
        ['markdown.kon', 'if !isWhite && isGap(self.doc.data[from])', 'if isGap(self.doc.data[from])'],
        ['markdown.kon', 'if self.doc.data[i] == 10 { self.doc.data[i] = 32 }', ''],
        ['markdown.kon', 'if count > 1 { Kind.LineBreak }', 'if count > 2 { Kind.LineBreak }'],
        ['markdown.kon', 'at - from > 33 || byteAt(data, at, end) != 58', 'at - from > 34 || byteAt(data, at, end) != 58'],
        ['markdown.kon', 'at - start > 63 ||', 'at - start > 64 ||'],
        ['markdown.kon', '|| data[start] == 45 ||', '||'],
        ['markdown.kon', 'if holds(data, at, end, "<!-->") { stop = at + 5 } else if', 'if'],
        ['markdown.kon', 'if !self.brackets[before].isActive { break }\n                    self.brackets[before].isActive = false', ''],
        ['markdown.kon', '(mark != 95 || !isRight || isPunctuation(before))', '(mark != 95 || !isRight)'],
        ['markdown.kon', '(mark != 95 || !isLeft || isPunctuation(behind))', 'true'],
        ['markdown.kon', '&& end.original % 3 != 0 && (start.original', '&& (start.original'],
        ['markdown.kon', '(start.original + end.original) % 3 == 0', 'false'],
        ['markdown.kon', 'if mark == 126 && at - from > 2 { return at }', ''],
        ['markdown.kon', 'if end.mark == 126 { isFound = start.count == end.count } else', 'if end.mark == 126 { isFound = true } else'],
        ['markdown.kon', 'if end.canOpen { kind += 3 }', ''],
        ['markdown_tables.kon', 'high = middle } else if scalar', 'high = middle / 2 } else if scalar'],
    ],
    libyaml: [
        ['yaml.kon', 'if byte < 32 && byte != 9 && byte != 10 && byte != 13 || byte == 127 { return i }', 'if byte < 32 && byte != 9 && byte != 10 && byte != 13 { return i }'],
        ['yaml.kon', 'source.byte(i + 1) < 0xa0 && source.byte(i + 1) != 0x85', 'source.byte(i + 1) < 0xa0'],
        ['yaml.kon', 'source.byte(i + 2) >= 0xbe', 'source.byte(i + 2) >= 0xbf'],
        ['yaml.kon', 'if first == 0xc2 && self.byte(text, ahead + 1) == 0x85 { return 2 }', ''],
        ['yaml.kon', 'self.byte(text, ahead + 2) | 1 == 0xa9', 'self.byte(text, ahead + 2) == 0xa9'],
        ['yaml.kon', 'return if self.byte(text, ahead + 1) == 10 { 2 } else { 1 }', 'return 1'],
        ['yaml.kon', 'key.index + 1024 < self.index', 'key.index + 1023 < self.index'],
        ['yaml.kon', 'key.line < self.line ||', 'false ||'],
        ['yaml.kon', 'isRequired: self.flow == 0 && self.indent == self.column', 'isRequired: false'],
        ['yaml.kon', 'if self.indents.length >= DEPTH {', 'if self.indents.length > DEPTH {'],
        ['yaml.kon', 'if self.indents.length + self.flow >= DEPTH {', 'if self.indents.length + self.flow > DEPTH {'],
        ['yaml.kon', 'self.byte(text, 0) == 9 && (self.flow > 0 || !self.isKeyAllowed)', 'self.byte(text, 0) == 9'],
        ['yaml.kon', 'if self.flow == 0 { self.isKeyAllowed = true }', 'self.isKeyAllowed = true'],
        ['yaml.kon', 'self.byte(text, 2) == byte && self.isBlankOrEnd(text, 3)', 'self.byte(text, 2) == byte'],
        ['yaml.kon', 'byte == 63 && (self.flow > 0 || isAlone)', 'byte == 63 && isAlone'],
        ['yaml.kon', 'self.isKeyAllowed = isEntry || self.flow == 0', 'self.isKeyAllowed = true'],
        ['yaml.kon', 'if byte == 58 && (self.flow > 0 || isAlone) {', 'if byte == 58 && isAlone {'],
        ['yaml.kon', 'after == 63 || after == 58 || after == 44', 'after == 58 || after == 44'],
        ['yaml.kon', 'isWhole && (byte == 44 || byte == 91 || byte == 93)', 'byte == 44 || isWhole && (byte == 91 || byte == 93)'],
        ['yaml.kon', '!(self.flow > 0 && self.byte(text, 0) == 44)', 'true'],
        ['yaml.kon', 'if count > 9 { return 0 }', 'if count > 11 { return 0 }'],
        ['yaml.kon', 'isRight = minor == 1 || minor == 2', 'isRight = minor >= 1'],
        ['yaml.kon', 'if first != 10 { addLetter(edit self.doc.data, first) } else if self.breaks.length == 0', 'if self.breaks.length == 0'],
        ['yaml.kon', 'else if self.breaks.length == 0 { self.doc.data.add(32) }', 'else { self.doc.data.add(32) }'],
        ['yaml.kon', 'if self.indent >= 0 { self.indent + more } else { more }', 'more'],
        ['yaml.kon', 'first == 10 && !wasBlank && !isBlank', 'first == 10 && !isBlank'],
        ['yaml.kon', 'first == 10 && !wasBlank && !isBlank', 'first == 10 && !wasBlank'],
        ['yaml.kon', 'if chomp != 45 && first != 0', 'if first != 0'],
        ['yaml.kon', 'if chomp == 43 { self.joinBreaks() }', ''],
        ['yaml.kon', 'if self.column > most { most = self.column }', 'most = self.column'],
        ['yaml.kon', 'if most < self.indent + 1 { most = self.indent + 1 }', ''],
        ['yaml.kon', 'return if most < 1 { 1 } else { most }', 'return most'],
        ['yaml.kon', 'if broken && self.column < least && self.byte(text, 0) == 9 {', 'if false {'],
        ['yaml.kon', 'if isJoined { self.joinBreaks() } else if first != 0', 'if first != 0'],
        ['yaml.kon', 'if byte == 95 { value = 0xa0 }', 'if byte == 95 { value = 0x20 }'],
        ['yaml.kon', 'if byte == 116 || byte == 9 { value = 9 }', 'if byte == 116 { value = 9 }'],
        ['yaml.kon', 'value > 0x10ffff ||', 'value > 0x11ffff ||'],
        ['yaml.kon', 'value >= 0xd800 && value < 0xe000', 'value > 0xd800 && value < 0xe000'],
        ['yaml.kon', 'if self.flow > 0 && (isBracket(next) || next == 63) {', 'if self.flow > 0 && isBracket(next) {'],
        ['yaml.kon', 'if self.flow == 0 && self.column < self.indent + 1 { break }', 'if self.column < self.indent + 1 { break }'],
        ['yaml.kon', 'if first != 0 { self.isKeyAllowed = true }', ''],
        ['yaml.kon', 'if target == 0 || self.doc.nodes[target].size == 0 {', 'if target == 0 {'],
        ['yaml.kon', 'self.doc.nodes[target].size == 0', 'false'],
        ['yaml.kon', '(isInMap || isKeyed) && (what == What.Key || what == What.Value)', 'isInMap && (what == What.Key || what == What.Value)'],
        ['yaml.kon', '!isInMap && what == What.Entry', 'false'],
        ['yaml.kon', 'if token.what == What.Value || token.what == What.Comma {', 'if token.what == What.Value {'],
        ['yaml.kon', "self.anchors = table.map<String, u64>()\n        }", '}'],
        ['yaml.kon', 'if hasVersion {', 'if false {'],
        ['yaml.kon', "if self.doc.roots.length > 0 {\n                while", "if true {\n                while"],
        ['yaml.kon', 'return if here.shape == Shape.Same { self.nodes[here.first] } else { here }', 'return here'],
        ['yaml.kon', 'if here.shape == Shape.Quoted && !core { return Kind.Text }', 'if here.shape == Shape.Quoted { return Kind.Text }'],
        ['yaml.kon', 'data[1] == 111 && data[i] > 55', 'data[1] == 111 && data[i] > 56'],
        ['yaml.kon', "if at == end { return Kind.Text }\n        while", 'while'],
        ['yaml.kon', 'value > (most - digit) / base', 'value > most / base'],
        ['yaml.kon', '{ 9223372036854775808 } else { 9223372036854775807 }', '{ 9223372036854775807 } else { 9223372036854775807 }'],
    ],
    expat: [
        ['xml.kon', 'if self.nodes[around].next != 0 {', 'if self.nodes[around].next != 0 && around == node {'],
        ['xml.kon', 'c >= 0xc0 && c != 0xd7 && c != 0xf7', 'c >= 0xc0 && c != 0xd7'],
        ['xml.kon', 'c >= 0x370 && c != 0x37e', 'c >= 0x36f && c != 0x37e'],
        ['xml.kon', 'c == 0x200d || c >= 0x2070', 'c == 0x200d || c >= 0x206f'],
        ['xml.kon', 'c >= 0xfdf0 && c <= 0xfffd', 'c >= 0xfdef && c <= 0xfffd'],
        ['xml.kon', 'return c <= 0xeffff', 'return true'],
        ['xml.kon', '|| c == 0xb7 ', ''],
        ['xml.kon', 'c > 0xdfff && c < 0xfffe', 'c > 0xdfff && c <= 0xfffe'],
        ['xml.kon', 'if self.here(text) != 62 { return self.wrong(text, Problem.BadForm) }\n        self.at += 1\n        return true\n    }\n\n    // Behind `<?`.', 'self.at += 1\n        return true\n    }\n\n    // Behind `<?`.'],
        ['xml.kon', 'text.byte(from) | 32 == 120 &&', 'text.byte(from) == 120 &&'],
        ['xml.kon', 'self.at - version < 4 ||', 'self.at - version < 3 ||'],
        ['xml.kon', 'text.byte(encoding) < 65 || text.byte(encoding) == 95', 'text.byte(encoding) < 65'],
        ['xml.kon', 'size == 3 && startsAt(text, alone, "yes")', 'startsAt(text, alone, "yes")'],
        ['xml.kon', 'if !isSpace(after) && after != 62 && after != 91 { return self.wrong(text, Problem.BadForm) }', ''],
        ['xml.kon', 'if plain && !isPublic(byte) { return self.fail(Problem.BadForm) }', ''],
        ['xml.kon', 'if self.here(text) == 91 { return self.fail(Problem.Declarations) }\n        if self.here(text) != 62', 'if self.here(text) != 62 && self.here(text) != 91'],
        ['xml.kon', 'if value < 0x110000 { value =', 'if true { value ='],
        ['xml.kon', 'if !isCharacter(value) { return self.fail(Problem.BadReference) }', 'if value > 0x10ffff { return self.fail(Problem.BadReference) }'],
        ['xml.kon', 'if byte == 60 { return self.fail(Problem.BadForm) }', ''],
        ['xml.kon', 'if byte == 13 && self.here(text) == 10 { self.at += 1 }\n                self.doc.data.add(32)', 'self.doc.data.add(32)'],
        ['xml.kon', 'if last != 0 && !self.doc.nodes[last].isElement { self.doc.nodes[last].to = end }', 'if false { self.doc.nodes[last].to = end }'],
        ['xml.kon', 'if self.depth == DEPTH {', 'if self.depth > DEPTH {'],
        ['xml.kon', 'if !apart { return self.wrong(text, Problem.BadForm) }', ''],
        ['xml.kon', 'if count - first < 8 {', 'if count - first < 9 {'],
        ['xml.kon', 'if seen.length == before { return self.fail(Problem.Twice) }', ''],
        ['xml.kon', 'var same = node.to - node.from == end - from', 'var same = true'],
        ['xml.kon', 'if !isRaw { return self.fail(Problem.BadForm) }\n                self.at += 3', 'if !isRaw { continue }\n                self.at += 3'],
        ['xml.kon', 'if self.here(text) == 10 { self.at += 1 }\n                self.doc.data.add(10)', 'self.doc.data.add(10)'],
        ['xml.kon', '&& self.doc.nodes.length == 1 && !typed', '&& self.doc.nodes.length == 1'],
        ['xml.kon', 'isSpace(byte) && byte != 9', 'isSpace(byte)'],
        ['xml.kon', 'source.byte(i + 2) >= 0xbe {', 'source.byte(i + 2) > 0xbe {'],
        ['xml.kon', 'self.put("&#13;")', 'self.out.add(13)'],
        ['xml.kon', 'self.put("&#10;")', 'self.out.add(10)'],
    ],
    nanopb: [
        ['protobuf.kon', 'if i == 9 && byte > 1 {', 'if i == 9 && byte > 3 {'],
        ['protobuf.kon', 'for i in 0..(10 as u64) {', 'for i in 0..(9 as u64) {'],
        ['protobuf.kon', 'return if value & 1 == 1 { -1 - half }', 'return if value & 1 == 1 { 0 - half }'],
        ['protobuf.kon', '(-1 - value) as u64 << 1 | 1', '(-1 - value) as u64 << 1'],
        ['protobuf.kon', 'if tag.value > 0xffffffff { return some(Problem.TooLarge) }', ''],
        ['protobuf.kon', 'if tag.value < 8 { return some(Problem.BadField) }', 'if tag.value < 5 { return some(Problem.BadField) }'],
        ['protobuf.kon', 'if fields.value > 0xffffffff { return some(Problem.TooLarge) }', 'if fields.value > 0xffffffff { fields.value = fields.value & 0xffffffff }'],
        ['protobuf.kon', 'else if kind == FOUR { size = 4 } else { return some(Problem.BadType) }', 'else if kind == FOUR { size = 4 }'],
        ['protobuf.kon', 'if size > fields.end - fields.from { return some(Problem.CutShort) }', 'if size > self.data.length - fields.from { return some(Problem.CutShort) }'],
        ['protobuf.kon', 'fields.number = (tag.value >> 3) as u32', 'fields.number = (tag.value >> 3 & 0xffffff) as u32'],
        ['protobuf.kon', 'out.at = fields.from\n', 'out.at = fields.from\n        if fields.at > fields.from { out.at += 1 }\n'],
        ['protobuf.kon', 'out.end = fields.at\n', 'out.end = self.data.length\n'],
        ['protobuf.kon', 'if fields.has(VARINT) { out.add(fields.value) }', 'if fields.kind == VARINT { out.add(fields.value & 0xffffffff) }'],
        ['protobuf.kon', 'match varint(view self.data, at, fields.at) {', 'match varint(view self.data, at, self.data.length) {'],
        ['protobuf.kon', 'if fields.has(FOUR) { out.add(fields.value as u32) }', 'if fields.has(EIGHT) { out.add(fields.value as u32) }'],
        ['protobuf.kon', 'if fields.has(EIGHT) { out.add(fields.value) }', ''],
        ['protobuf.kon', 'fields.from + i * 4, 4', 'fields.from + i * 4, 3'],
        ['protobuf.kon', 'fields.from + i * 8, 8', 'fields.from + i * 4, 8'],
        ['protobuf.kon', 'if fields.value % size != 0 {', 'if fields.value % size > 4 {'],
        ['protobuf.kon', 'self.fail(Problem.WrongType)\n', ''],
        ['protobuf.kon', 'while left > 127 {', 'while left > 126 {'],
        ['protobuf.kon', 'if number == 0 || number as u64 > MOST {', 'if number as u64 > MOST {'],
        ['protobuf.kon', 'const MOST: u64 = 536870911', 'const MOST: u64 = 536870912'],
        ['protobuf.kon', 'let size = self.out.length - start - 1', 'let size = self.out.length - start'],
        ['protobuf.kon', 'var left = size >> 7', 'var left = size >> 8'],
        ['protobuf.kon', 'let from = start + size - i', 'let from = start + 1 + i'],
        ['protobuf.kon', 'if values.length == 0 { return }\n        self.begin(number)', 'self.begin(number)'],
        ['protobuf.kon', 'if values.length == 0 { return }\n        self.length(number, values.length * 4)', 'self.length(number, values.length * 4)'],
    ],
    msgpack: [
        ['msgpack.kon', 'return (1 as u64) << (first - 0xd0) as u64', 'return (1 as u64) << (first - 0xcf) as u64'],
        ['msgpack.kon', 'return (2 as u64) << (first & 1) as u64', 'return (1 as u64) << (first & 1) as u64'],
        ['msgpack.kon', 'out.kind = if first < 0xde { Kind.Array } else { Kind.Map }', 'out.kind = if first < 0xdf { Kind.Array } else { Kind.Map }'],
        ['msgpack.kon', 'out.value = (1 as u64) << (first - 0xd4) as u64', 'out.value = (first - 0xd3) as u64'],
        ['msgpack.kon', 'return head.after + 1 + head.value', 'return head.after + head.value'],
        ['msgpack.kon', 'if head.kind == Kind.Map { left += head.value * 2 }', 'if head.kind == Kind.Map { left += head.value }'],
        ['msgpack.kon', 'if data[at] == 0xc1 { return trouble(Problem.BadByte, at) }', ''],
        ['msgpack.kon', 'if around.length == DEPTH {', 'if around.length > DEPTH {'],
        ['msgpack.kon', 'if head.value > 0 {\n                around.add', 'if head.value > 1 {\n                around.add'],
        ['msgpack.kon', 'around.add(if head.kind == Kind.Map { head.value * 2 } else { head.value })', 'around.add(head.value)'],
        ['msgpack.kon', 'if end > data.length { return trouble(Problem.CutShort, data.length) }', 'if end > data.length + 1 { return trouble(Problem.CutShort, data.length) }'],
        ['msgpack.kon', 'if at < data.length { return trouble(Problem.Extra, at) }', ''],
        ['msgpack.kon', 'if first >= 0xe0 { return first as i64 - 256 }', 'if first > 0xe0 { return first as i64 - 256 }'],
        ['msgpack.kon', 'if head.value > 0x7fffffffffffffff { return fallback }\n', ''],
        ['msgpack.kon', 'let empty = 64 - head.size * 8', 'let empty: u64 = 0'],
        ['msgpack.kon', 'if head.size == 4 { return f32', 'if head.size == 9 { return f32'],
        ['msgpack.kon', 'number > 127 { number - 256 }', 'number > 128 { number - 256 }'],
        ['msgpack.kon', 'out.nanos = (both >> 34) as u32', 'out.nanos = (both >> 32) as u32'],
        ['msgpack.kon', 'out.seconds = big(view self.data, from + 4, 8) as i64', 'out.seconds = big(view self.data, from + 8, 4) as i64'],
        ['msgpack.kon', 'if out.nanos > 999999999 { return none }', 'if out.nanos > 1000000000 { return none }'],
        ['msgpack.kon', 'if items.given { items.at = skip(view self.data, items.at) }', 'if items.given { items.at = endOf(headAt(view self.data, items.at)) }'],
        ['msgpack.kon', 'if value < 128 { self.out.add(value as u8) }', 'if value < 127 { self.out.add(value as u8) }'],
        ['msgpack.kon', 'value <= 0xffffffff { self.put(0xce', 'value < 0xffffffff { self.put(0xce'],
        ['msgpack.kon', 'if value >= -32 {', 'if value > -32 {'],
        ['msgpack.kon', 'value >= -32768 {', 'value > -32768 {'],
        ['msgpack.kon', 'if size < 256 && one != 0 { self.put(one, size, 1) } else if size < 65536 {', 'if size < 256 && one != 0 { self.put(one, size, 1) } else if size < 65535 {'],
        ['msgpack.kon', 'self.out.add(0xd8) } else { self.length(size, 0xc7, 0xc8) }', 'self.length(size, 0xc7, 0xc8) } else { self.length(size, 0xc7, 0xc8) }'],
        ['msgpack.kon', 'if seconds >> 34 != 0 {', 'if seconds >> 35 != 0 {'],
        ['msgpack.kon', 'if value.nanos == 0 && seconds <= 0xffffffff {', 'if value.nanos == 0 && seconds < 0xffffffff {'],
        ['msgpack.kon', 'if value != value || short as f64 == value { self.float(short) }', 'if short as f64 == value { self.float(short) }'],
        ['msgpack.kon', 'if count < 16 { self.out.add(0x80 | count as u8) }', 'if count < 15 { self.out.add(0x80 | count as u8) }'],
    ],
    yyjson: [
        ['json.kon', 'if byte != 32 && byte != 10 && byte != 13 && byte != 9 { return }', 'if byte != 32 && byte != 10 && byte != 13 && byte != 9 && byte != 11 { return }'],
        ['json.kon', 'if byte < 32 {\n                self.fail', 'if byte < 31 {\n                self.fail'],
        ['json.kon', 'if 56320 <= second <= 57343 {', 'if 56319 <= second <= 57343 {'],
        ['json.kon', '(second - 56320) as u32 + 65536', '(second - 56320) as u32'],
        ['json.kon', 'if source.byte(start) == 48 && self.cursor - start > 1 {', 'if source.byte(start) == 48 && self.cursor - start > 2 {'],
        ['json.kon', 'if self.readDigits(source) == 0 { return self.fail("a number needs digits after the point") }', 'let ignored = self.readDigits(source)'],
        ['json.kon', 'var exact = !(bytes[0] == 45 && value == 0.0)', 'var exact = true'],
        ['json.kon', 'size > (18446744073709551615 - digit) / 10', 'size > 1844674407370955161'],
        ['json.kon', 'size > (18446744073709551615 - digit) / 10', 'size > (18446744073709551614 - digit) / 10'],
        ['json.kon', 'if bytes[0] == 45 && size > 9223372036854775808 { exact = false }', ''],
        ['json.kon', 'if bytes[0] == 45 && size > 9223372036854775808 {', 'if bytes[0] == 45 && size > 9223372036854775807 {'],
        ['json.kon', 'if size > 9223372036854775807 { return none }', 'if size > 9223372036854775806 { return none }'],
        ['json.kon', 'if number <= -9007199254740992.0 || number >= 9007199254740992.0 { return none }', 'if number <= -9007199254740992.0 || number > 9007199254740992.0 { return none }'],
        ['json.kon', 'if byte != 44 {\n                self.cursor -= 1\n                return self.fail("expected , or ] in a list")\n            }', ''],
        ['json.kon', 'const DEPTH_LIMIT: u32 = 256', 'const DEPTH_LIMIT: u32 = 255'],
        ['json.kon', 'if doc.cursor != source.byteLength {', 'if doc.cursor + 1 < source.byteLength {'],
        ['json.kon', '12 => { out.addAll', '11 => { out.addAll'],
        ['json.kon', 'if pretty && anything {', 'if pretty {'],
        ['json.kon', 'if path.byte(place) == 49 { byte = 47 }', ''],
        ['json.kon', 'if path.byte(place) != 47 { return 0 }', ''],
        ['json.kon', 'path.byte(place) != 48 && path.byte(place) != 49 { return 0 }', 'path.byte(place) != 48 && path.byte(place) != 50 { return 0 }'],
        ['json.kon', 'key[0] == 48 && key.length > 1 { return 0 }', 'key[0] == 48 && key.length > 2 { return 0 }'],
        ['json.kon', 'if key.length == 0 || key.length > 19 ||', 'if key.length > 19 ||'],
        ['json.kon', 'if key[i] < 48 || key[i] > 57 { return 0 }', 'if key[i] < 45 || key[i] > 57 { return 0 }'],
        ['json.kon', 'if text.equal(self.texts[self.nodes[at].keyIndex], self.texts[keyIndex]) {', 'if false {'],
        ['json.kon', 'if inverse < 0.0 { out.add(45) }', ''],
    ],
    simdutf: [
        ['utf.kon', 'first < 0xc2 || first > 0xf4', 'first < 0xc1 || first > 0xf4'],
        ['utf.kon', 'first < 0xc2 || first > 0xf4', 'first < 0xc2 || first > 0xf5'],
        ['utf.kon', 'if first == 0xe0 { least = 0xa0 }', ''],
        ['utf.kon', 'if first == 0xed { most = 0x9f }', ''],
        ['utf.kon', 'if first == 0xf0 { least = 0x90 }', ''],
        ['utf.kon', 'if first == 0xf4 { most = 0x8f }', ''],
        ['utf.kon', 'if i >= left || data[at + i] & 0xc0 != 0x80 { return Piece { size: i, good: false } }', 'if i >= left || data[at + i] & 0xc0 != 0x80 { return Piece { size: 1, good: false } }'],
        ['utf.kon', 'data[at + i] & 0xc0 != 0x80', 'data[at + i] & 0x80 != 0x80'],
        ['utf.kon', 'const HIGH: u64 = 0x8080808080808080', 'const HIGH: u64 = 0x8080808080800080'],
        ['utf.kon', 'let word = bytes.u16At(data, at) as u32\n    if big { return (word & 255) << 8 | word >> 8 }', 'let word = bytes.u16At(data, at) as u32\n    if big { return word }'],
        ['utf.kon', '(word & 0xff00) << 8 | (word >> 8 & 0xff00)', '(word & 0xff00) << 8 | (word >> 8 & 0xfe00)'],
        ['utf.kon', 'value < 0xd800 || value > 0xdfff && value <= 0x10ffff', 'value < 0xd800 || value > 0xdffe && value <= 0x10ffff'],
        ['utf.kon', 'value > 0xdfff && value <= 0x10ffff', 'value > 0xdfff && value <= 0x110000'],
        ['utf.kon', 'second & 0xfc00 == 0xdc00', 'second & 0xf800 == 0xd800'],
        ['utf.kon', '+ (second & 0x3ff) + 0x10000', '+ (second & 0x3ff) + 0x0ffff'],
        ['utf.kon', 'if value < 0x800 {\n        out.add((0xc0', 'if value <= 0x800 {\n        out.add((0xc0'],
        ['utf.kon', 'if value < 0x10000 {\n            out.add((0xe0', 'if value <= 0x10000 {\n            out.add((0xe0'],
        ['utf.kon', 'if repairs { add(edit w.out, REPLACEMENT) } else { w.fault = at }', 'if !repairs { w.fault = at }'],
        ['utf.kon', '&& n - at >= 4 {', '&& n - at > 4 {'],
        ['utf.kon', 'if n >= 4 && data[2] == 0 && data[3] == 0 { return some(Mark { encoding: Encoding.Utf32,', 'if n > 4 && data[2] == 0 && data[3] == 0 { return some(Mark { encoding: Encoding.Utf32,'],
        ['utf.kon', 'encoding: Encoding.Utf16Big, size: 2', 'encoding: Encoding.Utf16Big, size: 3'],
        ['utf.kon', 'if one > 255 { return none }', 'if one > 256 { return none }'],
        ['utf.kon', 'addUnit(edit out, 0xd800 + ((one - 0x10000) >> 10), big)', 'addUnit(edit out, 0xd800 + (one >> 10), big)'],
        ['utf.kon', 'out.add((0xdc00 + (one & 0x3ff)) as u16)', 'out.add((0xdc00 + (one & 0x1ff)) as u16)'],
        ['utf.kon', 'if big { addUnit(edit out, one >> 16, big) }', 'if big { addUnit(edit out, 0, big) }'],
        ['utf.kon', 'if !isScalar(from[i]) { return none }', ''],
        ['codec.kon', 'if padCount > 0 && (padCount > 2 || symbols + padCount != 4) {', 'if padCount > 0 && padCount > 2 {'],
        ['codec.kon', 'if symbols == 1 { return err(CodecError.InvalidBase64) }', ''],
    ],
    fast_float: [
        ['number.kon', '(word + 0x0606060606060606)', '(word + 0x0506060606060606)'],
        ['number.kon', 'let last = room + 1', 'let last = room'],
        ['number.kon', 'if count <= 19 {', 'if count <= 20 {'],
        ['number.kon', 'if down { power = -power }', ''],
        ['number.kon', 'out.power = power + (left as i64)', 'out.power = power'],
        ['number.kon', 'if data[at] == 48 { left -= 1 }', 'left -= 1'],
        ['number.kon', '                out.more = true\n                return out', '                return out'],
        ['number.kon', '>> 52) - 1012', '>> 52) - 1011'],
        // Each table: one number in the middle of it, by a bit that counts.
        ['number.kon', '0xe858ad248f5c22c9', '0xe858ad248f5c20c9'],
        ['number.kon', '0x8a5296ffe33cc92f', '0x8a5296ffe33ccb2f'],
        ['number.kon', '95367431640625', '95367431640627'],
        ['number.kon', '    if low < more { high += 1 }\n    more = low.mulHigh(left)', '    more = low.mulHigh(left)'],
        ['number.kon', 'if part == 13 { off = 0 }', 'if part <= 14 { off = 0 }'],
        ['number.kon', 'if drop < least { drop = least }', ''],
        ['number.kon', 'out.bits = below + (kept & 1)', 'out.bits = below + 1'],
        ['number.kon', 'if taken < 768 {', 'if taken < 750 {'],
        ['number.kon', '} else if d != 0 { more = true }', '}'],
        ['number.kon', 'power = n.power + 19 - (taken as i64)', 'power = n.power + 20 - (taken as i64)'],
        ['number.kon', '(more || below & 1 == 1)', '(below & 1 == 1)'],
        ['number.kon', '(more || below & 1 == 1)', 'more'],
        ['number.kon', 'if n.power > 308 { return Inf }', 'if n.power > 307 { return Inf }'],
        ['number.kon', 'found.sure && next.sure && found.bits == next.bits', 'found.sure'],
        ['number.kon', 'n.whole <= 9007199254740992 &&', 'n.whole <= 9007199254740999 &&'],
        ['number.kon', 'if n.minus { value = -value }\n    at = n.end\n    return some(value)\n}\n\n/// The same for', 'at = n.end\n    return some(value)\n}\n\n/// The same for'],
        ['text.kon', 'if total > (limit - digit) / 10 { return none }\n        total = total * 10 + digit\n    }\n    return some(total)', 'total = total * 10 + digit\n    }\n    return some(total)'],
    ],
    ufbx: [
        ['fbx_tree.kon', 'return if self.big { x << 8 | x >> 8 } else { x }', 'return x'],
        ['fbx_tree.kon', 'return if self.big { swapped(x) } else { x }', 'return x'],
        ['fbx_tree.kon', 'file.wide = t.version >= 7500', 'file.wide = t.version > 7500'],
        ['fbx_tree.kon', 'if room > self.left() { return err(FbxFault.CutShort) }\n        let after', 'let after'],
        ['fbx_tree.kon', 't.nodes[node].count = if many < KEPT { many } else { KEPT }', 't.nodes[node].count = many'],
        ['fbx_tree.kon', 'if self.at != ends && ends != 0 { return err(FbxFault.BadNode) }\n', ''],
        ['fbx_tree.kon', 't.values.add(whole(self.u16(at) as i16 as i64))', 't.values.add(whole(self.u16(at) as i64))'],
        ['fbx_tree.kon', 'if form > 1 || form == 0 && size != whole', 'if form > 1'],
        ['fbx_tree.kon', 'if data.length != whole { return err(FbxFault.BadArray) }\n', ''],
        ['fbx_tree.kon', 'if big { bits = swapped(bits) }\n', ''],
        ['fbx_tree.kon', 'if big { bits = swappedWide(bits) }\n', ''],
        ['fbx_tree.kon', 'if array == FLOATS { t.floats.add(bits) } else', 'if array == FLOATS { t.floats.add(bits & 0x7fffffff) } else'],
        ['fbx_tree.kon', 'if version == 0 { return false }\n        self.version = version * 10', 'self.version = version'],
        ['fbx_tree.kon', 'if found { self.blender = true }', 'if !found { self.blender = true }'],
        ['fbx_tree.kon', 'if self.source[self.at] == 38 { t.escaped = true }\n', ''],
        ['fbx_tree.kon', 't.bytes.add(34)\n                i += 6', 't.bytes.add(39)\n                i += 6'],
        ['fbx_tree.kon', 'if array == INTS { t.ints.add(x as i32) } else { t.longs.add(x) }\n            match', 'if array == INTS { t.ints.add(x as i16 as i32) } else { t.longs.add(x) }\n            match'],
        ['fbx_tree.kon', 'if self.token.whole == 0 && self.token.minus { x = -0.0 }\n', ''],
        ['fbx_tree.kon', 'if depth != 0 { return err(FbxFault.CutShort) }\n', ''],
        ['fbx_tree.kon', 'name, self.version >= 7200)', 'name, self.version > 7200)'],
        ['fbx_tree.kon', 'if name.count > 255 { return err(FbxFault.BadNode) }\n', ''],
        ['fbx.kon', '{ units == 127 } else', '{ units != 127 } else'],
        ['fbx.kon', 'if old { 46186158000.0 } else { 141120000.0 }', '46186158000.0'],
        ['fbx.kon', 'p.flags |= part << 4', 'p.flags |= part << 5'],
        ['fbx.kon', 'if s.is(kind.text, "PP") {\n                let named', 'if false {\n                let named'],
        ['fbx.kon', 'if to == 0 && s.kind(from) != Kind.Node { continue }\n', ''],
        ['fbx.kon', 'if s.backLinks[at].fromProp.count > 0 { flags |= CONNECTED } else if', 'if'],
        ['fbx.kon', 'if other != tree.NONE && s.props[other].flags & EMPTY == 0 { p = s.props[other] }\n', ''],
        ['fbx.kon', 'p.real = m.vec4(1.0, 1.0, 1.0, 0.0)\n', 'p.kind = PropKind.Scaling\n'],
        ['fbx.kon', 'while next < added.length && propBefore(view s.tree.bytes, added[next], p) {', 'while false {'],
        ['fbx.kon', 'if above[0] != NONE { return err(tree.FbxFault.BadLoop) }\n', ''],
        ['fbx.kon', 'if how == 0 {\n                s.nodes[i].inherit', 'if how == 1 {\n                s.nodes[i].inherit'],
        ['fbx.kon', 's.nodes[i].scaleFrom = s.nodes[p].scaleFrom', 's.nodes[i].scaleFrom = parent'],
        ['fbx.kon', 'if a.parent != b.parent { a.parent < b.parent } else', 'if false { false } else'],
        ['fbx.kon', 'if !(m.absF(x) < 1647099.0)', 'if !(m.absF(x) < 1.0)'],
        ['fbx.kon', 'z * -1.13596475577881948265e-11', 'z * -1.13596475577881948265e-09'],
        ['fbx.kon', 'Order.Yxz => { return m.Quat { x: -a + b, y: c + d', 'Order.Yxz => { return m.Quat { x: a + b, y: c + d'],
        ['fbx.kon', 'if t.rot.w != 1.0 { q.mul(t.rot) } else { q }', 'q'],
        ['fbx.kon', 't = rotated(t, p.after, Order.Xyz, true)', 't = rotated(t, p.after, Order.Xyz, false)'],
        ['fbx.kon', 't = movedBack(moved(t, p.scalingOffset), p.rotationPivot)', 't = movedBack(t, p.rotationPivot)'],
        ['fbx.kon', ' && s.whole(props, "RotationSpaceForLimitOnly", 0) == 0', ''],
        ['fbx.kon', 'n.unscaled = parent.toWorld.after(unscaled(n.local))', 'n.unscaled = parent.unscaled.after(unscaled(n.local))'],
        ['fbx.kon', 'pos: times(n.local.pos, parent.scale)', 'pos: n.local.pos'],
        ['fbx.kon', 'n.geometryToWorld = n.toWorld.after(n.geometryToNode)', 'n.geometryToWorld = n.geometryToNode.after(n.toWorld)'],
        ['fbx.kon', 'if out.values.count % width != 0 { return err(tree.FbxFault.BadObject) }\n', ''],
        ['fbx.kon', '== corners { By.Corner } else { By.Face }', '== corners { By.Face } else { By.Face }'],
        ['fbx.kon', '{ self.tree.ints[values.which.from + at] as u32 as u64 } else { count } }', '{ self.tree.ints[values.which.from + at] as u32 as u64 } else { 0 } }'],
        ['fbx.kon', 'return if at < count { at } else { count - 1 }', 'return if at < count { at } else { 0 }'],
        ['fbx.kon', 'if mesh.paintedAll { 0 } else', 'if false { 0 } else'],
        ['fbx.kon', 'return if (which as u64) < mesh.materials.count { which } else { 0 }', 'return which'],
        ['fbx.kon', 'if own.count >= all.count { return }\n', 'if own.count > 0 { return }\n'],
        ['fbx.kon', 'if skin.method == Method.DualQuaternion { 1.0 } else { 0.0 }', '0.0'],
        ['fbx.kon', 'if one.toProp.count > 0 || one.fromProp.count > 0 { break }\n            if s.kind(one.from) != Kind.Video', 'if s.kind(one.from) != Kind.Video'],
        ['fbx.kon', 'if v.content.count > 0 { continue }\n', 'if true { continue }\n'],
        ['fbx.kon', 'sort(edit files, 0, files.length, view s.tree.bytes, fileBefore)\n', ''],
        ['fbx.kon', 'while at.count > 0 && isSlash(s.tree.bytes[at.from]) {', 'while false {'],
        ['fbx.kon', 's.tree.bytes[home.from] != s.tree.bytes[given.from] { return', 'false { return'],
        ['fbx.kon', 'if mode >= 0 && mode < 30 { coat.mode', 'if mode >= 0 && mode < 40 { coat.mode'],
        ['fbx.kon', 's.real(props, "Texture alpha", 1.0)', '1.0'],
        ['fbx.kon', 't = moved(rotated(movedBack(t, around)', 't = moved(rotated(moved(t, around)'],
        ['fbx.kon', 'if s.whole(props, "UVSwap", 0) != 0 {', 'if false {'],
        ['fbx.kon', 'if i >= 2 && i % 2 == 0 && m.absF(off) <= 8.881784197001252e-16 { return t }', 'if i == 2 { return t }'],
        ['fbx.kon', 'if letter == 75 { out.how = Outside.Onward }\n', ''],
        ['fbx.kon', 'if out.times < 0 { out.times = -1 }\n', ''],
        ['fbx.kon', '<= 0.0 { return 0.0 }\n    var slope = (p.b', '< 0.0 { return 0.0 }\n    var slope = (p.b'],
        ['fbx.kon', 'slope = slope * 0.5 + (left * (1.0 - part) + right * part) * 0.5', 'slope = left * (1.0 - part) + right * part'],
        ['fbx.kon', 'if weight > 0.0001 {', 'if weight > 1.0 {'],
        ['fbx.kon', 'let much = weight - 5.0', 'let much = weight - 50.0'],
        ['fbx.kon', 'if m.absF(off) > 0.00001 { off } else { bias as f64 }', 'bias as f64'],
        ['fbx.kon', 'if steep > mostB { steep = mostB }\n', ''],
        ['fbx.kon', 'if much > 0.0 { slope += much * much * (if bias > 0.0', 'if false { slope += much * much * (if bias > 0.0'],
        ['fbx.kon', 'if flag & WEIGHTED != 0 { weightB =', 'if false { weightB ='],
        ['fbx.kon', 'nextWeight = (packed >> 16) as f32 * 0.0001', 'nextWeight = (packed & 0xffff) as f32 * 0.0001'],
        ['fbx.kon', 'how = if flag & NEXT != 0 { Between.After } else { Between.Before }', 'how = Between.Before'],
        ['fbx.kon', 'let much = if hasA && hasB { 0.5 } else { 1.0 }', 'let much = 0.5'],
        ['fbx.kon', 'let biasA = if isSame { slopeB } else { -slopeA }', 'let biasA = slopeB'],
        ['fbx.kon', 'if left <= 0 { return err(tree.FbxFault.BadObject) }\n', ''],
        ['fbx.kon', 'if a.time == time { return a.value }\n', ''],
        ['fbx.kon', 'if !(long >= 1.0) { return near.value }\n', ''],
        ['fbx.kon', 'if times > 0 && round >= times as f64 {', 'if false {'],
        ['fbx.kon', 'if how == Outside.Mirror && round * 0.5 - m.floorF(round * 0.5) <= 0.25 {', 'if how == Outside.Mirror {'],
        ['fbx.kon', 'if isBefore { rest = long - rest }\n', ''],
        ['fbx.kon', 'return value + step * (round + 1.0)', 'return value + step * round'],
        ['fbx.kon', 'let from = nearest(first.time * self.second)', 'let from = first.time * self.second'],
        ['fbx.kon', 'return if a.key != b.key { a.key < b.key } else { isBefore(bytes, a.prop, b.prop) }', 'return false'],
        ['fbx.kon', 'if isY {\n                t.y = curve', 'if isY && known != tree.NONE {\n                t.y = curve'],
        ['fbx.kon', 'if known != tree.NONE { t.still.x = s.props[known].real.x }\n', ''],
        ['fbx.kon', 'let isLocal = s.prop(props, "LocalStart").isSome() && ', 'let isLocal = '],
    ],
    bc7enc: [
        ['bc7.kon', 'between(low << 2, high << 2, 21)', 'between(whole(low, 6), whole(high, 6), 21)'],
        ['bc7.kon', 'way.lowExtra = (best & 1) as i32', 'way.lowExtra = (best >> 1) as i32'],
        ['bc7.kon', 'if below < here { step - 1 } else { step }', 'if below <= here { step - 1 } else { step }'],
        ['bc7.kon', 'if way.off < part.way.off { part.way = way }\n    }\n\n    // Rounds', 'if way.off <= part.way.off { part.way = way }\n    }\n\n    // Rounds'],
        ['bc7.kon', 'if low[c] > most >> 1 { low[c] -= 1 } else { high[c] += 1 }', ''],
        ['bc7.kon', 'if shape.shared { highOff = lowOff }', ''],
        ['bc7.kon', 'lowOff *= self.extraCost', ''],
        ['bc7.kon', '                if same {\n                    from[c]', '                if false {\n                    from[c]'],
        ['bc7.kon', 'if dot(from, ones) > dot(to, ones) {', 'if false {'],
        ['bc7.kon', 'if way.off < part.way.off { part.way = way }\n    }\n\n    // The direction', '}\n\n    // The direction'],
        ['bc7.kon', 'let n = normal(if i == 0 { color } else { axis })', 'let n = normal(color)'],
        ['bc7.kon', 'for turn in 0..3 {\n                var r', 'for turn in 0..2 {\n                var r'],
        ['bc7.kon', '[0.213, 0.715, 0.072, 0.715]', '[0.715, 0.213, 0.072, 0.715]'],
        ['bc7.kon', 'part.way.off <= part.count * 56 >> 4', 'part.way.off <= part.count * 156 >> 4'],
        ['bc7.kon', 'self.options.level as i32 - 2', '1'],
        ['bc7.kon', 'edges[k] = (last + along + 1) >> 1', 'edges[k] = (last + along) >> 1'],
        ['bc7.kon', 'if split == 34 && best != 34 { break }', ''],
        ['bc7.kon', 'Leads[split] & 1 << (lead + 1) as u32 == 0', 'false'],
        ['bc7.kon', 'if i == 13 { lead = best }', ''],
        ['bc7.kon', 'p.coarse = (0.9999 as f32) as f64', 'p.coarse = 0.9'],
        ['bc7.kon', 'if self.options.level >= 1 { 3 } else { 2 }', '2'],
        ['bc7.kon', 'least * least * self.weights[3]', 'least * least'],
        ['bc7.kon', 'p.six = 0.4', 'p.six = 0.6'],
        ['bc7.kon', '        if o.crossed {', '        if false {'],
        ['bc7.kon', 'if o.turned > 0 {', 'if false {'],
        ['bc7.kon', 'if how.extras == 2 { bitsAt(block, extras + e, 1) }', 'if how.extras == 3 { bitsAt(block, extras + e, 1) }'],
        ['bc7.kon', 'ThirdAnchorC[out.split] as u64', 'ThirdAnchorB[out.split] as u64'],
        ['bc.kon', 'far / 2 + 2', 'far / 2 + 3'],
        ['bc.kon', 'if far < 8 { far - 1 }', 'if far < 2 { far - 1 }'],
        ['bc.kon', 'away(a, b) * 3 << 12', 'away(a, b) * 2 << 12'],
        ['bc.kon', 'let turns = if level > 0 { 2 } else { 1 }', 'let turns = 1'],
        ['bc.kon', 'if most >= 4.0 {', 'if most >= 0.1 {'],
        ['bc.kon', 'if (steps ^ steps << 2) < 4 {', 'if false {'],
        ['bc.kon', '((twice as i64 * 1000000 + 255) / 510) as f32 / 1000000.0', 'twice as f32 / 510.0'],
        ['bc.kon', 'let holes = !four && first <= second', 'let holes = !four && first < second'],
        ['bc.kon', 'if a > b { return [a, b, (a * 6', 'if a >= b { return [a, b, (a * 6'],
        ['bc.kon', 'let goes = at == 0 && follow > 0 && before * stride == follow', 'let goes = false'],
        ['bc.kon', 'if at < best.at + best.length && best.at < at + length { continue }', ''],
        ['bc.kon', 'if best.length + 3 <= size {', 'if false {'],
        ['bc.kon', 'if even[i] { goal.scale = if smooth > most { smooth } else { most } }', ''],
        ['bc.kon', 'if goal.cell == Cell.Colors && hasHoles(block.low) { return best }', ''],
        ['bc.kon', 'if off < goal.limit { off * goal.scale + total } else { best }', 'off * goal.scale + total'],
        ['bc.kon', 'let end = if last.at > best.at { last } else { best }', 'let end = best'],
        ['bc.kon', 'if length >= 12 { 9.0 }', 'if length >= 13 { 9.0 }'],
        ['bc.kon', 'let far = bitsOf((i - before) * stride)\n            if one', 'let far = bitsOf(i - before)\n            if one'],
    ],
    delaunator: [
        ['delaunay.kon', 'near != None && near != self.points[near as u64].next', 'near != None'],
        ['delaunay.kon', 'if at == from { return }', 'if false { return }'],
        ['delaunay.kon', '            self.points[end as u64].next = end\n', ''],
        ['delaunay.kon', '                self.points[at as u64].next = at\n', ''],
        ['delaunay.kon', '        if at == from {\n            while true', '        if false {\n            while true'],
        ['delaunay.kon', '        self.around[other] = at\n', ''],
        ['delaunay.kon', '                    if past == None {', '                    if false {'],
        ['delaunay.kon', '                    self.waiting.add(after(b))\n', ''],
        ['delaunay.kon', '3.3306690738754716e-16 * m.absF', '0.0 * m.absF'],
        ['delaunay.kon', 'addProduct(edit sum, edit length, -bx, cy)', 'addProduct(edit sum, edit length, bx, -cy * 0.9999999999999999)'],
        ['delaunay.kon', '    for part in [rest, product] {', '    for part in [0.0 * rest, product] {'],
        ['delaunay.kon', 'sum[i] = (carry - (whole - other)) + (sum[i] - other)', 'sum[i] = sum[i] - other'],
        ['delaunay.kon', '+ one * (ex * fy - ey * fx) < 0.0', '+ one * (ex * fy - ey * fx) <= 0.0'],
        ['delaunay.kon', '(dx * two - ex * one) * by', '(dx * two - ex * one) / (dx * ey - dy * ex) * 0.5'],
        ['delaunay.kon', 'if far < least &&', 'if far <= least &&'],
        ['delaunay.kon', 'if size < smallest {', 'if size <= smallest {'],
        ['delaunay.kon', 'corners = [corners[0], corners[2], corners[1]]', ''],
        ['delaunay.kon', 'if p.far > last { hull', 'if p.far >= last { hull'],
        ['delaunay.kon', 'if i > 0 && sameX &&', 'if i > 0 && false &&'],
        ['delaunay.kon', '        last = i\n', '        last = i / 2 * 2\n'],
        ['delaunay.kon', 'high - low <= 20', 'high - low <= 19'],
        ['delaunay.kon', 'swap(edit points, (low + high) / 2, i)', 'swap(edit points, (low + high + 1) / 2, i)'],
        ['delaunay.kon', '            swap(edit points, low, low + count)\n', ''],
        ['delaunay.kon', 'if child + 1 < count &&', 'if false &&'],
        ['delaunay.kon', 'x < 1.0e-75 && x > -1.0e-75', 'x < 1.0e-77 && x > -1.0e-77'],
        ['delaunay.kon', 'y < 1.0e75', 'y < 1.0e77'],
    ],
    meshoptimizer: [
        ['mesh_order.kon', 'if vertices[a + i].bits() != vertices[b + i].bits()', 'if vertices[a + i] != vertices[b + i]'],
        ['mesh_order.kon', 'if table[at] == NONE { table[at] = index }\n        out[index', 'table[at] = index\n        out[index'],
        ['mesh_order.kon', 'as u64 * width, from, part) {', 'as u64 * width, from, width) {'],
        ['mesh_order.kon', 'near: [0.0, 0.779', 'near: [0.0, 0.78'],
        ['mesh_order.kon', '0.489],', '0.488],'],
        ['mesh_order.kon', 'worth.near[if i >= REMEMBERED', 'worth.near[if i > REMEMBERED'],
        ['mesh_order.kon', '                    fans.counts[v] -= 1\n                    break', '                    fans.counts[v] -= 1'],
        ['mesh_order.kon', 'if most < sum {', 'if most <= sum {'],
        ['mesh_order.kon', '                sums[t as u64] = sum\n', ''],
        ['mesh_order.kon', 'known = least(size, REMEMBERED)', 'known = least(size, 15)'],
        ['mesh_order.kon', 'if cursor < faces { current', 'if cursor < faces - 1 { current'],
        ['mesh_order.kon', 'if index != a && index != b && index != c { size += 1 }', 'size += 1'],
        ['mesh_order.kon', 'if 2 * more + age <= size', 'if 2 * more + age < size'],
        ['mesh_order.kon', 'if rank > best {', 'if rank >= best {'],
        ['mesh_order.kon', 'if cursor < count { current', 'if cursor < count - 1 { current'],
        ['mesh_order.kon', 'if time - came[v as u64] > size {', 'if time - came[v as u64] >= size {'],
        ['mesh_order.kon', 'if memory.use(indices, i) == 3 || i == 0', 'if memory.use(indices, i) >= 2 || i == 0'],
        ['mesh_order.kon', 'as f32 <= goal {\n', 'as f32 * 1.01 <= goal {\n'],
        ['mesh_order.kon', '        if out[out.length - 1] as u64 != start { out.pop() }\n', ''],
        ['mesh_order.kon', 'center.x += (a.x + b.x + c.x) * (area / 3.0)', 'center.x += (a.x + b.x + c.x) * (area / 2.0)'],
        ['mesh_order.kon', 'part * 2047.0 + 0.5', 'part * 2047.0'],
        ['mesh_order.kon', 'var most: f32 = 1.0e-3', 'var most: f32 = 1.0e-2'],
        ['mesh_order.kon', 'if self.time - self.came[v] > self.size {', 'if self.time - self.came[v] >= self.size {'],
        ['mesh_order.kon', 'scale + 0.5) as u32\n        let y', 'scale) as u32\n        let y'],
        ['mesh_order.kon', 'spread(y) << 1 | spread(z) << 2', 'spread(z) << 1 | spread(y) << 2'],
        ['mesh_order.kon', 'let by = k * 10', 'let by = k * 9'],
        ['mesh_order.kon', 'middles.add((a.x + b.x + c.x) / 3.0)', 'middles.add(a.x)'],
        ['mesh_order.kon', 'if most != 0 && drawn == most ||', 'if'],
        ['mesh_order.kon', 'inBatch + needed > batch', 'inBatch + needed >= batch'],
        ['mesh_order.kon', 'if lines[line % 2048] != line + 1 { read += 64 }', 'read += 64'],
        ['mesh_order.kon', 'for each in memory.came { if each > 0 { used += 1 } }', 'used = count'],
        ['mesh_order.kon', 'for index in indices { if index as u64 >= count {', 'for index in indices { if index as u64 > count {'],
        ['mesh_order.kon', 'let most: f32 = 1.0e18', 'let most: f32 = 1.2e18'],
        ['mesh_simplify.kon', '[0b111111, 0b110010, 0b100100,', '[0b011111, 0b110010, 0b100100,'],
        ['mesh_simplify.kon', '0b110010, 0b100100, 0b111000, 0b010000, 0]', '0b110010, 0b100100, 0b011000, 0b010000, 0]'],
        ['mesh_simplify.kon', '[0b111111, 0b000101, 0b100111,', '[0b111111, 0b000111, 0b100111,'],
        ['mesh_simplify.kon', '0b000001, 0b000001, 0b000101]', '0b001001, 0b000001, 0b000101]'],
        ['mesh_simplify.kon', 'root(area) * weight', 'area * weight'],
        ['mesh_simplify.kon', 'root(square) * weight', 'square * weight'],
        ['mesh_simplify.kon', '* 2.0 + self.zz * p.z', '* 2.0 + self.zz * p.z + 0.0000001'],
        ['mesh_simplify.kon', 'return size(self.at(p)) * by', 'return self.at(p) * by'],
        ['mesh_simplify.kon', 'if weights[i] > 0.0 { used.add', 'if weights[i] >= 0.0 { used.add'],
        ['mesh_simplify.kon', '(p.z + 0.0).bits()', 'p.z.bits()'],
        ['mesh_simplify.kon', 'o.x == p.x && o.y == p.y && o.z == p.z', 'o.x == p.x && o.y == p.y'],
        ['mesh_simplify.kon', 'if to == v {\n', 'if false {\n'],
        ['mesh_simplify.kon', 'if self.back[to] == NONE { v as u32 } else { to as u32 }', 'v as u32'],
        ['mesh_simplify.kon', 'if self.ahead[v] == NONE { to as u32 } else { v as u32 }', 'to as u32'],
        ['mesh_simplify.kon', 'self.first[from as u64] == self.first[to as u64] && from != v {', 'false {'],
        ['mesh_simplify.kon', '        if self.twin[w as u64] != v { return LOCKED }\n', ''],
        ['mesh_simplify.kon', '&& two == self.first[otherFrom as u64] && one != two { SEAM', '&& one != two { SEAM'],
        ['mesh_simplify.kon', '&& two == self.first[otherFrom as u64] && one != two', '&& two == self.first[otherFrom as u64]'],
        ['mesh_simplify.kon', '& PROTECT != 0 { keep = true }', '& PROTECT != 0 { keep = false }'],
        ['mesh_simplify.kon', '{ open = true }', '{ open = false }'],
        ['mesh_simplify.kon', 'self.kind[self.first[i] as u64] = LOCKED } }', 'self.kind[i] = LOCKED } }'],
        ['mesh_simplify.kon', 'self.kind[i] == BORDER || self.kind[i] == FRINGE { self.kind[i] = LOCKED', 'self.kind[i] == BORDER { self.kind[i] = LOCKED'],
        ['mesh_simplify.kon', 'regular == Regular.Light { 1.0e-2', 'regular == Regular.Light { 2.0e-2'],
        ['mesh_simplify.kon', '{ 1.0e-7 } else', '{ 1.0e-6 } else'],
        ['mesh_simplify.kon', '& PRIORITY != 0 { 1.0', '& PRIORITY != 0 { 0.5'],
        ['mesh_simplify.kon', 'if one == SEAM || two == SEAM { 0.5 }', 'if one == SEAM { 0.5 }'],
        ['mesh_simplify.kon', '                flat.weight = 0.0\n', ''],
        ['mesh_simplify.kon', 'if (one == FRINGE || two == FRINGE) && (one == COMPLEX || two == COMPLEX) { continue }', ''],
        ['mesh_simplify.kon', '(one == BORDER || one == SEAM) && self.ahead[a] as u64 != b { continue }', 'false { continue }'],
        ['mesh_simplify.kon', '(two == BORDER || two == SEAM) && self.back[b] as u64 != a { continue }', 'false { continue }'],
        ['mesh_simplify.kon', 'out = if out == NONE { edge.before } else { a }', 'out = edge.before'],
        ['mesh_simplify.kon', '-0.85 *', '-0.8 *'],
        ['mesh_simplify.kon', 'if self.first[b] > self.first[a] { continue }', 'if self.first[b] < self.first[a] { continue }'],
        ['mesh_simplify.kon', '* 0.5\n            let oneOne', '\n            let oneOne'],
        ['mesh_simplify.kon', 'q.zy += area * (z * y)\n', ''],
        ['mesh_simplify.kon', '!clamped || error < q.weight', '!clamped || error < q.weight * 2.0'],
        ['mesh_simplify.kon', 'if back != NONE && self.first[back as u64] == place { return back }', ''],
        ['mesh_simplify.kon', 'return if out != NONE { out } else { self.twin[to as u64] }', 'return self.twin[to as u64]'],
        ['mesh_simplify.kon', '(one == BORDER || one == SEAM) && two != FREE && self.ahead[a as u64] != b { continue }', 'false { continue }'],
        ['mesh_simplify.kon', '(two == BORDER || two == SEAM) && one != FREE && self.back[b as u64] != a { continue }', 'false { continue }'],
        ['mesh_simplify.kon', 'if both { back += self.valueError(to, other, clamped) }', ''],
        ['mesh_simplify.kon', 'back += self.valueError(v, self.copyAt(v, a), clamped)', 'back += 0.0'],
        ['mesh_simplify.kon', 'there += self.valueError(v, self.copyAt(v, b), clamped)', 'there += 0.0'],
        ['mesh_simplify.kon', 'both && back < there', 'both && back <= there'],
        ['mesh_simplify.kon', 'a == to || b == to || a == b { continue }', 'a == to || b == to { continue }'],
        ['mesh_simplify.kon', '1.5 * moves[best[enough]', '1.4 * moves[best[enough]'],
        ['mesh_simplify.kon', 'gone > goal / 6 { break }', 'gone > goal / 5 { break }'],
        ['mesh_simplify.kon', '                enough += 1\n', ''],
        ['mesh_simplify.kon', 'gone += if kind == BORDER { 1 } else { 2 }', 'gone += 2'],
        ['mesh_simplify.kon', 'each.error > limit || gone >= goal { break }', 'each.error > limit { break }'],
        ['mesh_simplify.kon', '                    if out < far { out = far }\n', ''],
        ['mesh_simplify.kon', 'moved[self.twin[a as u64] as u64] = to', 'moved[self.twin[a as u64] as u64] = self.twin[b as u64]'],
        ['mesh_simplify.kon', 'if one != two && one != three && two != three {', 'if one != two && one != three {'],
        ['mesh_simplify.kon', 'if far > limit {', 'if far >= limit {'],
        ['mesh_simplify.kon', 'if self.width == 0 { far = error }', ''],
        ['mesh_simplify.kon', '&& self.nextSize <= far { self.dropParts(far) }', '&& false { self.dropParts(far) }'],
        ['mesh_simplify.kon', '&& self.nextSize <= limit {', '&& false {'],
        ['mesh_simplify.kon', 'self.nextSize * 1.5 < limit { self.nextSize * 1.5 }', 'self.nextSize * 1.2 < limit { self.nextSize * 1.2 }'],
        ['mesh_simplify.kon', '            if error < most { error = most }\n', ''],
        ['mesh_simplify.kon', '!used[i] || self.markOf(marks, i) & LOCK != 0 { continue }\n            let at', '!used[i] { continue }\n            let at'],
        ['mesh_simplify.kon', 'q.weight * 1.0e-4', 'q.weight * 1.0e-3'],
        // A step out of its neighbourhood always turned a triangle over as well, in 4500 meshes made for it: that is not one of these.
        ['mesh_simplify.kon', '|| turned { continue }', '{ continue }'],
        ['mesh_simplify.kon', '* 1.5 + 1.0e-6 { continue }', '* 2.5 + 1.0e-6 { continue }'],
        ['mesh_simplify.kon', 'if self.volumes.length > 0 { volume = self.volumes[i] }', ''],
        ['mesh_simplify.kon', '{ shared = NONE } else if shared != NONE', '{ } else if shared != NONE'],
        ['mesh_simplify.kon', '.weight > self.bends[shared as u64].weight { shared = v }', '.weight < self.bends[shared as u64].weight { shared = v }'],
        ['mesh_simplify.kon', '0.25 * root(one.dot(one) * two.dot(two))', '0.2 * root(one.dot(one) * two.dot(two))'],
        ['mesh_simplify.kon', 'let least = 1.0e-6 * q.weight', 'let least = 1.0e-3 * q.weight'],
        ['mesh_simplify.kon', 'if size(d3) > least { y3 / d3 }', 'if false { y3 / d3 }'],
        ['mesh_simplify.kon', '>> 20) as u64', '>> 21) as u64'],
        ['mesh_simplify.kon', 'else if ends[end] != NONE { moved[ends[end] as u64] } else { NONE }', 'else { NONE }'],
        ['mesh_simplify.kon', 'if out[part[i] as u64] < far { out', 'if true { out'],
        ['mesh_simplify.kon', 'weights[at] += 1.0\n    }\n    for i in 0..count {\n        let by: f32 = if', 'weights[at] += 0.5\n    }\n    for i in 0..count {\n        let by: f32 = if'],
        ['mesh_simplify.kon', '> error * error { for k', '> error { for k'],
        ['mesh_simplify.kon', 'marks[i] & LOCK != 0 {\n            out[i]', 'false {\n            out[i]'],
        ['mesh_simplify.kon', 'self.pass == 15 ||', 'self.pass == 4 ||'],
        ['mesh_simplify.kon', 'self.pass < 5 { nearest', 'self.pass < 4 { nearest'],
        ['mesh_simplify.kon', 'if isInside { 3.0 }', 'if isInside { 1.0 }'],
        ['mesh_simplify.kon', 'if b < a && b < c {', 'if false {'],
        ['mesh_simplify.kon', 'if out[there] == a && out[there + 1] == b && out[there + 2] == c { break }', ''],
        ['mesh_simplify.kon', 'error: 1.0 }) }', 'error: 0.0 }) }'],
        ['mesh_simplify.kon', 'least[cell] > errors[i]', 'least[cell] >= errors[i]'],
        ['mesh_simplify.kon', 'let square = scaled * scaled', 'let square = scaled'],
        ['mesh_simplify.kon', 'if search.low == 1 { 1.0 }', 'if search.low == 1 { 2.0 }'],
        ['mesh_simplify.kon', 'let finest: f32 = 1.0 / (if error < 1.0e-3 { 1.0e-3 }', 'let finest: f32 = 1.0 / (if error < 1.0e-2 { 1.0e-2 }'],
    ],
    mikktspace: [
        ['tangents.kon', 'if first < second { return true }', 'if first <= second { return true }'],
        ['tangents.kon', 'return !(other.dot(other) < across.dot(across))', 'return other.dot(other) > across.dot(across)'],
        ['tangents.kon', 'let one = good[before + 1].open || sizeIn', 'let one = sizeIn'],
        ['tangents.kon', '>= sizeIn(', '> sizeIn('],
        ['tangents.kon', 'good[before].alone = true', ''],
        ['tangents.kon', 'flat[flat.length - 1].alone = true', ''],
        ['tangents.kon', '&& good[before].direct != good[before + 1].direct {', '&& false {'],
        ['tangents.kon', '                waiting.clear()\n', ''],
        ['tangents.kon', '            served += 1\n', ''],
        ['tangents.kon', 'if all[next].beyond[(place + 2) % 3] != None { ahead.add(all[next].beyond[(place + 2) % 3]) }', ''],
        ['tangents.kon', '                    all[next].direct = direct\n', ''],
        ['tangents.kon', '                if all[next].direct != direct { continue }\n', ''],
        ['tangents.kon', 'if f.open || f.face', 'if f.face'],
        ['tangents.kon', 'f.face == all[t].face || ', ''],
        ['tangents.kon', '> nearest && up', '> nearest || up'],
        ['tangents.kon', '    sort(edit sorted)\n', ''],
        ['tangents.kon', 'values[left] < values[right]', 'values[left] > values[right]'],
        ['tangents.kon', '1.66666666666666657415e-01', '1.66666e-01'],
        ['tangents.kon', 'if a.alongLength == b.alongLength && a.upLength == b.upLength && a.along.isSame(b.along) && a.up.isSame(b.up) { return a }', ''],
        ['tangents.kon', '{ if known[each.corner[k] as u64] == None { known', '{ if true { known'],
        ['tangents.kon', 'isWithin(value, 1000000000.0)', 'isWithin(value, 1200000000.0)'],
        ['tangents.kon', 'nx: c.nx + 0.0', 'nx: c.nx'],
        ['tangents.kon', '        if start != count { return err(TangentFault.BadCounts) }\n', ''],
        ['tangents.kon', 'if isEqual(corners[table[at] as u64], c) {', 'if true {'],
        ['tangents.kon', '1.17549435e-38', '0.0'],
        ['tangents.kon', 'if angles > 0.0 {', 'if false {'],
        ['tangents.kon', 'if f.open { continue }', ''],
        ['tangents.kon', 'if filled[place] == 1 {', 'if false {'],
        ['tangents.kon', 'let missing = 6 -', 'let missing = 7 -'],
    ],
    qoi: [
        ['image.kon', 'let g = ((pixel >> 8) - (last >> 8)) as u8', 'let g = ((pixel >> 8) & 255) as u8 - ((last >> 8) & 127) as u8'],
        ['image.kon', 'if run == 62 {', 'if run == 61 {'],
        ['image.kon', '0x030007000005000b', '0x030007000005000d'],
        ['image.kon', '(red + 8) | (blue + 8)) < 16', '(red + 8) | (blue + 7)) < 16'],
        ['image.kon', '((more & 15) << 16)', '((more & 7) << 16)'],
        // A carry from blue into alpha, or from green into blue.
        ['image.kon', '| (sides & 0x00ff00ff) | (green & 0x0000ff00)\n        } else if op < 0xc0', '| (sides & 0x00ff00ff) | (green & 0x0001ff00)\n        } else if op < 0xc0'],
        ['image.kon', '    if at != end {\n        return err(ImageError.CorruptData)\n    }\n', ''],
        ['image.kon', 'run = (op as u64) - 0xbf', 'run = (op as u64) - 0xc0'],
        // Only a file of nothing but the longest runs shows this one.
        ['image.kon', '(count - 1) / 62 >= end - 14', 'count / 62 >= end - 14'],
    ],
    xxhash: [
        ['xxhash.kon', 'data.length - at >= 16 {', 'data.length - at > 16 {'],
        ['xxhash.kon', 'hash = merge64(hash, lanes.c)', 'hash = merge64(hash, lanes.b)'],
        ['xxhash.kon', 'high: a.mulHigh(b)', 'high: a.mulHigh(b | 1)'],
        ['xxhash.kon', 'if n >= 240 {', 'if n > 240 {'],
        ['xxhash.kon', 'if n >= 160 { hash = mix32(', 'if n > 160 { hash = mix32('],
        ['xxhash.kon', '(length - seed) * P64B', 'length * P64B'],
        ['xxhash.kon', 'return if n <= 240 { more64', 'return if n < 240 { more64'],
        ['xxhash.kon', 'return if seed == 0 { byLength', 'return if seed <= 1 { byLength'],
        // Each range of lengths has a function of its own.
        ['xxhash.kon', 'if n > 8 { return nine64', 'if n >= 8 { return nine64'],
        ['xxhash.kon', 'return if n >= 4 { four64', 'return if n > 4 { four64'],
        ['xxhash.kon', 'if n <= 128 { return some64', 'if n < 128 { return some64'],
        // The parts of the default secret that are kept as numbers of their own.
        ['xxhash.kon', 'From121: [u64; 8] = shifted(121)', 'From121: [u64; 8] = shifted(120)'],
        ['xxhash.kon', 'return From11[offset / 8 - 1]', 'return From11[offset / 8 % 7]'],
        ['xxhash.kon', 'return From117[offset / 8 - 14]', 'return From117[offset / 8 % 7]'],
        ['xxhash.kon', 'while count - at >= block - done {', 'while count - at > block - done {'],
        ['xxhash.kon', 'secret.keysAt(secret.size() - 71)', 'secret.keysAt(secret.size() - 72)'],
        ['xxhash.kon', 'secret.size() - 75', 'secret.size() - 64'],
        // Only in streams: a buffer that is just full, and a last stripe that begins in what came before.
        ['xxhash.kon', 'if stream.held != 0 {', 'if used != 0 {'],
        ['xxhash.kon', 'self.rest[i] = data[used + direct * 64 - 64 + i]', 'self.rest[i] = data[used + direct * 64 - 63 + i]'],
        ['xxhash.kon', 'if from.length == 0 {', 'if from.length == 1 {'],
    ],
    crc32c: [
        ['crc.kon', '    0x00000000, 0x493c7d27, 0x9278fa4e, ', '    0x00000000, 0x493c7d27, 0x9278fa4f, '],
        ['crc.kon', 'step<P, 0>(c ^ sum, last[2])\n        sum = step<P, 0>(d ^ sum', 'step<P, 0>(d ^ sum, last[2])\n        sum = step<P, 0>(c ^ sum'],
        ['crc.kon', 'let n = data.length\n    var at: u64 = 0', 'let n = data.length & 0xffff\n    var at: u64 = 0'],
        // Only a word whose highest byte is not zero shows this one, and the next only one of 128 or more.
        ['crc.kon', '1792 + ((low >> 24) as u64)', '1792 + ((low >> 25) as u64)'],
        ['crc.kon', 'From + 1792 + (high >> 8)', 'From + 1792 + ((high >> 8) & 127)'],
    ],
    http: [
        // Where one message could hide another.
        ['http.kon', 'if data[lineEnd + 1] != (10 as u8) { return err(HttpError.InvalidChunk) }', ''],
        ['http.kon', 'if lineEnd < data.length && data[lineEnd] == (10 as u8) { return err(HttpError.InvalidChunk) }', ''],
        ['http.kon', 'if outChunked || outContentLen >= (0 as i64) || !bytes', 'if outChunked || !bytes'],
        ['http.kon', 'if outChunked || outContentLen >= (0 as i64) { return', 'if outChunked { return'],
        ['http.kon', 'if size < available { return err(HttpError.InvalidHeader) }', ''],
        ['http.kon', 'if found || !validTarget(header', 'if !validTarget(header'],
        ['http.kon', 'end - start > 16', 'end - start > 17'],
        ['http.kon', ' || b == (35 as u8)', ''],
        ['http.kon', '(b < 32 && b != 9) || b == 127', 'b < 32 && b != 9'],
        ['http.kon', 'if buf[start + i] != name.byte(i)', 'if toLowerAscii(buf[start + i]) != toLowerAscii(name.byte(i))'],
    ],
    zlib: [
        ['compress.kon', 'if left < 0 { return 0 }', ''],
        ['compress.kon', 'counts[1] != 1 || unused', 'unused'],
        ['compress.kon', ' || unused + 1 != lengths.length', ''],
        ['compress.kon', 'literals > 286 || distances', 'literals > 287 || distances'],
        ['compress.kon', '|| distances > 30 {', '|| distances > 31 {'],
        ['compress.kon', ' || back > window', ''],
        ['compress.kon', ' || back > s.window', ''],
        ['compress.kon', 'if back > to ||', 'if'],
        ['compress.kon', 'if size ^ bytes.u16At(data, s.at + 2) as u64 != 65535 {', 'if false {'],
        ['compress.kon', 'if expected != adler32(view made.out) {', 'if false {'],
        ['compress.kon', 'if times > total - at {', 'if false {'],
        ['compress.kon', 'var times: u64 = 11', 'var times: u64 = 10'],
        ['compress.kon', '            if at == 0 { return err(CompressError.CorruptTree) }\n', ''],
        ['compress.kon', 'method > 127 || ', ''],
        ['compress.kon', '        self.at -= self.left >> 3\n', ''],
        ['compress.kon', 'const JOINED: u64 = 280', 'const JOINED: u64 = 281'],
        ['compress.kon', 'if symbol >= 286 {', 'if symbol >= 287 {'],
        ['compress.kon', 'if symbol >= 30 {', 'if symbol >= 31 {'],
        ['compress.kon', '    if s.left < (entry & 63) as u64 { return err(CompressError.Truncated) }\n', ''],
        ['compress.kon', 'odd * 0x0007000500030001', 'odd * 0x0007000500030002'],
        ['compress.kon', 'high = high % 65521', 'high = high % 65520'],
        ['archive.kon', 'cmp.inflateWhole(', 'cmp.inflate('],
        ['archive.kon', 'if (flg & 224) != 0 {', 'if false {'],
    ],
    lz4: [
        ['compress.kon', 'litLen < 5 || out.length - lastMatch < 12', 'litLen < 5 || out.length - lastMatch < 11'],
        ['compress.kon', 'litLen < 5 || out.length', 'litLen < 4 || out.length'],
        ['compress.kon', 'offset == 0 || offset > out.length', 'offset > out.length'],
        ['compress.kon', 'offset == 0 || offset > out.length', 'offset == 0 || offset >= out.length'],
        ['compress.kon', 'if ip == n { return err(CompressError.Truncated) }', ''],
        ['compress.kon', 'return err(CompressError.Empty)\n    }\n    var out: List<u8> = list[]\n    var ip', 'return ok(list[])\n    }\n    var out: List<u8> = list[]\n    var ip'],
    ],
    png: [
        ['image.kon', ' || (data[pos + 6] & 32) != 0', ''],
        ['image.kon', 'if so.part == PngAfter || so.color', 'if so.color'],
        ['image.kon', 'let edge = c * 3 - (a + b)', 'let edge = c * 3 - (a + b) - 1'],
        ['image.kon', '(s[i - wide] as u32 + s[i - back] as u32 >> 1)', '(s[i - wide] as u32 + s[i - back] as u32 + 1 >> 1)'],
        ['image.kon', '(s[i] as u32 + (s[i - wide] as u32 >> 1)) as u8', 's[i]'],
        ['image.kon', 'if raw.length != whole {', 'if raw.length < whole {'],
        ['image.kon', 'if which >= known { return false }', ''],
        ['image.kon', 'size <= colors', 'size <= 256'],
        ['image.kon', ' | (trns[3] as u64) << 8', ''],
        ['image.kon', 'return crc.crc32(data.slice(start - 4, start + size)) == readU32BE(data, start + size)', 'return true'],
        ['image.kon', 'if next.part == PngBefore || chunk.size != 0 {', 'if next.part == PngBefore {'],
        ['image.kon', '* 255 + 32895', '* 255 + 32768'],
        ['image.kon', '>> (8 - depth - (bit & 7)) & most', '>> (bit & 7) & most'],
        ['image.kon', 'if kind != 4 { return false }', ''],
        ['image.kon', '(data[at + 1] as u32) >> depth as u32 == 0', 'true'],
        ['image.kon', ' && (color == 0 || color == 3)', ''],
        ['image.kon', 'depth == 16 && color != 3', 'depth == 16'],
        ['image.kon', 'depth == 1 || depth == 2', 'depth < 3'],
        ['image.kon', '} else if here != key {', '} else {'],
        ['image.kon', '4, 0, 8, 8, 0, 4, 4, 8,', '0, 4, 4, 8, 4, 0, 8, 8,'],
        ['image.kon', '        if w == 0 { continue }\n', ''],
        ['image.kon', '(if i == key { 0 } else { 0xff000000 })', '0xff000000'],
    ],
    regex: [
        ['regex_lite.kon', '        83 => { 6 }\n', ''],
        ['regex_lite.kon', '9 <= b <= 13', '9 <= b <= 12'],
        ['regex_lite.kon', '5 => { !isWordByte(b) }', '5 => { isWordByte(b) }'],
        ['regex_lite.kon', 'if found && active.start > best.start { break }', ''],
        ['regex_lite.kon', 'return ch != 10 }', 'return true }'],
        ['regex_lite.kon', 'frag = self.makeFrag(frag.start, sp * 2 + 1)', 'frag = self.makeFrag(sp, sp * 2 + 1)'],
    ],
    quirc: [
        ['qr.kon', 'if mode == 8 { return 8 + step * 2 }', 'if mode == 8 { return 8 + step }'],
        ['qr.kon', '^ bits) as u64) <= 3', '^ bits) as u64) <= 2'],
        ['qr.kon', '^ bits) as u64) <= 3', '^ bits) as u64) <= 5'],
        ['qr.kon', 'if length * 2 > checks { return false }', ''],
        ['qr.kon', 'if length * 2 > checks { return false }', 'if length * 2 >= checks { return false }'],
        ['qr.kon', 'if length * 2 <= n {', 'if length * 2 < n {'],
        ['qr.kon', 'length = n + 1 - length', 'length = n - length'],
        ['qr.kon', 'if i % 2 == 0 { slope[i] = rule[i + 1] }', 'slope[i] = rule[i + 1]'],
        ['qr.kon', 'return right == length', 'return true'],
        ['qr.kon', 'bytes.add(drawn[content + i * blocks + block])', 'bytes.add(drawn[content + block * checks + i])'],
        ['qr.kon', 'while s.left() >= 4 {', 'while s.left() > 4 {'],
        ['qr.kon', 'if first >= 224 { return err(ReadError.Corrupt) }', ''],
        ['qr.kon', 'if first < 192 { 8 } else { 16 }', 'if first < 208 { 8 } else { 16 }'],
        ['qr.kon', '{ 63 as u32 } else { 31 as u32 }', '{ 31 as u32 } else { 31 as u32 }'],
        ['qr.kon', 'if mode == 3 || mode == 5 || mode == 9 { return err(ReadError.Unsupported) }', 'if mode == 3 || mode == 5 || mode == 9 { break }'],
        ['qr.kon', 'if few == 3 { 1000 }', 'if few == 3 { 1001 }'],
        ['qr.kon', 'else if few == 2 { 100 }', 'else if few == 2 { 101 }'],
        ['qr.kon', 'else { 10 }', 'else { 11 }'],
        ['qr.kon', 'if few == 2 { 2025 } else { 45 }', 'if few == 2 { 2026 } else { 45 }'],
        ['qr.kon', 'if few == 2 { 2025 } else { 45 }', 'if few == 2 { 2025 } else { 44 }'],
        ['qr.kon', 'if value % 192 == 63 || ', 'if '],
        ['qr.kon', 'value % 192 > 188', 'value % 192 > 189'],
        ['qr.kon', 'if near < 0x1f00', 'if near < 0x2000'],
        // In pictures.
        ['qr.kon', '0.0 - x2 * y3 + x3 * y2 + (x2 - x3) * y1', '0.0 - x2 * y3 + x3 * y2 + (x2 - x3) * y0'],
        ['qr.kon', 'x + 6755399441055744.0 - 6755399441055744.0', 'x'],
        ['qr.kon', 'if beside(old[j], from, along) < beside(old[first], from, along)', 'if beside(old[j], from, along) > beside(old[first], from, along)'],
        ['qr.kon', 'while depth + 1 < self.reach.length {', 'while depth < self.reach.length {'],
        ['qr.kon', 'if x > here.right && here.y + 1 < self.height {', 'if here.y + 1 < self.height {'],
        ['qr.kon', 'if number >= MOST_REGIONS { return 0 }', 'if number > 254 { return 0 }'],
        ['qr.kon', 'if dark && runs >= 5 {', 'if dark && runs >= 6 {'],
        ['qr.kon', 'let most = mean * 3 / 4', 'let most = mean / 2'],
        ['qr.kon', 'near(c, mean * 3, most)', 'near(c, mean * 2, most)'],
        ['qr.kon', 'ring != ringRight || ', ''],
        ['qr.kon', 'if ratio < 10 || ratio > 70 ||', 'if ratio < 10 || ratio > 60 ||'],
        ['qr.kon', 'if ratio < 10 || ratio > 70 ||', 'if ratio < 20 || ratio > 70 ||'],
        ['qr.kon', '|| self.marks.length >= MOST_MARKS { return }', '|| self.marks.length > MOST_MARKS { return }'],
        ['qr.kon', 'if self.tries >= MOST_TRIES { return }', 'if self.tries > MOST_TRIES { return }'],
        ['qr.kon', 'if u < 0.2 * v {', 'if u < 0.1 * v {'],
        ['qr.kon', 'down[v].far) < 0.2', 'down[v].far) < 0.1'],
        ['qr.kon', '(tall + wide) / 2.0 - 17.0 + 2.0', '(tall + wide) / 2.0 - 17.0 + 1.0'],
        ['qr.kon', 'step * step < size * 100', 'step * step < size * 25'],
        ['qr.kon', '<= size * 2 { return number }', '<= size * 3 { return number }'],
        ['qr.kon', '.count >= size / 2 &&', '.count >= size / 3 &&'],
        ['qr.kon', 'moves[i] = moves[i] * 0.5', 'moves[i] = moves[i] * 0.4'],
        ['qr.kon', 'if now > best { best = now }', 'if now >= best { best = now }'],
        ['qr.kon', 'left -= 225', 'left -= 300'],
        ['qr.kon', 'if worth >= most {', 'if worth > most {'],
        ['qr.kon', 'word - 0x0101010101010101 & 0x8080808080808080', 'word - 0x0101010101010101 & 0x0080808080808080'],
        ['qr.kon', '((x ^ every) ^ ALL) & (less ^ ALL)', '(less ^ ALL)'],
    ],
    qrcodegen: [
        ['qr.kon', 'bits.put(group, size * 3 + 1)', 'bits.put(group, size * 3 + 2)'],
        ['qr.kon', 'if c == 47 { return 43 }', 'if c == 47 { return 42 }'],
        ['qr.kon', 'number >> 16 | 0xc0', 'number >> 16 | 0x80'],
        ['qr.kon', 'return 9 + step * 2', 'return 9 + step * 3'],
        ['qr.kon', 'left = left ^ 0x11d', 'left = left ^ 0x11b'],
        ['qr.kon', 'if i == each { to -= short }', ''],
        ['qr.kon', 'if v == 32 { step = 26 }', ''],
        ['qr.kon', '(rest >> 11) * 0x1f25', '(rest >> 11) * 0x1f35'],
        ['qr.kon', '^ 0x5412) as u64', '^ 0x5413) as u64'],
        // What decides between the masks, and nothing else shows.
        ['qr.kon', '2 * count(without(four, later(four, 1)))', '3 * count(without(four, later(four, 1)))'],
        ['qr.kon', '&& tail >= n { out += 1 }', '{ out += 1 }'],
        ['qr.kon', 'sum += 3 * count(', 'sum += 2 * count('],
        ['qr.kon', '(off + all - 1) / all - 1) * 10', '(off + all - 1) / all - 1) * 30'],
        ['qr.kon', 'if sum < least {', 'if sum <= least {'],
        ['qr.kon', 'used <= roomOf(version, level + 1) * 8', 'used < roomOf(version, level + 1) * 8'],
    ],
    cctz: [
        ['date.kon', '(fourth % 146097 | 3)', '(fourth % 146097)'],
        ['date.kon', 'left * 2141 + 197913', 'left * 2141 + 198913'],
        ['date.kon', 'let late = left >= 306', 'let late = left > 306'],
        ['date.kon', 'if a % b < 0 { return q - 1 }', 'if a % b <= 0 { return q - 1 }'],
        ['date.kon', 'y - 399', 'y - 400'],
        ['date.kon', 'let last = daysInMonth(year, place)', 'let last: u32 = 31'],
        ['date.kon', '(number(day) - place(self) + 6) % 7 + 1', '(number(day) - place(self) + 7) % 7'],
        ['date.kon', ' + of / 400', ''],
        ['date.kon', 'if day > daysInMonth(year, month as u32) as i64 {', 'if day > 31 {'],
        // Only the text shows these.
        ['date.kon', 'self.plusDays(3 - place(self))', 'self.plusDays(4 - place(self))'],
        ['date.kon', '0 <= second <= 60', '0 <= second <= 59'],
        ['date.kon', 'if second == 60 { nanos = 0 }', ''],
        ['date.kon', '0 <= minutes < 60 && isAt(text, at + 3, 58)', 'isAt(text, at + 3, 58)'],
        ['date.kon', '!isAt(text, 10, 116) && ', ''],
        ['date.kon', 'if isAt(text, at, 45) { offset', 'if isAt(text, at, 43) { offset'],
        ['date.kon', 'if at != text.byteLength { return none }', ''],
        // Only the zones show these.
        ['zone.kon', 'if found.times == Times.Never { return found.change }', ''],
        ['zone.kon', 'of > start && of < end } else', 'of > start || of < end } else'],
        ['zone.kon', 'normal > self.from + 172800', 'normal > self.from - 172800000'],
        ['zone.kon', ' && isFar(of, start) && isFar(of, end)', ''],
        ['zone.kon', 'shown < self.times[middle] + self.offsetOf(middle)', 'shown <= self.times[middle] + self.offsetOf(middle)'],
        ['zone.kon', 'if shown >= change.time + change.before { return', 'if shown > change.time + change.before { return'],
        ['zone.kon', 'if shown < change.time + change.before { return', 'if shown <= change.time + change.before { return'],
        ['zone.kon', 'let before = if at == 0 { self.kinds[self.first].offset } else', 'let before = if at == 0 { self.offsetOf(0) } else'],
        ['zone.kon', 'self.ruled && seconds >= self.from', 'self.ruled && seconds > self.from'],
        ['zone.kon', 'if seconds < self.times[middle] { high', 'if seconds <= self.times[middle] { high'],
        ['zone.kon', 'for each in year - 1..year + 2 {', 'for each in year..year + 1 {'],
        ['zone.kon', '{ weekday + 7 } else', '{ weekday } else'],
        ['zone.kon', 'if zone.kinds[0].summer {', 'if false {'],
        ['zone.kon', 'if out.length < 3 { self.bad = true }', ''],
        ['zone.kon', '!leap || days < 60', '!leap || days < 61'],
        ['zone.kon', '- (on + 6 - self.day) % 7 - 1', '- (on + 7 - self.day) % 7'],
        ['zone.kon', 'if rule[0] == 58 { return some(ZoneFault.BadRule) }', ''],
        ['zone.kon', 'isKind(view zone, zone.lastKind(), offset, false, view name)', 'true'],
        ['zone.kon', 'end.time + offset - away == 86400', 'end.time == 86400'],
        ['zone.kon', '- away + offset\n', '\n'],
        ['zone.kon', '|| (begins < ends) != (zone.yearly[0] < zone.yearly[1])', ''],
        ['zone.kon', '<= out.times[i - 1] + out.offsetOf(i - 1) {', '< out.times[i - 1] + out.offsetOf(i - 1) {'],
        ['zone.kon', 'if change.time + change.after <= shown { return err(ZoneFault.OutOfOrder) }', ''],
        ['zone.kon', ' || place >= sizes[5] {', ' {'],
        ['zone.kon', 'if i > 0 && time <= out.times[i - 1] {', 'if i > 0 && time < out.times[i - 1] {'],
        ['zone.kon', 'if data.length - at < length {', 'if data.length - at + 1 < length {'],
        ['zone.kon', 'if c > 125 { passed += 1 }', ''],
        ['zone.kon', 'let newer = data[at + 4] != 0', 'let newer = data[at + 4] == 50'],
        ['zone_tables.kon', 'EAT-3 ', 'EAT-4 '],
    ],
    tinycbor: [
        ['cbor.kon', 'low == 24 && head.value < 32', 'low == 24 && head.value < 33'],
        ['cbor.kon', 'if top.left != OPEN || top.map && !top.key {', 'if top.left != OPEN {'],
        ['cbor.kon', 'if around.length == DEPTH {', 'if around.length == DEPTH - 1 {'],
        ['cbor.kon', 'low != 31 && head.value > data.length - at', 'low != 31 && head.value >= data.length - at'],
        ['cbor.kon', 'if a == 0xed { most = 0x9f }', ''],
        ['cbor.kon', 'if a == 0xf4 { most = 0x8f }', ''],
        ['cbor.kon', 'if data[k] & 0xc0 != 0x80 { return i }', ''],
        ['cbor.kon', 'left += head.value * (head.major - 3) as u64', 'left += head.value'],
        ['cbor.kon', 'if head.major == 6 { left += 1 }', ''],
        ['cbor.kon', 'if head.value != text.byteLength { return false }', 'if head.value < text.byteLength { return false }'],
        ['cbor.kon', 'power as u64 + 1008', 'power as u64 + 1009'],
        ['cbor.kon', 'power < -24', 'power < -23'],
        ['cbor.kon', 'if part & 0x3ffffffffff != 0', 'if part & 0x1ffffffffff != 0'],
        ['cbor.kon', 'if value <= 0xffff {', 'if value < 0xffff {'],
        ['cbor.kon', 'self.big(0x7e00, 2)', 'self.big(0x7e01, 2)'],
        ['cbor.kon', 'return -1.0 - head.value as f64', 'return 0.0 - head.value as f64'],
    ],
    libunibreak: [
        ['breaks.kon', '(next == 0 || next & (HARD', '(next & (HARD'],
        ['breaks.kon', 'return last & table.SP != 0 && next & table.NU != 0', 'return false'],
        ['breaks.kon', 'if self.base & is & table.B2 != 0 { return false }', ''],
        ['breaks.kon', '|| next & table.IS != 0 && after & table.NU != 0', ''],
        ['breaks.kon', 'if self.flag && is & table.RI', 'if is & table.RI'],
        ['breaks.kon', '|| is & AKSARA != 0 && next & table.VF != 0', ''],
        ['breaks.kon', 'if before & table.HL != 0 && last & HYPHEN != 0 && is & table.HL == 0 { return false }', ''],
        ['breaks.kon', '&& is & table.OP != 0 && is & table.WIDE == 0', '&& is & table.OP != 0'],
        ['breaks.kon', 'last & (table.EB | table.RESERVED)', 'last & table.EB'],
        ['breaks.kon', 'if read.last & table.CR == 0 || here.is & table.LF == 0 {', 'if true {'],
        ['breaks.kon', 'if is & MARK != 0 { is = table.AL }', ''],
        ['breaks.kon', 'joins = then & table.ZWJ != 0', 'joins = false'],
        ['breaks.kon', '!= 0 { 2 as u32 }', '!= 0 { 0 as u32 }'],
        // Words.
        ['breaks.kon', 'near == table.WORD_WSEGSPACE && kind', 'last == table.WORD_WSEGSPACE && kind'],
        ['breaks.kon', 'kind == table.WORD_SINGLE_QUOTE { return true }', 'kind == table.WORD_SINGLE_QUOTE { return false }'],
        ['breaks.kon', 'flag = kind == table.WORD_REGIONAL_INDICATOR && !flag', 'flag = kind == table.WORD_REGIONAL_INDICATOR'],
        ['breaks.kon', 'if last == table.WORD_MIDNUM || isJoint(last) { return before', 'if last == table.WORD_MIDNUM { return before'],
    ],
    utf8proc: [
        ['unicode.kon', 'part[to - 1] >> 24 > mark >> 24', 'part[to - 1] >> 24 >= mark >> 24'],
        // Only a long run of marks is put in order by counting.
        ['unicode.kon', 'for i in 1..257 { places[i]', 'for i in 1..231 { places[i]'],
        ['unicode.kon', 'before != 0 && before < class', 'before != 0 && before <= class'],
        ['unicode.kon', ' && (first - 0xac00) % 28 == 0', ''],
        ['unicode.kon', 'second < 0x11c3', 'second < 0x11c2'],
        ['unicode.kon', 'form == NFKD || form == NFKC', 'form == NFKD'],
        // The scalars that are no marks and are made of marks.
        ['unicode.kon', '|| table.order(next) & form == 0)', '|| table.order(next) & 255 == 0)'],
        ['unicode.kon', '|| unit > second { return 0 }', '|| unit >= 0x345 { return 0 }'],
        ['unicode.kon', 'kind == table.OTHER_CONSONANT && consonant && linked', 'kind == table.OTHER_CONSONANT && linked'],
        ['unicode.kon', '&& flags == 1', '&& flags >= 1'],
        ['unicode.kon', 'picture && before != table.ZWJ && kind', 'picture && kind'],
        ['unicode.kon', 'first < 127 && at < end && value.byte(at) < 128', 'first < 127 && at < end'],
    ],
    xoshiro: [
        ['xoshiro.kon', '(z >> 27)', '(z >> 26)'],
        ['xoshiro.kon', '(self.d >> 19)', '(self.d >> 18)'],
        ['xoshiro.kon', '(five >> 57)', '(five >> 56)'],
        ['xoshiro.kon', '0xa9582618e03fc9aa', '0xa9582618e03fc9ab'],
        ['xoshiro.kon', '0x39109bb02acbe635', '0xb9109bb02acbe635'],
        ['xoshiro.kon', '0x1c580662', '0x1c580663'],
        ['xoshiro.kon', 'd: (high >> 32) as u32', 'd: high as u32'],
    ],
    pcg: [
        ['pcg.kon', '(old >> 59) as u32', '(old >> 58) as u32'],
        ['pcg.kon', '(which << 1) | 1', 'which | 1'],
        // Only a large limit gives numbers that must be thrown away. Where exactly they end is in pcg_test.kon.
        ['pcg.kon', 'while value < least {', 'while value < least / 2 {'],
        ['pcg.kon', 'plus = (times + 1) * plus', 'plus = times * plus + plus * times'],
    ],
    earcut: [
        ['earcut.kon', 'let forward = clockwise == (sum > 0.0)', 'let forward = clockwise == (sum >= 0.0)'],
        ['earcut.kon', 'while p != None && nodes.z[p] <= high {', 'while p != None && nodes.z[p] < high {'],
        ['earcut.kon', 'convex = false\n            curve(edit c, ear)', 'convex = false'],
        // The corners that can be in the way: after an ear is gone, and after corners that mean nothing are.
        ['earcut.kon', 'c.seat[p] = c.bent.length as u32', 'c.seat[p] = 1'],
        ['earcut.kon', 'c.seat[last.node] = seat', ''],
        ['earcut.kon', 'p.node != d && blocks', 'blocks'],
        ['earcut.kon', 'if c.filtered {\n            if !c.hashing { look(edit c, ear) }', 'if c.filtered {'],
        ['earcut.kon', 'if ax == x && ay == y {', 'if ax == x && ay < y {'],
        ['earcut.kon', 'nY == hY && kY == hY && kX > hX', 'false'],
        ['earcut.kon', 'if one != two {', 'if one == two {'],
        ['earcut.kon', 'c.splits.add(two)\n                c.splits.add(one)', 'c.splits.add(one)\n                c.splits.add(two)'],
        ['earcut.kon', 'nPoint < Steiner &&', ''],
        ['earcut.kon', '1.0e-13 * sum * sum', '1.0e-3 * sum * sum'],
        ['earcut.kon', 'turned = o < 0.0', 'turned = o > 0.0'],
        ['earcut.kon', 'v < 1.0e75', 'v < 1.0e77'],
        // The box of a block that must grow, each side of it.
        ['earcut.kon', 'if tailX < b.minX {', 'if false {'],
        ['earcut.kon', 'if tailY < b.minY {', 'if false {'],
        ['earcut.kon', 'if tailX > b.maxX {', 'if false {'],
        ['earcut.kon', 'if tailY > b.maxY {', 'if false {'],
    ],
};

const start = args => run(kon, ['anything', ...args]);

function run(program, args) {
    return new Promise((done, stop) => {
        const child = spawn(program, args, { cwd: work, env, windowsHide: true });
        let out = '';
        for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { out += data; });
        child.on('error', stop);
        child.on('close', status => done({ status, out }));
    });
}

// The part of the repository a pack reads, so that a change in the library stays in the copy.
function tree(name, copy) {
    const at = path.join(work, copy);
    fs.mkdirSync(path.join(at, 'v2/lib'), { recursive: true });
    for (const file of fs.readdirSync(path.join(root, 'v2/lib'))) if (/[^.].*\.kon$/.test(file)) fs.copyFileSync(path.join(root, 'v2/lib', file), path.join(at, 'v2/lib', file));
    fs.cpSync(path.join(root, 'v2/absorb', name), path.join(at, 'v2/absorb', name), { recursive: true, filter: file => !/\.work|\.jsonl$|receipt/.test(path.relative(root, file)) });
    for (const other of JSON.parse(fs.readFileSync(path.join(at, 'v2/absorb', name, 'library.json'))).needs || []) {
        const manifest = path.join('v2/absorb', name, other);
        fs.mkdirSync(path.dirname(path.join(at, manifest)), { recursive: true });
        fs.copyFileSync(path.join(root, manifest), path.join(at, manifest));
    }
    fs.copyFileSync(path.join(root, 'THIRD_PARTY_NOTICES.md'), path.join(at, 'THIRD_PARTY_NOTICES.md'));
    return at;
}

// Whether a file imports another, itself or through others.
function uses(from, file, seen = new Set()) {
    if (from === file) return true;
    if (seen.has(from) || !fs.existsSync(from)) return false;
    seen.add(from);
    return [...fs.readFileSync(from, 'utf8').matchAll(/^import "([^"]+)"/gm)].some(found => uses(path.resolve(path.dirname(from), found[1]), file, seen));
}

async function library(name) {
    for (const [file, right] of mutants[name]) assert(fs.readFileSync(path.join(root, 'v2/lib', file), 'utf8').includes(right), `${file} no longer has: ${right}`);
    const at = tree(name, name);
    const files = path.join(at, 'corpus');
    fs.mkdirSync(files);
    // A generator takes no files.
    if (corpora[name]) await corpora[name](files);
    let compared = 0;
    let found = 0;
    const missed = [];
    const packs = JSON.parse(fs.readFileSync(path.join(at, 'v2/absorb', name, 'library.json'))).packs;
    // A right port on a machine full of other work is slow, not endless: it gets four minutes. A changed one has the time of its pack.
    const limits = {};
    for (const each of packs) {
        const manifest = path.join(at, 'v2/absorb', name, each, 'pack.json');
        const pack = JSON.parse(fs.readFileSync(manifest));
        limits[each] = pack.timeoutMs || 60000;
        fs.writeFileSync(manifest, JSON.stringify({ ...pack, timeoutMs: Math.max(limits[each], 240000) }));
    }
    const takes = pack => JSON.parse(fs.readFileSync(path.join(pack, 'pack.json'))).functions.some(each => each.parameters.some(one => one.corpus));
    for (const each of packs) {
        const pack = path.join(at, 'v2/absorb', name, each);
        for (const args of [['record', pack, '--seed', '10121'], ...takes(pack) ? [['record', pack, '--corpus', files, '--seed', '10122']] : []]) {
            const { status, out } = await start(args);
            assert.equal(status, 0, `${args.join(' ')}: ${out}`);
        }
    }
    if (!some) {
        const { status, out } = await start(['batch', path.join(at, 'v2/absorb', name), '--seed', '10123', '--jobs', '2', '--json']);
        assert.equal(status, 0, out);
        for (const pack of JSON.parse(out).libraries[0].packs) compared += pack.compared;
    }
    const change = async (index, [file, right, wrong]) => {
        const copy = path.join(work, `${name}-${index}`);
        fs.cpSync(at, copy, { recursive: true, filter: each => !/receipt/.test(each) });
        const source = path.join(copy, 'v2/lib', file);
        const text = fs.readFileSync(source, 'utf8');
        fs.writeFileSync(source, text.replace(right, wrong));
        let refused = '';
        const began = Date.now();
        for (const each of packs) {
            const pack = path.join(copy, 'v2/absorb', name, each);
            if (!uses(path.join(pack, 'port.kon'), source)) continue;
            const manifest = path.join(pack, 'pack.json');
            // One build finds it.
            fs.writeFileSync(manifest, JSON.stringify({ ...JSON.parse(fs.readFileSync(manifest)), builds: ['O0'], timeoutMs: limits[each] }));
            const result = await start(['diff', pack, '--seed', '10124', '--fuzz', fuzz[name] || '3000', '--jobs', '2', '--as-found', '--json']);
            if (result.status === 0) continue;
            assert(result.out.startsWith('{'), `${file}, ${right} -> ${wrong}: kon anything ended with ${result.status} and said "${result.out}"`);
            const said = JSON.parse(result.out);
            assert(said.counterexample, result.out);
            refused = said.error;
            break;
        }
        if (!refused) {
            missed.push(wrong || `the loss of ${right}`);
            fs.rmSync(copy, { recursive: true });
            return;
        }
        console.log(`  ${name}: ${(wrong || `without ${right}`).trim().replace(/\s+/g, ' ').slice(0, 70)} -> ${refused.replace(/\s+/g, ' ').slice(0, 150)} (${((Date.now() - began) / 1000).toFixed(1)} s)`);
        found++;
        fs.rmSync(copy, { recursive: true });
    };
    for (const file of some ? [] : own[name]) for (const mode of ['', '--release', '--kon-opt']) {
        const exe = path.join(work, `${name}${mode}.exe`);
        const built = await run(kon, ['build', path.join(root, 'v2/lib', file), '-o', exe, ...mode ? [mode] : []]);
        assert.equal(built.status, 0, built.out);
        const { status: code, out: said } = await run(exe, []);
        assert.equal(code, 0, `${file} ${mode}: ${said}`);
    }
    // Two at a time.
    const waiting = [...mutants[name].entries()].filter(([index]) => !some || index >= some[0] && index <= some[1]);
    await Promise.all([0, 1].map(async () => {
        for (let next = waiting.shift(); next; next = waiting.shift()) await change(...next);
    }));
    assert(!missed.length, `${name}: nobody noticed ${missed.join('  and  ')}`);
    return `${name}: ${compared} comparisons equal, ${found} changes found`;
}

(async () => {
    // --corpora DIR writes the files of the libraries named by --only and ends: for others that judge a port of the same library.
    if (process.argv[6] === '--corpora') {
        for (const name of only) {
            const files = path.join(path.resolve(process.argv[7]), name);
            fs.mkdirSync(files, { recursive: true });
            if (corpora[name]) await corpora[name](files);
        }
        return fs.rmSync(work, { recursive: true, force: true });
    }
    const said = [];
    for (const name of Object.keys(mutants)) if (!only || only.includes(name)) said.push(await library(name));
    fs.rmSync(work, { recursive: true, force: true });
    console.log(`absorbed libraries: ${said.join('; ')}`);
})().catch(error => { console.error(error); process.exit(1); });
