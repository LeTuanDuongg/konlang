'use strict';

// Core fixes found while porting (2026-12-15):
//  1. library-names/: a module's own struct named like a library type (Pool, Arena, Mutex) is that struct, also when a
//     generic function in another module returns it. It used to resolve to the library type: K2-TYPE-002.
//  2. temporaries.kon: `.length`/`.capacity` of a list and `.byteLength` of a String that a call makes, read through a
//     view of the value held for the expression; with an emitter, zero live blocks and a clean ASan run at O0 and O2.
//  3. generic-copy.kon: a generic struct declared Copy is read, not moved, inside generic methods.
//  4. held.kon, held-generic.kon: values a call or literal makes, passed to `view` parameters or as a `view self`
//     receiver, are held for the call and dropped after it; arguments are still evaluated left to right. A view
//     returned from such a value cannot outlive the call (reject-held-escape.kon, K2-BORROW-004).
//  5. literal-strings.kon: a text literal where a String is expected is that String.
//  6. clone.kon: List<T>.clone() for a Copy T; a List<String> cannot be cloned this way (K2-TYPE-002).
//  7. two-phase.kon: `f(edit w, w.speed)` copies the Copy value before the edit loan begins; a view of the same place
//     next to `edit` stays an error (reject-two-phase-view.kon, K2-BORROW-001).
//  8. keyword-names.kon: keywords as field, record field and method names and after `.`.
//  9. A type mismatch at an argument, a return, a typed binding or a record field names both types.
// Found writing the font reader and the block world by hand (2026-12-16):
// 10. imported-constants/: a constant of an imported module bounds a range (it was K2-TYPE-002).
// 11. from-name.kon: `from` is a word only after a result type; elsewhere it names a value.
// 12. float-bits.kon: f32/f64 `bits()` and `fromBits()`, the IEEE 754 bits unchanged.
// 13. insert.kon: List.insert(index, value), for Copy and owning elements; past the length it traps.
// 14. powers.kon: math3d expF, logF and powF.
// 15. Syntax errors say why: a keyword as a name, an `if` value without `else`, a call inside `{...}`, an unknown escape.
// Phase 2 (spec 26.16):
// 16. if-values.kon: `if`/`else` as a value; branches of two types name both.
// Each runs at O0 and in release and exits 0.
// usage: node v2/compiler/tests/core_quality.js KON CLANG [OWN_EMIT]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, emitterArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/core_quality.js KON CLANG [OWN_EMIT]');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
const env = { ...process.env, KON_CC: clang };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/core-quality-'));
const fixtures = 'v2/compiler/tests/fixtures/core-quality';
const exe = name => path.join(work, name + (process.platform === 'win32' ? '.exe' : ''));

function run(bin, args) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
}

const cases = { 'library-names': 'library-names/main.kon', temporaries: 'temporaries.kon', 'generic-copy': 'generic-copy.kon',
    held: 'held.kon', 'held-generic': 'held-generic.kon', 'literal-strings': 'literal-strings.kon', clone: 'clone.kon',
    'two-phase': 'two-phase.kon', 'keyword-names': 'keyword-names.kon', 'imported-constants': 'imported-constants/main.kon',
    'from-name': 'from-name.kon', 'float-bits': 'float-bits.kon', insert: 'insert.kon', powers: 'powers.kon',
    'if-values': 'if-values.kon' };
for (const [name, file] of Object.entries(cases)) {
    for (const mode of [[], ['--release']]) {
        const out = exe(name + (mode.length ? '-release' : ''));
        const built = run(kon, ['build', `${fixtures}/${file}`, '-o', out, ...mode]);
        assert.equal(built.status, 0, `${name}: ${built.output}`);
        const ran = run(out, []);
        assert.equal(ran.status, 0, `${name} ${mode.join(' ') || 'O0'}: exit ${ran.status} ${ran.output}`);
    }
}
console.log('library type names, members of temporaries, Copy generic structs, held view arguments, String literals, List.clone: O0 and release: PASS');
const rejected = { 'reject-held-escape': ['K2-BORROW-004', ':4:13'], 'reject-clone-struct': ['K2-TYPE-002', ':4:17'],
    'reject-two-phase-view': ['K2-BORROW-001', ':4:19'] };
for (const [name, [code, at]] of Object.entries(rejected)) {
    const checked = run(kon, ['check', `${fixtures}/${name}.kon`]);
    assert.notEqual(checked.status, 0, checked.output);
    assert.ok(checked.output.includes(code) && checked.output.includes(`${name}.kon${at}`), `${name}: ${checked.output}`);
}
console.log(`held escape, clone of what nothing says how to copy, a view beside edit: ${Object.keys(rejected).length} pinned: PASS`);

