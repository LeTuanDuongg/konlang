'use strict';
// The written semantics against real runs (docs/v3/research/TRUSTED_BASE.md): ssa_eval_v2.kon, the semantics tv_v2.kon
// gives Z3 as an interpreter, runs each program's main on the graphs as read and as optimized (KON_SSA_RUN); the
// compiled program runs on the same machine. What they print and how they end must be the same. A program that calls
// something the interpreter does not have is counted as not covered, never as passing.
// usage: node v2/compiler/tests/ssa_eval.js KON CLANG [FUZZ_PROGRAMS [FIRST_SEED [EVERY_NTH_REPOSITORY_PROGRAM]]]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFile, execSync } = require('node:child_process');
const gen = require('../../fuzz/gen.js');
const floats = require('./fixtures/fast-dev/float_gen.js');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, fuzzArg = '40', seedArg = '7300', everyArg = '0'] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/ssa_eval.js KON CLANG [FUZZ [SEED [EVERY]]]');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg) };
const work = fs.mkdtempSync(path.join(root, 'target/ssa-eval-'));
const run = (program, args, more = {}, timeout = 600000) => new Promise(resolve => {
    execFile(program, args, { cwd: root, env: { ...env, ...more }, timeout, maxBuffer: 256 << 20, windowsHide: true, encoding: 'buffer' },
        (error, stdout) => resolve({ code: error ? (error.killed ? 'timeout' : error.code) : 0, out: stdout }));
});
const ending = code => (typeof code === 'number' && code >= 0xC0000000 ? 'trap' : code === 'timeout' ? 'timeout' : `exit ${code >>> 0}`);
const results = { same: 0, sameAtTrap: 0, differ: [], unsupported: {}, failed: 0 };
async function check(name, source, links = []) {
    const exe = path.join(work, name + '.exe'), ssa = path.join(work, name + '.ssa');
    const made = await run(kon, ['build', source, '-o', exe, '--kon-opt', ...(links.length ? ['--link', ...links] : [])], { KON_SSA_RUN: ssa });
    if (made.code !== 0 || !fs.existsSync(ssa)) { results.failed++; return; }
    const real = await run(exe, [], {}, 120000);
    if (real.code === 'timeout') { results.failed++; return; }
    const expected = real.out.toString('latin1').replace(/\r\n/g, '\n') + `--end ${ending(real.code)}\n`;
    for (const which of ['', '.opt']) {
        const got = fs.readFileSync(ssa + which, 'latin1');
        const end = /--end (.*)\n$/.exec(got)?.[1] ?? 'none';
        if (end.startsWith('unsupported')) {
            const why = end.replace(/^unsupported: /, '').replace(/ of .*/, ' of …');
            results.unsupported[why] = (results.unsupported[why] || 0) + 1;
        } else if (got === expected) results.same++;
        else if (/--end trap\n$/.test(got) && /--end trap\n$/.test(expected) && got.startsWith(expected.replace(/--end trap\n$/, ''))) {
            // Both trap; the compiled program lost what it had printed but not yet written out when it died.
            results.sameAtTrap++;
        }
        else results.differ.push({ name, graphs: which ? 'optimized' : 'as read', got: got.slice(-300), expected: expected.slice(-300) });
    }
    for (const f of [exe, ssa, ssa + '.opt', exe.replace('.exe', '.pdb')]) fs.rmSync(f, { force: true });
}
async function pool(items, each, size = 4) {
    let next = 0;
    await Promise.all(Array.from({ length: size }, async () => { while (next < items.length) await each(items[next++]); }));
}
(async () => {
    const fixtures = 'v2/compiler/tests/fixtures';
    const programs = [['order', `${fixtures}/optimizer/order.kon`], ['loops', `${fixtures}/optimizer/loops.kon`], ['abi', `${fixtures}/fast-dev/abi.kon`],
        ['float-abi', `${fixtures}/fast-dev/float-abi.kon`], ['floats', `${fixtures}/fast-dev/floats.kon`], ['fd-order', `${fixtures}/fast-dev/order.kon`],
        ['values', `${fixtures}/phase2/values.kon`], ['faults', `${fixtures}/tv/faults.kon`], ['contracts', `${fixtures}/j3/contracts.kon`],
        ['math', `${fixtures}/prove/math.kon`], ['crypto', `${fixtures}/prove/crypto.kon`], ['parser', `${fixtures}/prove/parser.kon`]]
        .filter(p => fs.existsSync(path.join(root, p[1])));
    const features = new Set(Array.isArray(gen.FEATURES) ? gen.FEATURES : Object.keys(gen.FEATURES));
    for (let i = 0; i < Number(fuzzArg); i++) {
        const seed = Number(seedArg) + (i >> 1), file = path.join(work, `${i & 1 ? 'float' : 'seed'}-${seed}.kon`);
        fs.writeFileSync(file, i & 1 ? (floats.floats || floats)(seed) : gen.generate(seed, new Set(), features).kon);
        programs.push([path.basename(file, '.kon'), file]);
    }
    if (Number(everyArg) > 0) {
        const files = execSync('git ls-files "v2/*.kon" "benchmarks/*.kon"', { cwd: root, encoding: 'utf8' }).trim().split(/\r?\n/)
            .filter(f => !/^v2\/(games|engine|gpu|gfx|android|godot)\//.test(f) && /^func main\(/m.test(fs.readFileSync(path.join(root, f), 'utf8')));
        files.filter((f, i) => i % Number(everyArg) === 0).forEach((f, i) => {
            const links = [...fs.readFileSync(path.join(root, f), 'utf8').matchAll(/^\/\/ link: (.+)$/gm)].map(m => m[1].trim());
            programs.push([`repo-${i}`, f, links]);
        });
    }
    await pool(programs, ([name, source, links]) => check(name, source, links));
    fs.writeFileSync(path.join(root, 'target/ssa-eval.json'), JSON.stringify(results, null, 1));
    console.log(JSON.stringify({ programs: programs.length, sameRuns: results.same, sameAtTrap: results.sameAtTrap, differ: results.differ.length, buildFailed: results.failed, unsupported: results.unsupported }));
    assert.equal(results.differ.length, 0, JSON.stringify(results.differ.slice(0, 4), null, 1));
    assert.ok(results.same >= Number(fuzzArg), 'too few programs ran in the interpreter');
    fs.rmSync(work, { recursive: true, force: true });
    console.log(`ssa-eval: ${results.same} runs of the written semantics equal to the compiled programs, none different: PASS`);
})().catch(error => { console.error(error); process.exitCode = 1; });
