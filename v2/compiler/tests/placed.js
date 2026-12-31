'use strict';
// Bodies in place of their calls (placed_v2.kon, TRANSLATION_VALIDATION.md): validating builds the program a
// normal build makes, and each such body is read beside the function it came from.
//   1. bodies.kon with inlining alone, two functions of dead_slot.kon with every pass: the bodies are put in place, all as
//      they should be. (Every pass on bodies.kon costs z3 ten minutes and says nothing more about the bodies.)
//   2. The same broken in every way there is (KON_OPT_FAULT): each body with a loop is refuted, harmless or not, and no
//      broken one is kept. A function that got only bodies without loops is z3's, which may leave the question open.
//   3. A graph that uses what a pass took out is refuted, not "unsupported": fault 31, and dead_slot.kon, whose store
//      `clean` once kept without its address.
//   4. What is not asked again: in leans.kon one fact at the head of a loop was shown with the help of another, which is then
//      found to be wrong. The first has to be asked again, or the broken result counts as proved.
//   5. held_frames.kon: which frames only hold the address of another.
// usage: node v2/compiler/tests/placed.js KON CLANG Z3
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, z3Arg] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/placed.js KON CLANG Z3');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_Z3: path.resolve(z3Arg), KON_BUILD_TIMINGS: '1' };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(process.env.KON_TEST_DIR || path.join(root, 'target'), 'placed-'));

function run(program, args, more = {}, timeout = 400000) {
    const r = spawnSync(program, args, { cwd: root, env: { ...env, ...more }, encoding: 'utf8', timeout, maxBuffer: 1 << 28, windowsHide: true });
    return { status: r.status, out: (r.stdout || '').replace(/\r\n/g, '\n'), err: r.stderr || '' };
}
const loops = 'v2/compiler/tests/fixtures/tv/bodies.kon', dead = 'v2/compiler/tests/fixtures/tv/dead_slot.kon';
function build(source, name, flags, more = {}) {
    const exe = path.join(work, name + '.exe'), log = path.join(work, name + '.log');
    const made = run(kon, ['build', path.join(root, source), '-o', exe, ...flags], { ...more, KON_OPT_VALIDATE_LOG: log });
    assert.equal(made.status, 0, `${name}: ${made.out}${made.err}`);
    const results = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l)) : [];
    // A broken program may go on for ever.
    return { ran: run(exe, [], {}, 20000), results, said: made.out };
}
const validate = ['--kon-opt-validate'];
const only = Object.fromEntries(['PROMOTE', 'SIMPLIFY', 'THREAD', 'HOIST', 'CLEAN', 'FLATTEN', 'SINK', 'CONSTANTS'].map(n => ['KON_OPT_' + n, '0']));
const whole = 'each step of the bodies is where the calls were';

const expected = {};
for (const source of [loops, dead]) expected[source] = build(source, 'plain-' + path.basename(source), ['--release']).ran;

// 1. The bodies as they are.
const alone = build(loops, 'alone', validate, only);
const put = alone.results.filter(l => l.pass === 'inline');
// Three of the program and seven of the report of its stops; the others of the report are built as they are written (Graph.plain).
assert.ok(put.length >= 10, `bodies are put in place: ${JSON.stringify(put)}`);
assert.ok(put.every(l => l.status === 'proved' && l.why === whole), JSON.stringify(put));
assert.deepEqual(alone.ran, expected[loops]);
assert.match(alone.said, /; built otherwise 0 of \d+ functions/);
// With every pass, one function at a time: the others are built as always, so what is asked is what a normal build makes.
// The two that hold a body with a loop, by their names: `f3`, the program's main, and the `main` around it. Numbers move.
const graph = path.join(work, 'dead.graph');
build(dead, 'dead-graph', ['--kon-opt'], { KON_OPT_GRAPH: graph });
const numbers = [...fs.readFileSync(graph, 'utf8').matchAll(/^function (\d+) @(f3|main)$/gm)].map(m => m[1]);
assert.equal(numbers.length, 2, 'the functions of dead_slot.kon');
for (const n of numbers) {
    const one = build(dead, 'dead' + n, validate, { KON_OPT_VALIDATE_ONLY: n });
    assert.ok(one.results.some(l => l.pass === 'inline' && l.why === whole), `dead_slot ${n}: no body with a loop was put in place`);
    assert.deepEqual(one.results.filter(l => l.status !== 'proved'), []);
    assert.deepEqual(one.ran, expected[dead]);
}
console.log(`placed: ${put.length} functions with bodies in place of calls, each step where it was: PASS`);

