'use strict';
// Element-by-element functions of std/simd (decision 2026-12-20.
//  1. simd_each_test.kon checks each function against a plain scalar loop, bit for bit, and prints a checksum of every
//     result: the checksum is the same at O0, --fast-dev, --release, --kon-opt, --max-perf and with KON_SIMD_SCALAR=1.
//  2. Lists of different lengths stop the program in listsHaveDifferentLengths, at O0 and in release.
//  3. The output may not be one of the inputs: the checker refuses it.
//  4. ASan is clean at O0 and --release, and the accounting runner reports zero live blocks.
//   node v2/lib/simd_each_test.js [--skip-sanitizers]
// The compiler is target/v2-selfhost/kon-stage3.exe unless KON names another one; KON_CC overrides clang.
// spec: 26.24/element-by-element
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const exe = process.platform === 'win32' ? '.exe' : '';
// Or given in this order: KON EMIT CLANG.
const tools = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv.slice(2, 5).map(p => path.resolve(p)) : [];
const kon = path.resolve(tools[0] || process.env.KON || path.join(root, 'target/v2-selfhost/kon-stage3' + exe));
const emitter = tools[1] || path.join(root, 'target/v2-selfhost/own_emit' + exe);
const clang = tools[2] || process.env.KON_CC || path.join(root, 'target/a6-tools/llvm-mingw-20261020-ucrt-x86_64/bin/clang' + exe);
const env = { ...process.env, KON_CC: clang };
delete env.KON_SIMD_SCALAR;
const sanitizers = !process.argv.includes('--skip-sanitizers');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/simd-each-'));
const program = 'v2/lib/simd_each_test.kon';

// A timeout on a loaded machine is run once more before it counts.
function run(bin, args, overrides = {}) {
    for (let attempt = 0; ; attempt++) {
        const r = spawnSync(bin, args, { cwd: root, env: { ...env, ...overrides }, encoding: 'utf8', timeout: 300000, windowsHide: true, maxBuffer: 64 << 20 });
        if (r.error && r.error.code === 'ETIMEDOUT' && attempt === 0) continue;
        assert.ifError(r.error);
        return { status: r.status, output: (r.stdout || '') + (r.stderr || ''), stdout: r.stdout || '' };
    }
}

const modes = [[[], '0'], [['--fast-dev'], '0'], [['--release'], '0'], [['--kon-opt'], '0'], [['--max-perf'], '0'], [['--release'], '1']];
const sums = new Map();
for (const [flags, scalar] of modes) {
    const name = `${flags[0] || 'O0'}${scalar === '1' ? ' one lane at a time' : ''}`;
    const out = path.join(work, 'each' + exe);
    const built = run(kon, ['build', program, '-o', out, ...flags], { KON_SIMD_SCALAR: scalar });
    assert.equal(built.status, 0, `${name}: ${built.output}`);
    const ran = run(out, []);
    assert.equal(ran.status, 0, `${name}: ${ran.output}`);
    const m = /^each (\d+) checks, 0 failed, sum (\d+)/m.exec(ran.stdout);
    assert.ok(m, `${name}: ${ran.output}`);
    sums.set(name, `${m[1]}/${m[2]}`);
}
assert.equal(new Set(sums.values()).size, 1, JSON.stringify([...sums]));
console.log(`simd each: ${sums.size} builds agree with the scalar loops and with each other (${[...sums.values()][0]}): PASS`);

const lib = path.relative(work, path.join(root, 'v2/lib/simd.kon')).split(path.sep).join('/');
const write = (name, body) => { const file = path.join(work, name); fs.writeFileSync(file, `import "${lib}" as simd\n${body}`); return file; };

const short = write('short.kon', `func main(): i32 {
    let a: List<f32> = list[1.0, 2.0, 3.0]
    let b: List<f32> = list[1.0, 2.0]
    var out = List<f32>.filled(3, 0.0)
    print("before")
    simd.add(a, b, edit out)
    print("after")
    return 0
}
`);
for (const flags of [[], ['--release']]) {
    const out = path.join(work, 'short' + exe);
    const built = run(kon, ['build', short, '-o', out, ...flags]);
    assert.equal(built.status, 0, built.output);
    const ran = run(out, []);
    assert.notEqual(ran.status, 0, `different lengths ${flags} did not stop the program`);
    assert.doesNotMatch(ran.stdout, /after/);
    if (!flags.length) assert.match(ran.output, /listsHaveDifferentLengths at .*simd\.kon:\d+[^]*short\.kon:7/, ran.output);
}
console.log('simd each: lists of different lengths stop the program at O0 and O2: PASS');

const alias = write('alias.kon', `func main(): i32 {
    var a: List<f32> = list[1.0, 2.0, 3.0]
    let b: List<f32> = list[1.0, 2.0, 3.0]
    simd.add(a, b, edit a)
    return 0
}
`);
const checked = run(kon, ['check', alias]);
assert.notEqual(checked.status, 0, 'an output that is also an input was accepted');
assert.match(checked.output, /K2-BORROW-\d+: .*alias\.kon:\d+:/, checked.output);
console.log('simd each: an output that is also an input is refused: PASS');

if (sanitizers) {
    const acct = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, program]);
    assert.match(acct.output, /simd_each_test\s+exit 0 .*live_blocks=0 live_bytes=0/, acct.output);
    for (const mode of [[], ['--release']]) {
        const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, ...mode, program]);
        assert.match(asan.output, /1 passed, 0 failed/, asan.output);
    }
    console.log('simd each: zero live blocks, ASan clean at O0 and O2: PASS');
}
fs.rmSync(work, { recursive: true, force: true });
