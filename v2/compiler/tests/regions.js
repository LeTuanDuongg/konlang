'use strict';
// Scoped regions (spec 26.39, spec 8 phase 3): `region r: T { ... }`, handles that never outlive their region.
//  1. Every `reject-*.kon` in v2/ownership/tests/regions is refused by `kon check` and `kon build` with the code its
//     `// expect:` line names (K2-REGION-001 for every escape route: stores outward, returns, threads, moves).
//  2. Every `accept-*.kon` builds at O0, in release and with --kon-opt and prints its `// output:` lines.
//  3. `trap-*.kon` builds and stops with the reason its `// trap:` line names.
//  4. With an emitter: zero live blocks under allocation accounting and a clean ASan run at O0 and O2 for every
//     accept program.
// usage: node v2/compiler/tests/regions.js KON CLANG [OWN_EMIT]
// spec: 26.39/the-library, 26.39/what-the-checker-enforces, 26.39/no-store-outward, 26.39/no-return, 26.39/no-other-thread
// spec: 26.39/the-region-stays-put, 26.39/functions-need-no-annotations, 26.39/a-region-statement-inside-an-async-function
// spec: 26.39/the-statement, 26.39/r-h-is-the-place-of-that, 26.39/r-count-and-r-reserve-n-values
// spec: 26.39/at-the-end-of-the-block-the, 26.39/every-region-gets-a-number-that-no
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, emitterArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/regions.js KON CLANG [OWN_EMIT]');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
const env = { ...process.env, KON_CC: clang };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/regions-'));
const folder = path.join(root, 'v2/ownership/tests/regions');
const exe = process.platform === 'win32' ? '.exe' : '';

function run(bin, args, timeout = 240000) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, output: ((r.stdout || '') + (r.stderr || '')).replace(/\r\n/g, '\n') };
}
function header(file, word) {
    const found = fs.readFileSync(file, 'utf8').match(new RegExp(`^// ${word}: (.*)$`, 'm'));
    return found ? found[1].trim() : null;
}
const only = process.env.REGIONS_ONLY ? new RegExp(process.env.REGIONS_ONLY) : null;
const names = fs.readdirSync(folder).filter(n => n.endsWith('.kon') && (!only || only.test(n))).sort();
let checks = 0;
const failures = [];
function expectThat(name, fn) {
    try { fn(); checks++; } catch (error) { failures.push(`${name}: ${error.message}`); }
}

for (const name of names.filter(n => n.startsWith('reject-'))) {
    const file = path.join(folder, name);
    const code = header(file, 'expect') || 'K2-REGION-001';
    for (const command of ['check', 'build']) {
        const args = command === 'check' ? ['check', file] : ['build', file, '-o', path.join(work, 'reject' + exe)];
        const result = run(kon, args);
        expectThat(`${name} (${command})`, () => {
            assert.ok(result.status === 3 || result.status === 4, `must be refused, exit ${result.status}: ${result.output}`);
            assert.ok(result.output.includes(code), `expected ${code}: ${result.output}`);
            assert.ok(!/K2-FRONTEND-001|K2-INTERNAL/.test(result.output) || code === 'K2-', `refused for the wrong reason: ${result.output}`);
        });
    }
}

const accepted = names.filter(n => n.startsWith('accept-'));
for (const name of accepted) {
    const file = path.join(folder, name);
    const output = header(file, 'output').split('|').join('\n') + '\n';
    for (const mode of [[], ['--release'], ['--kon-opt']]) {
        const binary = path.join(work, path.basename(name, '.kon') + mode.join('').replace('--', '-') + exe);
        const built = run(kon, ['build', file, '-o', binary, ...mode]);
        expectThat(`${name} build ${mode.join(' ') || 'O0'}`, () => assert.equal(built.status, 0, built.output));
        if (built.status !== 0) continue;
        const ran = run(binary, [], 60000);
        expectThat(`${name} run ${mode.join(' ') || 'O0'}`, () => {
            assert.equal(ran.status, 0, ran.output);
            assert.equal(ran.output, output);
        });
    }
}

for (const name of names.filter(n => n.startsWith('trap-'))) {
    const file = path.join(folder, name);
    const reason = header(file, 'trap');
    const binary = path.join(work, path.basename(name, '.kon') + exe);
    const built = run(kon, ['build', file, '-o', binary]);
    expectThat(`${name} build`, () => assert.equal(built.status, 0, built.output));
    if (built.status !== 0) continue;
    const ran = run(binary, [], 60000);
    expectThat(`${name} run`, () => {
        assert.notEqual(ran.status, 0, ran.output);
        assert.ok(ran.output.includes(reason), ran.output);
    });
}

if (emitterArg) {
    const emitter = path.resolve(emitterArg);
    for (const name of accepted) {
        const rel = path.relative(root, path.join(folder, name)).replace(/\\/g, '/');
        const base = path.basename(name, '.kon');
        const acct = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, rel]);
        expectThat(`${name} accounting`, () => assert.match(acct.output, new RegExp(`${base}\\s+exit 0 .*live_blocks=0 live_bytes=0`), acct.output));
        for (const mode of [[], ['--release']]) {
            const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, ...mode, rel]);
            expectThat(`${name} ASan ${mode.length ? 'O2' : 'O0'}`, () => assert.match(asan.output, /1 passed, 0 failed/, asan.output));
        }
    }
}

if (failures.length) {
    console.log(failures.join('\n\n'));
    console.log(`regions: ${failures.length} FAILED, ${checks} passed`);
    process.exit(1);
}
console.log(`regions: ${checks} checks: PASS`);
