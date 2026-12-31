'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.argv.length, 5, 'usage: aosoa.js COMPILER CLANG OWN_EMIT');
const [kon, clang, emitter] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/aosoa-tests-'));
const exe = path.join(work, process.platform === 'win32' ? 'aosoa.exe' : 'aosoa');
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_LIBRARY;

function run(program, args, status = 0) {
    const result = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 120_000, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stdout + result.stderr);
    return result.stdout;
}

const library = 'v2/lib/aosoa_test.kon';
const generic = 'v2/compiler/tests/fixtures/apex3/generic-alloc-list.kon';
for (const mode of ['O0', 'O2']) {
    const flags = mode === 'O2' ? ['--release'] : [];
    for (const source of [library, generic, 'v2/compiler/tests/fixtures/apex3/cache-arena.kon']) {
        run(kon, ['build', source, '-o', exe, ...flags]);
        run(exe, []);
        fs.unlinkSync(exe);
    }
    // A loan-bearing element still fails closed once the generic is instantiated.
    for (const name of ['borrow-field', 'borrow-call']) {
        const fixture = `generic-alloc-list-${name}.kon`;
        const out = run(kon, ['build', `v2/compiler/tests/fixtures/apex3/${fixture}`, '-o', exe, ...flags], 3);
        assert.ok(out.split(/\r?\n/).some(line => line.startsWith('K2-FRONTEND-001:') && line.endsWith(`${fixture}:1:26`)), out);
        assert.ok(!fs.existsSync(exe));
    }
    // Arena blocks come from the C allocator directly, so the accounting hooks
    // see no Kon heap traffic for these programs. Arena release is covered by
    // v2/conformance/native/arena_list.c; ASan covers the generated accesses.
    for (const source of [library, generic]) {
        const acct = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang,
            ...(mode === 'O0' ? ['--debug'] : []), source]);
        const name = path.basename(source, '.kon');
        const quiet = new RegExp(`^${name}\\s+exit 0 \\(no allocator activity\\)$`).test(acct.trim());
        const counts = new RegExp(`^${name}\\s+exit 0 allocs=(\\d+) frees=(\\d+) live_blocks=0 live_bytes=0 `).exec(acct.trim());
        assert.ok(quiet || counts && counts[1] === counts[2], acct);
    }
    const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang,
        ...(mode === 'O2' ? ['--release'] : []), library, generic]);
    assert.match(asan, /ASan programs: 2 passed, 0 failed/);
    console.log(`${mode}: AoSoA lanes and strides, generic Arena-backed AllocList fields, 2 pinned rejections, ASan and no leaked Kon heap blocks`);
}
fs.rmSync(exe + '.pdb', { force: true });
fs.rmdirSync(work);
