'use strict';
// Track B Advanced — A4 Error handling (`errdefer`).
// Every positive runs natively at O0 and O2 (exits 0); every negative pins exact code and line:col.
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const [compiler, clang, emitter] = process.argv.slice(2).map(p => path.resolve(p));
assert(compiler && clang, 'usage: errdefer_a4.js COMPILER CLANG [OWN_EMIT]');
const dir = 'v2/compiler/tests/fixtures/errdefer-a4/';

function run(program, args, expected) {
    const result = spawnSync(program, args, {
        cwd: root,
        env: { ...process.env, KON_CC: clang },
        encoding: 'utf8',
        timeout: 120000
    });
    assert.ifError(result.error);
    assert.equal(result.status, expected, args.join(' ') + '\n' + result.stdout + result.stderr);
    return result.stdout + result.stderr;
}

const positives = [
    'pos-01-success-vs-error-paths',
    'pos-02-defer-errdefer-lifo-order',
    'pos-03-dynamic-return-result-option',
    'pos-04-nested-scopes-and-blocks',
    'pos-05-loops-break-continue-error',
    'pos-06-resource-transfer-and-cleanup',
    'pos-07-partial-aggregate-init-move',
    'pos-08-affine-error-payload-and-generic',
    'pos-09-errdefer-move-vs-success-autodrop',
    'pos-10-discard-owning-try',
];

for (const name of positives) {
    for (const release of [false, true]) {
        const exe = path.join(root, `target/a4-${name}-${release ? 'O2' : 'O0'}${process.platform === 'win32' ? '.exe' : ''}`);
        run(compiler, ['build', dir + name + '.kon', '-o', exe, ...(release ? ['--release'] : [])], 0);
        run(exe, [], 0);
    }
}

const negatives = [
    ['neg-01-non-error-func-i32', 'K2-TYPE-002', '3:5', 3],
    ['neg-02-non-error-func-unit', 'K2-TYPE-002', '3:5', 3],
    ['neg-03-non-error-closure-in-result', 'K2-TYPE-002', '4:9', 3],
    ['neg-04-use-moved-value-on-try', 'K2-DEFER-003', '8:14', 4],
    ['neg-05-use-moved-value-on-explicit-err', 'K2-DEFER-003', '6:14', 4],
    ['neg-06-errdefer-moves-then-defer-reads', 'K2-DEFER-003', '7:14', 4],
    ['neg-07-partial-moved-field-in-errdefer', 'K2-DEFER-003', '12:14', 4],
    ['neg-08-dynamic-return-moved-val-in-errdefer', 'K2-DEFER-003', '6:14', 4],
    ['neg-09-return-inside-errdefer-ok-only', 'K2-DEFER-001', '4:9', 4],
    ['neg-10-nested-errdefer-in-defer', 'K2-DEFER-001', '4:9', 4],
    ['neg-11-try-inside-errdefer', 'K2-DEFER-001', '6:17', 4],
    ['neg-12-break-inside-errdefer', 'K2-DEFER-001', '6:13', 4],
];

for (const [name, code, at, expectedExit] of negatives) {
    const text = run(compiler, ['check', dir + name + '.kon'], expectedExit);
    const firstLine = text.split(/\r?\n/)[0];
    assert(firstLine.startsWith(`${code}:`), `${name}: expected ${code}, got: ${firstLine}`);
    assert(firstLine.endsWith(`${name}.kon:${at}`), `${name}: expected ${at}, got: ${firstLine}`);
}

console.log(`Error handling errdefer A4: ${positives.length} positives ran at O0/O2 and ${negatives.length} negatives rejected at pinned locations`);

if (emitter) {
    const fixture = 'v2/compiler/tests/fixtures/apex2/partial-placement.kon';
    for (const release of [false, true]) {
        const mode = release ? 'O2' : 'O0';
        const exe = path.join(root, `target/apex2-placement-${mode}${process.platform === 'win32' ? '.exe' : ''}`);
        run(compiler, ['build', fixture, '-o', exe, ...(release ? ['--release'] : [])], 0);
        assert.equal(run(exe, [], 0).trim(), '91');
        const allocation = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang,
            ...(release ? [] : ['--debug']), fixture], 0);
        assert.match(allocation, /exit 0 allocs=2 frees=2 live_blocks=0 live_bytes=0\b/);
        const discarded = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang,
            ...(release ? [] : ['--debug']), dir + 'pos-10-discard-owning-try.kon'], 0);
        assert.match(discarded, /exit 0 allocs=6 frees=6 live_blocks=0 live_bytes=0\b/);
    }
    console.log('Aggregate try cleanup: one errdefer and no live allocations at O0/O2');
    console.log('Discarded owning try payloads: no live allocations at O0/O2');
}
