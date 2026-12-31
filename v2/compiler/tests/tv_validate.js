'use strict';
// Translation validation of --kon-opt (docs/v3/research/TRANSLATION_VALIDATION.md, Kon 6 gate):
//  1. Programs built with --kon-opt-validate behave as their --release builds, and z3 refutes no pass result of the
//     optimizer as it is: a refutation would be a wrong pass or a wrong semantics, and either must be fixed.
//  2. Each of the 15 deliberate faults (KON_OPT_FAULT, tv_v2.break_graph) is caught by refutation: z3 gives inputs for
//     which the broken result does something else. The program built with the faults and validation still behaves
//     as --release, because no broken result was kept; built with the faults kept unchecked, most programs break.
//  3. Faults 16 and 17 are in what the optimizer is told of callees (kept arguments, returned fields and stored
//     words, opt_v2.kept_params, returned_args, stored_args), which the validator works out on its own: on
//     fixtures/tv/callees.kon each is refuted, the program built with it and validation behaves as --release, and
//     built with it kept unchecked prints something else. The same for fault 19, a load that sinks past a write
//     (opt_v2.sink), on fixtures/tv/sink.kon.
//  4. fixtures/tv/atomics.kon: what stands between atomic operations may change, they and their order may not.
// usage: node v2/compiler/tests/tv_validate.js KON CLANG Z3 [FAULTS like 1,2,3]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, z3Arg, kindsArg, programsArg] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/tv_validate.js KON CLANG Z3 [FAULTS|none] [PROGRAMS]');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_Z3: path.resolve(z3Arg), KON_BUILD_TIMINGS: '1', KON_OPT_VALIDATE_BUDGET: '3000' };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/tv-validate-'));
// One program is built sixteen times here, and most of what the builds ask is the same.
const asked = require('./z3_once')(kon, env, work);
const allKinds = kindsArg === 'none' ? [] : (kindsArg || '1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,19,20').split(',').map(Number);
const kinds = allKinds.filter(k => k < 16);
const calleeKinds = allKinds.filter(k => k >= 16);

function run(program, args, more = {}, timeout = 1800000) {
    return new Promise((resolve, reject) => {
        const child = spawn(program, args, { cwd: work, env: { ...env, ...more }, windowsHide: true });
        let out = '', err = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { err += d; });
        const timer = setTimeout(() => child.kill(), timeout);
        child.on('error', reject);
        child.on('close', status => { clearTimeout(timer); resolve({ status, out, err }); });
        child.stdin.end();
    });
}
async function pool(items, each, size = 4) {
    let next = 0;
    await Promise.all(Array.from({ length: size }, async () => { while (next < items.length) await each(items[next++]); }));
}
const lines = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l)) : [];
async function build(source, name, flags, more = {}) {
    const exe = path.join(work, name + '.exe');
    const made = await run(kon, ['build', path.resolve(root, source), '-o', exe, ...flags], more);
    assert.equal(made.status, 0, `${name}: ${made.out}${made.err}`);
    return { exe, log: made.out };
}

