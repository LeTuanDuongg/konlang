'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const [compiler, cc] = process.argv.slice(2).map(p => path.resolve(p));
const output = path.join(root, 'target/const-generics.exe');
function build(file, release = false) {
    const result = spawnSync(compiler, ['build', file, '-o', output, ...(release ? ['--release'] : [])], {
        cwd: root, encoding: 'utf8', timeout: 30000, env: { ...process.env, KON_CC: cc }
    });
    assert.ifError(result.error);
    return { ...result, text: result.stdout + result.stderr };
}
for (const release of [false, true]) {
    const positive = build(path.join(__dirname, 'fixtures/native-const-generics.kon'), release);
    assert.equal(positive.status, 0, positive.text);
    const run = spawnSync(output, [], { cwd: root, encoding: 'utf8', timeout: 10000 });
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stdout + run.stderr);
}
for (const [file, diagnostic] of [
    ['v2/compiler/tests/fixtures/const-generic-invalid-template.kon', /K2-TYPE-002:.*const-generic-invalid-template\.kon:2:5/],
    ['v2/compiler/tests/fixtures/const-generic-wrong-type.kon', /K2-TYPE-002:.*const-generic-wrong-type\.kon:4:/],
    ['v2/conformance/fixtures/GEN-02-unknown-const.kon', /K2-GEN-001:/],
    ['v2/conformance/fixtures/CONST-02-runtime-argument.kon', /K2-CONST-001:.*CONST-02-runtime-argument\.kon:5:17/],
    ['v2/compiler/tests/fixtures/const-generic-runtime-expression.kon', /K2-CONST-001:.*const-generic-runtime-expression\.kon:5:19/]
]) {
    const negative = build(file);
    assert.equal(negative.status, 3, negative.text);
    assert.match(negative.text, diagnostic);
}
console.log('Const generics: distinct and repeated instances, forwarding, mixed arguments and expressions run at O0/O2; invalid bodies, types and missing arguments rejected');
