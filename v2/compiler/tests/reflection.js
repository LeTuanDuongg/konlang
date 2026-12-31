'use strict';
// Spec 26.40: struct metadata while compiling (fieldsOf with typeName, size, align, offset and field attributes;
// offsetOf, fieldSizeOf, fieldAlignOf), struct constants, and std/save_bytes.kon, the generated save and load.
//  1. The fixtures print what is pinned below at O0, --release, --kon-opt and --fast-dev; metadata.kon also checks
//     every offset against the bytes the backend stored, and save_bytes_test.kon compares the generated save of a game
//     hero with one written by hand.
//  2. Field names a const func reads never reach a --release program.
//  3. The rejections fail with their pinned code and place.
//  4. ASan at O0 and O2, and allocation accounting at O0 and O2 with no live block.
//  5. benchmarks/v3/comptime/save_bench.kon: the same bytes, and the generated save and load as fast as the hand-written.
//  6. Structs that derive generators: a plain loop in their module sees private fields; the cross-module rules hold.
//     field.get(edit x).m() calls m on the edited field. fieldsOf<alias.S> unrolls the S of the module named.
// usage: node v2/compiler/tests/reflection.js KON CLANG OWN_EMIT
// spec: 26.40/field-typename-the-field-s-type-as, 26.40/field-size-field-align-the-field-s
// spec: 26.40/field-offset-the-field-s-byte-offset, 26.40/field-has-word-whether-the-field-has
// spec: 26.40/field-attr-word-the-first-argument-of, 26.40/field-attributes, 26.40/struct-constants
// spec: 26.40/nested-structs-and-refusals-queued-spec-18, 26.40/diagnostics
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const [kon, clang, emitter] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang || !emitter) throw Error('usage: reflection.js KON CLANG OWN_EMIT');
const root = path.resolve(__dirname, '../../..');
const fixtures = 'v2/compiler/tests/fixtures/reflection/';
const work = fs.mkdtempSync(path.join(root, 'target/reflection-'));
const env = { ...process.env, KON_CC: clang };
function run(exe, args) {
    const r = spawnSync(exe, args, { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 600000, maxBuffer: 64 << 20 });
    assert.ifError(r.error);
    return r;
}
function checked(exe, args) {
    const r = run(exe, args);
    assert.equal(r.status, 0, exe + ' ' + args.join(' ') + '\n' + r.stdout + '\n' + r.stderr);
    return r.stdout.replace(/\r\n/g, '\n');
}
const programs = {
    [fixtures + 'metadata.kon']: '20\n4\n8\n2912464883420541148\n302\n7\n16\n8\n4\n1\n' +
        'health\ni32\n0\n4\nlevel\nu8\n4\n1\ncache\nu64\n8\n8\npos\nVec2\n16\n8\nspeed\nf32\n24\n4\nflag\nbool\n28\n1\nsmall\ni16\n30\n2\n' +
        'offsets match\n',
    [fixtures + 'constants.kon']: '0\n7\n4\n7\ntrue\n1026\n-2\n12\ntrue\n7\n4\n30\n40\n0\n18\n',
    [fixtures + 'no-names.kon']: '123139\n',
    // Spec 18: field.Type (as a type path and a type), field.isStruct, in a plain loop, a generator and a const func.
    [fixtures + 'nested.kon']: '6\n21\nfalse\ntrue\nfalse\nscalar\nscalar\n11\n',
    'v2/lib/save_bytes_test.kon': '41\nsave_bytes ok\n',
    // A plain loop over structs deriving SaveBytes, a local generator and SoaRow sees their private fields in their own
    // module, and only the pub ones of a derived struct from another module.
    [fixtures + 'derived.kon']: 'hp\nlevel\ngold\n9\n10\n3\na\nc\n301\n',
    // field.get(edit x).m() calls m on the edited field; a field or an index after get stays a place in it.
    [fixtures + 'get-method.kon']: '15\n103 112\n6\n',
    // Three structs named S in three modules: fieldsOf<a.S>, fieldsOf<b.S> and fieldsOf<S> each unroll the one named.
    [fixtures + 'two-modules.kon']: 'a.x\na.inner\nb.p\nb.q\nb.kind\nb.other\nS.m\n' +
        'false\ntrue\nfalse\nfalse\nfalse\ntrue\n1215\n21\n',
};
let builds = 0;
for (const flags of [[], ['--release'], ['--kon-opt'], ['--fast-dev']]) {
    for (const [file, expected] of Object.entries(programs)) {
        const output = path.join(work, path.basename(file, '.kon') + (flags[0] || '-O0').replace(/-/g, '_') + '.exe');
        checked(kon, ['build', file, '-o', output, ...flags]);
        assert.equal(checked(output, []), expected, file + ' ' + flags.join(' '));
        builds++;
        // O0, --kon-opt and --fast-dev keep functions nothing calls, the const func among them; --release drops it.
        if (file.endsWith('no-names.kon') && flags[0] === '--release') {
            assert.ok(!fs.readFileSync(output).includes('zqxwvut'), 'field names reached ' + output);
        }
    }
}
const rejected = [
    ['reject-unknown', 'K2-COMPTIME-002', '6:45'],
    ['reject-call', 'K2-COMPTIME-002', '5:43'],
    ['reject-offset', 'K2-COMPTIME-002', '4:16'],
    ['reject-offset-enum', 'K2-COMPTIME-002', '5:16'],
    ['reject-attr-missing', 'K2-COMPTIME-003', '9:22'],
    ['reject-attr-value', 'K2-COMPTIME-003', '7:22'],
    ['reject-attr-key', 'K2-COMPTIME-003', '8:12'],
    ['reject-attr-contract', 'K2-COMPTIME-003', '2:5'],
    ['reject-const-text', 'K2-CONST-001', '4:10'],
    ['reject-const-affine', 'K2-CONST-001', '4:10'],
    ['reject-const-func', 'K2-CONST-001', '5:30'],
    ['reject-const-cycle', 'K2-CONST-001', '5:1'],
    ['reject-const-other', 'K2-TYPE-002', '5:20', 'expected `Size`, found `Place`'],
    // Spec 18: a kept field.reject("why") stops at the field it refuses; any other argument is metadata asked wrongly.
    ['reject-refuse', 'K2-COMPTIME-004', '3:5', 'field `name:String` is refused: only i32 fields'],
    ['reject-refuse-generator', 'K2-COMPTIME-004', '18:5', 'field `inner:Inner` is refused: no nested structs here'],
    ['reject-refuse-text', 'K2-COMPTIME-002', '7:38'],
    // The cross-module rules hold for structs that derive generators: an opaque struct's fields are refused, and
    // fieldsOf<T> in a generic function is refused. (Only pub fields from another module: derived.kon.)
    ['reject-derived-opaque', 'K2-TYPE-002', '6:5', 'opaque struct'],
    ['reject-derived-generic', 'K2-FIELDS-002', '5:27'],
    // A view receiver for an edit method is refused, not edited.
    ['reject-get-view-method', 'K2-CALL-001', '14:5'],
];
for (const [name, code, at, words] of rejected) {
    const r = run(kon, ['check', fixtures + name + '.kon']);
    const text = r.stdout + r.stderr;
    assert.notEqual(r.status, 0, name);
    assert.ok(text.includes(code) && text.includes(name + '.kon:' + at), name + ':\n' + text);
    if (words) assert.ok(text.includes(words), name + ':\n' + text);
}
const files = [fixtures + 'metadata.kon', fixtures + 'constants.kon', fixtures + 'no-names.kon', fixtures + 'nested.kon', 'v2/lib/save_bytes_test.kon',
    fixtures + 'derived.kon', fixtures + 'get-method.kon', fixtures + 'two-modules.kon'];
