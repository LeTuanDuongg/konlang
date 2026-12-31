'use strict';
// Pins the fixes for the 2026-12-16 attack rehearsal (docs/v3/security/attack-2026-12-16): every program that used
// freed memory there is rejected by the checker, the taint programs are caught by --strict-taint, and the programs
// next to the fixes that must stay legal still build and run.
// usage: node v2/compiler/tests/attack_rehearsal.js KON CLANG
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: attack_rehearsal.js KON CLANG');
const env = { ...process.env, KON_CC: clang };
const work = fs.mkdtempSync(path.join(root, 'target/attack-rehearsal-'));
function run(exe, args, cwd = root) {
    const result = spawnSync(exe, args, { cwd, env, encoding: 'utf8', timeout: 120000, windowsHide: true });
    assert.ifError(result.error);
    return { status: result.status, text: result.stdout + result.stderr };
}
const attack = path.join(root, 'docs/v3/security/attack-2026-12-16');
const pinned = path.join(root, 'v2/ownership/tests/attack');
const rejected = [
    ...fs.readdirSync(attack).filter(n => /^own-.*\.kon$/.test(n)).map(n => path.join(attack, n)),
    ...fs.readdirSync(pinned).filter(n => n.startsWith('reject-')).map(n => path.join(pinned, n)),
];
let count = 0;
for (const file of rejected) {
    const result = run(kon, ['check', file]);
    assert.equal(result.status, 4, `${file} must be rejected: ${result.text}`);
    assert.match(result.text, /K2-(BORROW|OWN)-00\d:/, `${file}: ${result.text}`);
    assert.doesNotMatch(result.text, /K2-FRONTEND|K2-TYPE/, `${file}: ${result.text}`);
    count++;
}
// --strict-taint: environment, file contents and std/args reaching process and file sinks.
for (const name of ['taint-1-environment.kon', 'taint-2-file.kon', 'taint-3-args-process.kon']) {
    const result = run(kon, ['build', path.join(attack, name), '-o', path.join(work, 'taint.exe'), '--strict-taint']);
    assert.notEqual(result.status, 0, `${name}: ${result.text}`);
    assert.match(result.text, /K2-TAINT-001:/, `${name}: ${result.text}`);
    count++;
}
// G: a type that holds itself by value has no size; `kon check` refuses it, as the build does. Through Box or List
// it is fine.
{
    let result = run(kon, ['check', path.join(attack, 'check-1-infinite-type.kon')]);
    assert.equal(result.status, 4, result.text);
    assert.match(result.text, /K2-TYPE-002: type: a field holds its own type by value/, result.text);
    result = run(kon, ['check', path.join(pinned, 'check-recursive-boxed.kon')]);
    assert.equal(result.status, 0, result.text);
    count += 2;
}
// Still legal: edit bindings that only write scalars, Copy borrows returned with `from`, generic identity and
// Option over closures, and boxed `dyn` values without borrows.
const expected = {
    'accept-edit-bindings.kon': '5\n',
    'accept-copy-from.kon': '42\n83\nhello there\nhello there\n',
    'accept-generic-closure-dyn.kon':
        'a long string that certainly needs heap storage here\n'.repeat(2) + '8\nowned\n',
};
for (const [name, output] of Object.entries(expected)) {
    const exe = path.join(work, name.replace('.kon', '.exe'));
    let result = run(kon, ['build', path.join(pinned, name), '-o', exe]);
    assert.equal(result.status, 0, `${name}: ${result.text}`);
    result = run(exe, [], work);
    assert.equal(result.status, 0, `${name}: ${result.text}`);
    assert.equal(result.text.replace(/\r\n/g, '\n'), output, name);
    count++;
}
fs.rmSync(work, { recursive: true, force: true });
console.log(`attack rehearsal: ${rejected.length} rejected, 3 taint, ${Object.keys(expected).length} accepted, infinite type refused (${count} checks)`);
