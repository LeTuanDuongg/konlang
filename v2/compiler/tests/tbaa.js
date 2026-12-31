'use strict';

// List header TBAA: tagged IR shape, untagged nested headers, differential results with KON_APEX_TBAA=0
// and 1 at O0, O2, --max-perf and --kon-opt, and ASan for the nested fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.argv.length, 5, 'usage: tbaa.js COMPILER CLANG OWN_EMIT');
const [kon, clang, emitter] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/tbaa-'));
const exe = path.join(work, process.platform === 'win32' ? 'tbaa.exe' : 'tbaa');

function run(program, args, extra = {}, status = 0) {
    const env = { ...process.env, KON_CC: clang, ...extra };
    delete env.KON_OWN_LIBRARY;
    const result = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 120_000, windowsHide: true, maxBuffer: 64 << 20 });
    assert.ifError(result.error);
    assert.equal(result.status, status, `${program} ${args.join(' ')}\n${result.stdout}${result.stderr}`);
    return result.stdout;
}
const emit = (source, tbaa) => run(emitter, [], { KON_OWN_FILE: path.join(root, source), KON_APEX_TBAA: tbaa });

const nested = 'v2/compiler/tests/fixtures/tbaa/nested.kon';
const heads = 'v2/compiler/tests/fixtures/tbaa/heads.kon';
const quicksort = 'benchmarks/v3/apex4/kon/quicksort.kon';
const scalar = /^\s*(%\S+ = load (i1|i8|i16|i32|i64|float|double), ptr \S+|store (i1|i8|i16|i32|i64|float|double) \S+, ptr \S+), !tbaa !900004$/;

try {
    for (const source of [nested, quicksort]) {
        assert.ok(!emit(source, '0').includes('!tbaa'), `${source}: KON_APEX_TBAA=0 emits no TBAA`);
        const ir = emit(source, '1');
        assert.match(ir, /^!900003 = !\{!900001, !900001, i64 0\}$/m);
        for (const line of ir.split(/\r?\n/).filter(text => text.includes('!tbaa !900004'))) {
            assert.match(line, scalar, `${source}: only scalar element accesses carry the element tag: ${line}`);
        }
    }
    const nestedIr = emit(nested, '1');
    // The outer lists hold headers: their element loads and stores are aggregates and stay untagged.
    const aggregates = nestedIr.split(/\r?\n/).filter(line => /(= load %t\d+, ptr|store %t\d+ )/.test(line));
    assert.ok(aggregates.length > 0, 'the nested fixture moves header-typed elements');
    for (const line of aggregates) assert.ok(!line.includes('!tbaa'), `header-typed element access is tagged: ${line}`);
    assert.ok(nestedIr.includes('!tbaa !900004'), 'inner u64 elements are still tagged');
    const sortIr = emit(quicksort, '1');
    assert.match(sortIr, /\.data = load ptr, ptr %\S+, !tbaa !900003/);
    assert.match(sortIr, /store i64 %\S+, ptr %\S+, !tbaa !900004/);

    // `add` asks and writes a head, and its element carries the element's word; `length` and a new slice ask a head.
    const headsIr = emit(heads, '1').split(/\r?\n/);
    for (const [line, tag] of [
        [/^\s*%push\S+\.(length|capacity|data) = load /, 3], [/^\s*store i64 %push\S+\.next, /, 3], [/^\s*store \S+ \S+, ptr %push\S+\.at/, 4],
        [/ = load i64, ptr %length\d+/, 3], [/^\s*%slice\d+\.(length|data) = load /, 3],
    ]) {
        const found = headsIr.filter(text => line.test(text));
        assert.ok(found.some(text => text.endsWith(`, !tbaa !90000${tag}`)), `${line}: carries !90000${tag}`);
        // A list that is added to a list is a head itself, so nothing is said about it.
        for (const text of found) assert.ok(text.endsWith(`, !tbaa !90000${tag}`) || tag === 4 && !text.includes('!tbaa'), `wrong tag: ${text}`);
    }

    const programs = [
        [nested, [], '23856'], [heads, [], '16477780439798534306 44100 497381 827854369158 3395'], [quicksort, [], '10739021994532'],
        ['benchmarks/v3/apex4/kon/hashtable.kon', [], '3000000'], ['benchmarks/v3/apex4/kon/sieve.kon', [], '3811821'],
        ['v2/compiler/tests/fixtures/list-filled/filled.kon', [], '4097'], ['v2/lib/aosoa_test.kon', [], ''],
    ];
    for (const [source, links, expected] of programs) {
        for (const flags of [[], ['--release'], ['--max-perf'], ['--kon-opt']]) {
            for (const tbaa of ['0', '1']) {
                run(kon, ['build', source, '-o', exe, ...flags, ...links], { KON_APEX_TBAA: tbaa });
                assert.equal(run(exe, []).trim(), expected, `${source} ${flags.join(' ')} TBAA=${tbaa}`);
                fs.unlinkSync(exe);
            }
        }
    }
    for (const flags of [[], ['--release']]) {
        const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, ...flags, nested]);
        assert.match(asan, /ASan programs: 1 passed, 0 failed/);
    }
    console.log('List TBAA: tagged headers and scalar elements, untagged nested headers, KON_APEX_TBAA=0/1 parity for 7 programs at O0/O2/--max-perf/--kon-opt, ASan');
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}
