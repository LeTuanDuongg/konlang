'use strict';
// A full stack is a trap (spec 26.99): the program says so, with the call that found no room where the build reports
// traps, and what it printed before is not lost. In each kind of build; on the first thread, on a started one and on one of
// parallelFor's; in a function that calls itself, and in one that needs a large frame and calls nobody.
// Calls at the end of a function take no stack with --release and --kon-opt: three million of them run.
// spec: 26.99/a-full-stack-is-a-trap, 26.99/calls-at-the-end-take-no-stack-with
// usage: node v2/compiler/tests/stack.js KON CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

assert.equal(process.platform, 'win32', 'the report is made for Windows');
const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/stack.js KON CLANG');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg) };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/stack-'));

function run(program, args, more = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(program, args, { cwd: work, env: { ...env, ...more }, windowsHide: true });
        let out = '', err = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { err += d; });
        const timer = setTimeout(() => child.kill(), 120000);
        child.on('error', reject);
        child.on('close', (status, signal) => { clearTimeout(timer); resolve({ status: signal ?? status, out: out.replace(/\r/g, ''), err: err.replace(/\r/g, '') }); });
        child.stdin.end();
    });
}
// Where the program may have found no room, by function its lines. Which one it is depends on where the system put the stack.
const programs = { deep: { deep: [7] }, leaf: { wide: [3, 4, 5], down: [8, 9] }, thread: { deep: [6] }, pool: { deep: [4] } };
// A recorded build notes which way each `if` went, by a call that may be the one without room.
const noted = { deep: 6 };
const builds = [['default', []], ['fast-dev', ['--fast-dev']], ['kon-opt', ['--kon-opt']], ['release', ['--release'], 'text'], ['release-traps', ['--release', '--debug-traps']],
    ['quiet', ['--kon-opt', '--no-debug-traps'], 'text']];
const more = [['large', ['--large-program']], ['trace', ['--trace-failure']], ['units', ['--fast-dev'], '', { KON_UNITS: '1' }]];

(async () => {
    const jobs = [];
    for (const name of Object.keys(programs)) for (const b of builds) jobs.push([name, ...b]);
    for (const b of more) jobs.push(['deep', ...b]);
    let next = 0;
    await Promise.all(Array.from({ length: 5 }, async () => {
        while (next < jobs.length) {
            const [name, kind, flags, only, extra] = jobs[next++];
            const exe = path.join(work, `${name}-${kind}.exe`), what = `${name}, ${kind}`;
            const made = await run(kon, ['build', path.join(root, `v2/compiler/tests/fixtures/stack/${name}.kon`), '-o', exe, ...flags], extra);
            assert.equal(made.status, 0, `${what}: ${made.out}${made.err}`);
            const got = await run(exe, []);
            // The status of every trap: an illegal instruction.
            assert.equal(got.status, 0xC000001D, `${what}: ended with ${got.status}\n${got.err.slice(0, 400)}`);
            assert.ok(got.out.startsWith('before\n'), `${what}: lost what it printed: ${JSON.stringify(got.out)}`);
            const [first, ...frames] = got.err.trimEnd().split('\n');
            if (only === 'text') {
                assert.deepEqual([first, frames], ['trap: stack overflow', []], what);
                continue;
            }
            const at = /^trap: stack overflow at (?:.*\/)?(\w+)\.kon:(\d+)$/.exec(first);
            const owner = /^  (\w+) at /.exec(frames[0])?.[1];
            assert.ok(at && at[1] === name && (programs[name][owner]?.includes(Number(at[2])) || kind === 'trace' && noted[owner] === Number(at[2])), `${what}: ${got.err.slice(0, 400)}`);
            assert.match(frames[0], new RegExp(`^  ${owner} at .*${name}\\.kon:${at[2]}$`), what);
            // Frames that are the same are counted: a full stack is a few lines.
            assert.ok(frames.length <= 6 && frames.some(line => /^  \.\.\. and \d{4,} more like it$/.test(line)), `${what}: ${got.err.slice(0, 400)}`);
        }
    }));
    console.log(`stack: ${jobs.length} programs with a full stack stop as a trap that says so (${Object.keys(programs).length} programs, ${builds.length + more.length} kinds of build): PASS`);
    const deep = { circle: '4500001500000\n13500004500007\n3000000\n', ring: '575 9120812244064304170 6919394673031178048 16353581050488880144\n' };
    await Promise.all([['circle', '--release'], ['circle', '--kon-opt'], ['ring', '--release'], ['ring', '--kon-opt'], ['ring', '--kon-opt', { KON_OPT_INLINE: '0' }]].map(async ([name, flag, extra], i) => {
        const exe = path.join(work, `far-${i}.exe`);
        const made = await run(kon, ['build', path.join(root, `v2/compiler/tests/fixtures/stack/${name}.kon`), '-o', exe, flag], extra);
        assert.equal(made.status, 0, made.out + made.err);
        assert.deepEqual(await run(exe, []), { status: 0, out: deep[name], err: '' }, `${name} ${flag}`);
    }));
    console.log('stack: three million calls at the end of a function run, of itself and around a ring, with --release and --kon-opt: PASS');
    fs.rmSync(work, { recursive: true, force: true });
})().catch(error => { console.error(error); process.exitCode = 1; });
