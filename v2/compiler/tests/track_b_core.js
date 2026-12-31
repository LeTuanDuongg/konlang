'use strict';
// Track B Core: `where T: Copy`, multiple bounds, bound swapping and callable
// `Func` fields. Each rejection pins the code and the exact source position.
const assert = require('node:assert/strict');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const [compiler, clang] = process.argv.slice(2).map(p => path.resolve(p));
assert(compiler && clang, 'usage: track_b_core.js COMPILER CLANG');
const dir = 'v2/compiler/tests/fixtures/track-b-core/';
function run(program, args, expected) {
    const result = spawnSync(program, args, {cwd: root, env: {...process.env, KON_CC: clang}, encoding: 'utf8', timeout: 120000});
    assert.ifError(result.error);
    assert.equal(result.status, expected, args.join(' ') + '\n' + result.stdout + result.stderr);
    return result.stdout + result.stderr;
}
for (const [name, expected] of Object.entries({'run-bounds-copy-iterator': '4', 'run-field-call': '5'})) {
    for (const release of [false, true]) {
        const exe = path.join(root, `target/trackb-${name}-${release ? 'O2' : 'O0'}.exe`);
        run(compiler, ['build', dir + name + '.kon', '-o', exe, ...(release ? ['--release'] : [])], 0);
        assert.equal(run(exe, [], 0).trim(), expected, name);
    }
}
// List.reserve beyond what the allocator can provide, or beyond the size arithmetic, must trap deterministically
// (policy: allocation failure traps; it must never return, hang, or corrupt memory).
for (const name of ['trap-reserve-huge', 'trap-reserve-overflow']) {
    for (const release of [false, true]) {
        const exe = path.join(root, `target/trackb-${name}-${release ? 'O2' : 'O0'}.exe`);
        run(compiler, ['build', dir + name + '.kon', '-o', exe, ...(release ? ['--release'] : [])], 0);
        const r = spawnSync(exe, [], { cwd: root, encoding: 'utf8', timeout: 20000 });
        assert.ifError(r.error);
        assert.notEqual(r.status, 0, name + ' must trap');
        assert.equal(r.stdout, '', name + ' must not produce output');
    }
}
const negative = [
    ['reject-copy-affine', 'K2-IFACE-001', 'interface', '5:13'],                  // `T: Copy` with an affine argument
    ['reject-bounds-copy-affine-iterator', 'K2-IFACE-001', 'interface', '6:13'],  // Iterator<T> + T: Copy, affine T
    ['reject-generic-wraps-affine-move', 'K2-OWN-002', '`a` is given away here', '5:13'],     // W<P> with undeclared-Copy P stays affine
    ['reject-copy-bound-wrapped-affine', 'K2-IFACE-001', 'interface', '6:13'],  // W<P> does not satisfy T: Copy
    ['reject-bound-swap', 'K2-IFACE-001', 'interface', '2:76'],                  // T/U swapped in a forwarded bound, rejected at the definition
    ['reject-bound-swap-unused', 'K2-IFACE-001', 'interface', '3:13'],            // same swap in an UNINSTANTIATED body: no definition-time wildcard
    ['reject-field-not-callable', 'K2-FRONTEND-001', '`n` is a field of `S`, not a method', '4:13'], // calling a non-callable field
    ['reject-field-arg-type', 'K2-TYPE-002', 'type', '4:17'],                     // wrong argument to a Func field
];
for (const [name, code, what, at] of negative) {
    const text = run(compiler, ["check", dir + name + ".kon"], code === "K2-OWN-002" ? 4 : 3);
    assert(text.includes(`${code}: ${what}`), text);
    assert(text.split(/\r?\n/)[0].endsWith(`${name}.kon:${at}`), text);
}
console.log('Track B core: Copy/multi-bound/swap/callable-field cases run at O0/O2 and reject at their exact positions');
