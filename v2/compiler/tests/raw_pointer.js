'use strict';

// `*p` reads and `*p = value` writes one scalar or raw pointer through a raw pointer, only inside unsafe.
//  1. fixtures/raw-pointer/read-write.kon runs at O0 and in release and exits 0.
//     lend.kon lends what stands at an address and prints what it says in four builds.
//  2. A read or a write outside unsafe is K2-UNSAFE-001 at the `*`; a struct pointee is K2-TYPE-002.
// usage: node v2/compiler/tests/raw_pointer.js KON CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/raw_pointer.js KON CLANG');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg) };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/raw-pointer-'));
const fixtures = path.join(__dirname, 'fixtures/raw-pointer');

function run(bin, args) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
}

for (const mode of [[], ['--release']]) {
    const exe = path.join(work, 'read-write' + (mode.length ? '-release' : '') + (process.platform === 'win32' ? '.exe' : ''));
    const built = run(kon, ['build', path.join(fixtures, 'read-write.kon'), '-o', exe, ...mode]);
    assert.equal(built.status, 0, built.output);
    const ran = run(exe, []);
    assert.equal(ran.status, 0, `read-write ${mode.join(' ') || 'O0'} exited ${ran.status}`);
}
console.log('raw pointer read and write: O0 and release: PASS');

// spec: 4.4/lending-what-stands-at-an-address
const lend = path.join(fixtures, 'lend.kon');
const wanted = fs.readFileSync(lend, 'utf8').match(/^\/\/ output: (.*?)\r?$/m)[1].split('|');
for (const mode of [[], ['--release'], ['--kon-opt'], ['--fast-dev']]) {
    const exe = path.join(work, `lend${mode.join('')}${process.platform === 'win32' ? '.exe' : ''}`);
    const built = run(kon, ['build', lend, '-o', exe, ...mode]);
    assert.equal(built.status, 0, built.output);
    const ran = run(exe, []);
    assert.deepEqual(ran.output.trim().split(/\r?\n/), wanted, `lend ${mode.join(' ')}`);
    assert.equal(ran.status, 0);
}
console.log('raw pointer lent: four builds: PASS');

const rejects = [
    ['reject-read-safe', 'K2-UNSAFE-001', '8:16'],
    ['reject-write-safe', 'K2-UNSAFE-001', '8:5'],
    ['reject-struct', 'K2-TYPE-002', '8:20'],
    ['reject-lend-safe', 'K2-UNSAFE-001', '7:14'],
    ['reject-lend-number', 'K2-TYPE-002', '7:24'],
    ['reject-take', 'K2-SYN-003', '5:26'],
];
for (const [name, code, at] of rejects) {
    const file = path.join(fixtures, name + '.kon');
    const result = run(kon, ['check', file]);
    assert.equal(result.status, 3, `${name}: ${result.output}`);
    assert.ok(result.output.includes(`${code}:`) && result.output.includes(`${name}.kon:${at}`), `${name}: want ${code} at ${at}: ${result.output}`);
}
console.log(`raw pointer rejects: ${rejects.length} pinned: PASS`);
fs.rmSync(work, { recursive: true, force: true });
