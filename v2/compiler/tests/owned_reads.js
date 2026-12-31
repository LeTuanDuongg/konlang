'use strict';
// An owned place that is named where its value gets a new owner is moved from, or refused: never read and dropped too.
// `try NAME` moves the name on both paths (spec 8.3); an arm of an `if` or `match` and `b as dyn I` need `take`.
// Every program in v2/ownership/tests/owned-reads/ (but kit.kon, which they import) says what must happen to it:
//   // expect: run out                  it builds at O0, with --release and with --kon-opt, and each build prints `out`
//                                       (\n for a new line) and exits 0
//   // expect: reject K2-CODE[ text]    `kon check` refuses it with that code (and text)
// With an emitter, the programs that run also free every block they allocate, and run under ASan at O0 and O2.
// A compiler with the fault makes programs that spin inside the allocator. Windows 11 cannot end such a process unless
// it is suspended first, so this test does that (see `end`).
// spec: 8.3/a-named-operand-is-moved
// usage: node v2/compiler/tests/owned_reads.js KON CLANG [OWN_EMIT]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const [kon, clang, emitter] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: owned_reads.js KON CLANG [OWN_EMIT]');
const windows = process.platform === 'win32';
const env = { ...process.env, KON_CC: clang };
const folder = 'v2/ownership/tests/owned-reads';
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/owned-reads-'));

function end(child) {
    if (!windows) { child.kill('SIGKILL'); return; }
    const calls = '[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr p); ' +
        '[DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint a, bool i, int p); ' +
        '[DllImport("kernel32.dll")] public static extern bool TerminateProcess(IntPtr p, uint c);';
    spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -Namespace Kon -Name End -MemberDefinition '${calls}'; ` +
        `$p = [Kon.End]::OpenProcess(0x801, $false, ${child.pid}); [void][Kon.End]::NtSuspendProcess($p); [void][Kon.End]::TerminateProcess($p, 99)`],
        { windowsHide: true });
}
function run(exe, args, seconds) {
    return new Promise((done, fail) => {
        const child = spawn(exe, args, { cwd: root, env, windowsHide: true });
        let text = '';
        let late = false;
        const timer = setTimeout(() => { late = true; end(child); }, seconds * 1000);
        child.stdout.on('data', part => { text += part; });
        child.stderr.on('data', part => { text += part; });
        child.on('error', fail);
        child.on('close', status => {
            clearTimeout(timer);
            done({ status: late ? `none after ${seconds} s` : status, text: text.replace(/\r\n/g, '\n') });
        });
    });
}

const jobs = [];
const running = [];
for (const name of fs.readdirSync(path.join(root, folder)).filter(n => n.endsWith('.kon') && n !== 'kit.kon').sort()) {
    const file = `${folder}/${name}`;
    const expect = /^\/\/ expect: (reject|run) (.*)$/m.exec(fs.readFileSync(path.join(root, file), 'utf8'));
    assert.ok(expect, `${name}: no "// expect:" line`);
    const [, kind, detail] = expect;
    if (kind === 'reject') {
        jobs.push([name, async () => {
            const [code, ...words] = detail.split(' ');
            const checked = await run(kon, ['check', file], 240);
            assert.ok(checked.status !== 0 && checked.text.includes(code) && checked.text.includes(words.join(' ')),
                `expected ${detail}: exit ${checked.status} ${checked.text}`);
        }]);
        continue;
    }
    running.push(file);
    for (const mode of ['O0', '--release', '--kon-opt']) {
        jobs.push([`${name} ${mode}`, async () => {
            const exe = path.join(work, name.replace('.kon', mode) + (windows ? '.exe' : ''));
            const built = await run(kon, ['build', file, '-o', exe, ...(mode === 'O0' ? [] : [mode])], 240);
            assert.equal(built.status, 0, built.text);
            const ran = await run(exe, [], 20);
            assert.deepEqual(ran, { status: 0, text: detail.replaceAll('\\n', '\n') });
        }]);
    }
}
assert.ok(running.length > 0 && jobs.length > 3 * running.length, 'the folder has programs of both kinds');

async function main() {
    const failed = [];
    let next = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
        while (next < jobs.length) {
            const [name, job] = jobs[next++];
            try { await job(); } catch (error) { failed.push(`${name}: ${error.message.replace(/\s*\n\s*/g, ' ').slice(0, 400)}`); }
        }
    }));
    for (const line of failed) console.error(`FAIL ${line}`);
    assert.equal(failed.length, 0, `owned reads: ${failed.length} of ${jobs.length} checks failed`);
    console.log(`owned reads: ${running.length} programs run in 3 builds each, ${jobs.length - 3 * running.length} refused: PASS`);
    if (emitter) {
        const tool = (name, args) => run(process.execPath, [`benchmarks/v3/core/tools/${name}`, emitter, clang, ...args, ...running], 600);
        // The two ASan runs write the same files, so one follows the other.
        const [counted, [plain, optimized]] = await Promise.all([tool('acct_run.js', []),
            (async () => [await tool('asan_run.js', []), await tool('asan_run.js', ['--release'])])()]);
        assert.equal(counted.text.match(/exit 0 .*live_blocks=0 live_bytes=0/g)?.length, running.length, counted.text);
        for (const asan of [plain, optimized]) assert.match(asan.text, new RegExp(`${running.length} passed, 0 failed`), asan.text);
        console.log(`owned reads: zero live blocks, ASan O0 and O2 over ${running.length} programs: PASS`);
    }
    fs.rmSync(work, { recursive: true, force: true });
}
main().catch(error => { console.error(error.message); process.exit(1); });
