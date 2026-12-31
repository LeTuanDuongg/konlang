'use strict';

// Context parameters (docs/v3/language/REFERENCES.md stage 1, spec 26.11): `with w: edit World` after a function's
// result. A call fills it from the caller's context of that type, or from an argument where none is in scope.
//  1. fixtures/contexts/main.kon runs at O0 and in release and exits 0.
//  2. A missing context, a view where an edit is asked, a context that is not a loan, two of one type and a context
//     function used as a value are K2-CONTEXT-001; a loan held across an implicit context stays K2-BORROW-001.
// usage: node v2/compiler/tests/contexts.js KON CLANG
// spec: 26.11/a-call-that-leaves-a-context-parameter, 11/k2-context-001-a-context-parameter-that
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/contexts.js KON CLANG');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg) };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/contexts-'));
const fixtures = 'v2/compiler/tests/fixtures/contexts';

function run(bin, args) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
}

for (const mode of [[], ['--release']]) {
    const exe = path.join(work, 'main' + (mode.length ? '-release' : '') + (process.platform === 'win32' ? '.exe' : ''));
    const built = run(kon, ['build', `${fixtures}/main.kon`, '-o', exe, ...mode]);
    assert.equal(built.status, 0, built.output);
    assert.equal(run(exe, []).status, 0, `main ${mode.join(' ') || 'O0'}`);
}
console.log('context parameters passed on, by name and by position: O0 and release: PASS');

const rejected = {
    missing: ['K2-CONTEXT-001', ':4:5'], viewonly: ['K2-CONTEXT-001', ':4:5'], owned: ['K2-CONTEXT-001', ':2:18'],
    two: ['K2-CONTEXT-001', ':3:49'], value: ['K2-CONTEXT-001', ':4:13'], borrow: ['K2-BORROW-001', ':5:5'],
};
for (const [name, [code, at]] of Object.entries(rejected)) {
    const checked = run(kon, ['check', `${fixtures}/reject-${name}.kon`]);
    assert.notEqual(checked.status, 0, checked.output);
    assert.ok(checked.output.includes(code) && checked.output.includes(`reject-${name}.kon${at}`), `${name}: ${checked.output}`);
}
console.log(`context rejections: ${Object.keys(rejected).length} pinned: PASS`);
fs.rmSync(work, { recursive: true, force: true });
