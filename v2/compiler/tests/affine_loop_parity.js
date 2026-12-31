'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.ok([4, 5, 6].includes(process.argv.length),
    'usage: affine_loop_parity.js BASE_COMPILER CLANG [CANDIDATE_COMPILER [CANDIDATE_EMITTER]]');
const [base, clang, candidate, emitter] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/r05-parity-'));
const file = path.join(work, process.platform === 'win32' ? 'r05.exe' : 'r05');
const source = 'v2/compiler/tests/fixtures/r05/slice-trap-order.kon';
const marker = 'v2/compiler/tests/fixtures/const-func-a6/marker.c';
const hostBridge = process.platform === 'win32' ? '-lshell32' : '-lm';

function run(program, args, env = {}) {
    const result = spawnSync(program, args, { cwd: root, encoding: 'utf8', timeout: 30_000,
        env: { ...process.env, KON_CC: clang, ...env }, windowsHide: true });
    assert.ifError(result.error);
    // A debug build ends a trap with a J2 report; compare the trace before it.
    return { status: result.status, signal: result.signal, stdout: result.stdout.replace(/\r\n/g, '\n'),
        stderr: result.stderr.replace(/\r\n/g, '\n').replace(/^trap: [^\n]*\n(  [^\n]*\n)*/m, '') };
}

const complete = [10, 20, 30, 11, 21, 31, 12, 22, 32];
const cases = [
    { name: 'empty with maximal offset', status: 0, trace: [99] },
    { name: 'last valid element', status: 66, trace: [...complete, 99] },
    { name: 'first column fails', trace: [...complete, 13] },
    { name: 'later access in same iteration fails', trace: [10, 20, 30, 11, 21, 31, 12, 22] },
    { name: 'extreme offset fails after first access', trace: [10, 20] },
    { name: 'masked set and get at the final slot', status: 7, trace: [40, 41, 42] },
    { name: 'clear invalidates masked and dominated bounds', trace: [40, 41, 42] },
    { name: 'dominated increment reaches the signed maximum', status: 7, trace: [51] },
    { name: 'sibling increment preserves signed wrap', status: 0, trace: [50, 51] },
    { name: 'dominated read and guard fallback', status: 40, trace: [] },
    { name: 'masked store under a length guard', mode: 'a', status: 66, trace: [] },
    { name: 'a wider mask still traps', mode: 'b', trace: [] },
    { name: 'assignment invalidates an earlier mask guard', mode: 'c', trace: [] },
    { name: 'normal fill proves both reaching mask assignments', mode: 'd', status: 3, trace: [] },
    { name: 'larger stride produces a shorter list and still traps', mode: 'e', trace: [] },
    { name: 'clear after a complete fill still traps', mode: 'f', trace: [] },
    { name: 'filled list induction upper bound proves read', mode: 'g', status: 46, trace: [] },
    { name: 'swap reuses proved bounds across same-block stores', mode: 'h', status: 40, trace: [] },
    { name: 'clear invalidates earlier same-block swap bounds', mode: 'i', trace: [] },
];
// One of them counts past the largest number, which wraps where nothing checks it.
const baseline = [];
const builds = [[base, []], [base, ['--release']]];
if (candidate) builds.push([candidate, []], [candidate, ['--release']]);
for (const [variant, [compiler, flags]] of builds.entries()) {
    const built = run(compiler, ['build', source, '-o', file, ...flags, '--no-check-overflow', '--link', marker, 'v2/lib/sys.c', hostBridge]);
    assert.equal(built.status, 0, built.stdout + built.stderr);
    for (const [i, test] of cases.entries()) {
        const got = run(file, [test.mode ?? String(i)]);
        assert.equal(got.stdout, '', test.name);
        assert.equal(got.stderr, test.trace.map(value => `${value}\n`).join(''), test.name);
        if ('status' in test) assert.equal(got.status, test.status, test.name);
        else assert.ok(got.signal || got.status !== 0, test.name);
        if (variant === 0) baseline.push(got);
        else assert.deepEqual(got, baseline[i], test.name);
    }
}
fs.unlinkSync(file);
fs.rmSync(file + '.pdb', { force: true });
fs.rmdirSync(work);
if (emitter) {
    const ir = run(emitter, [], { KON_OWN_FILE: path.join(root, source) });
    assert.equal(ir.status, 0, ir.stderr);
    const boundsChecks = ir.stdout.match(/\.index\d+\.ok = icmp ult i64/g) ?? [];
    assert.equal(boundsChecks.length, 15, 'raw IR should omit the guarded, filled-induction, and same-block repeat checks');
    console.log('Perf-1: raw LLVM retains the fifteen remaining bounds checks');
}
console.log(`R05: ${cases.length} pinned observations matched across ${builds.length} builds`);
