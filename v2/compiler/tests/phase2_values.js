'use strict';

// Phase 2 core values (spec 26.16-26.17): `if` as a value, `try` through an explicit `E2.from`, method overloads and
// the operator interfaces `Add`, `Sub`, `Mul`, `Div`, `Neg`.
//  1. fixtures/phase2/values.kon prints `phase2 values ok` and exits 0 at O0, in release and with --max-perf.
//  2. Each reject-*.kon fails with its pinned code and location (no `else`, branch types, condition type, both branches
//     returning, use after a branch moved, no or another `from`, same parameters, receiver-only difference, no or two
//     overloads taking the call, an operator not opted into, a wrong or non-Copy operator method, a scalar operand,
//     the user's own `Add`, an operator the struct did not opt into).
//  3. With an emitter: zero live blocks under allocation accounting and a clean ASan run at O0 and O2.
// usage: node v2/compiler/tests/phase2_values.js KON CLANG [OWN_EMIT]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, emitterArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/phase2_values.js KON CLANG [OWN_EMIT]');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
const env = { ...process.env, KON_CC: clang };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/phase2-values-'));
const fixtures = 'v2/compiler/tests/fixtures/phase2';
const fixture = `${fixtures}/values.kon`;

function run(bin, args) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
}

for (const mode of [[], ['--release'], ['--max-perf']]) {
    const exe = path.join(work, 'values' + (mode[0] || '-O0').replace(/^--/, '-') + (process.platform === 'win32' ? '.exe' : ''));
    const built = run(kon, ['build', fixture, '-o', exe, ...mode]);
    assert.equal(built.status, 0, built.output);
    const ran = run(exe, []);
    assert.equal(ran.status, 0, `values ${mode.join(' ') || 'O0'} exited ${ran.status}`);
    assert.match(ran.output, /phase2 values ok/);
}
console.log('if values, try conversion, method overloads, operator interfaces: O0, release and max-perf: PASS');

const rejected = {
    'if-no-else': ['K2-SYN-003', ':2:26', 'needs an `else`'], 'if-types': ['K2-TYPE-002', ':2:32', 'found `String`'],
    'if-condition': ['K2-TYPE-002', ':3:16', 'expected `bool`'], 'if-both-return': ['K2-TYPE-002', ':2:13', 'both branches return'],
    'if-moved': ['K2-OWN-001', ':4:11', ''],
    'try-no-from': ['K2-TYPE-002', ':5:13', '`A`, and this function fails with `B`'], 'try-other-from': ['K2-TYPE-002', ':9:13', '`A`, and this function fails with `B`'],
    'method-same': ['K2-ALIAS-002', ':4:5', ''], 'method-receiver': ['K2-ALIAS-002', ':4:5', ''],
    'method-none': ['K2-OVERLOAD-002', ':9:11', ''], 'method-ambiguous': ['K2-OVERLOAD-001', ':8:11', ''],
    'op-not-opted': ['K2-TYPE-002', ':7:13', '`implements Add`'], 'op-signature': ['K2-IFACE-001', ':1:27', ''],
    'op-not-copy': ['K2-IFACE-001', ':1:21', ''], 'op-scalar': ['K2-TYPE-002', ':7:17', ''],
    'op-own-interface': ['K2-TYPE-002', ':10:13', '`implements Add`'], 'op-missing': ['K2-TYPE-002', ':7:13', '`implements Mul`'],
};
for (const [name, [code, at, words]] of Object.entries(rejected)) {
    const checked = run(kon, ['check', `${fixtures}/reject-${name}.kon`]);
    assert.notEqual(checked.status, 0, checked.output);
    assert.ok(checked.output.includes(code) && checked.output.includes(`reject-${name}.kon${at}`), `${name}: ${checked.output}`);
    assert.ok(checked.output.includes(words), `${name}: ${checked.output}`);
}
console.log(`phase2 rejections: ${Object.keys(rejected).length} pinned: PASS`);

if (emitterArg) {
    const emitter = path.resolve(emitterArg);
    const acct = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, fixture]);
    assert.match(acct.output, /values\s+exit 0 .*live_blocks=0 live_bytes=0/, acct.output);
    for (const mode of [[], ['--release']]) {
        const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, ...mode, fixture]);
        assert.match(asan.output, /1 passed, 0 failed/, asan.output);
    }
    console.log('phase2 values: zero live blocks, ASan O0 and O2: PASS');
}

fs.rmSync(work, { recursive: true, force: true });
