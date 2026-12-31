'use strict';
// X1.6 `@parallel_pure` (docs/v3/roadmap/EXTRA_ROADMAP.md, from Bend): a loop over the elements of the list a
// function edits runs on parallelFor's workers when the compiler proves it pure (parallel_pure_v2.kon).
//  1. parity.kon: three @parallel_pure functions (a shared view, values bundled for every call, `continue`, the
//     `for edit` and `items[i]` forms) give bit for bit what the serial loops give, over pseudo-random inputs of 11
//     sizes, at O0, --release, --kon-opt and --fast-dev, and again at --kon-opt for seeds 9102-9106.
//     shapes.kon (X1.7: the index as a number, other lists, the length, typed ranges) against itself without the
//     attributes, in the same modes, and for seeds 10401-10403.
//  2. Planted impure or dependent bodies are refused: I/O, a clock, C calls and raw memory by the worker rules
//     (K2-IFACE-001), atomics and locks by @pure (K2-EFFECT-001), any other use of the list or the index, break and
//     return, and the wrong shapes by the rewrite (K2-PARALLEL-001).
//  3. benchmarks/v3/parallel_pure/pp_bench.kon: identical results and the parallel loop faster than the serial one.
// usage: node v2/compiler/tests/parallel_pure.js KON CLANG
// spec: 26.48/parallel-pure-function-its-loop-runs-on
// spec: 26.42/for-i-in-0-items-length-items
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const [kon, clang] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: parallel_pure.js KON CLANG');
const root = path.resolve(__dirname, '../../..');
const fixtures = 'v2/compiler/tests/fixtures/parallel_pure/';
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/parallel-pure-'));
const env = { ...process.env, KON_CC: clang };
function run(exe, args) {
    const r = spawnSync(exe, args, { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 600000, maxBuffer: 64 << 20 });
    assert.ifError(r.error);
    return r;
}
function checked(exe, args) {
    const r = run(exe, args);
    assert.equal(r.status, 0, exe + ' ' + args.join(' ') + '\n' + r.stdout + '\n' + r.stderr);
    return r.stdout.replace(/\r\n/g, '\n');
}
let builds = 0;
for (const flags of [[], ['--release'], ['--kon-opt'], ['--fast-dev']]) {
    const output = path.join(work, 'parity' + (flags[0] || '-O0').replace(/-/g, '_') + '.exe');
    checked(kon, ['build', fixtures + 'parity.kon', '-o', output, ...flags]);
    assert.equal(checked(output, []), 'parity 315906\n', flags.join(' '));
    checked(kon, ['build', fixtures + 'arithmetic.kon', '-o', output, ...flags]);
    assert.equal(checked(output, []), 'arithmetic 512\n', flags.join(' '));
    builds += 2;
}
const text = fs.readFileSync(path.join(root, fixtures, 'parity.kon'), 'utf8');
for (let seed = 9102; seed <= 9106; seed++) {
    const copy = path.join(work, `parity-${seed}.kon`);
    fs.writeFileSync(copy, text.replace('var seed: u64 = 9101', `var seed: u64 = ${seed}`));
    const output = copy.replace(/\.kon$/, '.exe');
    checked(kon, ['build', copy, '-o', output, '--kon-opt']);
    assert.match(checked(output, []), /^parity \d+\n$/, String(seed));
    builds++;
}
// X1.7: shapes.kon as it is, and with the attributes taken out, so that every loop is a serial one.
const shapes = fs.readFileSync(path.join(root, fixtures, 'shapes.kon'), 'utf8').replace(/"(?:\.\.\/)+lib\//g, `"${path.relative(work, path.join(root, 'v2/lib')).replace(/\\/g, '/')}/`);
for (const [seed, flags] of [[10400, []], [10400, ['--release']], [10400, ['--kon-opt']], [10400, ['--fast-dev']], [10401, ['--kon-opt']], [10402, ['--fast-dev']], [10403, ['--fast-dev']]]) {
    const printed = [shapes, shapes.replace(/^@parallel_pure\r?\n/gm, '')].map((source, serial) => {
        const file = path.join(work, `shapes${serial}.kon`);
        fs.writeFileSync(file, source.replace('var seed: u64 = 10400', `var seed: u64 = ${seed}`));
        const output = path.join(work, `shapes${serial}.exe`);
        checked(kon, ['build', file, '-o', output, ...flags]);
        return checked(output, []);
    });
    assert.match(printed[0], /^shapes \d+\n$/);
    assert.equal(printed[0], printed[1], `seed ${seed} ${flags.join(' ')}`);
    builds += 2;
}
// [fixture, code, line:column, words]
const rejected = [
    ['reject-print', 'K2-IFACE-001', '4:9', 'does no I/O'],
    ['reject-helper-io', 'K2-IFACE-001', '2:5', 'does no I/O'],
    ['reject-clock', 'K2-IFACE-001', null, 'worker:'],
    ['reject-ffi', 'K2-IFACE-001', '5:9', 'worker:'],
    ['reject-store', 'K2-IFACE-001', '7:9', 'touches no raw memory'],
    ['reject-unsafe', 'K2-IFACE-001', '4:9', 'touches no raw memory'],
    ['reject-atomic', 'K2-EFFECT-001', '5:13', 'shared atomic operation'],
    ['reject-lock', 'K2-EFFECT-001', '4:20', 'blocking synchronization'],
    ['reject-neighbour', 'K2-PARALLEL-001', '4:17', 'uses the list other than as its own element'],
    ['reject-write-other', 'K2-PARALLEL-001', '4:9', 'uses the list other than as its own element'],
    ['reject-length', 'K2-PARALLEL-001', '4:13', 'uses the list other than as its own element'],
    // X1.7: planted races and loops that would not give the serial loop's result.
    ['reject-before', 'K2-PARALLEL-001', '4:28', 'uses the list other than as its own element'],
    ['reject-scatter', 'K2-PARALLEL-001', '4:9', 'uses the list other than as its own element'],
    ['reject-other-name', 'K2-PARALLEL-001', '4:9', 'uses the list other than as its own element'],
    ['reject-handed-on', 'K2-PARALLEL-001', '5:18', 'uses the list other than as its own element'],
    ['reject-grows', 'K2-PARALLEL-001', '4:9', 'uses the list other than as its own element'],
    ['reject-shadow-let', 'K2-PARALLEL-001', '5:17', 'has the name of its index'],
    ['reject-shadow-for', 'K2-PARALLEL-001', '4:13', 'has the name of its index'],
    ['reject-shadow-pattern', 'K2-PARALLEL-001', '4:17', 'has the name of its index'],
    ['reject-shadow-match', 'K2-PARALLEL-001', '5:18', 'has the name of its index'],
    ['reject-second-edit', 'K2-PARALLEL-001', '2:36', 'never an `edit`'],
    ['reject-writes-shared', 'K2-BORROW-00', '4:', null],
    ['reject-shared-atomic', 'K2-EFFECT-001', '4:', 'atomic'],
    ['reject-half', 'K2-PARALLEL-001', '3:', 'the body must be one loop'],
    ['reject-shares-itself', 'K2-BORROW-001', '9:', null],
    ['reject-table-place', 'K2-PARALLEL-001', '7:9', 'uses the list other than as its own element'],
    ['reject-table-other-set', 'K2-PARALLEL-001', '6:', 'the body must be one loop'],
    ['reject-table-other-size', 'K2-PARALLEL-001', '6:', 'the body must be one loop'],
    ['reject-table-shadow', 'K2-PARALLEL-001', '7:13', 'has the name of its index'],
    ['reject-break', 'K2-PARALLEL-001', '4:20', '`break` or `return`'],
    ['reject-return', 'K2-PARALLEL-001', '4:20', '`break` or `return`'],
    ['reject-edit-param', 'K2-PARALLEL-001', '2:28', 'never an `edit`'],
    ['reject-two-statements', 'K2-PARALLEL-001', '2:28', 'the body must be one loop'],
    ['reject-not-list', 'K2-PARALLEL-001', '2:8', 'the first parameter is the list'],
    ['reject-generic', 'K2-PARALLEL-001', '2:1', 'non-generic'],
    ['reject-result', 'K2-PARALLEL-001', '2:29', 'returns nothing'],
    ['reject-method', 'K2-ATTR-001', '3:5', null],
];
for (const [name, code, at, words] of rejected) {
    const r = run(kon, ['check', fixtures + name + '.kon']);
    const said = r.stdout + r.stderr;
    assert.notEqual(r.status, 0, name);
    assert.ok(said.includes(code), name + ':\n' + said);
    if (at) assert.ok(said.includes(name + '.kon:' + at), name + ':\n' + said);
    if (words) assert.ok(said.includes(words), name + ':\n' + said);
}
const bench = path.join(work, 'pp_bench.exe');
checked(kon, ['build', 'benchmarks/v3/parallel_pure/pp_bench.kon', '--kon-opt', '-o', bench]);
const timed = checked(bench, []);
assert.match(timed, /same true/);
const [, serial, parallel] = timed.match(/serial (\d+) ms, parallel (\d+) ms/).map(Number);
assert.ok(parallel < serial, timed);
fs.rmSync(work, { recursive: true, force: true });
console.log(`parallel_pure: ${builds} builds identical to serial (O0, release, kon-opt, fast-dev; seeds 9101-9106, 10400-10403), ` +
    `${rejected.length} rejections pinned; 262144 bodies: serial ${serial} ms, parallel ${parallel} ms`);
