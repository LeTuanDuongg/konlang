'use strict';
// The libraries of extra roadmap X3 (docs/v3/language/TRANSACTIONS.md, ACTORS.md, TEST_CONTEXTS.md, REACTORS.md), and of X2.10 and X2.11 (ISOLATED.md, COWNS.md).
//   - each test program prints the same as O0, --fast-dev, --kon-opt and --release;
//   - programs in testdata/x3/ that break a library's rules are refused; their first line says `// expect: CODE text`;
//     `FILE.kon:{CODE}` in it is the place of the one line of that library file that reads CODE;
//   - programs `NAME-stops-*.kon` there are built and must stop with the text of `// expect: TEXT`;
//   - faults planted in the library must make its test program fail, or the test proves nothing.
// usage: node v2/lib/x3_test.js KON CLANG [--only NAME]
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const [kon, clang] = process.argv.slice(2, 4).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: x3_test.js KON CLANG [--only NAME]');
const only = process.argv[4] === '--only' ? process.argv[5] : '';
const base = { ...process.env, KON_CC: clang };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/x3-libraries-'));
const modes = [[], ['--fast-dev'], ['--kon-opt'], ['--release']];

// faults: [what is broken, file, text, replacement]
const libraries = require('./testdata/x3/libraries.json');

// `sys.kon:{return kon_sys_unix_ms()}` with the line where the library says that, so an edit above it changes nothing here.
const placed = text => text.replace(/(\w+\.kon):\{(.*?)\}/g, (_, file, code) => {
    const lines = fs.readFileSync(path.join(root, 'v2/lib', file), 'utf8').split(/\r?\n/);
    const at = lines.flatMap((line, i) => line.trim() === code ? [i + 1] : []);
    assert.equal(at.length, 1, `${file} says "${code}" on ${at.length} lines, not one`);
    return `${file}:${at[0]}`;
});
function run(exe, args, env = base) {
    return new Promise((resolve, reject) => execFile(exe, args, { cwd: root, env, encoding: 'utf8', timeout: 180000, windowsHide: true },
        (error, stdout, stderr) => {
            if (error && error.code === undefined && !error.killed) { reject(error); return; }
            resolve({ status: error ? error.killed ? 'timeout' : error.code : 0, text: (stdout + stderr).replace(/\r\n/g, '\n') });
        }));
}

const jobs = [];
let programs = 0, refusals = 0, faults = 0;
for (const library of libraries) {
    if (only && library.name !== only) continue;
    const source = path.join(root, 'v2/lib', library.test);
    programs++;
    for (const mode of modes) {
        jobs.push({ name: `${library.name} ${mode.join('') || 'O0'}`, go: async () => {
            const exe = path.join(work, `${library.name}${mode.join('')}.exe`);
            let result = await run(kon, ['build', source, '-o', exe, ...mode]);
            assert.equal(result.status, 0, result.text);
            result = await run(exe, []);
            assert.equal(result.status, 0, `exit ${result.status}: ${result.text}`);
            assert.equal(result.text, library.prints);
        } });
    }
    library.faults.forEach(([what, file, text, replacement], index) => {
        faults++;
        jobs.push({ name: `${library.name} with a fault: ${what}`, go: async () => {
            const original = path.join(root, 'v2/lib', file);
            const code = fs.readFileSync(original, 'utf8').replace(/\r\n/g, '\n');
            assert.equal(code.split(text).length, 2, `the text to break is not in ${file} exactly once: ${text}`);
            const broken = path.join(work, `${library.name}-${index}.kon`);
            fs.writeFileSync(broken, code.replace(text, () => replacement));
            const exe = path.join(work, `${library.name}-fault${index}.exe`);
            let result = await run(kon, ['build', source, '-o', exe], { ...base, KON_SOURCE_OVERLAY: `${original}|${broken}` });
            assert.equal(result.status, 0, `the broken library must still build: ${result.text}`);
            result = await run(exe, []);
            assert.notEqual(result.status, 0, 'the test program did not notice');
        } });
    });
    const folder = path.join(root, 'v2/lib/testdata/x3');
    for (const file of fs.readdirSync(folder).filter(n => n.startsWith(`${library.name}-reject-`)).sort()) {
        refusals++;
        jobs.push({ name: file, go: async () => {
            const program = path.join(folder, file);
            const expect = /^\/\/ expect: (\S+) (.*)$/m.exec(fs.readFileSync(program, 'utf8'));
            assert.ok(expect, 'no "// expect:" line');
            expect[2] = placed(expect[2]);
            const result = await run(kon, ['check', program]);
            assert.notEqual(result.status, 0, 'accepted');
            assert.ok(result.text.includes(`${expect[1]}:`) && result.text.includes(expect[2]), `expected "${expect[1]} ${expect[2]}": ${result.text}`);
        } });
    }
}
for (const library of libraries) {
    if (only && library.name !== only) continue;
    const folder = path.join(root, 'v2/lib/testdata/x3');
    for (const file of fs.readdirSync(folder).filter(n => n.startsWith(`${library.name}-stops-`)).sort()) {
        refusals++;
        jobs.push({ name: file, go: async () => {
            const program = path.join(folder, file), exe = path.join(work, `${file}.exe`);
            const expect = /^\/\/ expect: (.*)$/m.exec(fs.readFileSync(program, 'utf8'));
            assert.ok(expect, 'no "// expect:" line');
            let result = await run(kon, ['build', program, '-o', exe]);
            assert.equal(result.status, 0, result.text);
            result = await run(exe, []);
            assert.ok(result.status !== 0 && result.text.includes(expect[1].trim()), `exit ${result.status}: ${result.text}`);
        } });
    }
}
if (programs === 0) throw Error(`no library is called ${only}`);

const failed = [];
async function worker() {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
        try { await job.go(); } catch (error) { failed.push(`${job.name}: ${String(error.message).split('\n').slice(0, 6).join(' | ')}`); }
    }
}
const checks = jobs.length;
Promise.all(Array.from({ length: Math.min(3, os.cpus().length) }, worker)).then(() => {
    fs.rmSync(work, { recursive: true, force: true });
    if (failed.length > 0) {
        for (const line of failed.sort()) console.error(`FAIL ${line}`);
        console.error(`x3 libraries: ${failed.length} of ${checks} checks failed`);
        process.exit(1);
    }
    console.log(`x3 libraries: ${programs} programs the same in ${modes.length} modes, ${refusals} misuses refused, ${faults} planted faults noticed`);
});