// 2 and 3. Broken on purpose.
const places = [];
for (const kind of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 31, 33]) {
    const broken = build(loops, 'fault' + kind, validate, { ...only, KON_OPT_FAULT: String(kind), KON_OPT_VALIDATE_BUDGET: '500' });
    const wrong = broken.results.filter(l => l.fault && l.pass === 'inline');
    // z3 was asked when there were rounds, or when it ran out before the first was over.
    const read = wrong.filter(l => l.rounds === 0 && l.status !== 'timeout');
    for (const l of read) assert.equal(l.status, 'refuted', `fault ${kind}: a broken body counts as ${l.status}: ${JSON.stringify(l)}`);
    if (kind === 31) assert.ok(read.length > 0 && read.every(l => /^the graph is not well formed: /.test(l.why)), `fault 31: ${JSON.stringify(read)}`);
    if (kind === 33) assert.ok(read.some(l => /^a way to another block /.test(l.why)), `fault 33: ${JSON.stringify(read)}`);
    if (read.length) places.push(`${kind}: ${read[read.length - 1].why}`);
    assert.deepEqual(broken.ran, expected[loops], `fault ${kind}: a broken body was kept`);
}
assert.ok(places.length >= 8, `only ${places.length} kinds found a place: ${places.join('; ')}`);
console.log(`placed: broken in ${places.length} ways, each refuted and none kept (${places.join('; ')}): PASS`);

// 4. A fact that leant on one that fell.
const leans = 'v2/compiler/tests/fixtures/tv/leans.kon', first = { KON_OPT_INLINE: '0', KON_OPT_VALIDATE_ONLY: '0' };
const sound = build(leans, 'leans', validate, first), leant = build(leans, 'leant', validate, { ...first, KON_OPT_FAULT: '4' });
assert.ok(sound.results.some(l => l.rounds >= 3) && sound.results.every(l => l.status === 'proved'), JSON.stringify(sound.results));
const bent = leant.results.filter(l => l.fault);
assert.ok(bent.some(l => l.rounds >= 3), JSON.stringify(leant.results));
assert.deepEqual(bent.filter(l => l.status === 'proved'), [], 'a result that differs counts as proved');
for (const one of [sound, leant]) assert.deepEqual(one.ran, { status: 0, out: '115\n', err: '' });
console.log(`placed: a fact is asked again when one it leant on falls, ${bent.length} broken results not taken: PASS`);

// 5. The address of a frame, read back from a frame that only holds it (held_in, tv_v2.kon): graphs made by hand.
const held = path.join(work, 'held.exe');
const made = run(kon, ['build', path.join(root, 'v2/compiler/tests/held_frames.kon'), '-o', held, '--link',
    ...['v2/compiler/cli_host.c', 'v2/lib/sys.c', 'v2/runtime/path_bridge.c', 'v2/runtime/host_files.c'].map(f => path.join(root, f)), '-lshell32']);
assert.equal(made.status, 0, made.out + made.err);
const graphs = run(held, []);
assert.equal(graphs.status, 0, graphs.out + graphs.err);
console.log(`placed: ${graphs.out.trim().split('\n').pop()}`);
fs.rmSync(work, { recursive: true, force: true });
