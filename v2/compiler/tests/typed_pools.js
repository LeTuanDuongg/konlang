'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.argv.length, 5, 'usage: typed_pools.js COMPILER CLANG OWN_EMIT');
const [kon, clang, emitter] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/typed-pools-'));
const exe = path.join(work, process.platform === 'win32' ? 'pool.exe' : 'pool');
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_LIBRARY;

function run(program, args, status = 0, output = 'stdout') {
    const result = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 120_000, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stdout + result.stderr);
    return result[output];
}

const stream = 'benchmarks/v3/core/voxel_pool_stream.kon';
const setup = 'benchmarks/v3/core/voxel_pool_setup.kon';
const pool = 'v2/lib/pool_test.kon';
const lent = 'v2/lib/lent_test.kon';
const placedList = 'v2/compiler/tests/fixtures/apex2/list-placement.kon';
env.KON_OWN_FILE = path.join(root, placedList);
const placement = run(emitter, []);
delete env.KON_OWN_FILE;
assert.match(placement, /zeroinitializer, ptr %push\d+\.0\.at/);
assert.doesNotMatch(placement, /store %t\d+ %v\d+, ptr %push\d+\.0\.at/);
const placedEnum = 'v2/compiler/tests/fixtures/apex2/enum-placement.kon';
env.KON_OWN_FILE = path.join(root, placedEnum);
const enumPlacement = run(emitter, []);
delete env.KON_OWN_FILE;
assert.match(enumPlacement, /store i64 \d+, ptr %push\d+\.0\.at/);
assert.match(enumPlacement, /getelementptr i8, ptr %push\d+\.0\.at, i64 8/);
const sretFixture = 'v2/compiler/tests/fixtures/apex2/sret-placement.kon';
env.KON_OWN_FILE = path.join(root, sretFixture);
const returnPlacement = run(emitter, []);
delete env.KON_OWN_FILE;
assert.match(returnPlacement, /call void @f\d+\.sret\(ptr sret\(%t\d+\) %l\d+/);
assert.match(returnPlacement, /zeroinitializer, ptr %result/);
assert.match(returnPlacement, /call %t\d+ @f\d+\(ptr %v\d+\)/,
    'the addressed destination must use the value-returning call');
const ownedFixture = 'v2/compiler/tests/fixtures/apex2/owning-placement.kon';
env.KON_OWN_FILE = path.join(root, ownedFixture);
const ownedPlacement = run(emitter, []);
delete env.KON_OWN_FILE;
assert.match(ownedPlacement, /call void @f\d+\.sret\(ptr sret\(%t\d+\) %l\d+/);
assert.match(ownedPlacement, /zeroinitializer, ptr %result/);
assert.match(ownedPlacement, /zeroinitializer, ptr %push\d+\.0\.at/);
const fieldFixture = 'v2/compiler/tests/fixtures/apex2/field-placement.kon';
env.KON_OWN_FILE = path.join(root, fieldFixture);
const fieldPlacement = run(emitter, []);
delete env.KON_OWN_FILE;
assert.match(fieldPlacement, /zeroinitializer, ptr %field_target\d+/);
assert.doesNotMatch(fieldPlacement, /store %t\d+ %v\d+, ptr %p\d+\.field0/);
const arenaFixture = 'v2/compiler/tests/fixtures/apex2/arena-placement.kon';
env.KON_OWN_FILE = path.join(root, arenaFixture);
const arenaPlacement = run(emitter, []);
delete env.KON_OWN_FILE;
assert.match(arenaPlacement, /call i32 @kon_v2_arena_list_reserve/);
assert.match(arenaPlacement, /zeroinitializer, ptr %push\d+\.0\.at/);
for (const mode of ['O0', 'O2']) {
    const flags = mode === 'O2' ? ['--release'] : [];
    run(kon, ['build', pool, '-o', exe, ...flags]);
    run(exe, []);
    // Only optimised code shows a borrow of a copy that has ended.
    for (const more of mode === 'O2' ? [flags, ['--kon-opt']] : [flags]) {
        run(kon, ['build', lent, '-o', exe, ...more]);
        run(exe, []);
    }
    run(kon, ['build', placedList, '-o', exe, ...flags]);
    run(exe, []);
    run(kon, ['build', placedEnum, '-o', exe, ...flags]);
    run(exe, []);
    run(kon, ['build', sretFixture, '-o', exe, ...flags]);
    run(exe, []);
    run(kon, ['build', ownedFixture, '-o', exe, ...flags]);
    run(exe, []);
    run(kon, ['build', fieldFixture, '-o', exe, ...flags]);
    run(exe, []);
    run(kon, ['build', arenaFixture, '-o', exe, ...flags, '--link', 'benchmarks/v3/core/tools/acct.c']);
    assert.match(run(exe, [], 0, 'stderr'), /ACCT allocs=17 frees=17 live_blocks=0 live_bytes=0/);
    run(kon, ['build', stream, '-o', exe, ...flags]);
    assert.equal(run(exe, []).trim(), '112054272');
    fs.unlinkSync(exe);

    for (const [name, status, code, line] of [
        ['pool-slice-live', 4, 'K2-BORROW-001', '7:5'],
        ['pool-slice-escape', 4, 'K2-BORROW-003', '6:5'],
        ['pool-slot-live', 4, 'K2-BORROW-001', '8:9'],
        ['generic-slice-nested-loan', 3, 'K2-FRONTEND-001', '2:12'],
    ]) {
        const source = `v2/compiler/tests/fixtures/typed-pools/${name}.kon`;
        const out = run(kon, ['build', source, '-o', exe, ...flags], status);
        assert.ok(out.split(/\r?\n/).some(text => text.startsWith(code + ':') && text.endsWith(`${name}.kon:${line}`)), out);
        assert.ok(!fs.existsSync(exe));
    }

    const accounting = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang,
        ...(mode === 'O0' ? ['--debug'] : []), pool, setup, stream]);
    const calls = new Map();
    for (const line of accounting.trim().split(/\r?\n/)) {
        const row = /^(\S+)\s+exit 0 allocs=(\d+) frees=(\d+) live_blocks=0 live_bytes=0 .* heap_calls=(\d+)$/.exec(line);
        assert.ok(row, line);
        assert.equal(row[2], row[3], line);
        calls.set(row[1], Number(row[4]));
    }
    assert.equal(calls.size, 3, accounting);
    assert.ok(calls.get('voxel_pool_setup') > 0, accounting);
    assert.equal(calls.get('voxel_pool_stream'), calls.get('voxel_pool_setup'), accounting);
    console.log(`${mode}: 96 frames, checksum 112054272, ${calls.get('voxel_pool_setup')} setup heap calls and 0 additional calls; four pinned negatives`);
}
fs.rmSync(exe + '.pdb', { force: true });
fs.rmdirSync(work);
