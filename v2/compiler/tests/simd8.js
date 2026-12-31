'use strict';

// Lane operations (spec 26.24) on 4 and 8 lanes of f32, i32 and u32, through std/simd.
//  1. fixtures/simd/lanes.kon checks every operation against the scalar operator on special values and prints one
//     checksum: the same at O0, in release, with --max-perf, --fast-dev and --kon-opt, and with KON_SIMD_SCALAR=1.
//     pairs.kon does so for the 64-bit lanes (spec 26.69).
//  2. The emitted module uses whole-vector operations without fast-math flags.
//  3. Loads and stores outside the slice, also with an offset that would wrap, and misaligned aligned loads trap.
//  4. Wrong lane counts, widths, masks and a store through a view are rejected at their place.
//  5. With an emitter: zero live blocks and a clean ASan run at O0 and O2.
// usage: node v2/compiler/tests/simd8.js KON CLANG [OWN_EMIT]
// spec: 26.24/std-simd-kon-is-the-interface-one, 26.24/meaning, 26.24/masks, 26.69/what-each-lane-gives
// spec: 26.69/v-is-u32-4-or-u32-8, 26.69/reading-and-writing
// spec: 26.69/the-methods-underneath-are-simdaddpairs-simdsubpairs-simdmulpairs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, emitterArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/simd8.js KON CLANG [OWN_EMIT]');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
const env = { ...process.env, KON_CC: clang };
delete env.KON_SIMD_SCALAR;
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/simd8-'));
const fixtures = 'v2/compiler/tests/fixtures/simd';
const bits = 'v2/compiler/tests/simd_bits.c';
const exe = path.join(work, process.platform === 'win32' ? 'lanes.exe' : 'lanes');

function run(bin, args, overrides = {}) {
    const r = spawnSync(bin, args, { cwd: root, env: { ...env, ...overrides }, encoding: 'utf8', timeout: 240000, windowsHide: true, maxBuffer: 64 << 20 });
    assert.ifError(r.error);
    return { status: r.status, output: (r.stdout || '') + (r.stderr || ''), stdout: r.stdout || '' };
}
const modes = [[[], '0'], [['--release'], '0'], [['--max-perf'], '0'], [[], '1'], [['--release'], '1']];
if (process.platform === 'win32') modes.push([['--fast-dev'], '0'], [['--kon-opt'], '0']);
// Konpiler reads one lane at a time only for the 64-bit lanes.
const single = process.platform === 'win32' ? [[['--fast-dev'], '1'], [['--kon-opt'], '1']] : [];
for (const file of ['lanes', 'pairs']) {
const sums = new Map();
for (const [flags, scalar] of file === 'pairs' ? [...modes, ...single] : modes) {
    const name = `${flags[0] || 'O0'}${scalar === '1' ? ' one lane at a time' : ''}`;
    const built = run(kon, ['build', `${fixtures}/${file}.kon`, '-o', exe, ...flags, '--link', bits], { KON_SIMD_SCALAR: scalar });
    assert.equal(built.status, 0, built.output);
    const ran = run(exe, []);
    assert.equal(ran.status, 0, `${file} ${name} failed check ${ran.status}`);
    sums.set(name, /^(?:lanes|pairs) (\d+)/.exec(ran.stdout)[1]);
}
assert.equal(new Set(sums.values()).size, 1, JSON.stringify([...sums]));
console.log(`${file}: ${sums.size} builds agree on every result bit (${[...sums.values()][0]}): PASS`);
}

for (const [name, printed] of [['trap-load', 'inside 9'], ['trap-store', 'inside'], ['trap-aligned', 'aligned true'],
    ['trap-pairs', 'inside 5'], ['trap-bytes', 'inside'], ['trap-array', 'inside 6']]) {
    for (const flags of process.platform === 'win32' ? [[], ['--release'], ['--kon-opt']] : [[], ['--release']]) {
        const built = run(kon, ['build', `${fixtures}/${name}.kon`, '-o', exe, ...flags, '--link', bits]);
        assert.equal(built.status, 0, built.output);
        const ran = run(exe, []);
        assert.notEqual(ran.status, 0, `${name} ${flags} did not trap`);
        // A release trap stops the program at once, with printed text still in its buffer.
        if (!flags.length) {
            assert.ok(ran.stdout.includes(printed), ran.output);
            assert.match(ran.output, new RegExp(`trap: index out of bounds at .*(?:simd\\.kon[^]*)?${name}\\.kon:\\d+`));
        }
        assert.doesNotMatch(ran.stdout, /outside|unaligned/);
    }
}
console.log('lanes: loads and stores outside the slice and misaligned addresses trap at O0 and O2: PASS');

