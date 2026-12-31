'use strict';
// Index checks that are proved away in safe code (X6.2; docs/v3/research/TRANSLATION_VALIDATION.md), on fixtures/tv/bounds.kon:
//  1. Read from the trap table of the image: the functions before `near` have no check left, and each one after it
//     exactly the one that can fail. A check that comes back, and one that goes, are both a failure.
//  2. In --fast-dev, --kon-opt, --release and -O0 the program prints the same, and a run past the end stops at the same line,
//     for each of the twelve checks that had to stay.
//  3. `same`, `starts`, `ends_well`, `entry` and `masked` in a program of their own, built with --kon-opt-validate: no pass
//     result refuted, and still no check left, so each result that took one out is proved. The other three are not in it: of
//     a loop that grows a list `promote` is not proved, with X6.2 or without, and their checks stay in such a build.
//  4. KON_OPT_FAULT=32 takes what every pointer leads to for memory that stays as it is, not only what a view lends:
//     refuted in `swapped`, the program built with it and validation behaves as --release, and kept unchecked it does not.
//  5. fixtures/tv/promise.kon: what is promised of a function that nothing calls is not taken for a promise of the one before
//     it. Every mode prints the same. Given to all functions (KON_OPT_FAULT=54) the promise is refuted where one of them
//     writes to what it is lent, and kept unchecked the program prints something else; given to one that writes only in what
//     it calls (55), no program is made.
// usage: node v2/compiler/tests/traps_left.js KON CLANG Z3
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { read } = require('./trap_table_read.js');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, z3Arg] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/traps_left.js KON CLANG Z3');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_Z3: path.resolve(z3Arg), KON_BUILD_TIMINGS: '1', KON_OPT_VALIDATE_BUDGET: '3000' };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/traps-left-'));
const source = path.join(root, 'v2/compiler/tests/fixtures/tv/bounds.kon');
const text = fs.readFileSync(source, 'utf8').split(/\r?\n/);
const choice = path.join(work, 'case.c');
fs.writeFileSync(choice, '#include <stdlib.h>\nint kon_case(void) { const char *s = getenv("KON_CASE"); return s ? atoi(s) : 0; }\n');

const gone = ['same', 'starts', 'ends_well', 'entry', 'masked', 'firsts', 'flat', 'bumped'];
const kept = ['near', 'longer', 'either', 'one_short', 'before_last', 'shrinks', 'shrinks_there', 'not_five', 'shrinks_large', 'shrinks_small', 'unlike', 'share_of'];

function run(program, args, more = {}) {
    const r = spawnSync(program, args, { cwd: work, env: { ...env, ...more }, encoding: 'utf8', windowsHide: true, timeout: 1200000, maxBuffer: 64 << 20 });
    assert.ifError(r.error);
    return { status: r.status, out: r.stdout.replace(/\r\n/g, '\n'), err: r.stderr.replace(/\r\n/g, '\n') };
}
function build(name, flags, more = {}, from = source) {
    const exe = path.join(work, name + '.exe');
    const made = run(kon, ['build', from, '-o', exe, ...flags, ...(from === source ? ['--link', choice] : [])], more);
    assert.equal(made.status, 0, `${name}: ${made.out}${made.err}`);
    return { exe, log: made.out };
}
const lines = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l)) : [];
const plain = r => ({ status: r.status, out: r.out });

// 1. With no function put in place of its call, so that each check stands in its own function.
const apart = build('apart', ['--kon-opt'], { KON_OPT_INLINE: '0' });
const checks = {};
for (const site of read(apart.exe).sites) {
    // Past the end, or a number that does not fit.
    if ((site.kind === 1 || site.kind === 2) && site.trap && /bounds\.kon$/.test(site.trap.path)) (checks[site.trap.name] ??= []).push(site.trap.line);
}
for (const name of gone) assert.deepEqual(checks[name] ?? [], [], `${name}: a check that was proved away is back`);
// A loop that is split has the same check in each of its parts.
for (const name of kept) assert.equal(new Set(checks[name] ?? []).size, 1, `${name}: its check has to stay: ${JSON.stringify(checks[name])}`);
const where = kept.map(name => checks[name][0]);
console.log(`traps-left: ${gone.length} functions without a check, ${kept.length} with the one they need: PASS`);

