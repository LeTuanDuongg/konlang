'use strict';
// Every test program of std, v2/lib/*_test.kon, built with `--kon-opt` does what it does built with `--fast-dev`: the
// same exit code, which is 0, and the same text. fast_dev_v2.kon translates each step as it stands and knows nothing of
// the others, so it is the measure for what the optimizer makes of them. On 2026-12-23 six of these ended wrong
// (docs/v3/research/KON_OPTIMIZER.md, "A promise on the wrong function") and nothing ran them that way.
// usage: node v2/compiler/tests/std_modes.js KON CLANG [NAME...]     NAME: only these, as `nbt`
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const [kon, clang, ...names] = process.argv.slice(2);
if (!kon || !clang) throw Error('usage: std_modes.js KON CLANG [NAME...]');
const compiler = path.resolve(kon);
const env = { ...process.env, KON_CC: path.resolve(clang) };
const lib = path.join(root, 'v2/lib');
// What two of them need besides std.
const links = { simd: ['--link', path.join(root, 'v2/compiler/tests/simd_bits.c')], tweak: ['--link', path.join(root, 'v2/lib/tweak.c')] };
// They are given a compiler and make programs themselves; their own gate rows run them.
const apart = new Set(['lanes_f64']);
const work = fs.mkdtempSync(path.join(process.env.KON_TEST_DIR || path.join(root, 'target'), 'std-modes-'));
// They run there, where some write files; one reads pictures by their place in the repository.
fs.cpSync(path.join(lib, 'testdata'), path.join(work, 'v2/lib/testdata'), { recursive: true });

function run(exe, args, timeout, more = {}) {
    return new Promise(done => execFile(exe, args, { cwd: work, env: { ...env, ...more }, encoding: 'utf8', timeout, windowsHide: true, maxBuffer: 1 << 26 },
        (error, out, err) => done({ end: !error ? 0 : error.killed ? `no end in ${timeout / 1000} s` : error.code, text: (out + err).replace(/\r\n/g, '\n') })));
}
async function made(name, mode, more) {
    const exe = path.join(work, `${name}${mode}.exe`);
    const built = await run(compiler, ['build', path.join(lib, `${name}_test.kon`), '-o', exe, mode, ...(links[name] || [])], 300000, more);
    if (built.end !== 0) return { end: `not built: ${built.text.trim().slice(0, 300)}`, text: '' };
    const said = await run(exe, [], 120000);
    return { ...said, exe };
}
async function main() {
    const all = (names.length ? names : fs.readdirSync(lib).filter(f => f.endsWith('_test.kon')).map(f => f.slice(0, -9)).filter(name => !apart.has(name))).sort();
    const wrong = [], unsteady = [];
    let next = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
        while (next < all.length) {
            const name = all[next++];
            const plain = await made(name, '--fast-dev');
            const fast = await made(name, '--kon-opt');
            if (plain.end !== 0) wrong.push(`${name}: --fast-dev ends ${plain.end}`);
            if (fast.end !== plain.end) wrong.push(`${name}: --kon-opt ends ${fast.end}, --fast-dev ${plain.end}`);
            else if (fast.text !== plain.text) {
                // One that says something else each time (a clock, an address) has only its end to compare.
                const again = await run(plain.exe, [], 120000);
                if (again.text === plain.text) wrong.push(`${name}: --kon-opt prints ${JSON.stringify(fast.text.slice(-200))}, --fast-dev ${JSON.stringify(plain.text.slice(-200))}`);
                else unsteady.push(name);
            }
        }
    }));
    // The mistake itself, planted: every pointer is said to lead to what stays as it is, and nothing refuses it.
    if (!names.length) {
        const planted = await made('nbt', '--kon-opt', { KON_OPT_FAULT: '54', KON_OPT_FAULT_KEEP: '1', KON_OPT_VALIDATE: '1' });
        if (planted.end === 0 || /^not built/.test(planted.end)) wrong.push(`nbt with fault 54 kept ends ${planted.end}: this suite would not see it`);
    }
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
    for (const line of wrong.sort()) console.log(`FAIL ${line}`);
    if (wrong.length > 0) { process.exitCode = 1; return; }
    if (all.length < (names.length || 100)) throw Error(`only ${all.length} programs`);
    console.log(`std-modes: ${all.length} test programs of std end 0 and say the same with --kon-opt as with --fast-dev` +
        `${unsteady.length ? ` (only the end compared: ${unsteady.sort().join(', ')})` : ''}: PASS`);
}
main();
