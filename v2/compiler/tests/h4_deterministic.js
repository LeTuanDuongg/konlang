'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [kon, clang, baseline] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/h4-deterministic-'));
const fixtures = 'v2/compiler/tests/fixtures/h4/';
const env = { ...process.env, KON_CC: clang };

function run(executable, args, status = 0) {
    const result = spawnSync(executable, args, { cwd: root, env, encoding: 'utf8', timeout: 120000, windowsHide: true });
    assert.ifError(result.error);
    const output = result.stdout + result.stderr;
    assert.equal(result.status, status, output);
    return output;
}

const clock = fixtures + 'deterministic-clock.kon';
run(kon, ['check', clock]);
const denied = run(kon, ['check', clock, '--deterministic'], 4);
assert.match(denied, /K2-EFFECT-001: @deterministic function step reaches .*clock/i);
assert.match(denied, /calls helper.*deterministic-clock\.kon:5:27/);
run(kon, ['check', clock, '--deterministic', '--deterministic'], 2);

const suffix = process.platform === 'win32' ? '.exe' : '';
const output = path.join(work, 'floating' + suffix);
const testArgs = ['build', fixtures + 'deterministic-float.kon', '-o', output, '--link', fixtures + 'deterministic_float.c'];
for (const flags of [[], ['--release'], ['--release', '--lto=full']]) {
    run(kon, [...testArgs, '--deterministic', ...flags]);
    run(output, []);
}

if (process.arch === 'x64') {
    const tuned = ['--release', '--cpu=x86-64-v3'];
    run(kon, [...testArgs, ...tuned]);
    const ordinary = fs.readFileSync(output);
    run(output, [], 1); // The unflagged C bridge can contract the multiply and add.
    if (baseline) {
        run(baseline, [...testArgs, ...tuned]);
        assert.deepEqual(fs.readFileSync(output), ordinary, 'a build without the flag must retain its bytes');
    }
    run(kon, [...testArgs, ...tuned, '--deterministic']);
    run(output, []);
}
console.log(`H4 deterministic mode: step effects, O0/O2/LTO and x64 FMA control checked (${work})`);
