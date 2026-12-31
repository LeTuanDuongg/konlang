'use strict';
// Independent semantic expectations for the whole set of source-IR differences.
// Passing these checks does not turn a changed digest into exact bridge parity.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const [compiler, clang] = process.argv.slice(2);
assert.ok(compiler && clang, 'usage: source_ir_extension_cases.js COMPILER CLANG');
const reportBytes = fs.readFileSync(path.join(root, 'target/source-ir-equivalence.json'));
const report = JSON.parse(reportBytes);
const reportHash = createHash('sha256').update(reportBytes).digest('hex');
const inventory = require('../../conformance/inventory.json').cases;
const expected = new Map(inventory.filter(c => c.file).map(c => [path.resolve(root, 'v2/conformance', c.file),
    { accept: c.accept, code: c.code, allowedCodes: c.codes }]));
// These fixtures predate inventory entries; retain the language rule being tested.
const rejected = {
    'K2-BORROW-002': ['immutable-parameters', 'immutable-reassignment', 'reject-let-assignment', 'reject-parameter-assignment'],
    'K2-OWN-002': ['reject-edit-slice-copy'],
    'K2-BORROW-001': ['reject-edit-slice-owner-mutation', 'reject-function-value-loan', 'reject-temporary-predicate-loan', 'reject-temporary-edit-predicate-loan'],
    'K2-BORROW-003': ['reject-generic-interface-origin'],
    'K2-CONST-001': ['const-generic-runtime-expression', 'reject-const-layout-cycle'],
    'K2-TYPE-002': ['reject-array-pattern-length', 'reject-const-nominal-type', 'reject-function-value-signature', 'reject-private-method', 'reject-private-generic-method', 'reject-private-interface-leak'],
    'K2-IFACE-001': ['reject-core-key-interface', 'reject-generic-interface-argument', 'reject-generic-interface-result', 'reject-iterator-view-conversion', 'reject-show-edit-receiver', 'reject-prelude-order-signature'],
    'K2-FRONTEND-001': ['reject-prelude-order-unrelated-method'],
    'K2-MATCH-001': ['reject-array-pattern-incomplete', 'reject-literal-pattern-incomplete', 'reject-record-pattern-incomplete'],
    'K2-SYN-003': ['reject-negative-nonnumeric-pattern'],
};
for (const [code, names] of Object.entries(rejected)) for (const name of names) {
    expected.set(path.join(root, 'v2/compiler/tests/fixtures', name + '.kon'), { accept: false, code });
}
expected.set(path.join(root, 'v2/compiler/tests/fixtures/generic-interface-api.kon'), { accept: true });
expected.set(path.join(root, 'v2/conformance/fixtures/ALIAS-01-expanded.kon'), { accept: true });
// Track B `if PAT = expr` (approved): the bridge has no conditional binding; the native frontend must accept it.
expected.set(path.join(root, 'v2/conformance/fixtures/SYN-02-conditional-pattern.kon'), { accept: true });
expected.set(path.join(root, 'v2/conformance/fixtures/TOOL-01-utf16.kon'), { accept: false, code: 'K2-TEXT-001' });
const failures = [];
let passed = 0;
for (const entry of Object.values(report.groups).flat()) {
    const file = path.join(root, entry.file);
    const source = fs.readFileSync(file, 'utf8');
    let expectation = expected.get(file);
    if (!expectation) {
        const header = /^\/\/ expect: (\S+)/.exec(source);
        if (header) expectation = { accept: header[1] === 'clean', codes: header[1].split(',') };
        else if (/^\/\/ (exit: \d+|trap)/.test(source)) expectation = { accept: true };
    }
    if (!expectation) { failures.push({ file: entry.file, reason: 'no independent expectation' }); continue; }
    const result = spawnSync(path.resolve(compiler), ['check', file], { cwd: root, encoding: 'utf8', timeout: 60000 });
    const text = (result.stdout || '') + (result.stderr || '');
    let ok = !result.error && (expectation.accept ? result.status === 0 : [3, 4].includes(result.status));
    if (!expectation.accept) {
        if (expectation.code) ok &&= text.includes(expectation.code + ':');
        // Require an inventory-listed primary diagnostic. Ownership fixture
        // headers additionally specify every code that must be emitted.
        if (expectation.allowedCodes) ok &&= expectation.allowedCodes.some(code => text.includes(code + ':'));
        for (const code of expectation.codes || []) {
            if (code === 'frontend') {
                // The fixture asks for an immutable edit through a read-only slice.
                ok &&= text.includes('K2-BORROW-002:');
            } else ok &&= text.includes(code + ':');
        }
        ok &&= /\.kon:\d+:\d+/.test(text);
    }
    if (ok) passed++;
    else failures.push({ file: entry.file, expectation, status: result.status, error: result.error?.message, output: text });
}
const evidence = path.join(root, 'target/source-ir-extension-checks.json');
const preallocation = require('./source_ir_preallocation');
const projected = report.groups['bridge-rejection'].filter(e => e.extensionGroup === preallocation.group);
let ownershipExecutions = 0;
for (const entry of projected) {
    assert(preallocation.isPreallocation(entry.file, entry.reference.stdout));
    const source = fs.readFileSync(path.join(root,entry.file),'utf8');
    assert.match(source, /^\/\/ exit: 0\r?\n/);
    const links = Array.from(source.matchAll(/^\/\/ link(-windows)?: (.+)$/gm))
        .filter(m => !m[1] || process.platform === 'win32').map(m => m[2].trim());
    const exe = path.join(root,'target/source-ir-ownership'+(process.platform === 'win32' ? '.exe' : ''));
    const build = spawnSync(path.resolve(compiler), ['build', entry.file, '-o', exe, ...(links.length ? ['--link', ...links] : [])],
        {cwd:root, env:{...process.env,KON_CC:path.resolve(clang)}, encoding:'utf8', timeout:120000});
    assert.ifError(build.error);
    assert.equal(build.status,0,entry.file+': '+build.stdout+build.stderr);
    const executed = spawnSync(exe,[],{cwd:root, encoding:'utf8',timeout:60000});
    assert.ifError(executed.error);
    assert.equal(executed.status,0,entry.file+': '+executed.stdout+executed.stderr);
    ownershipExecutions++;
}
fs.writeFileSync(evidence, JSON.stringify({ reportHash, passed, failures, nativePassed: 0 }, null, 2));
console.log(`${passed}/${report.total - report.matched} changed-source semantic expectations pass`);
for (const failure of failures) console.log(`${failure.file}: ${failure.status ?? failure.reason}\n${failure.output || ''}`);
// Execute the formerly check-only scalar-read cases; matching diagnostics alone
// cannot detect a bad dereference or a stale copied value in the new lowering.
let nativePassed = 0;
const output = path.join(root, 'target/source-ir-scalar-read.exe');
for (const [file, expectedOutput, links] of [
    ['v2/conformance/fixtures/OWN-02-dead-view.kon', '1\n1\n', []],
    ['v2/conformance/fixtures/OWN-02-mutable-edit.kon', '1\n', []],
    ['v2/conformance/fixtures/OWN-06-dead-holder.kon', '1\n2\n', []],
    ['v2/compiler/tests/fixtures/native-temporary-field-memory.kon', null, ['v2/compiler/tests/list_field_memory.c']],
]) {
    for (const release of [false, true]) {
        const built = spawnSync(path.resolve(compiler), ['build', file, '-o', output, ...(release ? ['--release'] : []), ...(links.length ? ['--link', ...links] : [])], {
            cwd: root, encoding: 'utf8', timeout: 60000, env: { ...process.env, KON_CC: path.resolve(clang) }
        });
        assert.ifError(built.error);
        assert.equal(built.status, 0, built.stdout + built.stderr);
        const executed = spawnSync(output, [], { cwd: root, encoding: 'utf8', timeout: 10000 });
        assert.ifError(executed.error);
        assert.equal(executed.status, 0, executed.stdout + executed.stderr);
        if (expectedOutput !== null) assert.equal(executed.stdout.replace(/\r\n/g, '\n'), expectedOutput, file);
        else {
            assert.match(executed.stdout.trim(), /^\d+$/);
            assert.ok(Number(executed.stdout.trim()) < 67108864, 'two million temporary owners must stay below 64 MiB');
        }
        nativePassed++;
    }
}
console.log(`${nativePassed}/8 scalar-read and bounded-memory native executions pass at O0/O2`);
fs.writeFileSync(evidence, JSON.stringify({ reportHash, passed, failures, nativePassed, ownershipExecutions }, null, 2));
process.exitCode = failures.length ? 1 : 0;