for (const release of [false, true]) {
    const asan = checked(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, ...(release ? ['--release'] : []), ...files]);
    assert.match(asan, new RegExp(`ASan programs: ${files.length} passed, 0 failed`), asan);
    const acct = checked(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, ...(release ? [] : ['--debug']), ...files]);
    const rows = acct.trim().split(/\r?\n/);
    assert.equal(rows.length, files.length, acct);
    for (const row of rows) {
        assert.match(row, /exit 0/);
        assert.ok(row.includes('(no allocator activity)') || row.includes('live_blocks=0 live_bytes=0'), row);
    }
}
const bench = path.join(work, 'save_bench.exe');
checked(kon, ['build', 'benchmarks/v3/comptime/save_bench.kon', '--release', '-o', bench]);
const timed = checked(bench, []);
assert.match(timed, /same true/);
const [, generated, written] = timed.match(/save: generated (\d+) ms, hand-written (\d+) ms/).map(Number);
const [, generatedLoad, writtenLoad] = timed.match(/load: generated (\d+) ms, hand-written (\d+) ms/).map(Number);
// Within the noise of one machine: the generated code is the hand-written code.
assert.ok(generated <= written * 1.25 + 10, timed);
assert.ok(generatedLoad <= writtenLoad * 1.25 + 10, timed);
fs.rmSync(work, { recursive: true, force: true });
console.log(`reflection: ${builds} builds matched (O0, release, kon-opt, fast-dev), offsets match the stored bytes, no field names in the program, ` +
    `${rejected.length} rejections pinned, ASan and accounting O0/O2 clean; save ${generated} ms generated vs ${written} ms by hand, ` +
    `load ${generatedLoad} vs ${writtenLoad} ms`);
