'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.platform, 'win32', 'This test uses the Windows heap fault and trap observer.');
assert.equal(process.argv.length, 4, 'usage: windows_alloc_faults.js COMPILER CLANG');
const [compiler, clang] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/v2-windows-alloc-faults-'));
const hooks = path.join(work, 'hooks.o');
const allocator = path.join(work, 'allocator.o');
const fixtures = [
    ['general', 'fixtures/allocation-faults/program.kon', 6],
    ['aggregate', 'fixtures/apex2/owning-placement-oom.kon', 13],
    ['list-filled', 'fixtures/list-filled/filled-oom.kon', 4],
    ['list-add-all', 'fixtures/list-add-all/stops/grow-oom.kon', 8],
];
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_LIBRARY;

function run(program, args, expected = 0, runEnv = env) {
    const result = spawnSync(program, args, { cwd: root, env: runEnv, encoding: 'utf8',
        windowsHide: true, timeout: 30_000 });
    assert.ifError(result.error);
    assert.equal(result.status, expected, `${program} ${args.join(' ')}\n${result.stdout}${result.stderr}`);
    return result.stderr;
}

run(clang, ['-O2', '-fno-builtin', '-c', 'v2/compiler/tests/fixtures/allocation-faults/oom_allocator.c', '-o', hooks]);
// Match each generated allocation to one heap operation so the observer can snapshot live blocks.
run(clang, ['-O2', '-fno-builtin', '-DKON_V2_ALLOC_PASSTHROUGH', '-c', 'v2/runtime/alloc.c', '-o', allocator]);

for (const [name, fixture, expectedAttempts] of fixtures) {
    for (const mode of ['O0', 'O2']) {
        const executable = path.join(work, `alloc-faults-${name}-${mode}.exe`);
        run(compiler, ['build', path.join(__dirname, fixture), '--link', hooks, allocator, '-o', executable,
            ...(mode === 'O2' ? ['--release'] : [])]);

        const execute = (failAt, status) => run(executable, [], status, { ...env, KON_FAIL_AT: String(failAt) });
        const baseline = execute(0, 0);
        const counts = /baseline attempts=(\d+) malloc=(\d+) realloc=(\d+)/.exec(baseline);
        assert.ok(counts, baseline);
        const [attempts, allocations, resizes] = counts.slice(1).map(Number);
        assert.equal(attempts, expectedAttempts, `${name}: each allocation remains individually faultable`);
        assert.ok(allocations > 0 && resizes > 0, baseline);
        for (let failAt = 1; failAt <= attempts; failAt++) {
            const diagnostic = execute(failAt, 0xc000001d);
            assert.ok(diagnostic.includes(` at ${failAt}\n`), diagnostic);
            assert.ok(diagnostic.includes('guarded trap; live bytes preserved'), diagnostic);
        }
        assert.equal(execute(attempts + 1, 0), baseline);
        console.log(`Windows ${mode} ${name}: all ${attempts} generated allocation failures trapped with live bytes preserved`);
    }
}