const rejected = { 'wrong-lane-count': ['K2-TYPE-002', '2:12'], 'wrong-lane-width': ['K2-TYPE-002', '2:12'], 'mismatched-lanes': ['K2-TYPE-002', '2:26'],
    'int-divide': ['K2-TYPE-002', '2:12'], 'float-shift': ['K2-TYPE-002', '2:12'], 'select-lanes': ['K2-TYPE-002', '2:25'],
    'select-mask': ['K2-TYPE-002', '2:12'], 'view-store': ['K2-BORROW-002', '2:5'], 'wide-load': ['K2-TYPE-002', '2:13'],
    'unknown-lanes': ['K2-TYPE-002', '2:12'], 'pairs-signed': ['K2-TYPE-002', '2:12'], 'pairs-load': ['K2-TYPE-002', '2:12'] };
for (const [name, [code, at]] of Object.entries(rejected)) {
    const checked = run(kon, ['check', `${fixtures}/${name}.kon`]);
    assert.notEqual(checked.status, 0, `${name} was accepted`);
    assert.ok(checked.output.split(/\r?\n/).some(l => l.startsWith(`${code}:`) && l.endsWith(`${name}.kon:${at}`)), `${name}: ${checked.output}`);
}
console.log(`lanes rejections: ${Object.keys(rejected).length} pinned: PASS`);

if (emitterArg) {
    const emitter = path.resolve(emitterArg);
    const emitted = scalar => run(emitter, [], { KON_OWN_FILE: path.join(root, fixtures, 'lanes.kon'), KON_SIMD_SCALAR: scalar }).stdout;
    const vector = emitted('0'), single = emitted('1');
    for (const n of [4, 8]) for (const op of ['fadd', 'fmul']) {
        assert.match(vector, new RegExp(` = ${op} <${n} x float> `));
        assert.doesNotMatch(single, new RegExp(` = ${op} <${n} x float> `));
    }
    for (const op of ['fdiv <8 x float>', 'fcmp olt <8 x float>', 'select <8 x i1>', 'sext <8 x i1>', 'ashr <8 x i32>', 'lshr <8 x i32>', 'mul <8 x i32>',
        'icmp slt <8 x i32>', 'icmp ult <8 x i32>', 'call <8 x float> @llvm.fma.v8f32', 'call <8 x float> @llvm.sqrt.v8f32', 'bitcast <8 x i1>']) assert.ok(vector.includes(` = ${op}`), op);
    assert.doesNotMatch(vector, /= f(?:add|sub|mul|div|cmp) (?:fast|reassoc|nnan|ninf|nsz|arcp|contract|afn)/);
    const acct = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, `${fixtures}/lanes.kon`]);
    assert.match(acct.output, /lanes\s+exit 0 .*live_blocks=0 live_bytes=0/, acct.output);
    for (const mode of [[], ['--release']]) {
        const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, ...mode, `${fixtures}/lanes.kon`]);
        assert.match(asan.output, /1 passed, 0 failed/, asan.output);
    }
    console.log('lanes: whole-vector strict operations, zero live blocks, ASan O0 and O2: PASS');
}
// Four doubles at once in Konpiler, in pairs of 128-bit registers and in whole ones (avx2_v2.kon), each against one number at a time;
// a last group that does not fit traps.
if (process.platform === 'win32') {
    for (const cpu of [[], ['--cpu=x86-64-v3']]) for (const name of ['groups64', 'literals64']) {
        const exe = path.join(work, name + cpu.length + '.exe');
        const go = (program, args) => spawnSync(program, args, { cwd: root, env: { ...env, KON_RA_CHECK: '1', KON_OPT_CHECK: '1' }, encoding: 'utf8', timeout: 300000, windowsHide: true });
        const made = go(kon, ['build', `${fixtures}/${name}.kon`, '-o', exe, '--kon-opt', ...cpu]);
        assert.equal(made.status, 0, `${name} ${cpu}\n${made.stdout}${made.stderr}`);
        const ran = go(exe, []);
        assert.equal(ran.status, 0, `${name} ${cpu}\n${ran.stdout}${ran.stderr}`);
        if (name !== 'groups64') continue;
        const past = go(exe, ['past']);
        assert.notEqual(past.status, 0);
        assert.match(past.stderr, /index out of bounds/, `${name} ${cpu}: reading past the end\n${past.stdout}${past.stderr}`);
    }
    console.log('lanes: four doubles in Konpiler, with and without --cpu=x86-64-v3: PASS');
}
fs.rmSync(work, { recursive: true, force: true });
