'use strict';

// Verifies Track M3 v2/lib/skin.kon across O0 / --release / --max-perf parity, acct (0 leaks), and asan.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const [compilerArg, emitterArg, clangArg] = process.argv.slice(2);
assert.ok(compilerArg && emitterArg && clangArg, 'usage: node v2/lib/skin_test.js <kon.exe> <own_emit.exe> <clang.exe>');

const compiler = path.resolve(compilerArg);
const emitter = path.resolve(emitterArg);
const clang = path.resolve(clangArg);
const work = fs.mkdtempSync(path.join(root, 'target/skin-test-'));
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_FILE;
delete env.KON_OWN_LIBRARY;

function run(bin, args) {
    const res = spawnSync(bin, args, {
        cwd: root,
        env,
        encoding: 'utf8',
        timeout: 180000,
        windowsHide: true,
        maxBuffer: 32 << 20
    });
    if (res.status !== 0) {
        throw new Error(`${path.basename(bin)} ${args.join(' ')} failed (${res.status}):\n${res.stdout || ''}${res.stderr || ''}`);
    }
    return res.stdout || '';
}

let baseline = null;
for (const [mode, flags] of [['O0', []], ['O2', ['--release']], ['max-perf', ['--max-perf']]]) {
    const exe = path.join(work, `skin_${mode}.exe`);
    run(compiler, ['build', 'v2/lib/skin_test.kon', '-o', exe, ...flags]);
    const out = run(exe, []).trim();
    assert.match(out, /^skin PASS:/m, out);
    if (baseline === null) baseline = out;
    else assert.equal(out, baseline, `skin parity mismatch in ${mode}`);
    console.log(`Track M3 skin (${mode}): PASS (${out})`);
}

const acctLog = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, 'v2/lib/skin_test.kon']);
assert.match(acctLog, /skin_test\s+exit 0 .*live_blocks=0 live_bytes=0/);
console.log('Track M3 skin acct: PASS (live_blocks=0)');

const asanLog = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, 'v2/lib/skin_test.kon']);
assert.match(asanLog, /1 passed, 0 failed/);
console.log('Track M3 skin asan: PASS (1 passed, 0 failed)');

fs.rmSync(work, { recursive: true, force: true });
console.log('Track M3 Skinned Meshes & Animation Clips: ALL CHECKS PASSED');
