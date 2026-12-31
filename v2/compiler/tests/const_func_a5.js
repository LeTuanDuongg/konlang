'use strict';
// Track B Advanced — A5 CTFE (`const func`).
// Every positive runs natively at O0 and O2 (exits 0); every negative pins exact code and line:col.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const [compiler, clang] = process.argv.slice(2).map(p => path.resolve(p));
assert(compiler && clang, 'usage: const_func_a5.js COMPILER CLANG');
const dir = 'v2/compiler/tests/fixtures/const-func-a5/';

function run(program, args, expected) {
    const result = spawnSync(program, args, {
        cwd: root,
        env: { ...process.env, KON_CC: clang },
        encoding: 'utf8',
        timeout: 120000
    });
    assert.ifError(result.error);
    assert.equal(result.status, expected, args.join(' ') + '\n' + result.stdout + result.stderr);
    return result.stdout + result.stderr;
}

const positives = [
    'pos-01-widths-bool-casts',
    'pos-02-recursion-and-depth',
    'pos-03-loops-break-continue',
    'pos-04-structs-arrays-refs',
    'pos-05-enums-option-result-match',
    'pos-06-generics-and-const-generics',
    'pos-07-cross-module-and-size',
    'pos-08-step-budget-exact',
    'pos-09-float',
];

for (const name of positives) {
    for (const release of [false, true]) {
        const exe = path.join(root, `target/a5-${name}-${release ? 'O2' : 'O0'}${process.platform === 'win32' ? '.exe' : ''}`);
        run(compiler, ['build', dir + name + '.kon', '-o', exe, ...(release ? ['--release'] : [])], 0);
        run(exe, [], 0);
    }
}

const negatives = [
    ['neg-01-io-print', 'K2-CONST-001', '2:5', 3, null],
    ['neg-02-unsafe-block', 'K2-CONST-001', '2:5', 3, null],
    ['neg-03-ffi-call', 'K2-CONST-001', '4:12', 3, null],
    ['neg-04-non-const-call', 'K2-CONST-001', '6:12', 3, null],
    ['neg-05-heap-alloc-list', 'K2-CONST-001', '2:25', 3, null],
    ['neg-06-closure', 'K2-CONST-001', '2:13', 3, null],
    ['neg-08-runtime-arg', 'K2-CONST-001', '7:31', 3, null],
    ['neg-09-trap-div-zero', 'K2-CONST-001', '5:16', 3, '2:12'],
    ['neg-10-trap-div-overflow', 'K2-CONST-001', '6:16', 3, '2:12'],
    ['neg-11-trap-oob-index', 'K2-CONST-001', '6:16', 3, '3:12'],
    ['neg-12-budget-steps', 'K2-CONST-001', '11:16', 3, '4:11'],
    ['neg-13-budget-depth', 'K2-CONST-001', '7:16', 3, '3:12'],
];

for (const [name, code, at, expectedExit, relatedAt] of negatives) {
    const text = run(compiler, ['check', dir + name + '.kon'], expectedExit);
    const lines = text.trim().split(/\r?\n/).filter(line => !line.startsWith('hint: '));
    const firstLine = lines[0];
    assert(firstLine.startsWith(`${code}:`), `${name}: expected ${code}, got: ${firstLine}`);
    assert(firstLine.endsWith(`${name}.kon:${at}`), `${name}: expected ${at}, got: ${firstLine}`);
    if (relatedAt) {
        assert(lines.length >= 2 && lines[1].startsWith('K2-RELATED:') && lines[1].endsWith(`${name}.kon:${relatedAt}`),
            `${name}: expected K2-RELATED at ${relatedAt}, got: ${lines.join(' | ')}`);
    }
}

// Output preservation on CTFE failure during `kon build`.
const preservedOut = path.join(root, `target/a5-preserved${process.platform === 'win32' ? '.exe' : ''}`);
const sentinel = Buffer.from('A5-PRESERVE-SENTINEL');
fs.writeFileSync(preservedOut, sentinel);
run(compiler, ['build', dir + 'neg-09-trap-div-zero.kon', '-o', preservedOut], 3);
assert(fs.readFileSync(preservedOut).equals(sentinel), 'failed CTFE build modified existing output file');

console.log(`CTFE const func A5: ${positives.length} positives ran at O0/O2 and ${negatives.length} negatives rejected at pinned locations`);
