'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.argv.length, 5, 'usage: portable_simd.js COMPILER CLANG OWN_EMIT');
const [kon, clang, emitter] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/simd-tests-'));
const exe = path.join(work, process.platform === 'win32' ? 'test.exe' : 'test');
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_LIBRARY;
delete env.KON_OWN_FOLD_CONST;

function run(program, args, overrides = {}, status = 0) {
    const result = spawnSync(program, args, { cwd: root, env: { ...env, ...overrides }, encoding: 'utf8',
        timeout: 120_000, maxBuffer: 1 << 28, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stdout + result.stderr);
    return result.stdout;
}

const source = 'v2/lib/simd_test.kon';
const vector = run(emitter, [], { KON_OWN_FILE: path.join(root, source), KON_SIMD_SCALAR: '0' });
const scalar = run(emitter, [], { KON_OWN_FILE: path.join(root, source), KON_SIMD_SCALAR: '1' });
for (const opcode of ['fadd', 'fsub', 'fmul']) {
    assert.match(vector, new RegExp(` = ${opcode} <4 x float> `));
    assert.match(scalar, new RegExp(` = ${opcode} <1 x float> `));
}
for (const opcode of ['add', 'sub', 'mul']) {
    assert.match(vector, new RegExp(` = ${opcode} <4 x i32> `));
    assert.match(scalar, new RegExp(` = ${opcode} <1 x i32> `));
}
// The values keep their vector type (spec 26.24); the control computes one lane at a time.
assert.doesNotMatch(scalar, / = f?(?:add|sub|mul) <4 x (?:float|i32)> /);
assert.doesNotMatch(vector, /(?:fast|reassoc|nnan|ninf|nsz|arcp|contract|afn) <4 x float>|(?:nsw|nuw) <4 x i32>/);

for (const mode of ['O0', 'O2']) {
    const flags = mode === 'O2' ? ['--release'] : [];
    for (const control of ['0', '1']) {
        run(kon, ['build', source, '-o', exe, ...flags, '--link', 'v2/compiler/tests/simd_bits.c'], { KON_SIMD_SCALAR: control });
        assert.equal(run(exe, []).trim(), 'SIMD_OK');
        fs.unlinkSync(exe);
    }
    for (const [name, location] of [
        ['wrong-lane-count', '2:12'], ['wrong-lane-width', '2:12'], ['mismatched-lanes', '2:26'],
    ]) {
        const out = run(kon, ['build', `v2/compiler/tests/fixtures/simd/${name}.kon`, '-o', exe, ...flags], {}, 3);
        assert.ok(out.split(/\r?\n/).some(line => line.startsWith('K2-TYPE-002:') && line.endsWith(`${name}.kon:${location}`)), out);
        assert.ok(!fs.existsSync(exe));
    }
    console.log(`${mode}: strict f32 edges, wrapping i32/u32 and 3 pinned diagnostics passed in vector/scalar parity`);
}
fs.rmSync(exe + '.pdb', { force: true });
fs.rmdirSync(work);