const mismatches = [
    ['argument', 'func show(s: str) { print(s) }\nfunc main(): i32 {\n    let s = String("a")\n    show(s)\n    return 0\n}\n', 'expected `str`, found `String`', ':4:10'],
    ['return', 'func f(): u64 {\n    let x: i32 = 1\n    return x\n}\nfunc main(): i32 { return 0 }\n', 'expected `u64`, found `i32`', ':3:5'],
    ['binding', 'func main(): i32 {\n    let x: List<u8> = some(3 as u64)\n    return 0\n}\n', 'expected `List<u8>`, found `Option<u64>`', ':2:5'],
    ['field', 'struct P {\n    v: f32\n}\nfunc main(): i32 {\n    let p = P { v: true }\n    return 0\n}\n', 'expected `f32`, found `bool`', ':5:17'],
    ['generic', 'struct Bag<T> {\n    items: List<T>\n}\nfunc size(b: view Bag<u64>): u64 { return 0 }\nfunc main(): i32 {\n    let b = Bag<i32> { items: list[] }\n    let n = size(b)\n    return 0\n}\n', 'expected `view Bag<u64>`, found `Bag<i32>`', ':7:18'],
    ['operands', 'func main(): i32 {\n    let a: f32 = 1.0\n    let b: i32 = 2\n    let c = a + b\n    return 0\n}\n', 'the left side is `f32` and the right side is `i32`', ':4:13'],
    ['condition', 'func main(): i32 {\n    let n: u64 = 3\n    if n { return 1 }\n    return 0\n}\n', 'expected `bool`, found `u64`', ':3:5'],
    ['if-branches', 'func main(): i32 {\n    let n: i64 = 1\n    let v = if true { n } else { String("x") }\n    return 0\n}\n', 'expected `i64`, found `String`', ':3:32'],
];
// A missing name and a missing method say which; their codes are unchanged.
const named = [
    ['name', 'func main(): i32 {\n    let x = nothere\n    return 0\n}\n', 'K2-TYPE-002: name: `nothere` is not defined here', ':2:13'],
    ['method', 'func main(): i32 {\n    var xs: List<u8> = list[]\n    xs.push(1)\n    return 0\n}\n', 'K2-FRONTEND-001: no method `push` on `List<u8>`', ':3:5'],
];
for (const [name, source, words, at] of named) {
    const file = path.join(work, 'named-' + name + '.kon');
    fs.writeFileSync(file, source);
    const checked = run(kon, ['check', file]);
    assert.notEqual(checked.status, 0, checked.output);
    assert.ok(checked.output.includes(words) && checked.output.includes('named-' + name + '.kon' + at), `${name}: ${checked.output}`);
}
for (const [name, source, words, at] of mismatches) {
    const file = path.join(work, 'mismatch-' + name + '.kon');
    fs.writeFileSync(file, source);
    const checked = run(kon, ['check', file]);
    assert.notEqual(checked.status, 0, checked.output);
    assert.ok(checked.output.includes('K2-TYPE-002: type: ' + words) && checked.output.includes('mismatch-' + name + '.kon' + at), `${name}: ${checked.output}`);
}
console.log(`type mismatches name both types, missing names and methods are named: ${mismatches.length + named.length} pinned: PASS`);

// Syntax errors keep K2-SYN-003 and say why.
const worded = [
    ['keyword', 'struct T {\n    a: u64\n}\npub func none(): T { return T { a: 0 } }\nfunc main(): i32 { return 0 }\n', 'unexpected keyword `none`; keywords cannot be names', ':4:10'],
    ['if-value', 'func main(): i32 {\n    let free = true\n    let v: i32 = if free { 1 }\n    return v\n}\n', 'an `if` used as a value needs an `else` branch', ':3:31'],
    ['interpolated-take', 'func f(s: String): u64 { return s.byteLength }\nfunc main(): i32 {\n    let s = String("Kon")\n    print("n {f(take s)}")\n    return 0\n}\n', 'only names, fields, indexes, literals, arithmetic and calls that only look go inside', ':4:17'],
    ['escape', 'func main(): i32 {\n    print("a \\(1)")\n    return 0\n}\n', 'unknown escape `\\(`', ':2:11'],
    ['open-text', 'func main(): i32 {\n    print("a\n    return 0\n}\n', 'this text has no closing quote on its line', ':2:11'],
    ['lone-brace', 'func main() {\n    print("a }")\n}\n', 'a `}` in a text is written `}}`', ':2:11'],
    ['open-brace', 'func main() {\n    print("if x {")\n}\n', 'a `{` in a text is written `{{`', ':2:11'],
    ['open-brace-later', 'func main() {\n    print("{{a}} if x { y")\n    let b = "c"\n}\n', 'a `{` in a text is written `{{`', ':2:11'],
];
for (const [name, source, words, at] of worded) {
    const file = path.join(work, 'syntax-' + name + '.kon');
    fs.writeFileSync(file, source);
    const checked = run(kon, ['check', file]);
    assert.notEqual(checked.status, 0, checked.output);
    assert.ok(checked.output.includes('K2-SYN-003: syntax: ' + words) && checked.output.includes('syntax-' + name + '.kon' + at), `${name}: ${checked.output}`);
}
// Inserting past the length stops the program.
for (const mode of [[], ['--release']]) {
    const out = exe('insert-past-end' + (mode.length ? '-release' : ''));
    const built = run(kon, ['build', `${fixtures}/insert-past-end.kon`, '-o', out, ...mode]);
    assert.equal(built.status, 0, built.output);
    assert.notEqual(run(out, []).status, 0, 'insert past the length must trap');
}
console.log(`syntax errors say why, insert past the length traps: ${worded.length + 2} pinned: PASS`);

if (emitterArg) {
    const emitter = path.resolve(emitterArg);
    for (const name of ['temporaries', 'held', 'held-generic', 'literal-strings', 'clone', 'two-phase', 'insert']) {
        const fixture = `${fixtures}/${name}.kon`;
        const acct = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, fixture]);
        assert.match(acct.output, new RegExp(name + '\\s+exit 0 .*live_blocks=0 live_bytes=0'), acct.output);
        for (const mode of [[], ['--release']]) {
            const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, ...mode, fixture]);
            assert.match(asan.output, /1 passed, 0 failed/, asan.output);
        }
    }
    console.log('temporaries, held arguments, String literals, List.clone, List.insert: zero live blocks, ASan O0 and O2: PASS');
}
fs.rmSync(work, { recursive: true, force: true });
