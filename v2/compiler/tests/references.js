'use strict';

// Keyed places (spec 26.12) and fields of a key through the context (26.13), with v2/lib/refs.kon.
//  1. fixtures/references/pool.kon runs at O0 and in release and exits 0; with an emitter, zero live blocks and a clean
//     ASan run at O0 and O2.
//     rows/ (typed rows in a ring, a Copy struct whose field type is read later, an overload on a row's field) too.
//     member-calls.kon too: methods called on a field of a keyed place (`pool[r].name.append(..)`) and of a Ref
//     through the context (`me.name.append(..)`), written directly.
//  2. stale.kon stops at the stale Ref with "reference to a removed object".
//  3. No table for a key, two tables for it, indexing a struct that is not keyed, and a key of the wrong type: K2-TYPE-002.
// usage: node v2/compiler/tests/references.js KON CLANG [OWN_EMIT]
// spec: 26.12/stage-2-of-docs-v3-language-references, 26.12/for-such-a-struct-s-s-key
// spec: 26.13/stage-3-of-docs-v3-language-references
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, emitterArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/references.js KON CLANG [OWN_EMIT]');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
const env = { ...process.env, KON_CC: clang };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/references-'));
const fixtures = 'v2/compiler/tests/fixtures/references';
const exe = name => path.join(work, name + (process.platform === 'win32' ? '.exe' : ''));

function run(bin, args) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
}

for (const mode of [[], ['--release']]) {
    const out = exe('pool' + (mode.length ? '-release' : ''));
    const built = run(kon, ['build', `${fixtures}/pool.kon`, '-o', out, ...mode]);
    assert.equal(built.status, 0, built.output);
    assert.equal(run(out, []).status, 0, `pool ${mode.join(' ') || 'O0'}`);
}
for (const mode of [[], ['--release']]) {
    const out = exe('rows' + (mode.length ? '-release' : ''));
    const built = run(kon, ['build', `${fixtures}/rows/main.kon`, '-o', out, ...mode]);
    assert.equal(built.status, 0, built.output);
    assert.equal(run(out, []).status, 0, `rows ${mode.join(' ') || 'O0'}`);
}
for (const mode of [[], ['--release']]) {
    const out = exe('member-calls' + (mode.length ? '-release' : ''));
    const built = run(kon, ['build', `${fixtures}/member-calls.kon`, '-o', out, ...mode]);
    assert.equal(built.status, 0, built.output);
    assert.equal(run(out, []).status, 0, `member-calls ${mode.join(' ') || 'O0'}`);
}
console.log('Pool<T> and Ref<T>, keyed places, fields through the context, typed rows across a ring, methods on fields of keyed places: O0 and release: PASS');

const stale = run(kon, ['build', `${fixtures}/stale.kon`, '-o', exe('stale')]);
assert.equal(stale.status, 0, stale.output);
const stopped = run(exe('stale'), []);
assert.notEqual(stopped.status, 0, stopped.output);
assert.ok(stopped.output.includes('reference to a removed object'), stopped.output);
console.log('a stale Ref stops the program with its reason: PASS');

if (emitterArg) {
    const emitter = path.resolve(emitterArg);
    for (const name of ['pool', 'member-calls']) {
        const fixture = `${fixtures}/${name}.kon`;
        const acct = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, fixture]);
        assert.match(acct.output, new RegExp(`${name}\\s+exit 0 .*live_blocks=0 live_bytes=0`), acct.output);
        for (const mode of [[], ['--release']]) {
            const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, ...mode, fixture]);
            assert.match(asan.output, /1 passed, 0 failed/, asan.output);
        }
    }
    console.log('Pool<T> and methods on fields of keyed places: zero live blocks, ASan O0 and O2: PASS');
}

const rejected = { 'no-table': ':9:5', 'two-tables': ':10:5', unkeyed: ':6:12', 'wrong-key': ':12:20' };
for (const [name, at] of Object.entries(rejected)) {
    const checked = run(kon, ['check', `${fixtures}/reject-${name}.kon`]);
    assert.notEqual(checked.status, 0, checked.output);
    assert.ok(checked.output.includes('K2-TYPE-002') && checked.output.includes(`reject-${name}.kon${at}`), `${name}: ${checked.output}`);
}
console.log(`keyed place rejections: ${Object.keys(rejected).length} pinned: PASS`);
fs.rmSync(work, { recursive: true, force: true });
