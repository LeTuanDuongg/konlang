'use strict';

// node v2/compiler/tests/h5_property_fuzz.js KON CLANG
// Verifies H5 property fuzzing (`kon test --fuzz-runs=N --fuzz-seed=S`):
// 1. Passing property fuzz target over ViewSlice<u8> (RLE compression round-trip) + scalar tuple.
// 2. Deliberately buggy parser fixture fails and deterministically shrinks failing input to its minimal 4-byte trigger!
// 3. A source and a path with text that is not ASCII, a character next to every word the runner looks for.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../../..');
const kon = path.resolve(process.argv[2]);
const clang = path.resolve(process.argv[3]);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-h5-fuzz-'));
const env = { ...process.env, KON_CC: clang };

function runKon(args) {
    return spawnSync(kon, args, { cwd: root, env, encoding: 'utf8', windowsHide: true });
}

try {
    // 1. Passing RLE compression round-trip + scalar commutativity property!
    const passFile = path.join(work, 'rle_roundtrip.kon');
    fs.writeFileSync(
        passFile,
        `func rleEncode(data: ViewSlice<u8>): List<u8> {
    var out: List<u8> = list[]
    var i: u64 = 0
    while i < data.length {
        let b = data[i]
        var count: u64 = 1
        while i + count < data.length && data[i + count] == b && count < 255 {
            count += 1
        }
        out.add(count as u8)
        out.add(b)
        i += count
    }
    return take out
}

func rleDecode(enc: ViewSlice<u8>): List<u8> {
    var out: List<u8> = list[]
    var i: u64 = 0
    while i + 1 < enc.length {
        let count = enc[i] as u64
        let b = enc[i + 1]
        for k in 0..count {
            out.add(b)
        }
        i += 2
    }
    return take out
}

fuzz func propRleRoundtrip(input: ViewSlice<u8>): bool {
    let enc = rleEncode(input)
    let dec = rleDecode(enc.slice(0, enc.length))
    if dec.length != input.length { return false }
    for i in 0..input.length {
        if dec[i] != input[i] { return false }
    }
    return true
}

fuzz func propAddCommutative(a: i64, b: i64): bool {
    return (a + b) == (b + a)
}
`
    );
    const rPass = runKon(['test', '--fuzz-runs=200', '--fuzz-seed=42', passFile]);
    assert.equal(rPass.status, 0, `expected passing fuzz test:\n${rPass.stdout}${rPass.stderr}`);
    assert.match(rPass.stdout, /FUZZ_PASS target=propRleRoundtrip runs=200 seed=42/);
    assert.match(rPass.stdout, /FUZZ_PASS target=propAddCommutative runs=200 seed=42/);

    // 2. Deliberately buggy parser fixture: rejects any slice containing "BUG!" (42 55 47 21) -> must fail & shrink to exact 4 bytes!
    const bugFile = path.join(work, 'buggy_parser.kon');
    fs.writeFileSync(
        bugFile,
        `fuzz func propParserSafe(data: ViewSlice<u8>): bool {
    if data.length < 4 { return true }
    var i: u64 = 0
    while i + 4 <= data.length {
        if data[i] == 66 && data[i + 1] == 85 && data[i + 2] == 71 && data[i + 3] == 33 {
            return false
        }
        i += 1
    }
    return true
}
`
    );
    const rBug1 = runKon(['test', '--fuzz-runs=150', '--fuzz-seed=7', bugFile]);
    const rBug2 = runKon(['test', '--fuzz-runs=150', '--fuzz-seed=7', bugFile]);
    assert.notEqual(rBug1.status, 0, 'expected buggy parser fuzz target to fail');
    assert.match(rBug1.stdout, /FUZZ_FAIL target=propParserSafe seed=7/);
    assert.match(rBug1.stdout, /FUZZ_MINIMIZED_LEN=4 HEX=42554721/);
    // Reproducibility: exact same seed produces identical failure & minimized bytes!
    assert.equal(rBug1.stdout, rBug2.stdout, 'fuzz minimization must be deterministic for same seed');

    // 2b. A file named without a folder, the number of runs with `=` or a space, and every number type.
    fs.writeFileSync(path.join(work, 'numbers.kon'), `@fuzz
func inside(a: u8, b: i8, c: u16, d: i16, e: u32, f: i32, g: u64, h: f32, i: f64, j: bool): bool {
    return a as i64 >= 0 && b as i64 >= -128 && c as i64 <= 65535 && d as i64 >= -32768 && h == h && i == i
}
`);
    const here = args => spawnSync(kon, args, { cwd: work, env, encoding: 'utf8', windowsHide: true });
    for (const runs of [['--fuzz-runs=30', '--fuzz-seed=5'], ['--fuzz-runs', '30', '--fuzz-seed', '5']]) {
        const r = here(['test', ...runs, 'numbers.kon']);
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.match(r.stdout, /FUZZ_PASS target=inside runs=30 seed=5/);
    }
    // The bounds of a small type are tried, and a failing value is made as small as it goes.
    fs.writeFileSync(path.join(work, 'high.kon'), '@fuzz\nfunc high(a: u8): bool { return a < 200 }\n');
    const high = here(['test', '--fuzz-runs=400', '--fuzz-seed=1', 'high.kon']);
    assert.notEqual(high.status, 0, high.stdout);
    assert.match(high.stdout, /FUZZ_FAIL target=high seed=1/);
    // A function that stops the program itself: the inputs it stopped with are told, and the program's own code comes back.
    fs.writeFileSync(path.join(work, 'stops.kon'), `@fuzz
func third(data: ViewSlice<u8>): bool { return data.length < 3 || data[data.length] == 0 }
`);
    const stops = here(['test', '--fuzz-runs=200', '--fuzz-seed=2', 'stops.kon']);
    assert.ok(stops.status !== 0 && stops.status !== 1, stops.stdout + stops.stderr);
    assert.match(stops.stdout, /FUZZ_STOP target=third seed=2 run=\d+\s+FUZZ_MINIMIZED_LEN=\d+ HEX=([0-9a-f]{2}){3,}\s*$/, stops.stdout);
    fs.writeFileSync(path.join(work, 'divides.kon'), '@fuzz\nfunc divides(a: i64, b: i64): bool { return 10 / (b - b) == a }\n');
    const divides = here(['test', '--fuzz-runs=20', '--fuzz-seed=2', 'divides.kon']);
    assert.match(divides.stdout, /FUZZ_STOP target=divides seed=2 run=0\s+arg0=-?\d+\s+arg1=-?\d+/, divides.stdout + divides.stderr);
    // What it cannot do is said, and is no silence.
    for (const [source, words] of [
        ['@fuzz\nfunc a(t: String): bool { return true }\n', /K2-FUZZ: `a` takes a `String`/],
        ['@fuzz\nfunc a(t: i64) {}\n', /K2-FUZZ: `a` gives no `bool`/],
    ]) {
        fs.writeFileSync(path.join(work, 'refused.kon'), source);
        const r = here(['test', 'refused.kon']);
        assert.equal(r.status, 2, r.stdout + r.stderr);
        assert.match(r.stderr, words);
    }
    for (const args of [['--fuzz-runs=x', 'high.kon'], ['--fuzz-runs=3'], ['high.kon', 'high.kon', '--fuzz-runs=3']]) {
        const r = here(['test', ...args]);
        assert.equal(r.status, 2, args.join(' '));
        assert.match(r.stderr, /usage: kon test/, args.join(' '));
    }

    // 3. Not ASCII: 2, 3 and 4 bytes a character.
    const text = `// Đếm số chẵn — “âm” 🎵 éfuzzế
func main(): i32 {
    print("một chương trình của riêng nó 🎵")
    return 1
}
// ựfunc é
fuzz func evenOrOdd(n: i64): bool {
    let word = "chào é"
    return word.byteLength == 8 && (n % 2 == 0 || n % 2 != 0)
}
@fuzz
// 🎵
func alwaysShort(data: ViewSlice<u8>): bool { return data.length < 4 }
// é`;
    for (const command of ['test', 'fuzz']) {
        const file = path.join(work, `đếm é ${command}.kon`);
        fs.writeFileSync(file, text);
        const r = runKon([command, '--fuzz-runs=100', '--fuzz-seed=3', file]);
        assert.match(r.stdout, /FUZZ_PASS target=evenOrOdd runs=100 seed=3/, r.stdout + r.stderr);
        assert.match(r.stdout, /FUZZ_FAIL target=alwaysShort seed=3/, r.stdout + r.stderr);
        assert.match(r.stdout, /FUZZ_MINIMIZED_LEN=4 /, r.stdout);
        assert.equal(r.status, 1, r.stdout + r.stderr);
        assert.deepEqual(fs.readdirSync(work).filter(f => f.includes('fuzz_harness')), []);
    }

    console.log('H5 property fuzz: PASS (RLE round-trip 200 runs, scalar tuple 200 runs, deterministic minimization to 4-byte 42554721, sources and paths that are not ASCII)');
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}
