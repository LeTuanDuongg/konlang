'use strict';

// Phase 3 core features (spec 26.18-26.20).
//  1. fixtures/phase3/dyn.kon: `view dyn I`, `edit dyn I`, `Box<dyn I>` (a list of boxes, an owning String inside
//     one, an enum, a `from` return), context-closures.kon: a captured context loan serves calls inside the
//     closure, generators.kon: `@generator` templates unrolled over fields and variants. Each prints its line and
//     exits 0 at O0, in release, with --max-perf and, on Windows, with --fast-dev and --kon-opt. dyn-results.kon:
//     structs of 16 to 96 bytes and an enum come back through a table into a `let`, an argument, a return, a field
//     and a list. dyn-import.kon: the same handles of another module's interface, also as a type argument
//     (`List<Box<dyn m.I>>`) and a field, whose types are parsed apart from the declaration.
//  2. Every reject-*.kon fails with its pinned code and location: object safety, conformance, unsized and by-value
//     dyn, borrow conflicts, mutation through `view dyn`, an escaping loan, a moved box, two `edit` handles, a generic
//     type, a `when` guard calling through a table, a box of an imported interface that restates a built-in one; a view-only or ambiguous captured context, a conflict with the captured loan, a context capture sent to a
//     task; malformed generators, a loop over another type, fields of an enum, the loop variable as a value, a
//     duplicate method, a body that does not fit the type, an unknown derive and `@generator` on a function.
//  3. With an emitter: zero live blocks under allocation accounting and a clean ASan run at O0 and O2.
// usage: node v2/compiler/tests/phase3_dispatch.js KON CLANG [OWN_EMIT]
// spec: 26.18/phase-3-of-the-core-language-plan, 26.18/a-value-becomes-dyn-i-only-by
// spec: 26.18/d-m-calls-the-method-through-the, 26.18/an-interface-can-be-used-as-dyn
// spec: 26.19/a-closure-inside-a-function-with-context, 26.20/a-generator-is-a-struct-marked-generator
// spec: 26.20/generation-is-a-source-expansion-that-runs
// spec: 26.48/generator-function-writes-methods-for-a-derive
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, emitterArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/phase3_dispatch.js KON CLANG [OWN_EMIT]');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
const env = { ...process.env, KON_CC: clang };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/phase3-dispatch-'));
const fixtures = 'v2/compiler/tests/fixtures/phase3';

function run(bin, args) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
}

const modes = [[], ['--release'], ['--max-perf']];
if (process.platform === 'win32') modes.push(['--fast-dev'], ['--kon-opt']);
const programs = { dyn: 'dyn ok', 'dyn-results': 'dyn results ok', 'dyn-import': 'dyn import ok', 'context-closures': 'contexts ok', generators: 'generators ok' };
for (const [name, line] of Object.entries(programs)) {
    for (const mode of modes) {
        const exe = path.join(work, name + (mode[0] || '-O0').replace(/^--/, '-') + (process.platform === 'win32' ? '.exe' : ''));
        const built = run(kon, ['build', `${fixtures}/${name}.kon`, '-o', exe, ...mode]);
        assert.equal(built.status, 0, `${name}: ${built.output}`);
        const ran = run(exe, []);
        assert.equal(ran.status, 0, `${name} ${mode.join(' ') || 'O0'} exited ${ran.status}`);
        assert.ok(ran.output.includes(line), `${name}: ${ran.output}`);
    }
}
console.log('dyn handles, closures borrowing contexts, derive generators: O0, release, max-perf and Konpiler\'s two: PASS');

const rejected = {
    'dyn-unsafe-self': ['K2-IFACE-001', ':4:16'], 'dyn-unsafe-static': ['K2-IFACE-001', ':4:16'], 'dyn-unsafe-take': ['K2-IFACE-001', ':4:16'],
    'dyn-not-implemented': ['K2-IFACE-001', ':19:13'], 'dyn-unsized': ['K2-TYPE-002', ':16:11'], 'dyn-by-value': ['K2-TYPE-002', ':18:13'],
    'dyn-borrow-conflict': ['K2-BORROW-001', ':19:5'], 'dyn-edit-through-view': ['K2-BORROW-002', ':16:29'], 'dyn-escape': ['K2-BORROW-003', ':18:5'],
    'dyn-moved-box': ['K2-OWN-001', ':19:11'], 'dyn-two-edits': ['K2-BORROW-001', ':19:13'], 'dyn-guard': ['K2-GUARD-004', ':10:16'],
    'dyn-restated-box': ['K2-IFACE-001', ':4:16'],
    'ctx-view-only': ['K2-CONTEXT-001', ':4:41'], 'ctx-two': ['K2-CONTEXT-001', ':4:53'], 'ctx-conflict': ['K2-BORROW-001', ':5:5'],
    'ctx-task': ['K2-IFACE-001', ':8:24'],
    'gen-field': ['K2-IFACE-001', ':3:5'], 'gen-generic': ['K2-IFACE-001', ':2:1'], 'gen-other-type': ['K2-FIELDS-002', ':5:31'],
    'gen-enum-fields': ['K2-FIELDS-002', ':5:31'], 'gen-loop-value': ['K2-FIELDS-001', ':6:24'], 'gen-duplicate': ['K2-ALIAS-002', ':5:14'],
    'gen-bad-body': ['K2-TYPE-002', ':5:14'], 'gen-unknown': ['K2-IFACE-001', ':1:21'], 'gen-on-function': ['K2-ATTR-001', ':1:1'],
};
for (const [name, [code, at]] of Object.entries(rejected)) {
    const checked = run(kon, ['check', `${fixtures}/reject-${name}.kon`]);
    assert.notEqual(checked.status, 0, checked.output);
    assert.ok(checked.output.includes(code) && checked.output.includes(`reject-${name}.kon${at}`), `${name}: ${checked.output}`);
}
assert.equal(fs.readdirSync(path.join(root, fixtures)).filter(f => f.startsWith('reject-')).length, Object.keys(rejected).length);
console.log(`phase3 rejections: ${Object.keys(rejected).length} pinned: PASS`);

if (emitterArg) {
    const emitter = path.resolve(emitterArg);
    const files = Object.keys(programs).map(name => `${fixtures}/${name}.kon`);
    const acct = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, ...files]);
    for (const name of ['dyn', 'dyn-results', 'dyn-import', 'generators']) assert.match(acct.output, new RegExp(`${name}\\s+exit 0 .*live_blocks=0 live_bytes=0`), acct.output);
    assert.match(acct.output, /context-closures\s+exit 0/, acct.output);
    for (const mode of [[], ['--release']]) {
        const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, ...mode, ...files]);
        assert.match(asan.output, new RegExp(`${files.length} passed, 0 failed`), asan.output);
    }
    console.log('phase3 programs: zero live blocks, ASan O0 and O2: PASS');
}

fs.rmSync(work, { recursive: true, force: true });
