'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [kon, clang, baseline, packed] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/h4-history-'));
const tests = path.join(work, 'tests');
fs.mkdirSync(tests);
const fixture = path.join(__dirname, 'fixtures/h4');
const replay = path.join(fixture, 'diverge.kon');
const failing = path.join(tests, 'trace_test.kon');
fs.copyFileSync(path.join(fixture, 'trace_test.kon'), failing);
const good = path.join(work, 'pass.kon');
fs.writeFileSync(good, fs.readFileSync(failing, 'utf8').replace('step(100)', 'step(99)'));
const exe = path.join(work, process.platform === 'win32' ? 'program.exe' : 'program');
const env = { ...process.env, KON_CC: clang };

function run(program, args, status, report) {
    const result = spawnSync(program, args, { cwd: work, encoding: 'utf8', timeout: 180000, windowsHide: true,
        env: { ...env, KON_FAILURE_TRACE: report || path.join(work, 'unexpected.json') } });
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stdout + result.stderr);
}
function build(compiler, file, flags) {
    run(compiler, ['build', file, '-o', exe, ...flags], 0);
}
function hash(...fields) {
    const buf = Buffer.alloc(8);
    let h = 14695981039346656037n;
    for (const field of fields) {
        buf.writeBigInt64LE(BigInt(field));
        for (const byte of buf) h = BigInt.asUintN(64, (h ^ BigInt(byte)) * 1099511628211n);
    }
    return h.toString(16).padStart(16, '0');
}
const golden = new Map();
function verify(file, report) {
    const raw = fs.readFileSync(report, 'utf8');
    assert.ok(Buffer.byteLength(raw) <= 65536);
    if (golden.has(file)) assert.equal(raw, golden.get(file));
    golden.set(file, raw);
    const r = JSON.parse(raw);
    if (file === failing) {
        assert.equal(r.tick, 100);
        assert.equal(r.exit, 9);
        assert.equal(r.events.length, 64);
        assert.ok(r.events.some(e => e.kind === 'call' && e.line === 8 && e.file === 'trace_test.kon'));
        assert.ok(r.events.some(e => e.kind === 'branch' && e.line === 2 && e.taken));
    } else {
        assert.equal(r.tick, 507);
        assert.equal(r.exit, 7);
        assert.deepEqual(r.input, { buttons: '1', x: -2, y: 3 });
        assert.equal(r.expected, hash(0, -1016));
        assert.equal(r.actual, hash(507, -1016));
        assert.deepEqual(r.fields, [{ name: 'score', expected: hash(0), actual: hash(507) }]);
        assert.ok(r.events.some(e => e.file === 'diverge.kon' && e.line === 12 && e.taken));
    }
}
for (const mode of ['O0', 'O2']) {
    const flags = mode === 'O0' ? [] : ['--release'];
    for (const [file, status] of [[failing, 9], [replay, 7]]) {
        build(kon, file, flags);
        const plain = fs.readFileSync(exe);
        assert.ok(!plain.includes('kon_failure_'));
        run(exe, [], status);
        if (baseline) {
            build(baseline, file, flags);
            assert.ok(plain.equals(fs.readFileSync(exe)), 'disabled trace changed executable bytes');
        }
        build(kon, file, [...flags, '--trace-failure']);
        for (let i = 0; i < 2; ++i) {
            const report = path.join(work, path.basename(file) + mode + i + '.json');
            run(exe, [], status, report);
            verify(file, report);
        }
    }
    build(kon, good, [...flags, '--trace-failure']);
    run(exe, [], 0);
}
assert.ok(!fs.existsSync(path.join(work, 'unexpected.json')));
// The second pass over ticks 500..999 in a correct seek must not diverge.
build(kon, path.join(fixture, 'combat-replay.kon'),
    ['--release', '--deterministic', '--trace-failure', '--link', path.join(root, 'v2/lib/sys.c')]);
run(exe, [path.join(work, 'combat.krp')], 0);
assert.ok(!fs.existsSync(path.join(work, 'unexpected.json')));
build(kon, path.join(fixture, '../j2/bounds.kon'), ['--trace-failure']);
const trap = path.join(work, 'trap.json');
const failure = spawnSync(exe, [], { cwd: work, env: { ...env, KON_FAILURE_TRACE: trap },
    encoding: 'utf8', timeout: 30000, windowsHide: true });
assert.ifError(failure.error);
assert.notEqual(failure.status, 0);
assert.match(failure.stderr, /bounds\.kon:2/);
const trapped = JSON.parse(fs.readFileSync(trap, 'utf8'));
assert.equal(trapped.exit, -1);
assert.ok(trapped.events.some(e => e.file === 'bounds.kon' && e.line === 6));
run(kon, ['build', good, '-o', exe, '--trace-failure', '--trace-failure'], 2);
if (packed) {
    const report = path.join(work, 'packed.json');
    run(packed, ['test', tests, '--trace-failure'], 1, report);
    verify(failing, report);
}
console.log(`H4 trace: deterministic O0/O2 JSON, tick 507 and field hashes, 64 events, clean success (${work})`);
