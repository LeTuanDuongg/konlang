'use strict';
// Runs a folder of programs whose first lines say what must happen to each (narrowing.js, tailcall.js; five more folders are asked by expected_programs.kon):
//   // expect: reject K2-CODE text   `kon check` refuses it with that code and text
//   // expect: run out               it prints `out` (\n for a new line) as O0, --fast-dev, --kon-opt and --release
//   // expect: stop LINE             a check fails as it runs: all four stop, the first three naming LINE
//   // prove: yes|no                 whether `kon build --prove` proves it
// `extra` are more jobs, { name, go(work) }. A failure prints FAIL lines and exits 1; in a planted-fault run
// (KON_TEST_DIR, verify_mutants.js) the first one is enough.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const modes = [[], ['--fast-dev'], ['--kon-opt'], ['--release']];
const [kon, clang, z3] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error(`usage: ${path.basename(process.argv[1])} KON CLANG [Z3]`);
const env = { ...process.env, KON_CC: clang, ...(z3 && { KON_Z3: z3 }) };

function run(exe, args, { timeout = 180000, more = {} } = {}) {
    return new Promise((resolve, reject) => execFile(exe, args, { cwd: root, env: { ...env, ...more }, encoding: 'utf8', timeout, windowsHide: true },
        (error, stdout, stderr) => {
            if (error && (typeof error.code !== 'number' || error.killed)) { reject(error); return; }
            resolve({ status: error ? error.code : 0, text: (stdout + stderr).replace(/\r\n/g, '\n') });
        }));
}

async function programs(name, extra = []) {
    const target = process.env.KON_TEST_DIR || path.join(root, 'target');
    fs.mkdirSync(target, { recursive: true });
    const work = fs.mkdtempSync(path.join(target, `${name}-`));
    const folder = path.join(root, 'v2/compiler/tests/fixtures', name);
    const counts = { reject: 0, run: 0, stop: 0, yes: 0, no: 0 };
    const jobs = [];
    for (const file of fs.readdirSync(folder).filter(n => n.endsWith('.kon')).sort()) {
        const title = file.replace(/\.kon$/, '');
        const source = path.join(folder, file);
        const text = fs.readFileSync(source, 'utf8');
        const expect = /^\/\/ expect: (reject|run|stop) (.*?)\r?$/m.exec(text);
        assert.ok(expect, `${file}: no "// expect:" line`);
        const [, kind, detail] = expect;
        counts[kind]++;
        if (kind === 'reject') {
            jobs.push({ name: title, go: async () => {
                const [code, ...words] = detail.split(' ');
                const result = await run(kon, ['check', source]);
                assert.notEqual(result.status, 0, `accepted: ${result.text}`);
                assert.ok(result.text.includes(`${code}:`) && result.text.includes(words.join(' ')), `expected "${detail}": ${result.text}`);
                // `// also: TEXT`: said too, a file by its name alone.
                const said = result.text.replace(/\S*[\\/](?=[\w-]+\.kon:\d)/g, '');
                for (const [, more] of text.matchAll(/^\/\/ also: (.*?)\r?$/gm)) assert.ok(said.includes(more), `expected "${more}": ${said}`);
            } });
            continue;
        }
        for (const mode of modes) {
            jobs.push({ name: `${title} ${mode.join('') || 'O0'}`, go: async () => {
                const exe = path.join(work, `${title}${mode.join('')}.exe`);
                let result = await run(kon, ['build', source, '-o', exe, ...mode]);
                assert.equal(result.status, 0, result.text);
                // A check that is not made can go round for ever.
                result = await run(exe, [], { timeout: 20000 });
                if (kind === 'stop') {
                    assert.notEqual(result.status, 0, `it went on: ${result.text}`);
                    if (mode[0] !== '--release') assert.ok(result.text.split('\n').some(l => l.startsWith('trap: ') && l.endsWith(` at ${path.basename(source)}:${detail}`)), result.text);
                    return;
                }
                assert.equal(result.status, 0, `exit ${result.status}: ${result.text}`);
                assert.equal(result.text, detail.replace(/\\n/g, '\n'));
            } });
        }
        const prove = /^\/\/ prove: (yes|no)\r?$/m.exec(text);
        if (!prove) continue;
        if (!z3) throw Error(`${file} needs Z3`);
        counts[prove[1]]++;
        jobs.push({ name: `${title} --prove`, go: async () => {
            const result = await run(kon, ['build', source, '-o', path.join(work, `${title}-proved.exe`), '--prove']);
            if (prove[1] === 'yes') assert.equal(result.status, 0, result.text);
            else assert.ok(result.status !== 0 && result.text.includes('K2-PROVE-001:'), result.text);
        } });
    }
    jobs.push(...extra);
    let failed = 0;
    const worker = async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
            try { await job.go(work); } catch (error) {
                failed++;
                console.log(`FAIL ${job.name}: ${error.message}`);
                if (process.env.KON_TEST_DIR) { console.error(`AssertionError ${job.name}`); return; }
            }
        }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
    if (failed) process.exitCode = 1;
    return failed ? null : counts;
}
module.exports = { programs, run, kon, root };
