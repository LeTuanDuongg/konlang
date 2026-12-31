'use strict';
// Track B Advanced — A2 Generic method resolution, Func pass-through, and Option/Result inference.
// Every positive runs natively at O0 and O2 (exits 0); every negative pins exact code and line:col.
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const [compiler, clang] = process.argv.slice(2).map(p => path.resolve(p));
assert(compiler && clang, 'usage: generic_methods_a2.js COMPILER CLANG');
const dir = 'v2/compiler/tests/fixtures/generic-methods-a2/';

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
    'pos-01-xmod-methods-copy-affine',
    'pos-02-xmod-generic-method-explicit-inferred',
    'pos-03-xmod-generic-caller',
    'pos-04-func-passthrough-and-factory',
    'pos-05-option-result-generic-bind-infer',
];

for (const name of positives) {
    for (const release of [false, true]) {
        const exe = path.join(root, `target/a2-${name}-${release ? 'O2' : 'O0'}${process.platform === 'win32' ? '.exe' : ''}`);
        run(compiler, ['build', dir + name + '.kon', '-o', exe, ...(release ? ['--release'] : [])], 0);
        run(exe, [], 0);
    }
}

const negatives = [
    ['neg-01-xmod-private-concrete', 'K2-TYPE-002', '5:12'],
    ['neg-02-xmod-private-in-generic', 'K2-TYPE-002', '4:12'],
    ['neg-03-xmod-user-iface-private', 'K2-TYPE-002', '5:12'],
    ['neg-04-wrong-receiver-edit-on-let', 'K2-BORROW-002', '5:5'],
    ['neg-05-wrong-receiver-take-missing', 'K2-OWN-002', '5:13'],
    ['neg-06-func-swapped-type-params', 'K2-TYPE-002', '6:36'],
    ['neg-07-func-capability-mismatch', 'K2-TYPE-002', '6:37'],
    ['neg-08-lookalike-without-conformance', 'K2-IFACE-001', '15:13'],
    ['neg-09-unrelated-instantiation', 'K2-TYPE-002', '9:21'],
];

for (const [name, code, at] of negatives) {
    const expectedExit = (code === 'K2-BORROW-002' || code === 'K2-OWN-002') ? 4 : 3;
    const text = run(compiler, ['check', dir + name + '.kon'], expectedExit);
    const firstLine = text.split(/\r?\n/)[0];
    assert(firstLine.startsWith(`${code}:`), `${name}: expected ${code}, got: ${firstLine}`);
    assert(firstLine.endsWith(`${name}.kon:${at}`), `${name}: expected ${at}, got: ${firstLine}`);
}

console.log(`Generic methods A2: ${positives.length} positives ran at O0/O2 and ${negatives.length} negatives rejected at pinned locations`);
