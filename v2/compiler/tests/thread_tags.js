'use strict';
// X3.1 thread tags (@no_blocking, @render_thread, @audio_thread) and X3.2 callback effects
// (docs/v3/language/THREAD_TAGS.md). The programs are in fixtures/thread-tags/; the first line of each says what must
// happen to it:
//   // expect: reject K2-CODE text   `kon check` refuses it with that code and text
//   // expect: run out               it builds and prints `out` (\n for a new line) as O0, --fast-dev, --kon-opt and --release
// A few refused programs are built in the four modes too: no mode may skip the check.
// usage: node v2/compiler/tests/thread_tags.js KON CLANG
// spec: 26.45/render-thread-no-blocking-and-audio-thread, 26.48/no-blocking-render-thread-audio-thread-function
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: thread_tags.js KON CLANG');
const base = { ...process.env, KON_CC: clang };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/thread-tags-'));
const folder = path.join(root, 'v2/compiler/tests/fixtures/thread-tags');
const modes = [[], ['--fast-dev'], ['--kon-opt'], ['--release']];
const everyMode = ['reject-direct', 'reject-dyn', 'reject-callback-forward', 'reject-function-field'];

function run(exe, args, env = base) {
    return new Promise((resolve, reject) => execFile(exe, args, { cwd: root, env, encoding: 'utf8', timeout: 180000, windowsHide: true },
        (error, stdout, stderr) => {
            if (error && (typeof error.code !== 'number' || error.killed)) { reject(error); return; }
            resolve({ status: error ? error.code : 0, text: (stdout + stderr).replace(/\r\n/g, '\n') });
        }));
}

const jobs = [];
const counts = { reject: 0, run: 0 };
for (const file of fs.readdirSync(folder).filter(n => n.endsWith('.kon')).sort()) {
    const name = file.replace(/\.kon$/, '');
    const source = path.join(folder, file);
    const expect = /^\/\/ expect: (reject|run) (.*)$/m.exec(fs.readFileSync(source, 'utf8'));
    assert.ok(expect, `${file}: no "// expect:" line`);
    const [, kind, detail] = expect;
    counts[kind]++;
    if (kind === 'reject') {
        const [code, ...words] = detail.split(' ');
        const refused = result => {
            assert.notEqual(result.status, 0, `accepted: ${result.text}`);
            assert.ok(result.text.includes(`${code}:`) && result.text.includes(words.join(' ')), `expected "${detail}": ${result.text}`);
        };
        jobs.push({ name, go: async () => refused(await run(kon, ['check', source])) });
        if (everyMode.includes(name)) {
            for (const mode of modes) {
                jobs.push({ name: `${name} ${mode.join('') || 'O0'}`,
                    go: async () => refused(await run(kon, ['build', source, '-o', path.join(work, `${name}${mode.join('')}.exe`), ...mode])) });
            }
        }
        continue;
    }
    for (const mode of modes) {
        const label = `${name} ${mode.join('') || 'O0'}`;
        jobs.push({ name: label, go: async () => {
            const exe = path.join(work, `${name}${mode.join('')}.exe`);
            let result = await run(kon, ['build', source, '-o', exe, ...mode]);
            assert.equal(result.status, 0, result.text);
            result = await run(exe, []);
            assert.equal(result.status, 0, `exit ${result.status}: ${result.text}`);
            assert.equal(result.text, detail.replace(/\\n/g, '\n'));
        } });
    }
}

// See fixtures/thread-tags/units/main.kon.
jobs.push({ name: 'unit build', go: async () => {
    const copy = path.join(work, 'units');
    fs.cpSync(path.join(folder, 'units'), copy, { recursive: true });
    const units = { ...base, KON_UNITS: '1', KON_OBJECT_CACHE: path.join(work, 'unit-cache') };
    const exe = path.join(copy, 'main.exe');
    const build = () => run(kon, ['build', path.join(copy, 'main.kon'), '-o', exe, '--large-program'], units);
    let result = await build();
    assert.equal(result.status, 0, result.text);
    result = await run(exe, []);
    assert.equal(result.text, '2\n');
    const frame = path.join(copy, 'frame.kon');
    fs.writeFileSync(frame, fs.readFileSync(frame, 'utf8').replace('return 1 }', 'return (job.run)(1) }'));
    result = await build();
    assert.notEqual(result.status, 0, 'accepted, with the slow function in a unit that was not built again');
    assert.ok(result.text.includes('calls pause'), result.text);
} });

const failed = [];
async function worker() {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
        try { await job.go(); } catch (error) { failed.push(`${job.name}: ${String(error.message).split('\n').slice(0, 6).join(' | ')}`); }
    }
}
const checks = jobs.length;
Promise.all(Array.from({ length: Math.min(4, os.cpus().length) }, worker)).then(() => {
    fs.rmSync(work, { recursive: true, force: true });
    if (failed.length > 0) {
        for (const line of failed.sort()) console.error(`FAIL ${line}`);
        console.error(`thread tags: ${failed.length} of ${checks} checks failed`);
        process.exit(1);
    }
    console.log(`thread tags: ${counts.reject} programs refused, ${counts.run} run the same in ${modes.length} modes (${checks} checks)`);
});
