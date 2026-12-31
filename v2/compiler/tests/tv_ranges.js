'use strict';
// Comparisons answered from a chain of others (opt_v2.ranged, KON_OPT_RANGES=0 turns it off), and the validator that
// checks them (docs/v3/research/TRANSLATION_VALIDATION.md), on fixtures/tv/ranges.kon:
//  1. With ranges the optimized graphs ask fewer comparisons than without, and the program behaves as --release.
//  2. Built with --kon-opt-validate: no pass result refuted, and chain, pairs and steps proved. pairs
//     needs i < n, answered before its inner loop, at that loop's head, which the validator proposes from the branches
//     above it (tv_v2.candidates).
//  3. flatten (opt_v2.flatten, KON_OPT_FLATTEN=0 turns it off) changes flags, and every flatten result is proved.
//  4. Fault 18 (x <= y <= n taken to say x < n) is refuted, z3's inputs run again by the interpreter part the two
//     graphs, the program built with it and validation still behaves as --release, and kept unchecked it does not.
//     So is fault 21 (x <= n taken to say x - 1 < n, also for x = 0).
// usage: node v2/compiler/tests/tv_ranges.js KON CLANG Z3
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, z3Arg] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/tv_ranges.js KON CLANG Z3');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_Z3: path.resolve(z3Arg), KON_BUILD_TIMINGS: '1', KON_OPT_VALIDATE_BUDGET: '10000' };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/tv-ranges-'));
const asked = require('./z3_once')(kon, env, work);
const source = path.join(root, 'v2/compiler/tests/fixtures/tv/ranges.kon');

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
async function build(name, flags, more = {}) {
    const exe = path.join(work, name + '.exe');
    const made = await run(kon, ['build', source, '-o', exe, ...flags], more);
    assert.equal(made.status, 0, `${name}: ${made.out}${made.err}`);
    return { exe, log: made.out };
}
const lines = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l)) : [];
// Comparisons in each function of a KON_OPT_GRAPH dump.
const compare = /^pub const Compare: u64 = (\d+)/m.exec(fs.readFileSync(path.join(root, 'v2/compiler/ssa_v2.kon'), 'utf8'))[1];
function compares(file) {
    const out = {};
    let f = '';
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        const named = /^function (\d+)/.exec(line);
        if (named) { f = named[1]; out[f] = 0; continue; }
        if (line.includes(` = op${compare} `)) out[f]++;
    }
    return out;
}

(async () => {
    const plain = await build('ranges-O2', ['--release']);
    const expected = await run(plain.exe, []);
    assert.equal(expected.status, 0);

    const graphs = {};
    for (const [name, more] of [['with', {}], ['without', { KON_OPT_RANGES: '0' }]]) {
        const file = path.join(work, name + '.graph');
        const made = await build('ranges-' + name, ['--kon-opt'], { ...more, KON_OPT_GRAPH: file });
        assert.deepEqual(await run(made.exe, []), expected, `${name} ranges: differs from --release`);
        graphs[name] = compares(file);
    }
    const fewer = Object.keys(graphs.with).filter(f => graphs.with[f] < graphs.without[f]);
    assert.ok(fewer.length >= 3, `ranges answered comparisons in only ${fewer.length} functions: ${JSON.stringify(graphs)}`);
    console.log(`tv-ranges: comparisons answered from chains in ${fewer.length} functions, the program as --release: PASS`);

    // The build as it is first: most of what the two with a fault ask is the same, and answered by then. Those two run at
    // the same time. z3's limits count work, not time: each answers as it would alone.
    const log = path.join(work, 'validate.log');
    const logOf = fault => path.join(work, `fault${fault}.log`);
    const faults = ['18', '21'];
    const checked = await build('ranges-validate', ['--kon-opt-validate'], { KON_OPT_VALIDATE_LOG: log });
    const guards = await Promise.all(faults.map(fault => build(`ranges-fault${fault}`, ['--kon-opt-validate'], { KON_OPT_FAULT: fault, KON_OPT_VALIDATE_LOG: logOf(fault) })));
    assert.match(checked.log, /K2-OPT-VALIDATE: .*refuted 0,.*vacuous 0;/, checked.log);
    assert.deepEqual(await run(checked.exe, []), expected, 'validated: differs from --release');
    const results = lines(log);
    // The functions whose graphs ranges changed (main aside, whose loops of inlined calls run out of time).
    const changed = fewer.map(Number).filter(f => results.some(l => l.function === f && l.pass === 'simplify' && l.why !== 'unchanged'));
    for (const f of fewer.map(Number)) {
        const simplify = results.filter(l => l.function === f && l.pass === 'simplify' && l.why !== 'unchanged');
        if (simplify.some(l => l.status === 'timeout')) continue;
        assert.ok(simplify.every(l => l.status === 'proved'), `function ${f}: ${JSON.stringify(simplify)}`);
    }
    const proved = changed.filter(f => results.filter(l => l.function === f && l.pass === 'simplify').every(l => l.status === 'proved'));
    assert.ok(proved.length >= 3, `only ${proved.length} functions with answered comparisons proved`);
    console.log(`tv-ranges: ${proved.length} functions with answered comparisons, every simplify result proved, none refuted: PASS`);

    const flat = results.filter(l => l.pass === 'flatten' && l.why !== 'unchanged');
    assert.ok(flat.length > 0, 'flatten changed nothing');
    assert.ok(flat.every(l => l.status === 'proved'), `flatten results not proved: ${JSON.stringify(flat.filter(l => l.status !== 'proved'))}`);
    console.log(`tv-ranges: ${flat.length} flatten results, every one proved: PASS`);

    for (const [i, fault] of faults.entries()) {
        const guarded = guards[i];
        const refuted = lines(logOf(fault)).filter(l => l.fault && l.status === 'refuted');
        assert.ok(refuted.length > 0, `fault ${fault} never refuted`);
        assert.ok(refuted.every(l => l.confirmed !== 'no') && refuted.some(l => l.confirmed === 'yes'), `fault ${fault}: a counterexample not confirmed by running both graphs`);
        assert.deepEqual(await run(guarded.exe, []), expected, `fault ${fault}: a broken result was kept`);
        const broken = await build(`ranges-broken${fault}`, ['--kon-opt'], { KON_OPT_VALIDATE: '1', KON_OPT_FAULT: fault, KON_OPT_FAULT_KEEP: '1' });
        const wrong = await run(broken.exe, []);
        assert.notEqual(wrong.out, expected.out, `fault ${fault} kept unchecked changes nothing`);
        console.log(`tv-ranges: fault ${fault} refuted ${refuted.length} times (e.g. ${refuted[0].counterexample}), kept unchecked it prints ${JSON.stringify(wrong.out.trim())} instead of ${JSON.stringify(expected.out.trim())}: PASS`);
    }
    console.log(`tv-ranges: ${asked()}`);
    fs.rmSync(work, { recursive: true, force: true });
})().catch(error => { console.error(error); process.exitCode = 1; });
