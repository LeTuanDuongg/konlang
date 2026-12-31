'use strict';

// Modules that import each other in a ring (spec §26.9). Each positive runs at O0 and in release and prints what
// the ring computes; each negative keeps the diagnostic it would have in one module.
// usage: node v2/compiler/tests/import_rings.js KON CLANG
// spec: 26.9/approved-by-the-owner-on-2026-12, 26.9/a-ring-does-not-make-anything-else
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/import_rings.js KON CLANG');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg) };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/import-rings-'));
const fixtures = 'v2/compiler/tests/fixtures/import-rings';

function run(bin, args) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
}

const positives = { two: '1\n8\n', three: '6\n42\n4\n', iface: '39\n27\n', self: '' };
for (const [name, expected] of Object.entries(positives)) {
    for (const mode of [[], ['--release']]) {
        const exe = path.join(work, name + (mode.length ? '-release' : '') + (process.platform === 'win32' ? '.exe' : ''));
        const built = run(kon, ['build', `${fixtures}/${name}/main.kon`, '-o', exe, ...mode]);
        assert.equal(built.status, 0, built.output);
        const ran = run(exe, []);
        assert.equal(ran.status, 0, `${name} ${mode.join(' ') || 'O0'} exited ${ran.status}`);
        assert.equal(ran.output.replace(/\r/g, ''), expected, `${name} ${mode.join(' ') || 'O0'}`);
    }
}
console.log('import rings of one, two and three modules: O0 and release: PASS');

const negatives = { 'reject-const': ['K2-CONST-001', 'x.kon:2:1'], 'reject-private': ['K2-TYPE-002', 'n.kon:2:31'], 'reject-alias': ['K2-ALIAS-001', 'v.kon:2:14'] };
for (const [name, [code, at]] of Object.entries(negatives)) {
    const checked = run(kon, ['check', `${fixtures}/${name}/main.kon`]);
    assert.notEqual(checked.status, 0, checked.output);
    assert.ok(checked.output.includes(code) && checked.output.includes(at), `${name}: ${checked.output}`);
}
console.log('const and alias cycles and private access across a ring: 3 rejections pinned: PASS');
fs.rmSync(work, { recursive: true, force: true });
