'use strict';

// Const generics (spec 26.23): `const N` parameters on functions, methods, structs, enums, interfaces and aliases,
// expressions over them in array lengths and type arguments, inference, and dimension-checked operators.
//  1. fixtures/const-generics/values.kon prints `const generics ok` and exits 0 at O0, in release, with --max-perf and
//     with --fast-dev.
//  2. Each reject-*.kon fails with its pinned code and location: K2-TYPE-002 for sizes that do not match, K2-CONST-001
//     for values that are not constant, out of range or past a budget, K2-GEN-001 for a parameter nothing fixes.
//  3. With an emitter: zero live blocks under allocation accounting and a clean ASan run at O0 and O2.
// usage: node v2/compiler/tests/const_generics_full.js KON CLANG [OWN_EMIT]
// spec: 26.23/expressions, 26.23/inference, 26.23/copies, 26.23/budgets-and-failures
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, emitterArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/const_generics_full.js KON CLANG [OWN_EMIT]');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
const env = { ...process.env, KON_CC: clang };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/const-generics-'));
const fixtures = 'v2/compiler/tests/fixtures/const-generics';
const fixture = `${fixtures}/values.kon`;

function run(bin, args) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
}

const modes = [[], ['--release'], ['--max-perf']];
if (process.platform === 'win32') modes.push(['--fast-dev']);
for (const mode of modes) {
    const exe = path.join(work, 'values' + (mode[0] || '-O0').replace(/^--/, '-') + (process.platform === 'win32' ? '.exe' : ''));
    const built = run(kon, ['build', fixture, '-o', exe, ...mode]);
    assert.equal(built.status, 0, built.output);
    const ran = run(exe, []);
    assert.equal(ran.status, 0, `values ${mode.join(' ') || 'O0'} exited ${ran.status}\n${ran.output}`);
    assert.match(ran.output, /const generics ok/);
}
console.log(`const generics: O0, ${modes.slice(1).map(m => m[0].slice(2)).join(', ')}: PASS`);

// Random expressions over two parameters: the length a template computes is the one 64-bit wrapping arithmetic gives, and
// a reordered spelling of the same polynomial is the same type in the template. Those with a step below zero are built by
// themselves: a build that checks overflow (spec 1.4) refuses them.
{
    let seed = 20261216;
    const random = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
    const wrap = v => BigInt.asUintN(64, v);
    const leaf = () => [['A', (a, b) => a], ['B', (a, b) => b], [String(1 + random(6)), null]][random(3)];
    const make = depth => {
        if (depth === 0) { const [text, f] = leaf(); const value = BigInt(text.match(/^\d+$/) ? text : 0); return { text, swapped: text, f: f || (() => value), fits: () => true }; }
        const l = make(depth - 1), r = make(depth - 1), op = random(5), fits = (a, b) => l.fits(a, b) && r.fits(a, b);
        if (op < 2) return { text: `(${l.text} + ${r.text})`, swapped: `(${r.swapped} + ${l.swapped})`, f: (a, b) => wrap(l.f(a, b) + r.f(a, b)), fits };
        if (op < 4) return { text: `(${l.text} * ${r.text})`, swapped: `(${r.swapped} * ${l.swapped})`, f: (a, b) => wrap(l.f(a, b) * r.f(a, b)), fits };
        return { text: `(${l.text} - ${r.text} + ${r.text})`, swapped: l.swapped, f: l.f, fits: (a, b) => fits(a, b) && l.f(a, b) >= r.f(a, b) };
    };
    const kinds = { fitting: { lines: [], checks: [] }, wrapping: { lines: [], checks: [] } };
    for (let i = 0, made = 0; made < 120; i++) {
        const e = make(1 + random(3)), a = BigInt(1 + random(5)), b = BigInt(1 + random(5)), value = e.f(a, b);
        if (value === 0n || value > 400n) continue;
        const { lines, checks } = e.fits(a, b) ? kinds.fitting : kinds.wrapping, n = checks.length;
        lines.push(`func f${n}<const A: u64, const B: u64>(): u64 {\n    let x: [u8; ${e.text}] = [0; ${e.swapped}]\n    return x.length\n}`);
        checks.push(`    if f${n}<${a}, ${b}>() != ${value} { return ${n + 1} }`);
        made++;
    }
    const build = (name, text, ...flags) => {
        const source = path.join(work, `${name}.kon`), exe = path.join(work, `${name}.exe`);
        fs.writeFileSync(source, text);
        const built = run(kon, ['build', source, '-o', exe, ...flags]);
        return { ...built, exe };
    };
    const program = ({ lines, checks }) => lines.join('\n') + '\nfunc main(): i32 {\n' + checks.join('\n') + '\n    return 0\n}\n';
    const right = (name, ...flags) => {
        const built = build(name, program(kinds[name]), ...flags);
        assert.equal(built.status, 0, built.output);
        assert.equal(run(built.exe, []).status, 0, name);
    };
    const refused = (...flags) => {
        const built = build('wrapping', program(kinds.wrapping), ...flags);
        assert.notEqual(built.status, 0, 'a length with a step below zero was accepted');
        assert.match(built.output, /K2-CONST-001: .*does not fit/);
    };
    assert.ok(kinds.fitting.checks.length > 60 && kinds.wrapping.checks.length > 10);
    right('fitting');
    right('fitting', '--check-overflow');
    refused('--check-overflow');
    // Does this compiler check when it is not told to?
    const plain = build('default', 'func more(a: u8): u8 { return a + 200 }\nfunc main(): i32 {\n    if more(100) != 44 { return 1 }\n    return 0\n}\n');
    assert.equal(plain.status, 0, plain.output);
    if (run(plain.exe, []).status === 0) right('wrapping'); else refused();
    console.log(`const generics: ${kinds.fitting.checks.length} random length expressions, and ${kinds.wrapping.checks.length} that wrap on the way, match 64-bit arithmetic: PASS`);
}