// 2. The same in every mode, and each run past the end stopped where the check stands.
const modes = [['release', ['--release', '--debug-traps']], ['O0', []], ['fast-dev', ['--fast-dev']], ['kon-opt', ['--kon-opt']]];
let expected = null;
for (const [name, flags] of modes) {
    const made = build(name, flags);
    const said = plain(run(made.exe, []));
    assert.equal(said.status, 0, `${name}: ${said.out}`);
    if (!expected) expected = said;
    assert.deepEqual(said, expected, `${name}: prints something else than --release`);
    for (let i = 0; i < kept.length; i++) {
        const stopped = run(made.exe, [], { KON_CASE: String(i + 1) });
        assert.notEqual(stopped.status, 0, `${name}: ${kept[i]} past the end went on: ${stopped.out}`);
        // What was printed before may still be in its buffer when the program stops.
        assert.ok(expected.out.startsWith(stopped.out), `${name}: ${kept[i]} past the end gave a value: ${stopped.out}`);
        assert.match(stopped.err, new RegExp(`\\b${kept[i]} at [^\\n]*bounds\\.kon:${where[i]}\\b`), `${name}: ${kept[i]} stopped elsewhere: ${stopped.err}`);
    }
}
console.log(`traps-left: the same in ${modes.length} modes, and each of ${kept.length} runs past the end stopped at its line: PASS`);

// 3. Each step of the optimizer that took a check out, proved. `some` is a program of these functions and nothing else.
const whole = text.join('\n');
function some(name, functions, calls) {
    const at = path.join(work, name + '.kon');
    const parts = functions.map(f => {
        const found = new RegExp(`^func ${f}\\(.*(?:\\}|\\{\\n(?: .*\\n)*\\})$`, 'm').exec(whole);
        assert.ok(found, `${f} is not in bounds.kon`);
        return found[0];
    });
    const types = whole.slice(whole.indexOf('struct Pair'), whole.indexOf('// Two lengths'));
    fs.writeFileSync(at, `${types}${parts.join('\n')}\nfunc main() {\n    ${calls.join('\n    ')}\n}\n`);
    return at;
}
const proved = ['same', 'starts', 'ends_well', 'entry', 'masked'];
const few = some('few', proved, [
    'let short: List<u8> = list[1, 2, 3]', 'let long: List<u8> = list[1, 2, 3, 4]',
    'let t = Table { pairs: list[Pair { first: 7, last: 1 }], rows: list[] }',
    'print(same(view short, view long))', 'print(starts(view short, view long))', 'print(ends_well(view short))',
    'print(entry(view t, 1))', 'let one: List<u64> = list[1]', 'print(masked(view one, 511))']);
const log = path.join(work, 'validate.log');
const checked = build('validate', ['--kon-opt-validate'], { KON_OPT_VALIDATE_LOG: log, KON_OPT_INLINE: '0' }, few);
assert.match(checked.log, /K2-OPT-VALIDATE: .*refuted 0,.*vacuous 0;/, checked.log);
assert.deepEqual(plain(run(checked.exe, [])), { status: 0, out: 'false\ntrue\ntrue\n7\n0\n' });
const left = {};
for (const site of read(checked.exe).sites) if (site.kind === 1 && site.trap) left[site.trap.name] = (left[site.trap.name] || 0) + 1;
assert.deepEqual(proved.filter(name => left[name]), [], `a check stays when the build is validated: ${JSON.stringify(left)}`);
const results = lines(log);
console.log(`traps-left: ${results.filter(l => l.status === 'proved').length} of ${results.length} pass results proved, none refuted, no check left in ${proved.length} functions: PASS`);

