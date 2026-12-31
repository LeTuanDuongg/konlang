'use strict';
// Spec 26.38: struct invariants, old(...) in @ensures, and range types (queued spec 8, phase 2).
//  1. accepted programs run at O0 and --release (and under ASan on Windows);
//  2. a broken invariant traps at its line in debug builds and is gone in --release; old(...) and range checks trap
//     in every build;
//  3. rejected programs give K2-CONTRACT-*, K2-RANGE-* and the J3 codes at the right place;
//  4. release builds with and without @invariant are the same bytes; only unproved range conversions carry a check;
//  5. with Z3, kon ai-prove proves an invariant and an old(...) postcondition, refutes a method that breaks the
//     invariant, and proves a range check the compiler could not.
// usage: node v2/compiler/tests/contracts_ranges.js KON CLANG [Z3]
// spec: 26.48/requires-cond-ensures-r-cond-function-conditions, 26.48/invariant-cond-struct-a-condition-that-holds
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [konArg, clangArg, z3Arg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/contracts_ranges.js KON CLANG [Z3]');
const kon = path.resolve(konArg);
const root = path.resolve(__dirname, '../../..');
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/contracts_ranges');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/contracts-ranges-'));
const env = { ...process.env, KON_CC: path.resolve(clangArg) };
if (z3Arg) env.KON_Z3 = path.resolve(z3Arg);
const windows = process.platform === 'win32';

function run(program, args, more = {}, cwd = root) {
    const r = spawnSync(program, args, { cwd, env: { ...env, ...more }, encoding: 'utf8', timeout: 600000, maxBuffer: 64 << 20, windowsHide: true });
    assert.ifError(r.error);
    return r;
}
function build(file, output, flags = [], more = {}) {
    const exe = path.join(work, output + (windows ? '.exe' : ''));
    const r = run(kon, ['build', file, '-o', exe, ...flags], more);
    assert.equal(r.status, 0, `${output}: ${r.stdout}${r.stderr}`);
    return exe;
}
const fixture = name => path.join(fixtures, name + '.kon');

// 1. Accepted programs.
let builds = 0;
for (const name of ['invariant', 'ranges', 'prove', 'heap', 'ensures-defer']) {
    for (const flags of [[], ['--release']]) {
        const r = run(build(fixture(name), `${name}${flags.length}`, flags), []);
        assert.equal(r.status, 0, `${name} ${flags}: ${r.stdout}${r.stderr}`);
        builds++;
    }
}
if (windows) {
    for (const name of ['invariant', 'ranges', 'heap', 'ensures-defer']) {
        const out = path.join(work, 'asan-' + name);
        fs.mkdirSync(out);
        const exe = path.join(out, name + '.exe');
        const made = run(kon, ['build', fixture(name), '-o', exe, '--sanitize=address']);
        assert.equal(made.status, 0, made.stdout + made.stderr);
        const r = run(exe, []);
        assert.equal(r.status, 0, `${name} under ASan: ${r.stdout}${r.stderr}`);
        builds++;
    }
}

// 2. Checks that fail when the program runs: an assertion report at the contract's line, with Kon frames.
// Release builds keep every check, the invariant's too since a decision of 2026-12-22 (attack round 4, 09).
for (const [name, line, callee, caller, told] of [
    ['invariant-fail', 2, 'Span.shrink', 11, 'invariant `self.low <= self.high`: 0 <= -2 is false'],
    ['old-fail', 4, 'Counter.bump', 9, 'ensures `self.count == old(self.count) + 1`: 2 == 1 is false'],
    ['ensures-defer-fail', 4, 'Counter.bump', 12, 'ensures `self.count == old(self.count) + 1`: 2 == 1 is false'],
    ['range-fail', 4, 'slot', 7, '`n as Slot`: 9 does not fit Slot'],
]) {
    const r = run(build(fixture(name), name), []);
    assert.notEqual(r.status, 0, name);
    const file = path.basename(fixture(name)); // relative to the program's own folder (shown_paths_v2.kon)
    const text = r.stderr.replace(/\r\n/g, '\n');
    assert.ok(text.startsWith(`trap: assertion failed at ${file}:${line}\n  ${told}\n  ${callee} at ${file}:${line}\n  main at ${file}:${caller}\n`), `${name}:\n${text}`);
    const release = run(build(fixture(name), name + '-release', ['--release']), []);
    assert.notEqual(release.status, 0, `${name}: release builds keep the check`);
}

// 3. Rejected programs.
const rejected = [
    ['invariant-target', 'K2-CONTRACT-001', '2:1'],
    ['invariant-type', 'K2-TYPE-002', '2:12'],
    ['invariant-impure', 'K2-CONST-001', '5:12'],
    ['old-requires', 'K2-CONTRACT-001', '2:11'],
    ['old-nested', 'K2-CONTRACT-001', '1:24'],
    ['old-copy', 'K2-CONTRACT-002', '2:20'],
    ['range-literal', 'K2-RANGE-001', '3:19'],
    ['range-constant', 'K2-RANGE-001', '3:13'],
    ['range-empty', 'K2-RANGE-002', '1:28'],
    ['range-float', 'K2-RANGE-002', '1:30'],
    ['range-fit', 'K2-RANGE-002', '1:28'],
    ['range-bound', 'K2-RANGE-002', '1:46'],
    ['range-mix', 'K2-TYPE-002', '4:5'],
    ['range-compound', 'K2-TYPE-002', '4:5'],
];
for (const [name, code, at] of rejected) {
    const r = run(kon, ['check', fixture(name)]);
    const text = r.stdout + r.stderr;
    assert.notEqual(r.status, 0, name);
    assert.ok(text.includes(code + ':') && text.includes(name + '.kon:' + at), `${name}: expected ${code} at ${at}\n${text}`);
}

