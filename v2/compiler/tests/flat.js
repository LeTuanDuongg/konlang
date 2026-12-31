'use strict';
// X1.5 `derive(Flat)` (docs/v3/roadmap/EXTRA_ROADMAP.md, from Goose): plain-data structs that are their bytes, and
// std/flat.kon, which saves, loads and appends them in one copy.
//  1. parity.kon: flat.bytes equals the field-by-field encoding (SaveBytes for scalars, a hand encoder for nested
//     structs and arrays) for 2000 pseudo-random values (seed 9100), and load gives them back; across.kon: Flat
//     structs from another module, arrays of them, and a @packed one. O0, --release, --kon-opt and --fast-dev.
//  2. gpu-upload.kon: vk_compute.write_flat uploads in one copy and reads back the same bytes (skipped with no device).
//  3. Every kind of non-flat field is refused with K2-FLAT-001 at the field, naming it, and `T: Flat` is checked.
//  4. benchmarks/v3/flat/flat_bench.kon: the same bytes as SaveBytes, and faster to save and to load.
// usage: node v2/compiler/tests/flat.js KON CLANG
// spec: 26.41/anything-else-is-k2-flat-001-at
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const [kon, clang] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: flat.js KON CLANG');
const root = path.resolve(__dirname, '../../..');
const fixtures = 'v2/compiler/tests/fixtures/flat/';
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/flat-'));
const env = { ...process.env, KON_CC: clang };
function run(exe, args) {
    const r = spawnSync(exe, args, { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 600000, maxBuffer: 64 << 20 });
    assert.ifError(r.error);
    return r;
}
function checked(exe, args) {
    const r = run(exe, args);
    assert.equal(r.status, 0, exe + ' ' + args.join(' ') + '\n' + r.stdout + '\n' + r.stderr);
    return r.stdout.replace(/\r\n/g, '\n');
}
const programs = { [fixtures + 'parity.kon']: 'parity ok\n', [fixtures + 'across.kon']: 'across ok\n' };
let builds = 0;
for (const flags of [[], ['--release'], ['--kon-opt'], ['--fast-dev']]) {
    for (const [file, expected] of Object.entries(programs)) {
        const output = path.join(work, path.basename(file, '.kon') + (flags[0] || '-O0').replace(/-/g, '_') + '.exe');
        checked(kon, ['build', file, '-o', output, ...flags]);
        assert.equal(checked(output, []), expected, file + ' ' + flags.join(' '));
        builds++;
    }
}
let gpu = 'skipped';
if (process.platform === 'win32') {
    for (const flags of [[], ['--kon-opt']]) {
        const output = path.join(work, 'gpu' + (flags[0] || '-O0').replace(/-/g, '_') + '.exe');
        checked(kon, ['build', fixtures + 'gpu-upload.kon', '-o', output, ...flags, '--link', 'v2/gpu/vulkan-1.def']);
        const said = checked(output, []);
        assert.ok(said === 'gpu upload ok\n' || said === 'no gpu\n', said);
        gpu = said.trim();
    }
}
// [fixture, code, line:column, words]: the place is the refused field (or the derive for a refusal of the whole type).
const rejected = [
    ['reject-string', 'K2-FLAT-001', '3:5', 'field `name`: its type `String` is not flat: it points to memory outside'],
    ['reject-list', 'K2-FLAT-001', '2:5', 'field `items`: its type `List<u32>`'],
    ['reject-box', 'K2-FLAT-001', '3:5', 'field `pet`: its type `Box<u64>`'],
    ['reject-map', 'K2-FLAT-001', '2:5', 'field `stats`: its type `Map<u32, u32>` is not flat: it owns memory outside'],
    ['reject-array-string', 'K2-FLAT-001', '2:5', 'field `names`: its type `[String; 2]`'],
    ['reject-pointer', 'K2-FLAT-001', '3:5', 'field `raw`: its type `*u8` is not flat: a pointer is an address'],
    ['reject-handle', 'K2-FLAT-001', '3:5', 'field `home`: its type `Handle<u32>` is not flat: an opaque struct is a handle'],
    ['reject-opaque', 'K2-FLAT-001', '4:5', 'field `texture`: its type `Texture` is not flat: an opaque struct is a handle'],
    ['reject-bool', 'K2-FLAT-001', '3:5', 'field `alive`: its type `bool` is not flat'],
    ['reject-enum-field', 'K2-FLAT-001', '7:5', 'field `kind`: its type `Kind` is not flat: an enum'],
    ['reject-nested', 'K2-FLAT-001', '3:5', 'field `base`: its type `Plain` is not flat: struct `Plain` does not derive Flat'],
    ['reject-padding', 'K2-FLAT-001', '3:5', 'field `hp`: 3 padding byte(s) come before it'],
    ['reject-padding-tail', 'K2-FLAT-001', '3:5', 'field `level`: 3 padding byte(s) follow it'],
    ['reject-generic', 'K2-FLAT-001', '1:23', 'a flat struct has no type parameters'],
    ['reject-enum-derive', 'K2-FLAT-001', '1:18', 'only a struct can be flat'],
    ['reject-opaque-derive', 'K2-FLAT-001', '1:29', 'an opaque struct is a handle'],
    // A struct that is not Flat does not meet `T: Flat` (std/flat.kon's bound).
    ['reject-bound', 'K2-IFACE-001', null, null],
];
for (const [name, code, at, words] of rejected) {
    const r = run(kon, ['check', fixtures + name + '.kon']);
    const text = r.stdout + r.stderr;
    assert.notEqual(r.status, 0, name);
    assert.ok(text.includes(code), name + ':\n' + text);
    if (at) assert.ok(text.includes(name + '.kon:' + at), name + ':\n' + text);
    if (words) assert.ok(text.includes(words), name + ':\n' + text);
}
const bench = path.join(work, 'flat_bench.exe');
checked(kon, ['build', 'benchmarks/v3/flat/flat_bench.kon', '--release', '-o', bench]);
const timed = checked(bench, []);
assert.match(timed, /same true/);
const [, flatSave, fieldSave] = timed.match(/save: flat (\d+) ms, fields (\d+) ms/).map(Number);
const [, flatLoad, fieldLoad] = timed.match(/load: flat (\d+) ms, fields (\d+) ms/).map(Number);
assert.ok(flatSave < fieldSave && flatLoad < fieldLoad, timed);
fs.rmSync(work, { recursive: true, force: true });
console.log(`flat: ${builds} builds matched (O0, release, kon-opt, fast-dev), gpu ${gpu}, ${rejected.length} rejections pinned; ` +
    `65536 records x40: save ${flatSave} ms flat vs ${fieldSave} ms by field, load ${flatLoad} vs ${fieldLoad} ms`);
