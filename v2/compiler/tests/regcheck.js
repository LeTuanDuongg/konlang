'use strict';
// The register allocator's checker (v2/compiler/regcheck_v2.kon, KON_RA_CHECK=1): reads what the allocator made of every
// function and refuses the build when a use may find something else than the value the graph names.
//  1. It accepts the programs, and random ones, and they behave as their --release builds.
//  2. It refuses each fault planted in the allocator's result (KON_RA_FAULT):
//       register   a value in the register of another that is still needed
//       reload     a load from the frame left out
//       store      a store to the frame left out
//       kept       a register of the caller that the prologue does not save
//       again      a load made again past a write that may have changed what it reads
//       spills     a place in the frame given again while its value is needed
//       index      an address with two indexes (`xs[k].b[m]` was read as `xs[k].b[0]` until 2026-12-22)
//       sum        a sum that is part of an address with an operand still in memory (it broke kon-ar.exe on 2026-12-22)
//       back       a number changed in memory (`add [m], x`) that was loaded before something else was written there
//       saves      a register that a call destroys, stored before the call and not loaded after it
//       widened    a number shortened in its own register while it is still needed whole
//       count      a mask left out before a shift that is not the one the processor applies itself
// usage: node v2/compiler/tests/regcheck.js KON CLANG [RANDOM_PROGRAMS [FIRST_SEED]]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const gen = require('../../fuzz/gen.js');
const floats = require('./fixtures/fast-dev/float_gen.js');

assert.equal(process.platform, 'win32', '--kon-opt builds run on Windows');
const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, countArg = '20', seedArg = '21000'] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/regcheck.js KON CLANG [RANDOM_PROGRAMS [FIRST_SEED]]');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_RA_CHECK: '1' };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/regcheck-'));
const fixtures = 'v2/compiler/tests/fixtures';

function run(program, args, more = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(program, args, { cwd: work, env: { ...env, ...more }, windowsHide: true });
        let out = '', err = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { err += d; });
        const timer = setTimeout(() => child.kill(), 120000);
        child.on('error', reject);
        child.on('close', (status, signal) => { clearTimeout(timer); resolve({ status: signal ?? status, out, err }); });
        child.stdin.end();
    });
}
async function pool(items, each) {
    let next = 0;
    await Promise.all(Array.from({ length: 6 }, async () => { while (next < items.length) await each(items[next++]); }));
}
async function build(source, name, flag, extra = [], more = {}) {
    const exe = path.join(work, name + '.exe');
    const made = await run(kon, ['build', path.resolve(root, source), '-o', exe, flag, ...extra.map(x => (x.startsWith('-') ? x : path.resolve(root, x)))], more);
    return { exe, status: made.status, log: made.out + made.err };
}
const drop = (...files) => { for (const f of files) for (const end of ['', '.pdb']) fs.rmSync(f + end, { force: true }); };
async function same(source, name, extra) {
    const wanted = await build(source, name + '-O2', '--release', extra), made = await build(source, name, '--kon-opt', extra);
    assert.equal(wanted.status, 0, wanted.log);
    assert.equal(made.status, 0, `${name}: refused\n${made.log}`);
    assert.ok(!made.log.includes('KON-RA-CHECK'), made.log);
    // Only --kon-opt says where a program stopped.
    const got = await run(made.exe, []), right = await run(wanted.exe, []);
    assert.deepEqual([got.status, got.out], [right.status, right.out], `${name}: differs from --release`);
    drop(made.exe, wanted.exe);
}

(async () => {
    const programs = [['reads', `${fixtures}/optimizer/order.kon`], ['loops', `${fixtures}/optimizer/loops.kon`], ['bits', `${fixtures}/optimizer/bits.kon`], ['asks', `${fixtures}/optimizer/asks.kon`], ['address', `${fixtures}/optimizer/address.kon`], ['back', `${fixtures}/optimizer/back.kon`], ['brief', `${fixtures}/optimizer/brief.kon`], ['down', `${fixtures}/tv/down.kon`], ['pairs', `${fixtures}/simd/pairs.kon`], ['high', `${fixtures}/tv/high.kon`], ['turns', `${fixtures}/tv/turns.kon`], ['abi', `${fixtures}/fast-dev/abi.kon`],
        ['float-abi', `${fixtures}/fast-dev/float-abi.kon`], ['floats', `${fixtures}/fast-dev/floats.kon`], ['lanes', `${fixtures}/simd/lanes.kon`, ['--link', 'v2/compiler/tests/simd_bits.c']],
        ['values', `${fixtures}/phase2/values.kon`], ['dyn', `${fixtures}/phase3/dyn.kon`], ['generators', `${fixtures}/phase3/generators.kon`],
        ['closures', `${fixtures}/phase3/context-closures.kon`], ['scoped', `${fixtures}/alias-scopes/scoped.kon`], ['physics3d', 'v2/lib/physics3d_test.kon'],
        ['json', 'v2/lib/json_test.kon'], ['crypto', 'v2/lib/crypto_test.kon', ['--link', 'v2/lib/sys.c']], ['deflate', 'v2/lib/compress_test.kon', ['--link', 'v2/lib/sys.c']]];
    await pool(programs, ([name, source, extra]) => same(source, name, extra));
    console.log(`regcheck: ${programs.length} programs accepted, each as its --release build: PASS`);

    const features = new Set(Array.isArray(gen.FEATURES) ? gen.FEATURES : Object.keys(gen.FEATURES));
    await pool(Array.from({ length: Number(countArg) }, (_, i) => i), async i => {
        const seed = Number(seedArg) + (i >> 1), name = `${i & 1 ? 'float' : 'seed'}-${seed}`, file = path.join(work, name + '.kon');
        fs.writeFileSync(file, i & 1 ? floats(seed) : gen.generate(seed, new Set(), features).kon);
        await same(file, name, []);
        fs.rmSync(file);
    });
    console.log(`regcheck: ${countArg} random programs from seed ${seedArg} accepted: PASS`);

    // What the checker says of each: the fault is planted wherever a function has a place for it.
    const faults = { register: 10, reload: 5, store: 5, kept: 10, again: 1, spills: 5, index: 1, sum: 1, back: 1, saves: 10, widened: 5, count: 1, counts: 10 };
    const jobs = [], found = {}, said = {};
    for (const fault of Object.keys(faults)) {
        found[fault] = 0;
        for (const p of programs) jobs.push([fault, ...p]);
    }
    await pool(jobs, async ([fault, name, source, extra]) => {
        const made = await build(source, `${name}-${fault}`, '--kon-opt', extra, { KON_RA_FAULT: fault });
        const line = /KON-RA-CHECK: function \d+: ([^\r\n]+)/.exec(made.log);
        assert.equal(made.status !== 0, line !== null, `${name} with ${fault}: ${made.log}`);
        if (line) {
            found[fault]++;
            said[fault] = line[1];
        }
        drop(made.exe);
    });
    for (const [fault, least] of Object.entries(faults)) {
        assert.ok(found[fault] >= least, `the planted fault ${fault} was refused in ${found[fault]} programs only`);
        console.log(`regcheck: planted fault ${fault} refused in ${found[fault]} of ${programs.length} programs (${said[fault]}): PASS`);
    }
    fs.rmSync(work, { recursive: true, force: true });
})().catch(error => { console.error(error); process.exitCode = 1; });
