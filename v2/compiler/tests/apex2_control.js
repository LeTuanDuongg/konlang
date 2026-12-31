'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.argv.length, 5, 'usage: apex2_control.js COMPILER CLANG OWN_EMIT');
const [compiler, clang, emitter] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/apex2-control-'));
const exe = path.join(work, process.platform === 'win32' ? 'probe.exe' : 'probe');

function run(program, args, env) {
    const result = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 120_000, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout.trim();
}

const fixtures = [
    ['v2/compiler/tests/fixtures/apex2/owning-placement.kon', '', [
        /call void @f\d+\.sret\(ptr sret\(%t\d+\) %l\d+/, /zeroinitializer, ptr %push\d+\.0\.at/,
    ]],
    ['v2/compiler/tests/fixtures/apex2/field-placement.kon', '', [/zeroinitializer, ptr %field_target\d+/]],
    ['benchmarks/v3/apex2_frame_churn.kon', '25182208', []],
];

try {
    for (const state of ['0', '1']) {
        const env = { ...process.env, KON_CC: clang, KON_APEX_PLACEMENT: state };
        delete env.KON_OWN_LIBRARY;
        for (const [source, expected, patterns] of fixtures) {
            const ir = run(emitter, [], { ...env, KON_OWN_FILE: path.join(root, source) });
            if (expected) {
                assert.equal(/br label %clear\d+\.loop/.test(ir), state === '0');
            } else {
                for (const pattern of patterns) assert.equal(pattern.test(ir), state === '1', `${state}: ${source} ${pattern}`);
            }
            for (const flags of [[], ['--release']]) {
                run(compiler, ['build', source, '-o', exe, ...flags], env);
                assert.equal(run(exe, [], env), expected, `${state}: ${source}`);
            }
        }
    }
    console.log('Apex-2 control: raw LLVM and O0/O2 results checked for owning, field and frame placement');
} finally {
    if (fs.existsSync(exe)) fs.unlinkSync(exe);
    fs.rmSync(exe + '.pdb', { force: true });
    fs.rmdirSync(work);
}
