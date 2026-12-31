'use strict';

// node v2/compiler/tests/deterministic_fuzz.js KON CLANG
// Edge values with expected answers worked out here, run at O0, --release and ASan: wrapping integer arithmetic,
// NaN bit patterns, UTF-8 validation and lengths at boundaries, and division traps. The case order is fixed; KON_EDGE_SEED (default 1)
// picks the extra random cases. Values reach the program through lists, so the optimiser cannot fold them.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

assert.ok(process.argv.length === 4, 'usage: deterministic_fuzz.js KON CLANG');
const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
const seed = BigInt(process.env.KON_EDGE_SEED || 1);
let state = seed;
function random() { // splitmix64
    state = BigInt.asUintN(64, state + 0x9E3779B97F4A7C15n);
    let z = state;
    z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n);
    z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94D049BB133111EBn);
    return z ^ (z >> 31n);
}
const list = (name, type, values) => `    let ${name}: List<${type}> = list[${values.join(', ')}]\n`;

// ---- integers: + - * wrap; / and % are checked against zero only, so MIN / -1 is left to its own probe.
function integers(type, bits, signed) {
    const wrap = v => signed ? BigInt.asIntN(bits, v) : BigInt.asUintN(bits, v);
    const top = 1n << BigInt(bits - 1);
    const edges = [0n, 1n, 2n, 3n, top - 2n, top - 1n, top, top + 1n, 2n * top - 2n, 2n * top - 1n];
    const pairs = [];
    for (const a of edges) for (const b of edges) pairs.push([a, b]);
    for (let i = 0; i < 60; i++) pairs.push([BigInt.asUintN(bits, random()), BigInt.asUintN(bits, random())]);
    const columns = [[], [], [], [], [], [], []];
    for (const [rawA, rawB] of pairs) {
        const a = wrap(rawA), b = wrap(rawB);
        const divides = b !== 0n && !(signed && b === -1n && a === -top);
        const row = [a, b, a + b, a - b, a * b, divides ? a / b : 0n, divides ? a % b : 0n];
        // Every column is stored as the u64 with the same low bits and cast back in the program.
        row.forEach((v, i) => columns[i].push(String(BigInt.asUintN(64, wrap(v)))));
    }
    const names = ['a', 'b', 'add', 'sub', 'mul', 'quo', 'rem'];
    return `func check_${type}(): u64 {
${names.map((n, i) => list(n, 'u64', columns[i])).join('')}    var bad: u64 = 0
    for i in 0..a.length {
        let x = a[i] as ${type}
        let y = b[i] as ${type}
        var same = x + y == add[i] as ${type} && x - y == sub[i] as ${type} && x * y == mul[i] as ${type}
        if y != 0 && !(quo[i] == 0 && rem[i] == 0) {
            same = same && x / y == quo[i] as ${type} && x % y == rem[i] as ${type}
        }
        if !same {
            print("BAD ${type} case {i}")
            bad += 1
        }
    }
    return bad
}
`;
}

// ---- NaN: every NaN pattern read back through f32 lanes is the one canonical NaN (spec 26.15), and no comparison
// with a NaN is true.
function nans() {
    const patterns = [0x7FC00000, 0xFFC00000, 0x7F800001, 0xFF800001, 0x7FBFFFFF, 0x7FFFFFFF, 0xFFFFFFFF];
    for (let i = 0; i < 20; i++) patterns.push(Number(0x7F800001n + random() % 0x7FFFFFn));
    return `func check_nan(): u64 {
${list('bits', 'u32', patterns)}    var bad: u64 = 0
    for i in 0..bits.length {
        let want = bits[i]
        let v = simd.u32x4Of(want).toFloatBits()
        let back = v.bits()
        let x = v.v[0]
        if back.v[0] != 4290772992 || back.v[3] != 4290772992 || x == x || x < x || x > x || !(x != x) {
            print("BAD nan case {i}")
            bad += 1
        }
    }
    return bad
}
`;
}

