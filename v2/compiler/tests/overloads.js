'use strict';

// Function overloads (spec 26.10): several free functions of one name, told apart by parameter types.
//  1. fixtures/overloads/main.kon (with mathf.kon) runs at O0 and in release and exits 0; cast.kon exits 12; slices.kon,
//     where `f(xs.slice(0, n))` picks between ViewSlice<f32> and ViewSlice<i32> (and EditSlice), exits 0.
//  2. Same parameter types, an export, `main` or a generic function among them: K2-ALIAS-002. A call no overload
//     takes: K2-OVERLOAD-002; one that two take, or an overloaded name used as a value: K2-OVERLOAD-001.
// usage: node v2/compiler/tests/overloads.js KON CLANG
// spec: 26.10/approved-by-the-owner-on-2026-12, 26.10/some-declarations-have-one-meaning-per-name
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/overloads.js KON CLANG');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg) };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/overloads-'));
const fixtures = 'v2/compiler/tests/fixtures/overloads';

function run(bin, args) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
}

for (const [name, code] of [['main', 0], ['cast', 12], ['slices', 0]]) {
    for (const mode of [[], ['--release']]) {
        const exe = path.join(work, name + (mode.length ? '-release' : '') + (process.platform === 'win32' ? '.exe' : ''));
        const built = run(kon, ['build', `${fixtures}/${name}.kon`, '-o', exe, ...mode]);
        assert.equal(built.status, 0, built.output);
        assert.equal(run(exe, []).status, code, `${name} ${mode.join(' ') || 'O0'}`);
    }
}
console.log('overloads by type, count, struct, text and slice element, with defaults, names and nesting: O0 and release: PASS');

const rejected = {
    same: ['K2-ALIAS-002', ':2:1'], export: ['K2-ALIAS-002', ':2:1'], main: ['K2-ALIAS-002', ':2:1'],
    generic: ['K2-ALIAS-002', ':2:1'], generic2: ['K2-ALIAS-002', ':2:1'],
    none: ['K2-OVERLOAD-002', ':3:27'], arity: ['K2-OVERLOAD-002', ':3:27'],
    ambiguous: ['K2-OVERLOAD-001', ':3:27'], value: ['K2-OVERLOAD-001', ':4:13'],
};
for (const [name, [code, at]] of Object.entries(rejected)) {
    const checked = run(kon, ['check', `${fixtures}/reject-${name}.kon`]);
    assert.notEqual(checked.status, 0, checked.output);
    assert.ok(checked.output.includes(code) && checked.output.includes(`reject-${name}.kon${at}`), `${name}: ${checked.output}`);
}
console.log(`overload rejections: ${Object.keys(rejected).length} pinned: PASS`);
fs.rmSync(work, { recursive: true, force: true });
