'use strict';

// Ownership alias scopes (spec 26.21) and the I8 zip kernel (J4).
//  1. fixtures/alias-scopes/scoped.kon (List and struct-of-List kernels with an `edit` and a `view` parameter) prints
//     `scoped ok` at O0, in release and with --max-perf; its LLVM IR carries `kon ownership` scopes and
//     `!alias.scope` tags on element accesses.
//  2. Controls get no tagged access: lending `edit` of a list to a callee and writing a list whole switch scopes off
//     for the function, and an element reached through a borrowed field is never tagged. All run correctly in release.
//  3. With an emitter: zero live blocks and ASan at O0 and O2 for scoped.kon.
// usage: node v2/compiler/tests/alias_scopes.js KON CLANG OWN_EMIT
// spec: 26.21/phase-4-of-the-core-language-plan, 26.21/the-fact-also-needs-buffers-to-keep
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, emitterArg] = process.argv.slice(2);
assert.ok(konArg && clangArg && emitterArg, 'usage: node v2/compiler/tests/alias_scopes.js KON CLANG OWN_EMIT');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
const emitter = path.resolve(emitterArg);
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_LIBRARY;
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/alias-scopes-'));
const fixtures = 'v2/compiler/tests/fixtures/alias-scopes';

function run(bin, args, extra = {}) {
    const r = spawnSync(bin, args, { cwd: root, env: { ...env, ...extra }, encoding: 'utf8', timeout: 240000, windowsHide: true, maxBuffer: 64 << 20 });
    assert.ifError(r.error);
    return { status: r.status, output: (r.stdout || '') + (r.stderr || ''), stdout: r.stdout || '' };
}
function ir(name) {
    const emitted = run(emitter, [], { KON_OWN_FILE: `${fixtures}/${name}.kon` });
    assert.equal(emitted.status, 0, `${name}: ${emitted.output}`);
    return emitted.stdout;
}
function runs(name, modes) {
    for (const mode of modes) {
        const exe = path.join(work, name + (mode[0] || '-O0').replace(/^--/, '-') + (process.platform === 'win32' ? '.exe' : ''));
        const built = run(kon, ['build', `${fixtures}/${name}.kon`, '-o', exe, ...mode]);
        assert.equal(built.status, 0, `${name}: ${built.output}`);
        const ran = run(exe, []);
        assert.equal(ran.status, 0, `${name} ${mode.join(' ') || 'O0'} exited ${ran.status}`);
    }
}

runs('scoped', [[], ['--release'], ['--max-perf']]);
const scoped = ir('scoped');
assert.ok((scoped.match(/!"kon ownership"/g) || []).length >= 2, 'both kernels are scoped');
assert.match(scoped, /load i32, ptr [^\n]*!alias\.scope !\d+/);
assert.match(scoped, /store i32 [^\n]*!alias\.scope !\d+/);
assert.match(scoped, /load i32, ptr [^\n]*!noalias !\d+/);
console.log('ownership alias scopes on edit/view element kernels, O0, release and max-perf: PASS');

for (const name of ['unscoped-lend', 'unscoped-whole']) {
    runs(name, [['--release']]);
    assert.doesNotMatch(ir(name), /!"kon ownership"/, `${name} must not be scoped`);
}
runs('unscoped-borrowed', [['--release']]);
assert.doesNotMatch(ir('unscoped-borrowed'), /!alias\.scope/, 'a borrowed field is never tagged');
console.log('alias scope controls (lent edit, whole write, borrowed field): 3 pinned: PASS');

const acct = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, `${fixtures}/scoped.kon`]);
assert.match(acct.output, /scoped\s+exit 0 .*live_blocks=0 live_bytes=0/, acct.output);
for (const mode of [[], ['--release']]) {
    const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, ...mode, `${fixtures}/scoped.kon`]);
    assert.match(asan.output, /1 passed, 0 failed/, asan.output);
}
console.log('alias scopes: zero live blocks, ASan O0 and O2: PASS');
fs.rmSync(work, { recursive: true, force: true });
