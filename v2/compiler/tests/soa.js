'use strict';
// spec: 26.40/library-use-soa-t-queued-spec-18

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.argv.length, 5, 'usage: soa.js COMPILER CLANG OWN_EMIT');
const [kon, clang, emitter] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/soa-tests-'));
const exe = path.join(work, process.platform === 'win32' ? 'soa.exe' : 'soa');
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_LIBRARY;

function run(program, args, status = 0) {
    const result = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 120_000, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stdout + result.stderr);
    return result.stdout;
}

// Table3 (soa_test.kon) and Soa<T> (soa_struct_test.kon, queued spec 18: the same checks on a struct table, nested
// structs, aligned columns, random sequences against a List<T>).
const sources = ['v2/lib/soa_test.kon', 'v2/lib/soa_struct_test.kon'];
for (const mode of ['O0', 'O2']) {
    const flags = mode === 'O2' ? ['--release'] : [];
    for (const source of sources) {
        run(kon, ['build', source, '-o', exe, ...flags]);
        run(exe, []);
        fs.unlinkSync(exe);
    }
    for (const [name, location, code, status] of [
        ['row-across-reserve', '8:9'], ['column-across-clear', '7:5'], ['overlapping-column-edit', '7:15'],
        ['struct-row-across-reserve', '10:5'], ['struct-column-across-clear', '10:5'],
        ['struct-overlapping-column-edit', '10:15'], ['struct-refused-field', '4:5', 'K2-COMPTIME-004', 3],
        ['struct-wrong-kind', '8:1', 'K2-COMPTIME-001', 3],
    ]) {
        const out = run(kon, ['build', `v2/compiler/tests/fixtures/soa/${name}.kon`, '-o', exe, ...flags], status ?? 4);
        assert.ok(out.split(/\r?\n/).some(line => line.startsWith(`${code ?? 'K2-BORROW-001'}:`) && line.endsWith(`${name}.kon:${location}`)), out);
        assert.ok(!fs.existsSync(exe));
    }
    const acct = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang,
        ...(mode === 'O0' ? ['--debug'] : []), ...sources]);
    const rows = acct.trim().split(/\r?\n/);
    assert.equal(rows.length, sources.length, acct);
    for (const row of rows) {
        const counts = /^soa(_struct)?_test\s+exit 0 allocs=(\d+) frees=(\d+) live_blocks=0 live_bytes=0 /.exec(row);
        assert.ok(counts, acct);
        assert.equal(counts[2], counts[3], acct);
    }
    const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang,
        ...(mode === 'O2' ? ['--release'] : []), ...sources]);
    assert.match(asan, new RegExp(`ASan programs: ${sources.length} passed, 0 failed`), asan);
    console.log(`${mode}: affine rows, struct tables, disjoint column edits, scans, random sequences, 8 pinned diagnostics, ASan and zero live blocks`);
}
fs.rmSync(exe + '.pdb', { force: true });
fs.rmdirSync(work);