// 4. What is lent to be changed does not stay.
const changed = some('changed', ['swapped'], ['var pair = Pair { first: 3, last: 10 }', 'print(swapped(edit pair))']);
const right = { status: 0, out: '7\n' };
const faultLog = path.join(work, 'fault.log');
const guarded = build('fault', ['--kon-opt-validate'], { KON_OPT_FAULT: '32', KON_OPT_VALIDATE_LOG: faultLog, KON_OPT_INLINE: '0' }, changed);
const refuted = lines(faultLog).filter(l => l.fault && l.status === 'refuted');
assert.ok(refuted.length > 0, `fault 32 never refuted: ${JSON.stringify(lines(faultLog).filter(l => l.fault))}`);
assert.deepEqual(plain(run(guarded.exe, [])), right, 'fault 32: a broken result was kept');
const broken = build('broken', ['--kon-opt'], { KON_OPT_VALIDATE: '1', KON_OPT_FAULT: '32', KON_OPT_FAULT_KEEP: '1', KON_OPT_INLINE: '0' }, changed);
const wrong = plain(run(broken.exe, []));
assert.notDeepEqual(wrong, right, 'fault 32 kept unchecked changes nothing');
console.log(`traps-left: fault 32 refuted ${refuted.length} times, kept unchecked the program prints ${JSON.stringify(wrong.out)} instead of ${JSON.stringify(right.out)}: PASS`);

// 5. A promise holds for the function it names, or for none.
const promise = path.join(root, 'v2/compiler/tests/fixtures/tv/promise.kon');
const truth = { status: 0, out: '710 2018 12 17 18 5 35\n' };
for (const [name, flags] of [...modes, ['plain', ['--kon-opt', '--no-debug-traps']]]) {
    for (const inline of ['1', '0']) assert.deepEqual(plain(run(build(`promise-${name}`, flags, { KON_OPT_INLINE: inline }, promise).exe, [])), truth, `promise.kon ${name}`);
}
// The promise names a function that nothing calls, and does not keep it in the program for that.
const graph = path.join(work, 'promise.graph');
build('promise-graph', ['--kon-opt'], { KON_OPT_INLINE: '0', KON_OPT_GRAPH: graph }, promise);
assert.equal(fs.readFileSync(graph, 'utf8').match(/^function \d+ @f\d+(\.sret)?\r?$/gm).length, 5, 'moved, on, handed, spread and main, and no other');
const lentLog = path.join(work, 'lent.log');
const given = { KON_OPT_FAULT: '54', KON_OPT_INLINE: '0' };
const held = build('lent', ['--kon-opt-validate'], { ...given, KON_OPT_VALIDATE_LOG: lentLog }, promise);
const denied = lines(lentLog).filter(l => l.status === 'refuted' && /writes? to memory said to stay as it is/.test(l.why));
// Where the function writes itself, where it does so to an address that a loop chose, and where only what it calls writes.
for (const kind of [/not well formed: a write to/, /^a write to/, /^a call that writes to/]) assert.ok(denied.some(l => kind.test(l.why)), `fault 54 not refuted for ${kind}: ${JSON.stringify(lines(lentLog).filter(l => l.status !== 'proved'))}`);
assert.deepEqual(plain(run(held.exe, [])), truth, 'fault 54: a broken result was kept');
const lent = plain(run(build('lent-kept', ['--kon-opt'], { ...given, KON_OPT_VALIDATE: '1', KON_OPT_FAULT_KEEP: '1' }, promise).exe, []));
assert.notDeepEqual(lent, truth, 'fault 54 kept unchecked changes nothing');
const none = run(kon, ['build', promise, '-o', path.join(work, 'none.exe'), '--kon-opt'], { ...given, KON_OPT_FAULT: '55', KON_OPT_VALIDATE: '1', KON_OPT_FAULT_KEEP: '1' });
assert.notEqual(none.status, 0, 'fault 55: a program was made');
assert.match(none.out, /K2-OPT: @\S+ writes to memory said to stay as it is/, none.out);
console.log(`traps-left: a promise on the wrong function refuted ${denied.length} times, kept unchecked the program prints ${JSON.stringify(lent.out)}, and one broken in a call makes no program: PASS`);
fs.rmSync(work, { recursive: true, force: true });