// 4. What the contracts cost. With the @invariant lines made comments (same lines, same spans), a debug build is not the
// same bytes. Release builds keep the checks too since a decision of 2026-12-22 (attack round 4, finding 09),
// which `invariant-fail` above shows; here every value is a constant, so LLVM may fold the checks of a release build
// away, and its bytes say nothing.
const source = fs.readFileSync(fixture('invariant'), 'utf8');
const plain = path.join(work, 'plain.kon');
const contracted = path.join(work, 'contracted.kon');
fs.writeFileSync(plain, source.replace(/^@invariant\(.*\)$/gm, '// no invariant'));
fs.writeFileSync(contracted, source);
assert.notEqual(fs.readFileSync(plain, 'utf8'), source);
const bytes = exe => fs.readFileSync(exe);
assert.ok(!bytes(build(contracted, 'with-debug')).equals(bytes(build(plain, 'without-debug'))), 'a debug build checks the invariant');
// The backend's text: returns check the invariants, as `postcondition` labels. Since attack round 4 (finding 04) every
// check at a return is one, `@ensures` included, so the build with invariants has more of them than the one without.
function text(file, name) {
    const ll = path.join(work, name + '.ll');
    build(file, name, ['--kon-opt'], { KON_OPT_TEXT: ll });
    return fs.readFileSync(ll, 'utf8');
}
const count = (t, label) => (t.match(new RegExp(`label %${label}\\d`, 'g')) || []).length;
const withText = text(contracted, 'with-ir');
const withoutText = text(plain, 'without-ir');
assert.ok(count(withText, 'postcondition') > count(withoutText, 'postcondition'), 'invariant checks at returns');
assert.ok(count(withText, 'contract') > count(withoutText, 'contract'), 'invariant checks at entry');
// ranges.kon converts six times: (n % 4), (n & 3), a Slot<2>, ((n as u8) & 7) are proved; (n - 10) and
// (cold + 100) are not, so they alone are checked: (n - 10) against its end, (cold + 100) against both, one
// question each, so that a stop can say which end it was (spec 26.129; the machine code asks once again).
const rangeText = text(fixture('ranges'), 'ranges-ir');
assert.equal(count(rangeText, 'range'), 3, 'only the two unproved conversions are checked');

// 5. kon ai-prove.
let proofs = 'skipped (no Z3)';
if (z3Arg) {
    fs.copyFileSync(fixture('prove'), path.join(work, 'prove.kon'));
    const prove = (...args) => {
        // The checks counted below are those of the contracts and ranges, not of overflow.
        const r = run(kon, ['ai-prove', 'prove.kon', ...args, '--no-check-overflow'], {}, work);
        const answer = JSON.parse(r.stdout.slice(r.stdout.indexOf('{"tool"')));
        assert.equal(answer.tool, 'kon ai-prove');
        return answer;
    };
    const all = prove();
    const by = Object.fromEntries(all.results.map(x => [x.function, x]));
    assert.deepEqual(Object.keys(by).sort(), ['shrink', 'widen'], JSON.stringify(all));
    assert.equal(by.widen.status, 'proved', JSON.stringify(by.widen));
    // Both checks at widen's return are obligations: `@ensures` (a `postcondition` check, third attack 2026-12-21) and
    // the invariant, last. None is left as an ordinary check.
    assert.deepEqual(by.widen.checks, { total: 0, never_trap: 0 }, JSON.stringify(by.widen));
    assert.deepEqual(by.widen.obligations.map(o => o.kind), ['ensures', 'ensures'], 'old(self.high) + by, and the invariant');
    assert.equal(by.shrink.status, 'counterexample', JSON.stringify(by.shrink));
    assert.ok(by.shrink.counterexample && by.shrink.counterexample.inputs.by, 'the counterexample names the input');
    const clamp = prove('clamp').results[0];
    assert.deepEqual(clamp.checks, { total: 0, never_trap: 0 }, `n as Slot after n > 3 returned has no check (spec 26.54): ${JSON.stringify(clamp)}`);
    const held = prove('held').results[0];
    assert.deepEqual(held.checks, { total: 1, never_trap: 1 }, `z3 proves the check a var keeps: ${JSON.stringify(held)}`);
    const any = prove('any').results[0];
    assert.deepEqual(any.checks, { total: 1, never_trap: 0 }, `n as Slot may trap: ${JSON.stringify(any)}`);
    // Checks at a return before the last one are obligations; @ensures after a defer is one too (third attack).
    fs.copyFileSync(fixture('prove-ensures'), path.join(work, 'prove-ensures.kon'));
    const more = run(kon, ['ai-prove', 'prove-ensures.kon', '--no-check-overflow'], {}, work);
    const told = JSON.parse(more.stdout.slice(more.stdout.indexOf('{"tool"')));
    const said = Object.fromEntries(told.results.map(x => [x.function, x.status]));
    assert.deepEqual(said, { noop: 'counterexample', raise: 'proved', next: 'counterexample' }, more.stdout);
    proofs = 'widen proved, shrink refuted, a range check proved by z3, false @ensures beside an invariant or after a defer refuted';
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`contracts and ranges: ${builds} builds ran, 4 run-time failures reported, ${rejected.length} rejections pinned, ` +
    `invariants checked in release too, 2 of 6 range conversions checked; ai-prove: ${proofs}`);
