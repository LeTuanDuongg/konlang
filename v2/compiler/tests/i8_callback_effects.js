'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [kon, emit, clang] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/i8-callback-effects-'));
const base = 'v2/compiler/tests/fixtures/i8/columns-noalloc';
const env = { ...process.env, KON_CC: clang };

function run(executable, args, expected = 0) {
    const result = spawnSync(executable, args, { cwd: root, env, encoding: 'utf8', timeout: 120000, windowsHide: true });
    assert.ifError(result.error);
    const output = result.stdout + result.stderr;
    assert.equal(result.status, expected, output);
    return output;
}

for (const mode of ['O0', 'O2']) {
    const exe = path.join(work, `${mode}.exe`);
    const positive = `${base}.kon`;
    run(kon, ['build', positive, '-o', exe, ...(mode === 'O2' ? ['--release'] : [])]);
    run(exe, []);
    const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emit, clang,
        ...(mode === 'O2' ? ['--release'] : []), positive]);
    assert.match(asan, /ASan programs: 1 passed, 0 failed/);
    const accounting = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emit, clang,
        ...(mode === 'O0' ? ['--debug'] : []), positive]);
    assert.match(accounting, /exit 0 (\(no allocator activity\)|.*live_blocks=0 live_bytes=0)/);
}

const heap = run(kon, ['check', `${base}-reject-heap.kon`], 4);
assert.match(heap, /K2-EFFECT-001:.*heap allocation.*columns-noalloc-reject-heap\.kon:3:17/);
assert.match(heap, /calls zip/);
assert.match(heap, /calls allocating/);
const unknown = run(kon, ['check', `${base}-reject-unknown.kon`], 4);
assert.match(unknown, /K2-EFFECT-001:.*dynamic call/);
assert.match(unknown, /calls zip.*columns-noalloc-reject-unknown\.kon:5:12/);
const reassigned = run(kon, ['check', `${base}-reject-reassigned.kon`], 4);
assert.match(reassigned, /K2-EFFECT-001:.*dynamic call.*columns-noalloc-reject-reassigned\.kon:8:12/);
const helper = run(kon, ['check', `${base}-reject-helper.kon`], 4);
assert.match(helper, /K2-EFFECT-001:.*heap allocation.*columns-noalloc-reject-helper\.kon:3:17/);
assert.match(helper, /calls allocate/);
console.log(`I8 callback effects: known zip callback passes O0/O2, ASan and accounting; four rejections pinned (${work})`);