// ---- text: fromBytes accepts exactly the valid UTF-8, and reports the right lengths.
function utf8() {
    const cases = [
        [], [0x41], [0x7F], [0x80], [0xBF], [0xC0, 0x80], [0xC1, 0xBF], [0xC2, 0x80], [0xC2], [0xDF, 0xBF],
        [0xE0, 0x80, 0x80], [0xE0, 0x9F, 0xBF], [0xE0, 0xA0, 0x80], [0xED, 0x9F, 0xBF], [0xED, 0xA0, 0x80],
        [0xED, 0xBF, 0xBF], [0xEE, 0x80, 0x80], [0xEF, 0xBF, 0xBF], [0xF0, 0x80, 0x80, 0x80],
        [0xF0, 0x90, 0x80, 0x80], [0xF4, 0x8F, 0xBF, 0xBF], [0xF4, 0x90, 0x80, 0x80], [0xF5, 0x80, 0x80, 0x80],
        [0xF8, 0x88, 0x80, 0x80, 0x80], [0xFE], [0xFF], [0xE2, 0x82], [0x41, 0xE2, 0x82, 0xAC, 0x42],
        [0xEF, 0xBB, 0xBF], [0xC2, 0x41], [0xE2, 0x41, 0x80],
    ];
    for (const n of [1, 2, 7, 8, 9, 15, 16, 17, 63, 64, 65, 255, 256, 257, 4096]) {
        cases.push(Array(n).fill(0x61));                       // plain ASCII of boundary length
        cases.push([...Array(n - 1).fill(0x61), 0xC3]);        // the last byte starts a character that never ends
        cases.push([...Array(n - 1).fill(0x61), 0xC3, 0xA9]);  // a two-byte character across the boundary
    }
    const alphabet = [0x00, 0x41, 0x80, 0xBF, 0xC2, 0xE0, 0xED, 0xF0, 0xF4, 0x90, 0xA0, 0xFF];
    for (let i = 0; i < 200; i++) {
        cases.push(Array.from({ length: Number(random() % 6n) }, () => alphabet[Number(random() % 12n)]));
    }
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    const bytes = [], starts = [0], lengths = [];
    for (const c of cases) {
        bytes.push(...c);
        starts.push(bytes.length);
        let count = -1;
        try { count = [...decoder.decode(Uint8Array.from(c))].length; } catch { /* invalid */ }
        lengths.push(count + 1); // 0 means invalid, n + 1 means n scalar values
    }
    return `func check_utf8(): u64 {
${list('data', 'u8', bytes)}${list('start', 'u64', starts)}${list('want', 'u64', lengths)}    var bad: u64 = 0
    for i in 0..want.length {
        var owned: List<u8> = list[]
        for k in start[i]..start[i + 1] { owned.add(data[k]) }
        let size = owned.length
        var got: u64 = 0
        if some(s) = text.fromBytes(view owned) {
            got = s.characterCount() + 1
            if s.byteLength != size { got = 0 }
        }
        if got != want[i] {
            let wanted = want[i]
            print("BAD utf8 case {i}: got {got} want {wanted}")
            bad += 1
        }
    }
    return bad
}
`;
}

const types = [['i64', 64, true], ['u64', 64, false], ['i32', 32, true], ['u32', 32, false], ['u8', 8, false]];
const source = `import "std/simd.kon" as simd
import "std/text.kon" as text

${types.map(t => integers(...t)).join('\n')}
${nans()}
${utf8()}
func main(): i32 {
    let bad = ${types.map(t => `check_${t[0]}()`).join(' + ')} + check_nan() + check_utf8()
    print("DONE bad={bad}")
    return 0
}
`;

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-edge-fuzz-'));
const file = path.join(work, 'edges.kon');
fs.writeFileSync(file, source);
const env = { ...process.env, KON_CC: clang, PATH: path.dirname(clang) + path.delimiter + process.env.PATH };
function run(program, args) {
    const result = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 600000, maxBuffer: 16 << 20, windowsHide: true });
    assert.ifError(result.error);
    return result;
}
let failed = false;
for (const mode of [[], ['--release'], ['--sanitize=address']]) {
    const label = mode[0] || 'O0';
    const binary = path.join(work, `edges${mode.length ? mode[0].replace(/\W/g, '') : 'o0'}${process.platform === 'win32' ? '.exe' : ''}`);
    const built = run(kon, ['build', file, '-o', binary, '--no-check-overflow', ...mode]);
    assert.equal(built.status, 0, `build ${label} failed (seed ${seed}, source ${file}):\n${built.stdout}${built.stderr}`);
    const ran = run(binary, []);
    if (ran.status !== 0 || !/^DONE bad=0\r?$/m.test(ran.stdout)) {
        console.error(`${label}: exit ${ran.status}, seed ${seed}, source kept at ${file}\n${ran.stdout.split('\n').slice(0, 20).join('\n')}${ran.stderr}`);
        failed = true;
    }
}
// ---- traps: no answer exists, so the program must stop (with its message at O0) rather than print one.
const traps = [
    ['i64', '5', '0', /division by zero/], ['i64', '9223372036854775808', '18446744073709551615', /integer overflow/],
    ['i32', '2147483648', '4294967295', /integer overflow/],
];
for (const [type, a, b, message] of traps) {
    for (const op of ['/', '%']) {
        const trap = path.join(work, 'trap.kon');
        fs.writeFileSync(trap, `func main(): i32 {
    let v: List<u64> = list[${a}, ${b}]
    let r = (v[0] as ${type}) ${op} (v[1] as ${type})
    print(r)
    return 0
}
`);
        for (const mode of [[], ['--release']]) {
            const binary = path.join(work, `trap${mode.length}${process.platform === 'win32' ? '.exe' : ''}`);
            const built = run(kon, ['build', trap, '-o', binary, ...mode]);
            assert.equal(built.status, 0, built.stdout + built.stderr);
            const ran = run(binary, []);
            const stopped = ran.status !== 0 && ran.stdout === '' && (mode.length > 0 || message.test(ran.stderr));
            if (!stopped) {
                console.error(`${type} ${a} ${op} ${b} ${mode[0] || 'O0'}: exit ${ran.status} stdout ${ran.stdout} stderr ${ran.stderr}`);
                failed = true;
            }
        }
    }
}
if (failed) process.exit(1);
fs.rmSync(work, { recursive: true, force: true });
console.log(`deterministic edge fuzz: PASS (seed ${seed}; integer wrap for ${types.length} types, NaN bits, UTF-8 and boundary lengths at O0, release and ASan; division traps at O0 and release)`);
