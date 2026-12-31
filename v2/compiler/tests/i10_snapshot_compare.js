'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [kon, emit, clang] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/i10-snapshot-'));
const fixture = 'v2/compiler/tests/fixtures/i10/snapshot-compare.kon';
const env = { ...process.env, KON_CC: clang };

function run(executable, args) {
    const result = spawnSync(executable, args, { cwd: root, env, encoding: 'utf8', timeout: 120000, windowsHide: true });
    assert.ifError(result.error);
    const output = result.stdout + result.stderr;
    assert.equal(result.status, 0, output);
    return output;
}

for (const mode of ['O0', 'O2']) {
    const exe = path.join(work, `snapshot-${mode}.exe`);
    run(kon, ['build', fixture, '-o', exe, ...(mode === 'O2' ? ['--release'] : [])]);
    run(exe, []);
    run(exe, []);
    const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emit, clang,
        ...(mode === 'O2' ? ['--release'] : []), fixture]);
    assert.match(asan, /ASan programs: 1 passed, 0 failed/);
    const accounting = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emit, clang,
        ...(mode === 'O0' ? ['--debug'] : []), fixture]);
    assert.match(accounting, /exit 0 (\(no allocator activity\)|.*live_blocks=0 live_bytes=0)/);
}
console.log(`I10 snapshot comparisons: repeated RGBA/PCM16 O0/O2, tolerance, malformed sizes, ASan and accounting passed (${work})`);
