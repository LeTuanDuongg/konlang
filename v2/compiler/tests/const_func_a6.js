'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.argv.length, 4, 'usage: const_func_a6.js COMPILER CLANG');
const [compiler, clang] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const cases = path.join(__dirname, 'fixtures/const-func-a6');
const work = fs.mkdtempSync(path.join(root, 'target/const-func-a6-'));
const suffix = process.platform === 'win32' ? '.exe' : '';

function run(program, args, env) {
    const result = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 60_000, windowsHide: true });
    assert.ifError(result.error);
    return result;
}

let trap;
for (const [mode, fold, flags] of [['O0', '0', []], ['O2-control', '0', ['--release']], ['O2-folded', '1', ['--release']]]) {
    const env = { ...process.env, KON_CC: clang, KON_CTFE_CALL_FOLD: fold };
    for (const name of ['fold-calls', 'runtime-trap']) {
        const binary = path.join(work, `${name}-${mode}${suffix}`);
        const links = name === 'runtime-trap' ? ['--link', path.join(cases, 'marker.c')] : [];
        const build = run(compiler, ['build', path.join(cases, `${name}.kon`), '-o', binary, ...flags, ...links], env);
        assert.equal(build.status, 0, `${mode} ${name}\n${build.stdout}${build.stderr}`);
        const result = run(binary, [], env);
        if (name === 'fold-calls') {
            assert.equal(result.status, 0, `${mode} ${result.stdout}${result.stderr}`);
        } else {
            assert.notEqual(result.status, 0, mode);
            const observation = { status: result.status, signal: result.signal,
                stdout: result.stdout.replace(/\r\n/g, '\n'),
                // A debug build ends a trap with a J2 report; compare the output before it.
                stderr: result.stderr.replace(/\r\n/g, '\n').replace(/^trap: [^\n]*\n(  [^\n]*\n)*/m, '') };
            assert.match(observation.stderr, /^6\n77\n/);
            if (!trap) trap = observation;
            else assert.deepEqual(observation, trap, mode);
        }
    }
}
console.log('Call-site CTFE: scalar and generic results, bounded speculation fallback and runtime trap order agree at O0/O2');
