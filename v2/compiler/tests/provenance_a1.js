'use strict';
// Track B Advanced — A1 Ownership provenance (return-origin inference).
// Every positive runs natively at O0 and O2 (exits 0); every adversarial
// negative pins its exact diagnostic code and source line:col.
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const [compiler, clang] = process.argv.slice(2).map(p => path.resolve(p));
assert(compiler && clang, 'usage: provenance_a1.js COMPILER CLANG');
const dir = 'v2/compiler/tests/fixtures/provenance-a1/';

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
    'pos-01-generic-wrapper-copy',
    'pos-02-generic-wrapper-affine',
    'pos-03-two-level-nested-copy',
    'pos-04-two-level-nested-affine',
    'pos-05-take-map-listiter-copy',
    'pos-06-take-map-filter-affine',
    'pos-07-user-interface-owned',
    'pos-08-declared-from-borrow-valid',
    'pos-09-field-sensitive-remap',
    'pos-10-concrete-borrowed-relay-from',
    'pos-11-pure-when-guard-generic-method',
    'pos-12-func-field-coexists-with-nominal',
];

for (const name of positives) {
    for (const release of [false, true]) {
        const exe = path.join(root, `target/a1-${name}-${release ? 'O2' : 'O0'}${process.platform === 'win32' ? '.exe' : ''}`);
        run(compiler, ['build', dir + name + '.kon', '-o', exe, ...(release ? ['--release'] : [])], 0);
        run(exe, [], 0);
    }
}

const negatives = [
    ['neg-01-view-field-missing-from', 'K2-BORROW-003', '4:9'],
    ['neg-02-wrapper-missing-from', 'K2-BORROW-003', '10:9'],
    ['neg-03-two-level-missing-from', 'K2-BORROW-003', '16:9'],
    ['neg-04-escape-through-option', 'K2-BORROW-003', '3:5'],
    ['neg-05-escape-through-struct-field', 'K2-BORROW-003', '6:5'],
    ['neg-06-escape-through-option-struct', 'K2-BORROW-003', '6:5'],
    ['neg-07-escape-through-relay-no-from', 'K2-BORROW-003', '5:5'],
    ['neg-08-escape-through-relay-from-local', 'K2-BORROW-003', '10:5'],
    ['neg-09-escape-through-generic-relay', 'K2-BORROW-003', '10:5'],
    ['neg-10-escape-through-closure-capture', 'K2-BORROW-003', '4:5'],
    ['neg-11-escape-through-func-view-generic', 'K2-BORROW-003', '5:9'],
    ['neg-12-dangling-func-view-concrete', 'K2-BORROW-003', '6:9'],
    ['neg-13-use-after-move-iterator', 'K2-OWN-001', '13:11'],
    ['neg-14-use-after-move-nested-iterator', 'K2-OWN-001', '12:11'],
    ['neg-15-overlapping-edit-loans', 'K2-BORROW-001', '12:13'],
    ['neg-16-mutate-while-peek-live', 'K2-BORROW-001', '16:5'],
    ['neg-17-mutate-same-field-remapped', 'K2-BORROW-001', '19:5'],
    ['neg-18-iface-view-missing-from', 'K2-BORROW-003', '7:9'],
    ['neg-19-iface-conformance-from-mismatch', 'K2-IFACE-001', '4:29'],
    ['neg-20-iface-relay-borrowed-local', 'K2-BORROW-003', '20:5'],
    ['neg-21-wrong-origin-param', 'K2-BORROW-003', '8:5'],
    ['neg-22-impure-when-guard-generic-method', 'K2-GUARD-001', '13:29'],
    ['neg-23-escape-through-two-level-option', 'K2-BORROW-003', '16:9'],
    ['neg-24-escape-through-struct-in-wrapper', 'K2-BORROW-003', '7:9'],
    ['neg-25-closure-capture-self-edit-escape', 'K2-BORROW-003', '6:9'],
    ['neg-26-overlapping-edit-and-view-iterator', 'K2-BORROW-001', '13:13'],
    ['neg-27-drop-owner-while-wrapper-peek-live', 'K2-BORROW-003', '15:5'],
    ['neg-28-move-inner-out-of-edit-self', 'K2-BORROW-003', '6:9'],
    ['neg-29-double-take-generic-iterator', 'K2-OWN-001', '7:17'],
    ['neg-30-return-edit-missing-from', 'K2-BORROW-003', '10:9'],
];

for (const [name, code, at] of negatives) {
    const expectedExit = code === 'K2-IFACE-001' ? 3 : 4;
    const text = run(compiler, ['check', dir + name + '.kon'], expectedExit);
    // All mistakes are told, in the order of their lines, so the pinned one need not be the first.
    const told = text.split(/\r?\n/).filter(line => line.startsWith(`${code}:`));
    assert(told.some(line => line.endsWith(`${name}.kon:${at}`)), `${name}: expected ${code} at ${at}, got: ${text}`);
}

console.log(`Provenance A1: ${positives.length} positives ran at O0/O2 and ${negatives.length} adversarial negatives rejected at pinned locations`);