(async () => {
    // 1. The optimizer as it is. A result that is put back makes another function than a build without validation has, and
    // that one is not checked: `most` says of how many functions this may be so. It may shrink, never grow.
    const most = { faults: 7, contracts: 2, math: 5, crypto: 4, callees: 6, sink: 4, bits: 8, high: 5, turns: 5, dead_slot: 5, apart: 1 };
    // The validator reads no vectors, so what a pass makes of a function with vectors is put back. These are counted on their own:
    // one more here is a program that got vectors, and none of them hides a function that `most` is about.
    const vectors = { turns: 29 };
    const apart = [];
    // `apart`: every function on its own, so that its calls stay calls.
    const alone = { KON_OPT_INLINE: '0' };
    const programs = [['faults', 'v2/compiler/tests/fixtures/tv/faults.kon'], ['contracts', 'v2/compiler/tests/fixtures/j3/contracts.kon'],
        ['math', 'v2/compiler/tests/fixtures/prove/math.kon'], ['crypto', 'v2/compiler/tests/fixtures/prove/crypto.kon'],
        ['callees', 'v2/compiler/tests/fixtures/tv/callees.kon'], ['sink', 'v2/compiler/tests/fixtures/tv/sink.kon'], ['bits', 'v2/compiler/tests/fixtures/optimizer/bits.kon'],
        ['high', 'v2/compiler/tests/fixtures/tv/high.kon'], ['turns', 'v2/compiler/tests/fixtures/tv/turns.kon'], ['dead_slot', 'v2/compiler/tests/fixtures/tv/dead_slot.kon'],
        ['apart', 'v2/compiler/tests/fixtures/tv/callees.kon', alone]]
        .filter(([name]) => !programsArg || programsArg.split(',').includes(name) || allKinds.length && ['faults', 'callees', 'sink', 'high'].includes(name));
    const expected = {};
    let results = 0, proved = 0;
    const late = [];
    await pool(programs, async ([name, source, more]) => {
        const plain = await build(source, name + '-O2', ['--release']);
        expected[name] = await run(plain.exe, []);
        const log = path.join(work, name + '.log');
        const made = await build(source, name, ['--kon-opt-validate'], { ...more, KON_OPT_VALIDATE_LOG: log });
        // One known false alarm (TRANSLATION_VALIDATION.md): `shown(flag)`, whose text's frame z3 lets free() read. Its
        // result is not kept. Any other refutation is a wrong pass or a wrong semantics.
        const refuted = lines(log).filter(l => l.status === 'refuted');
        const known = l => name === 'faults' && /^(promote|simplify)$/.test(l.pass) && l.why === 'the same traps' && /^\(\(p0 #b[01]\)\)$/.test(l.counterexample) && l.confirmed === 'unsupported';
        assert.deepEqual(refuted.filter(l => !known(l)), [], `${name}: a pass result was refuted\n${made.log}`);
        assert.ok(refuted.length <= 3, `${name}: the known false alarm is seen ${refuted.length} times`);
        assert.doesNotMatch(made.log, /z3 stopped by the clock/, `${name}: a question z3 never leaves\n${made.log}`);
        assert.match(made.log, /K2-OPT-VALIDATE: .*vacuous 0;/, `${name}: a pass result was vacuous\n${made.log}`);
        const [, other, all] = made.log.match(/; built otherwise (\d+) of (\d+) functions/);
        const wide = new Set(lines(log).filter(l => l.status === 'unsupported' && l.why === 'vectors').map(l => l.function)).size;
        apart.push(`${name} ${other} of ${all}${wide ? ` (${wide} with vectors)` : ''}`);
        if (wide > (vectors[name] || 0)) late.push(`${name}: ${wide} functions have vectors, ${vectors[name] || 0} had`);
        if (+other - wide > most[name]) late.push(`${name}: ${other - wide} of ${all} functions without vectors are built otherwise than without validation, ${most[name]} were`);
        const got = await run(made.exe, []);
        assert.equal(got.status, expected[name].status, name);
        assert.equal(got.out, expected[name].out, name);
        for (const l of lines(log)) { results++; if (l.status === 'proved') proved++; }
    });
    console.log(`tv: ${programs.length} programs match --release with every pass result validated; ${proved} of ${results} pass results proved, none refuted but the known false alarm: PASS`);
    console.log(`tv: functions built otherwise than without validation: ${apart.sort().join(', ')}`);
    // Said at the end, so that a run in which the numbers grew still tells what else is wrong.
    const finish = () => {
        console.log(`tv: ${asked()}`);
        assert.deepEqual(late, []);
        fs.rmSync(work, { recursive: true, force: true });
    };
    if (!allKinds.length) return finish();

    // 2. Faults.
    // z3's limits count work, not time, so each kind is built once: again it would give the same. No broken result is kept.
    const report = [];
    async function fault(kind) {
        const log = path.join(work, `fault${kind}.log`);
        const checked = await build('v2/compiler/tests/fixtures/tv/faults.kon', `fault${kind}`, ['--kon-opt-validate'], { KON_OPT_FAULT: String(kind), KON_OPT_VALIDATE_LOG: log });
        const all = lines(log).filter(l => l.fault);
        const refuted = all.filter(l => l.status === 'refuted');
        assert.ok(refuted.every(l => /^\(\(/.test(l.counterexample) || l.counterexample === ''), 'counterexamples are inputs');
        // z3's counterexamples run again by the reference interpreter (ssa_eval_v2.kon) on both graphs.
        assert.ok(refuted.every(l => l.confirmed !== 'no'), `fault ${kind}: a counterexample the interpreter does not confirm: ${JSON.stringify(refuted.find(l => l.confirmed === 'no'))}`);
        const got = await run(checked.exe, []);
        assert.equal(got.status, expected.faults.status, `fault ${kind}: a broken result was kept`);
        return { kind, all, refuted, confirmed: refuted.filter(l => l.confirmed === 'yes').length, accepted: all.filter(l => l.status === 'proved').length };
    }
    const firsts = {};
    await pool(kinds, async kind => { firsts[kind] = await fault(kind); });
    for (const kind of kinds) {
        const r = firsts[kind];
        assert.ok(r.all.length > 0, `fault ${kind} found no place`);
        assert.ok(r.refuted.length > 0, `fault ${kind}: never refuted: ${JSON.stringify(r.all.slice(0, 3))}`);
        // Kept and never checked, a broken result makes a wrong program, or a later pass of the compiler trips over it.
        const exe = path.join(work, `broken${kind}.exe`);
        const made = await run(kon, ['build', path.resolve(root, 'v2/compiler/tests/fixtures/tv/faults.kon'), '-o', exe, '--kon-opt'], { KON_OPT_VALIDATE: '1', KON_OPT_FAULT: String(kind), KON_OPT_FAULT_KEEP: '1' });
        if (made.status !== 0) assert.match(made.out + made.err, /^trap: /m, `broken${kind}`);
        const wrong = made.status === 0 ? await run(exe, [], {}, 60000) : { status: 'none: the compiler stopped' };
        report.push({ kind, applied: r.all.length, refuted: r.refuted.length, confirmed: r.confirmed, accepted: r.accepted, unchecked: wrong.status, example: r.refuted[0].counterexample });
    }
    // Every kind has a place whose counterexample the interpreter runs, in milliseconds, in faults.kon (functions in
    // parentheses also do it when the passes before them were put back): 1 difference; 2 below, picked, order;
    // 3 below, order; 4 bumped; 5 poke (order, picked, stored); 6 poke (order); 7 picked (a phi made by promote, which z3
    // proves at once); 8 most functions; 9 shifted; 10 negated; 11 widened; 12 stored (its list bounds check); 13 order;
    // 14 poke; 15 remainder. Places in `swapped`, `stored` and `main` also count when they confirm, but z3 needs seconds
    // there, and in the first two z3's inputs often differ only in memory the interpreter does not reproduce.
    const runnable = report.filter(r => r.confirmed > 0).length;
    assert.ok(runnable === report.length, `only ${runnable} of ${report.length} kinds have a counterexample confirmed by running it`);
    for (const r of report) console.log(`fault ${r.kind}: ${r.applied} broken results, ${r.refuted} refuted (${r.confirmed} confirmed by running both graphs; e.g. ${r.example || 'no inputs needed'}), ${r.accepted} proved harmless; unchecked exit ${r.unchecked}`);
    // Fault 12 leaves out a check that the program's own inputs never fail: kept, it changes nothing they show.
    const visible = report.filter(r => r.kind !== 12);
    const changed = visible.filter(r => r.unchecked !== expected.faults.status).length;
    // The first place a fault finds may not touch what main prints for its inputs; at least half must.
    assert.ok(changed >= Math.ceil(visible.length / 2), `only ${changed} of ${visible.length} faults change the program when kept`);
    console.log(`tv: ${report.length} deliberate faults, each caught by refutation, ${runnable} kinds confirmed by running both graphs; ${changed} of them break the program when kept unchecked: PASS`);

    // 3. Faults in what callees are said to do, and in where loads go.
    await pool(calleeKinds, async kind => {
        const program = { 19: 'sink', 20: 'high' }[kind] ?? 'callees';
        const calleeSource = `v2/compiler/tests/fixtures/tv/${program}.kon`, right = expected[program];
        const log = path.join(work, `callee${kind}.log`);
        // 16 and 17 are in what is said of a call, 19 is in a function that is put in place: the calls have to stay.
        const more = kind < 20 ? alone : {};
        const checked = await build(calleeSource, `callee${kind}`, ['--kon-opt-validate'], { ...more, KON_OPT_FAULT: String(kind), KON_OPT_VALIDATE_LOG: log });
        const all = lines(log).filter(l => l.fault);
        const refuted = all.filter(l => l.status === 'refuted');
        assert.ok(refuted.length > 0, `fault ${kind}: never refuted: ${JSON.stringify(all.slice(0, 3))}`);
        assert.ok(refuted.every(l => l.confirmed !== 'no'), `fault ${kind}: a counterexample the interpreter does not confirm`);
        const got = await run(checked.exe, []);
        assert.equal(got.status, right.status, `fault ${kind}: a broken result was kept`);
        assert.equal(got.out, right.out, `fault ${kind}: a broken result was kept`);
        const broken = await build(calleeSource, `callee-broken${kind}`, ['--kon-opt'], { ...more, KON_OPT_VALIDATE: '1', KON_OPT_FAULT: String(kind), KON_OPT_FAULT_KEEP: '1' });
        const wrong = await run(broken.exe, [], {}, 60000);
        assert.ok(wrong.status !== right.status || wrong.out !== right.out, `fault ${kind}: kept unchecked, the program does not change`);
        console.log(`fault ${kind}: ${all.length} results made with it, ${refuted.length} refuted (e.g. ${refuted[0].counterexample}); unchecked the program prints ${JSON.stringify(wrong.out.trim().slice(0, 20))} instead of ${JSON.stringify(right.out.trim())}`);
    });
    console.log(`tv: ${calleeKinds.length} faults in what callees are said to do and in where loads go, each refuted and each changing the program when kept unchecked: PASS`);

    // 4. Atomics: what a pass does around them is proved, and z3 itself refutes it when that is broken.
    const atomics = 'v2/compiler/tests/fixtures/tv/atomics.kon';
    const plain = await run((await build(atomics, 'atomics', ['--release'])).exe, []);
    const graph = path.join(work, 'atomics.graph');
    await build(atomics, 'atomics-graph', ['--kon-opt'], { KON_OPT_GRAPH: graph });
    // The first three functions of the program; the fourth has a loop, where z3 answers "unknown" to a broken one.
    const names = [...fs.readFileSync(graph, 'utf8').matchAll(/^function (\d+) @f\d+$/gm)].map(m => m[1]).slice(0, 4);
    assert.equal(names.length, 4, 'the functions of atomics.kon');
    const jobs = names.map(only => ({ only, kind: '0' }));
    for (const kind of ['4', '5', '6', '14']) for (const only of names.slice(0, 3)) jobs.push({ only, kind });
    const caught = {};
    await pool(jobs, async ({ only, kind }) => {
        const log = path.join(work, `atomics-${kind}-${only}.log`);
        const made = await build(atomics, `atomics-${kind}-${only}`, ['--kon-opt-validate'], { KON_OPT_FAULT: kind, KON_OPT_VALIDATE_ONLY: only, KON_OPT_VALIDATE_LOG: log });
        const got = await run(made.exe, []);
        assert.deepEqual([got.status, got.out], [plain.status, plain.out], `atomics, fault ${kind} in ${only}: a broken result was kept`);
        if (kind === '0') assert.deepEqual(lines(log).filter(l => l.status !== 'proved'), [], `atomics: function ${only}`);
        else caught[kind] = (caught[kind] || 0) + lines(log).filter(l => l.fault && l.status === 'refuted' && l.rounds > 0).length;
    });
    assert.ok(Object.values(caught).every(n => n > 0), `atomics: a kind z3 never refuted: ${JSON.stringify(caught)}`);
    console.log(`tv: every pass result around atomics proved, and refuted by z3 when broken (${Object.entries(caught).map(([k, n]) => `fault ${k}: ${n}`).join(', ')}): PASS`);
    finish();
})().catch(error => { console.error(error); process.exitCode = 1; });
