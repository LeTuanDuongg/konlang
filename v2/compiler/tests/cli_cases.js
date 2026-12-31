'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const repo = path.resolve(__dirname, '../../..');
const [compiler, cc] = process.argv.slice(2);
const output = path.join(repo, 'target', 'v2 cli output.exe');
const fixture = path.join(__dirname, 'fixtures/native-drops.kon');
// The code, the category word after it and the place are fixed; what is said between them may be reworded.
function saysAt(stdout, code, category, place) {
    const first = stdout.split('\n')[0].trim().replace(/\\/g, '/').replace(' at //?/', ' at ');
    assert.ok(first.startsWith(`${code}: ${category}`) && first.endsWith(` at ${place}`), `${first}\nwanted ${code}: ${category} ... at ${place}`);
}
for (const [source, module, kind] of [
    ['import-syntax-diagnostic.kon', 'syntax-error.kon', 'syntax'],
    ['import-type-diagnostic.kon', 'type-error.kon', 'type']
]) {
    const result = spawnSync(compiler, ['build', path.join(__dirname, 'fixtures', source), '-o', output], {
        cwd: repo, encoding: 'utf8', env: { ...process.env, KON_CC: cc }, timeout: 60000
    });
    assert.strictEqual(result.status, 3, result.stdout + result.stderr);
    const origin = fs.realpathSync(path.join(__dirname, 'fixtures/modules', module));
    saysAt(result.stdout, kind === 'type' ? 'K2-TYPE-002' : 'K2-SYN-003', kind, `${origin.replace(/\\/g, '/')}:3:${kind === 'type' ? 5 : 1}`);
}
const emptyList = spawnSync(compiler, ['build', path.join(repo, 'v2/conformance/fixtures/TYP-02-empty-list.kon'), '-o', output], {
    cwd: repo, encoding: 'utf8', env: { ...process.env, KON_CC: cc }, timeout: 60000
});
assert.strictEqual(emptyList.status, 3, emptyList.stdout + emptyList.stderr);
const emptyListFile = fs.realpathSync(path.join(repo, 'v2/conformance/fixtures/TYP-02-empty-list.kon'));
saysAt(emptyList.stdout, 'K2-TYPE-001', 'type', `${emptyListFile.replace(/\\/g, '/')}:2:18`);
for (const [name, code, label, line, column] of [
    ['GEN-01-missing-method', 'K2-IFACE-001', 'interface', 4, 27],
    ['MAT-01-missing-arm', 'K2-MATCH-001', 'match', 2, 12]
]) {
    const diagnostic = spawnSync(compiler, ['build', path.join(repo, 'v2/conformance/fixtures', `${name}.kon`), '-o', output], {
        cwd: repo, encoding: 'utf8', env: { ...process.env, KON_CC: cc }, timeout: 60000
    });
    assert.strictEqual(diagnostic.status, 3, diagnostic.stdout + diagnostic.stderr);
    const file = fs.realpathSync(path.join(repo, 'v2/conformance/fixtures', `${name}.kon`));
    saysAt(diagnostic.stdout, code, label, `${file.replace(/\\/g, '/')}:${line}:${column}`);
}
const linked = spawnSync(compiler, ['build', path.join(__dirname, 'fixtures/ffi-link.kon'), '--release',
    '--link', path.join(__dirname, 'fixtures/link first.c'), path.join(__dirname, 'fixtures/link-second.c'),
    process.platform === 'win32' ? '-lgdi32' : '-lm', '--link',
    process.platform === 'win32' ? '-luser32' : '-lc', '-o', output], {
    cwd: repo, encoding: 'utf8', env: { ...process.env, KON_CC: cc }, timeout: 60000
});
assert.strictEqual(linked.status, 0, linked.stdout + linked.stderr);
assert.strictEqual(spawnSync(output, [], { timeout: 20000 }).status, 0);
for (const args of [['--link'], ['--link', '--release']]) {
    const invalid = spawnSync(compiler, ['build', fixture, ...args, '-o', output], {
        cwd: repo, encoding: 'utf8', env: { ...process.env, KON_CC: cc }, timeout: 60000
    });
    assert.strictEqual(invalid.status, 2, invalid.stdout + invalid.stderr);
}
const releaseFloat = spawnSync(compiler, ['build', path.join(__dirname, 'fixtures/native-floats.kon'), '--release', '-o', output], {
    cwd: repo, encoding: 'utf8', env: { ...process.env, KON_CC: cc }, timeout: 60000
});
assert.strictEqual(releaseFloat.status, 0, releaseFloat.stdout + releaseFloat.stderr);
assert.strictEqual(spawnSync(output, [], { timeout: 20000 }).status, 0);
const printBuild = spawnSync(compiler, ['build', path.join(__dirname, 'fixtures/native-print.kon'), '--release', '-o', output], {
    cwd: repo, encoding: 'utf8', env: { ...process.env, KON_CC: cc }, timeout: 60000
});
assert.strictEqual(printBuild.status, 0, printBuild.stdout + printBuild.stderr);
const printed = spawnSync(output, [], { encoding: 'utf8', timeout: 20000 });
assert.strictEqual(printed.status, 0, printed.stderr);
assert.strictEqual(printed.stdout.replace(/\r\n/g, '\n'), 'hé\0llo\nworld\n-9223372036854775808\n18446744073709551615\n1.25\n-2.5\ntrue\n');
const build = source => spawnSync(compiler, ['build', source, '-o', output], {
    cwd: repo, encoding: 'utf8', env: { ...process.env, KON_CC: cc }, timeout: 60000
});
let result = build(fixture);
assert.strictEqual(result.status, 0, result.stdout + result.stderr);
assert.strictEqual(spawnSync(output, [], { timeout: 20000 }).status, 8);
const product = fs.readFileSync(output);
const wrongFunction = build(path.join(__dirname, 'fixtures/reject-function-value-signature.kon'));
assert.strictEqual(wrongFunction.status, 3, wrongFunction.stdout + wrongFunction.stderr);
assert.match(wrongFunction.stdout, /K2-TYPE-002:.*reject-function-value-signature\.kon:3:5/);
assert.deepStrictEqual(fs.readFileSync(output), product, 'wrong function signature replaced the output');
const borrowedFunction = build(path.join(__dirname, 'fixtures/reject-function-value-loan.kon'));
assert.strictEqual(borrowedFunction.status, 4, borrowedFunction.stdout + borrowedFunction.stderr);
assert.match(borrowedFunction.stdout, /K2-BORROW-\d+:.*reject-function-value-loan\.kon:6:/);
assert.deepStrictEqual(fs.readFileSync(output), product, 'conflicting function loan replaced the output');
for (const [file, code, line, column] of [
    ['v2/ownership/tests/fixtures/arena-use-after-move.kon', 'K2-OWN-001', 6, 5],
    ['v2/conformance/fixtures/ALLOC-01-failure-moved-input.kon', 'K2-OWN-001', 4, 5],
    ['v2/conformance/fixtures/ALLOC-01-failure-implicit-recovery.kon', 'K2-OWN-002', 7, 29]
]) {
    const rejected = build(path.join(repo, file));
    assert.strictEqual(rejected.status, 4, rejected.stdout + rejected.stderr);
    assert(rejected.stdout.includes(`${code}:`) && rejected.stdout.includes(`${path.basename(file)}:${line}:${column}`), rejected.stdout);
    assert.deepStrictEqual(fs.readFileSync(output), product, 'invalid allocator ownership replaced the output');
}
for (const [file, diagnostic] of [
    ['reject-core-key-interface.kon', /K2-IFACE-001:.*reject-core-key-interface\.kon:1:1/],
    ['reject-const-layout-cycle.kon', /K2-CONST-001:.*reject-const-layout-cycle\.kon:1:32/],
    ['reject-const-nominal-type.kon', /K2-TYPE-002:.*reject-const-nominal-type\.kon:3:21/],
    ['reject-let-assignment.kon', /K2-BORROW-002:.*reject-let-assignment\.kon:3:5/],
    ['reject-parameter-assignment.kon', /K2-BORROW-002:.*reject-parameter-assignment\.kon:2:5/],
    ['reject-show-edit-receiver.kon', /K2-IFACE-001:.*reject-show-edit-receiver\.kon:1:25/],
    ['reject-interpolation-edit.kon', /K2-SYN-003:.*reject-interpolation-edit\.kon:3:18/]
]) {
    const rejected = build(path.join(__dirname, 'fixtures', file));
    const expectedStatus = /K2-BORROW-002/.test(diagnostic.source) ? 4 : 3;
    assert.strictEqual(rejected.status, expectedStatus, rejected.stdout + rejected.stderr);
    assert.match(rejected.stdout, diagnostic);
    assert.deepStrictEqual(fs.readFileSync(output), product, 'invalid text form replaced the output');
}
const failedLink = spawnSync(compiler, ['build', fixture, '--link', '-lkon_intentionally_missing_library', '-o', output], {
    cwd: repo, encoding: 'utf8', env: { ...process.env, KON_CC: cc }, timeout: 60000
});
assert.strictEqual(failedLink.status, 7, failedLink.stdout + failedLink.stderr);
assert.match(failedLink.stdout, /K2-LINK: linking failed/);
assert.deepStrictEqual(fs.readFileSync(output), product, 'failed link replaced the output');
result = build(path.join(repo, 'v2/ownership/tests/native/refused-ownership.kon'));
assert.strictEqual(result.status, 4, result.stdout + result.stderr);
assert.deepStrictEqual(fs.readFileSync(output), product, 'failed build replaced the output');
result = build(path.join(__dirname, 'fixtures/native-import.kon'));
assert.strictEqual(result.status, 0, result.stdout + result.stderr);
assert.strictEqual(spawnSync(output, [], { timeout: 20000 }).status, 13);
result = build(path.join(__dirname, 'fixtures/import-constant.kon'));
assert.strictEqual(result.status, 0, result.stdout + result.stderr);
assert.strictEqual(spawnSync(output, [], { timeout: 20000 }).status, 49);
result = build(path.join(__dirname, 'fixtures/import-private.kon'));
assert.strictEqual(result.status, 3, result.stdout + result.stderr);
result = build(path.join(repo, 'v2/conformance/projects/MOD-01-duplicate-export/main.kon'));
assert.strictEqual(result.status, 3, result.stdout + result.stderr);
fs.unlinkSync(output);
console.log('CLI build and failed-output preservation passed');
