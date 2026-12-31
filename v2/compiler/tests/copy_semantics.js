'use strict';
// Conformance for Copy on instantiated generic nominals (docs/v3/language/TRACK_B_COPY_SEMANTICS.md).
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const [compiler, clang] = process.argv.slice(2).map(p => path.resolve(p));
assert(compiler && clang, 'usage: copy_semantics.js COMPILER CLANG');
const dir = 'v2/compiler/tests/fixtures/copy-semantics/';
function run(program, args, expected) {
    const r = spawnSync(program, args, { cwd: root, env: { ...process.env, KON_CC: clang }, encoding: 'utf8', timeout: 120000 });
    assert.ifError(r.error);
    assert.equal(r.status, expected, args.join(' ') + '\n' + r.stdout + r.stderr);
    return r.stdout + r.stderr;
}
// Executable positives: copies are independent values, `take` on a Copy place is a read.
for (const release of [false, true]) {
    const exe = path.join(root, `target/copysem-${release ? 'O2' : 'O0'}.exe`);
    run(compiler, ['build', dir + 'run-instance-copy.kon', '-o', exe, ...(release ? ['--release'] : [])], 0);
    run(exe, [], 0);
}
// W<T> is Copy in the generic body itself when the bounds make every field Copy (spec 26.23).
{
    const exe = path.join(root, 'target/copysem-bounded.exe');
    run(compiler, ['build', dir + 'accept-bounded-param.kon', '-o', exe], 0);
    run(exe, [], 0);
}
// [fixture, status, code, message, line:col]
const negative = [
    ['reject-instance-list', 4, 'K2-OWN-002', '`a` is given away here', '4:13'],          // W<List<i32>> is affine
    ['reject-instance-string', 4, 'K2-OWN-002', '`a` is given away here', '7:13'],        // W<i32> copies above, W<String> does not: no leak
    ['reject-nested-affine', 4, 'K2-OWN-002', '`a` is given away here', '4:13'],          // nested instantiation inherits affinity
    ['reject-extra-owner-field', 4, 'K2-OWN-002', '`a` is given away here', '7:13'],      // an owning field keeps H<i32> affine
    ['reject-nongeneric-undeclared', 4, 'K2-OWN-002', '`a` is given away here', '4:13'],  // non-generic Copy stays opt-in
    ['reject-param-scope', 4, 'K2-OWN-002', '`x` is given away here', '3:13'],            // W<T> with unbounded T inside a generic body
    ['reject-bound-list-instance', 3, 'K2-IFACE-001', 'interface', '5:13'],     // W<List<i32>> does not satisfy T: Copy
    ['reject-generic-implements-copy', 3, 'K2-TYPE-002', 'type', '1:31'],        // implements Copy on a generic declaration stays rejected (spec §6.2)
];
for (const [name, status, code, what, at] of negative) {
    const text = run(compiler, ['check', dir + name + '.kon'], status);
    assert(text.includes(`${code}: ${what}`), text);
    assert(text.split(/\r?\n/)[0].endsWith(`${name}.kon:${at}`), text);
}
console.log('Copy semantics: instantiated generics copy independently at O0/O2; eight affine, scope, bound and declaration cases reject at their exact positions');