const T = 'K2-TYPE-002', C = 'K2-CONST-001', G = 'K2-GEN-001', I = 'K2-IFACE-001';
const rejected = {
    'mul-inner': [T, ':8:13', 'expected `M<C, K>` with R = 2, C = 3, found `M<2, 3>`'],
    'mul-result': [T, ':8:5', 'expected `M<2, 3>`, found `M<2, 4>`'],
    'add-shape': [T, ':8:13', 'the left side is `M<2, 3>` and the right side is `M<3, 2>`'],
    'template-shape': [T, ':3:39', 'expected `M<C, R>`, found `M<R, C>`'],
    'template-length': [T, ':1:52', 'expected `[u8; N + 1]`, found `[u8; N]`'],
    'dot': [T, ':5:15', 'expected `view [f32; N]` with N = 3, found `[f32; 4]`'],
    'deferred': [T, ':5:10', 'expected `[u8; N * 2]` with N = 2, found `[u8; 3]`'],
    'alias-count': [T, ':3:5', 'expected `[i32; 3]`, found `[i32; 2]`'],
    'argument-type': [T, ':2:42', ''], 'bool-length': [T, ':1:44', ''],
    'bound': [T, ':1:51', ''], 'bound-type': [I, ':3:8', ''], 'operator-form': [I, ':1:35', ''],
    'unknown': [G, ':3:8', ''], 'underdetermined': [G, ':4:8', ''], 'alias-unused': [G, ':1:13', ''],
    'negative': [C, ':2:17', ''], 'divide': [C, ':2:17', ''], 'divide-template': [C, ':3:13', ''], 'too-long': [C, ':2:17', ''],
    'runtime': [C, ':3:17', ''], 'runtime-argument': [C, ':2:51', ''], 'recursion': [C, ':3:12', 'limit'],
    'call-length': [C, ':2:34', 'give the result its own const parameter'],
};
const files = fs.readdirSync(path.join(root, fixtures)).filter(f => f.startsWith('reject-')).map(f => f.slice(7, -4)).sort();
assert.deepEqual(Object.keys(rejected).sort(), files);
for (const [name, [code, at, words]] of Object.entries(rejected)) {
    const output = path.join(work, 'rejected.exe');
    const checked = run(kon, ['build', `${fixtures}/reject-${name}.kon`, '-o', output]);
    assert.notEqual(checked.status, 0, `${name} was accepted`);
    assert.ok(checked.output.includes(`${code}:`) && checked.output.includes(`reject-${name}.kon${at}`), `${name}: ${checked.output}`);
    assert.ok(checked.output.includes(words), `${name}: ${checked.output}`);
    assert.ok(!fs.existsSync(output), name);
}
console.log(`const generics rejections: ${files.length} pinned: PASS`);

if (emitterArg) {
    const emitter = path.resolve(emitterArg);
    const acct = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, fixture]);
    assert.match(acct.output, /values\s+exit 0 .*(live_blocks=0 live_bytes=0|no allocator activity)/, acct.output);
    for (const mode of [[], ['--release']]) {
        const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, ...mode, fixture]);
        assert.match(asan.output, /1 passed, 0 failed/, asan.output);
    }
    console.log('const generics: zero live blocks, ASan O0 and O2: PASS');
}

fs.rmSync(work, { recursive: true, force: true });
