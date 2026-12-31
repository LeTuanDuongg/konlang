'use strict';
// X1.14, `@cached(n)`: a pure function that remembers its last n results (v2/compiler/cached_v2.kon, spec 26.114).
//  1. forms.kon: every kind of argument and result, methods, instances, `dyn`, recursion: the same output with the stores
//     and without them, in every kind of build.
//  2. bits.kon: NaNs with different bits, 0.0 and -0.0, infinities. A store that compared with `==` would answer wrongly.
//  3. trap.kon: a trap inside a cached function gives the same report and exit status, the first time and later.
//  4. How often the body runs, call by call, against a small model: at most n results, the oldest goes first, a hit does
//     not make a result younger, and a body that calls itself.
//  5. threads.kon: eight workers at once, and each thread runs the body for itself.
//  6. What is refused, with its words; an unknown or impure function; the builds that keep the plain function.
//  7. Unit builds and run counts (X1.12) know the body from the function that looks its results up.
//  8. Random programs: random argument and result types, against the plain build and the model.
// usage: node v2/compiler/tests/cached.js KON CLANG [SEED]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const [kon, clang] = process.argv.slice(2, 4).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: cached.js KON CLANG [SEED]');
const seed = /^\d+$/.test(process.argv[4] || '') ? Number(process.argv[4]) : 10524;
const root = path.resolve(__dirname, '../../..');
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/cached');
const windows = process.platform === 'win32';
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/cached-'));
const lanes = Number(process.env.KON_TEST_LANES) || Math.min(4, Math.max(1, os.cpus().length >> 2));
const off = { KON_CACHED: '0' };

function run(exe, list, extra) {
    return new Promise(done => execFile(exe, list, { cwd: root, env: { ...process.env, KON_CC: clang, ...extra }, encoding: 'utf8', windowsHide: true, timeout: 300000, maxBuffer: 64 << 20 },
        (error, stdout, stderr) => done({ status: error ? error.code ?? error.signal : 0, stdout, stderr, text: (stdout + stderr).replace(/\r\n/g, '\n') })));
}
async function good(file, name, flags = [], extra = {}) {
    const exe = path.join(work, name + '.exe');
    const ir = path.join(work, name + '.ll');
    const r = await run(kon, ['build', file, '-o', exe, ...flags], { KON_SAVE_IR: ir, ...extra });
    assert.equal(r.status, 0, `${file} ${flags.join(' ')}\n${r.text}`);
    // The stores in the image: one for each cached function, instance and method.
    const stores = fs.existsSync(ir) ? [...fs.readFileSync(ir, 'utf8').matchAll(/^@f\d+\.store = internal thread_local global /gm)].length : -1;
    return { exe, ir, stores, text: r.text };
}
async function pool(jobs) {
    let next = 0;
    await Promise.all(Array.from({ length: lanes }, async () => { while (next < jobs.length) await jobs[next++](); }));
}
const kinds = [['plain', []], ['release', ['--release']], ['opt', ['--kon-opt']], ['fast', ['--fast-dev']], ['debug', ['--debug-info']], ['large', ['--large-program']]];

// spec: 26.48/cached-n-pure-function-method-its-last
// spec: 26.114/same-answers, 26.114/what-it-takes, 26.114/bit-for-bit
async function sameOutput() {
    for (const [name, stores, lines] of [['forms', 21, 23 * 3 * 20 + 5], ['bits', 6, 0], ['threads', 2, 32]]) {
        const file = path.join(fixtures, name + '.kon');
        const plain = await good(file, name + '-off', ['--release'], off);
        assert.equal(plain.stores, 0);
        const said = await run(plain.exe, []);
        assert.equal(said.status, 0, said.text);
        const count = said.text.split('\n').length - 1;
        if (lines) assert.equal(count, lines, name);
        await pool(kinds.map(([kind, flags]) => async () => {
            const b = await good(file, `${name}-${kind}`, flags);
            assert.equal(b.stores, stores, `${name} ${kind}: stores`);
            const r = await run(b.exe, []);
            assert.deepEqual([r.status, r.text], [0, said.text], `${name} ${kind}`);
        }));
        if (name === 'bits') {
            const third = said.text.split('\n').slice(0, count / 3);
            assert.deepEqual([third[0], third[5], third[10].includes('nan')], ['inf', '-inf', true], '1 / 0.0, 1 / -0.0, 1 / NaN');
            assert.deepEqual(third.slice(1, 3), ['0', '1']);
            assert.equal(third[6], String(1n << 63n), 'the bits of -0.0, just after those of 0.0');
        }
        console.log(`cached: ${name}.kon, ${stores} stores, ${count} lines the same in ${kinds.length} kinds of build: PASS`);
    }
}

// ---------- how often the body runs ----------
// The compiler's own text, with a count at the start of every body, built by Clang. `runs()` tells it to the program.
const counter = path.join(work, 'runs.c');
fs.writeFileSync(counter, `#include <stdint.h>\n#include <stdatomic.h>\nstatic _Atomic uint64_t n;\nvoid test_ran(void) { atomic_fetch_add(&n, 1); }\nuint64_t test_runs(void) { return atomic_load(&n); }\n`);
async function counted(file, name) {
    const made = await good(file, name + '-text', ['--release', '--link', counter]);
    const text = fs.readFileSync(made.ir, 'utf8').replace(/\r/g, '');
    let bodies = 0;
    const patched = text.replace(/^define [^\n]*@f\d+\.plain(?:\.sret)?\([^\n]*\{\n(?:[\w.]+:\n)?/gm, m => { bodies++; return m + '  call void @test_ran()\n'; });
    assert.equal(bodies, made.stores, 'one body for each store');
    const ir = path.join(work, name + '-counted.ll');
    fs.writeFileSync(ir, patched + '\ndeclare void @test_ran()\n');
    const exe = path.join(work, name + '-counted.exe');
    const folder = path.dirname(kon);
    const libs = windows ? ['-lws2_32', '-lbcrypt'] : ['-lpthread', '-lm'];
    const r = await run(clang, ['-O1', '-march=native', '-Wno-override-module', ir, counter, path.join(folder, 'kon-runtime.a'), path.join(folder, 'runtime/host.o'), ...libs, '-o', exe]);
    assert.equal(r.status, 0, r.text);
    const said = await run(exe, []);
    assert.equal(said.status, 0, said.text);
    return said.text;
}
// The last `n` results, the oldest first; a hit changes nothing.
function store(n) {
    const kept = [];
    let runs = 0;
    return { call(key, body) {
        const at = kept.find(e => e.key === key);
        if (at) return at.value;
        runs++;
        const value = body();
        kept.push({ key, value });
        if (kept.length > n) kept.shift();
        return value;
    }, get runs() { return runs; } };
}
function dice(number) {
    let state = BigInt(number) * 0x9E3779B97F4A7C15n & 0xFFFFFFFFFFFFFFFFn;
    return n => {
        state = (state ^ (state << 13n)) & 0xFFFFFFFFFFFFFFFFn;
        state ^= state >> 7n;
        state = (state ^ (state << 17n)) & 0xFFFFFFFFFFFFFFFFn;
        return Number((state >> 11n) % BigInt(n));
    };
}
// spec: 26.114/at-most-n-the-oldest-first
async function kept() {
    const roll = dice(seed);
    // One number, two numbers, none; stores of one entry, of few, and with chains (more than 4).
    const sizes = [1, 2, 3, 4, 5, 8, 9, 40];
    const lines = ['extern "C" func test_runs(): u64'];
    const body = [];
    const want = [];
    let runs = 0;
    const functions = sizes.map((n, i) => {
        lines.push(`@cached(${n})\nfunc f${i}(a: u64, b: i32): u64 { return a * 1000 + (b as i64 + 5) as u64 }`);
        return store(n);
    });
    // In turn: 1 2 3 1 2 3 with room for two always misses; then a hit must not save the oldest: a b a c a.
    const keys = [];
    for (const k of [1, 2, 3, 1, 2, 3, 4, 5, 4, 6, 4, 7, 7, 6]) keys.push([k, 0]);
    for (let i = 0; i < 700; i++) keys.push([roll(4) ? roll(12) : roll(90), roll(3) - 1]);
    lines.push(`func keys(): List<[i32; 2]> { return list[${keys.map(k => `[${k[0]}, ${k[1]}]`).join(', ')}] }`);
    sizes.forEach((n, i) => {
        const before = functions[i];
        let ran = 0;
        keys.forEach(([a, b]) => {
            const value = before.call(`${a} ${b}`, () => a * 1000 + b + 5);
            runs += before.runs - ran;
            ran = before.runs;
            want.push(`${value} ${runs}`);
        });
        body.push(`    for i in 0..ks.length {\n        let v = f${i}(ks[i][0] as u64, ks[i][1])\n        print("{v} {ran()}")\n    }`);
    });
    // The body calls the function: what it keeps meanwhile counts.
    const fib = store(3);
    const down = n => fib.call(String(n), () => n < 2 ? n : down(n - 1) + down(n - 2));
    lines.push('@cached(3)\nfunc fib(n: u64): u64 {\n    if n < 2 { return n }\n    return fib(n - 1) + fib(n - 2)\n}');
    for (const n of [1, 9, 30, 29, 27, 5, 30]) {
        const already = fib.runs;
        const value = down(n);
        runs += fib.runs - already;
        want.push(`${value} ${runs}`);
        body.push(`    let v${want.length} = fib(${n})\n    print("{v${want.length}} {ran()}")`);
    }
    lines.push(`func ran(): u64 {\n    var n: u64 = 0\n    unsafe { n = test_runs() }\n    return n\n}`, `func main(): i32 {\n    let ks = keys()\n${body.join('\n')}\n    return 0\n}\n`);
    const file = path.join(work, 'kept.kon');
    fs.writeFileSync(file, lines.join('\n').replace(/print\("\{(\w+)\} \{ran\(\)\}"\)/g, 'let r_$1 = ran()\n        print("{$1} {r_$1}")'));
    const said = (await counted(file, 'kept')).trim().split('\n');
    assert.equal(said.length, want.length);
    want.forEach((line, i) => assert.equal(said[i], line, `call ${i}: result, and bodies run so far`));
    console.log(`cached: the body runs in ${runs} of ${want.length} calls, the very ones the model says, in stores of ${sizes.join(', ')}: PASS`);
}
// spec: 26.114/a-store-per-thread
async function threads() {
    const file = path.join(work, 'each.kon');
    fs.writeFileSync(file, `extern "C" func test_runs(): u64
@cached(8)
func slow(n: u64): u64 {
    var sum: u64 = n
    for i in 0..3000000 { sum = (sum * 31 + 7) % 1000003 }
    return sum
}
struct Job implements Copy {
    sum: u64
    busy: u64
}
func work(job: edit Job) {
    for i in 0..500 { job.sum = job.sum + slow((i % 4) as u64) }
    // Long enough that no worker does all the jobs.
    for i in 0..20000000 { job.busy = (job.busy * 31 + 7) % 1000003 }
}
func main(): i32 {
    var jobs: List<Job> = list[]
    for i in 0..16 { jobs.add(Job { sum: 0, busy: 1 }) }
    parallelFor(edit jobs, 4, work)
    for i in 1..jobs.length { if jobs[i].sum != jobs[0].sum { return 1 } }
    var runs: u64 = 0
    unsafe { runs = test_runs() }
    print(runs)
    return 0
}
`);
    const runs = Number((await counted(file, 'each')).trim());
    // Four keys in each of the threads that got a job: a store they shared would leave 4, and 16 is the most.
    assert.ok(runs > 4 && runs <= 16 && runs % 4 === 0, `bodies run: ${runs}`);
    console.log(`cached: 4 workers ran the body ${runs} times for 4 arguments, each for itself: PASS`);
}

// ---------- a trap inside ----------
// spec: 26.114/nothing-from-a-trap
async function traps() {
    const source = fs.readFileSync(path.join(fixtures, 'trap.kon'), 'utf8');
    for (const at of [2, 3, 5]) {
        const file = path.join(work, `trap${at}.kon`);
        fs.writeFileSync(file, source.replace('const AT: u64 = 2', `const AT: u64 = ${at}`));
        for (const [kind, flags] of kinds.slice(0, 4)) {
            const [a, b] = [await good(file, `trap${at}-${kind}`, flags), await good(file, `trap${at}-${kind}-off`, flags, off)];
            assert.deepEqual([a.stores, b.stores], [2, 0]);
            const [x, y] = [await run(a.exe, []), await run(b.exe, [])];
            // --kon-opt builds a call into its caller where that pays, and the list of callers then leaves it out.
            const seen = r => [r.status, kind === 'opt' ? r.text.replace(/^  (?!checked).*\n/gm, '') : r.text];
            assert.deepEqual(seen(x), seen(y), `${at} ${kind}`);
            if (at === 2) assert.equal(x.status, 0, x.text);
            else {
                assert.notEqual(x.status, 0);
                // A --release image stops without a word.
                if (kind !== 'release') assert.match(x.text, /^11\n13\n11\n[^]*index out of bounds[^]*trap3?5?\.kon:7\n(  .*: index \d+, length \d+\n|  index \d+, length \d+\n)?  checked at /, x.text);
            }
        }
    }
    // Without an end: the stack is full, and the trap says where, as for any function.
    const deep = path.join(work, 'deep.kon');
    fs.writeFileSync(deep, '@cached(4)\nfunc down(n: u64): u64 { return down(n + 1) + 1 }\nfunc main(): i32 {\n    print(down(1))\n    return 0\n}\n');
    const full = await run((await good(deep, 'deep')).exe, []);
    assert.notEqual(full.status, 0);
    if (windows) assert.match(full.text, /^trap: stack overflow at deep\.kon:2\n  down at deep\.kon:2\n/);
    // The store is written after the body, never before: what a trap leaves is what was there.
    const ir = fs.readFileSync(path.join(work, 'trap3-plain.ll'), 'utf8').replace(/\r/g, '');
    const looks = [...ir.matchAll(/^define internal i64 @f(\d+)\(i64 %a1\) [^]*?^\}/gm)].filter(m => m[0].includes('.store'));
    assert.equal(looks.length, 2);
    for (const [text, n] of looks) {
        const body = text.indexOf(`@f${n}.plain(`);
        assert.ok(body > 0 && text.indexOf(`@f${n}.keep(`) > body, text);
        assert.ok(!/store [^\n]*%(head|entry\.p|store|kept)\b/.test(text), 'only .keep writes the store');
    }
    console.log('cached: a trap inside gives the same lines, report and status in 4 kinds of build, and nothing is kept: PASS');
}

// ---------- what is refused ----------
const quiet = 'func main(): i32 { return 0 }\n';
const refused = {
    'no number': ['@cached\nfunc f(a: u64): u64 { return a }', /@cached\(n\)/],
    'a text': ['@cached("4")\nfunc f(a: u64): u64 { return a }', /@cached\(n\)/],
    'two numbers': ['@cached(4, 5)\nfunc f(a: u64): u64 { return a }', /@cached\(n\)/],
    none: ['@cached(0)\nfunc f(a: u64): u64 { return a }', /n is at least 1/],
    'too many': ['@cached(5000)\nfunc f(a: u64): u64 { return a }', /5000 results of 24 bytes are too many; every thread has a store of its own, of at most 65536 bytes/],
    'far too many': ['@cached(18446744073709551615)\nfunc f(a: u64): u64 { return a }', /are too many/],
    twice: ['@cached(4)\n@cached(4)\nfunc f(a: u64): u64 { return a }', /K2-ATTR-001/],
    'a struct': ['@cached(4)\nstruct S { a: u64 }', /K2-ATTR-001/],
    'an extern': ['@cached(4)\nextern "C" func f(a: u64): u64', /K2-ATTR-001/],
    'a const func': ['@cached(4)\nconst func f(a: u64): u64 { return a }', /K2-ATTR-001/],
    'a String': ['@cached(4)\nfunc f(a: String): u64 { return a.byteLength }', /the arguments are numbers/],
    'a view of a String': ['@cached(4)\nfunc f(a: view String): u64 { return a.byteLength }', /the arguments are numbers/],
    'a view of text': ['@cached(4)\nfunc f(a: view str): u64 { return a.byteLength }', /the arguments are numbers/],
    'a List': ['@cached(4)\nfunc f(a: view List<u64>): u64 { return a.length }', /the arguments are numbers/],
    'an edit': ['@cached(4)\nfunc f(a: edit u64): u64 { return a }', /the arguments are numbers/],
    'a function': ['@cached(4)\nfunc f(a: Func<u64, u64>): u64 { return a(1) }', /the arguments are numbers/],
    'a slice': ['@cached(4)\nfunc f(a: ViewSlice<u64>): u64 { return a.length }', /the arguments are numbers/],
    'a struct with a text of its own': ['struct S { a: u64\n    b: String }\n@cached(4)\nfunc f(s: view S): u64 { return s.a }', /the arguments are numbers/],
    'a struct that is not Copy': ['struct S { a: u64 }\n@cached(4)\nfunc f(s: view S): u64 { return s.a }', /that are `Copy`/],
    'a packed struct': ['@packed\nstruct S implements Copy { a: u8\n    b: u64 }\n@cached(4)\nfunc f(s: S): u64 { return s.b }', /K2-ATTR-001/],
    '65 numbers': ['@cached(4)\nfunc f(a: [u64; 65]): u64 { return a[0] }', /hold 65 numbers; at most 64/],
    'no result': ['@cached(4)\nfunc f(a: u64) { }', /returns nothing to remember/],
    'a String for a result': ['@cached(4)\nfunc f(a: u64): String { return String("x") }', /the result is a number/],
    'an instance that cannot': ['@cached(4)\nfunc f<T>(a: view T): u64 { return 1 }\nfunc g(): u64 {\n    let s = String("x")\n    return f(view s)\n}', /the arguments are numbers/],
    'a call for its effect': ['@boundary\n@cached(4)\nfunc f(a: u64): u64 { return a }', /with `@boundary`/],
    'a jump at the end': ['@tailcall\n@cached(4)\nfunc f(a: u64): u64 {\n    if a == 0 { return 1 }\n    return f(a - 1)\n}', /a `@tailcall` function never comes back/],
    'I/O': ['@cached(4)\nfunc f(a: u64): u64 {\n    print(a)\n    return a\n}', /K2-EFFECT-001: @cached function f reaches I\/O/],
    'I/O further on': ['func g(a: u64): u64 {\n    print(a)\n    return a\n}\n@cached(4)\nfunc f(a: u64): u64 { return g(a) }', /K2-EFFECT-001: @cached function f reaches I\/O[^]*calls g/],
    'the clock': ['import "std/sys.kon" as sys\n@cached(4)\nfunc f(a: u64): u64 { return a + sys.monotonicMillis() as u64 }', /K2-EFFECT-001: @cached function f reaches/],
    'an extern call': ['extern "C" func rand(): i32\n@cached(4)\nfunc f(a: i32): i32 {\n    var r: i32 = 0\n    unsafe { r = rand() }\n    return r + a\n}', /K2-EFFECT-001: @cached function f reaches/],
    'an unknown function': ['@cached(4)\nfunc f(a: u64): u64 {\n    let g: Func<u64, u64> = h\n    return g(a)\n}\nfunc h(a: u64): u64 {\n    print(a)\n    return a\n}', /K2-EFFECT-001: @cached function f reaches/],
};
// spec: 26.114/only-a-pure-function, 26.114/limits
async function refusals() {
    await pool(Object.entries(refused).map(([name, [text, words]], i) => async () => {
        const file = path.join(work, `no${i}.kon`);
        fs.writeFileSync(file, text + '\n' + quiet);
        const r = await run(kon, ['check', file]);
        assert.ok(r.status !== 0, name + ' is accepted');
        assert.match(r.text, /^K2-(ATTR|EFFECT)-001/m, name + '\n' + r.text);
        assert.match(r.text, words, name + '\n' + r.text);
    }));
    console.log(`cached: ${Object.keys(refused).length} functions refused, each with its reason: PASS`);
}

// ---------- the builds without a store ----------
// spec: 26.114/builds-without-a-store
async function plainBuilds() {
    const file = path.join(work, 'one.kon');
    fs.writeFileSync(file, `@cached(4)\nfunc twice(n: u64): u64 { return n * 2 }\nfunc main(): i32 {\n    for i in 0..9 { print(twice((i % 3) as u64)) }\n    return 0\n}\n`);
    const said = '0\n2\n4\n'.repeat(3);
    for (const [name, flags, extra, stores] of [['on', [], {}, 1], ['switch', [], off, 0], ['trace', ['--trace-failure'], {}, 0]]) {
        const b = await good(file, 'one-' + name, flags, extra);
        assert.equal(b.stores, stores, name);
        assert.equal((await run(b.exe, [])).text, said, name);
    }
    // Neither the function nor its caller is one that touches no memory: LLVM could leave the store out, or half of it.
    const near = path.join(work, 'near.kon');
    const text = `func twice(n: u64): u64 { return n * 2 }\nfunc caller(n: u64): u64 { return twice(n) + 1 }\nfunc main(): i32 {\n    print(caller(2))\n    return 0\n}\n`;
    const without = async (name, before) => {
        fs.writeFileSync(near, before + text);
        const b = await good(near, name, ['--release']);
        return fs.readFileSync(b.ir, 'utf8').split('\n').filter(l => /^define [^\n]*@f\d+(\.plain)?\(.*memory\(none\)/.test(l)).length;
    };
    assert.deepEqual([await without('near-plain', ''), await without('near-cached', '@cached(4)\n')], [2, 0], 'functions that touch no memory');
    const hotFile = path.join(work, 'hot.kon');
    fs.writeFileSync(hotFile, `pub struct State { n: u64 }\n@cached(4)\nfunc twice(n: u64): u64 { return n * 2 }\npub func init(): State { return State { n: twice(1) } }\npub func step(s: edit State, dt: f64) { s.n = twice(s.n % 10) }\npub func render(s: view State) { }\n`);
    const hot = await run(kon, ['build', hotFile, '--hot-reload', '-o', path.join(work, 'one.dll')], { KON_SAVE_IR: path.join(work, 'hot.ll') });
    assert.equal(hot.status, 0, hot.text);
    assert.ok(!fs.readFileSync(path.join(work, 'hot.ll'), 'utf8').includes('.store ='), 'a hot-reload library keeps no results');
    console.log('cached: no store with --trace-failure, --hot-reload and KON_CACHED=0, and the same answers: PASS');
}
async function unitsAndCounts() {
    if (!windows) return;
    const folder = path.join(work, 'units');
    fs.mkdirSync(folder);
    const main = path.join(folder, 'main.kon');
    fs.writeFileSync(main, 'import "a.kon" as a\nfunc main(): i32 {\n    for i in 0..9 { print(a.run((i % 3) as u64)) }\n    if a.same(3 as u64) != 3 || !a.same(true) { return 1 }\n    return 0\n}\n');
    const a = path.join(folder, 'a.kon');
    const text = n => `@cached(4)\npub func times(n: u64): u64 { return n * ${n} }\npub func run(n: u64): u64 { return times(n) + times(n + 1) }\n@cached(2)\npub func same<T>(v: T): T where T: Copy { return v }\n`;
    // The switch belongs to what a unit is known by, and so does the body.
    for (const [n, extra] of [[2, {}], [3, {}], [3, off], [3, {}], [2, {}]]) {
        fs.writeFileSync(a, text(n));
        const exe = path.join(folder, 'out.exe');
        const r = await run(kon, ['build', main, '--large-program', '-o', exe], { KON_UNITS: '1', ...extra });
        assert.equal(r.status, 0, r.text);
        assert.equal((await run(exe, [])).text, [1, 3, 5, 1, 3, 5, 1, 3, 5].map(x => x * n + '\n').join(''));
    }
    // A generic function of another file: its two instances have a store each.
    assert.equal((await good(main, 'units-whole')).stores, 3);
    // The body of `slow` runs 4 times, the function that looks up 4000 times: counted apart.
    const file = path.join(work, 'counts.kon');
    fs.writeFileSync(file, `@cached(4)\nfunc slow(n: u64): u64 {\n    var s: u64 = n\n    for i in 0..50 { s = (s * 31 + 7) % 1000003 }\n    return s\n}\nfunc main(): i32 {\n    var sum: u64 = 0\n    for i in 0..4000 { sum += slow((i % 4) as u64) }\n    print(sum)\n    return 0\n}\n`);
    const counts = path.join(work, 'run.konprof');
    const plain = await good(file, 'counts-off', ['--kon-opt'], off);
    const gen = await good(file, 'counts-gen', ['--kon-opt', '--pgo-gen']);
    const want = (await run(plain.exe, [])).text;
    assert.equal((await run(gen.exe, [], { KON_PROFILE_OUT: counts })).text, want);
    const used = await good(file, 'counts-use', ['--kon-opt', '--pgo-use=' + counts]);
    assert.equal((await run(used.exe, [])).text, want);
    console.log('cached: unit builds follow the body and the switch; an image with run counts answers the same: PASS');
}

// ---------- random programs ----------
function randomProgram(number) {
    const roll = dice(number);
    const scalars = ['u8', 'i16', 'u32', 'i64', 'u64', 'f32', 'f64', 'bool', 'u16', 'i8'];
    const out = ['func text(i: u64): str {', '    if i == 0 { return "zero" }', '    if i == 1 { return "one" }', '    return "three"', '}',
        'func mix(h: u64, v: u64): u64 { return ((h ^ v) % 1000000007) * 1000003 % 998244353 }', 'struct G<T> implements Copy where T: Copy {', '    on: bool', '    item: T', '    tag: u16', '}'];
    const made = {};
    // A value, small enough that the same one comes again, as text; two texts that differ are two values.
    const value = type => {
        if (type === 'bool') return roll(2) ? 'true' : 'false';
        if (type === 'str') return `text(${roll(3)})`;
        if (type[0] === 'f') return ['0.0', '-0.0', '1.5', '(0.0 / 0.0)'][roll(4)];
        if (scalars.includes(type)) return `${roll(3)}`;
        const array = /^\[(\w+); (\d)\]$/.exec(type);
        if (array) return `[${Array.from({ length: Number(array[2]) }, () => value(array[1])).join(', ')}]`;
        const option = /^Option<(\w+)>$/.exec(type);
        if (option) return roll(2) ? `some(${value(option[1])})` : 'none';
        const generic = /^G<(\w+)>$/.exec(type);
        if (generic) return `${type} { on: ${value('bool')}, item: ${value(generic[1])}, tag: ${roll(2)} }`;
        return made[type].value();
    };
    const hash = (type, place) => {
        if (type === 'bool') return [`    if ${place} { h = mix(h, 1) } else { h = mix(h, 2) }`];
        if (type === 'str') return [`    h = mix(h, ${place}.byteLength)`];
        if (type === 'f32' || type === 'f64') return [`    h = mix(h, hash_${type}(${place}))`];
        if (scalars.includes(type)) return [`    h = mix(h, ${place} as u64)`];
        const array = /^\[(\w+); (\d)\]$/.exec(type);
        if (array) return Array.from({ length: Number(array[2]) }, (_, i) => hash(array[1], `${place}[${i}]`)).flat();
        const option = /^Option<(\w+)>$/.exec(type);
        if (option) return [`    match ${place} {`, '        some(v) => {', ...hash(option[1], 'v'), '        }', '        none => { h = mix(h, 77) }', '    }'];
        const generic = /^G<(\w+)>$/.exec(type);
        if (generic) return [...hash('bool', place + '.on'), ...hash(generic[1], place + '.item'), ...hash('u16', place + '.tag')];
        return [`    h = mix(h, hash${type}(view ${place}))`];
    };
    const names = [];
    const pick = () => {
        const scalar = scalars[roll(scalars.length)];
        const k = roll(12);
        if (k === 6) return `[${scalar}; ${1 + roll(3)}]`;
        if (k === 7) return `Option<${scalar}>`;
        if (k === 8) return 'str';
        if (k === 9) return `G<${scalar}>`;
        if (k >= 10 && names.length) return names[roll(names.length)];
        return scalar;
    };
    for (const f of ['f32', 'f64']) out.push(`func hash_${f}(x: ${f}): u64 {`, '    if x != x { return 9 }', '    return (x.bits() % 65521) as u64', '}');
    for (let s = 0; s < 4; s++) {
        const name = 'T' + s;
        if (roll(3)) {
            const fields = Array.from({ length: 1 + roll(5) }, pick);
            out.push(`struct ${name} implements Copy {`, ...fields.map((t, i) => `    a${i}: ${t}`), '}');
            out.push(`func hash${name}(t: view ${name}): u64 {`, '    var h: u64 = 3', ...fields.flatMap((t, i) => hash(t, `t.a${i}`)), '    return h', '}');
            made[name] = { value: () => `${name} { ${fields.map((t, i) => `a${i}: ${value(t)}`).join(', ')} }` };
        } else {
            const cases = Array.from({ length: 2 + roll(3) }, () => Array.from({ length: roll(3) }, pick));
            out.push(`enum ${name} implements Copy {`, ...cases.map((c, i) => `    C${i}${c.length ? `(${c.join(', ')})` : ''}`), '}');
            out.push(`func hash${name}(t: view ${name}): u64 {`, '    var h: u64 = 4', '    match t {');
            cases.forEach((c, i) => out.push(`        ${name}.C${i}${c.length ? `(${c.map((_, k) => 'v' + k).join(', ')})` : ''} => {`, `    h = mix(h, ${i})`, ...c.flatMap((t, k) => hash(t, 'v' + k)), '        }'));
            out.push('    }', '    return h', '}');
            made[name] = { value: () => { const i = roll(cases.length); return `${name}.C${i}${cases[i].length ? `(${cases[i].map(value).join(', ')})` : ''}`; } };
        }
        names.push(name);
    }
    out.push('extern "C" func test_runs(): u64');
    const body = [];
    const runs = [];
    let total = 0;
    for (let f = 0; f < 3; f++) {
        const n = [1, 2, 3, 5, 9, 20][roll(6)];
        const types = Array.from({ length: 1 + roll(3) }, pick);
        const views = types.map(t => roll(3) === 0 && t !== 'str');
        const result = names[roll(names.length)];
        // The result is one of four, chosen by the hash of all arguments; the program prints its hash and the arguments'.
        const results = Array.from({ length: 4 }, () => value(result));
        out.push(`struct R${f} implements Copy {`, '    h: u64', `    r: ${result}`, '}');
        out.push(`@cached(${n})`, `func f${f}(${types.map((t, i) => `p${i}: ${views[i] ? 'view ' : ''}${t}`).join(', ')}): R${f} {`, '    var h: u64 = 5', ...types.flatMap((t, i) => hash(t, 'p' + i)),
            ...results.map((r, i) => `    if h % 4 == ${i} { return R${f} { h: h, r: ${r} } }`), `    return R${f} { h: 0, r: ${results[0]} }`, '}');
        const model = store(n);
        const pairs = Array.from({ length: 6 + roll(8) }, () => types.map(value));
        for (let c = 0; c < 40; c++) {
            const args = pairs[roll(pairs.length)];
            const id = `${f}_${c}`;
            args.forEach((a, i) => body.push(`    let a${id}_${i}: ${types[i]} = ${a}`));
            body.push(`    let r${id} = f${f}(${args.map((_, i) => `${views[i] ? 'view ' : ''}a${id}_${i}`).join(', ')})`, `    print(r${id}.h)`, `    print(hash${result}(view r${id}.r))`, '    print(ran())');
            model.call(args.join('|'), () => { total++; });
            runs.push(total);
        }
    }
    out.push('func ran(): u64 {', '    var n: u64 = 0', '    unsafe { n = test_runs() }', '    return n', '}', 'func main(): i32 {', ...body, '    return 0', '}', '');
    return { text: out.join('\n'), runs };
}
async function random() {
    const count = Number(process.env.KON_CACHED_PROGRAMS || 12);
    let hits = 0;
    await pool(Array.from({ length: count }, (_, i) => async () => {
        const number = seed + i;
        const { text, runs } = randomProgram(number);
        const file = path.join(work, `r${number}.kon`);
        fs.writeFileSync(file, text);
        const link = ['--link', counter];
        const values = said => said.trim().split('\n').filter((_, k) => k % 3 !== 2);
        const plain = await good(file, `r${number}-off`, ['--release', ...link], off);
        const want = await run(plain.exe, []);
        assert.equal(want.status, 0, `seed ${number}: ${want.text}`);
        for (const [kind, flags] of [kinds[2], kinds[number % 2 ? 0 : 3]]) {
            const b = await good(file, `r${number}-${kind}`, [...flags, ...link]);
            const said = await run(b.exe, []);
            assert.deepEqual([said.status, values(said.text)], [0, values(want.text)], `seed ${number} ${kind}`);
        }
        const said = await counted(file, 'r' + number);
        assert.deepEqual(values(said), values(want.text), `seed ${number} counted`);
        assert.deepEqual(said.trim().split('\n').filter((_, k) => k % 3 === 2).map(Number), runs, `seed ${number}: bodies run after each call`);
        hits += runs.length - runs[runs.length - 1];
    }));
    console.log(`cached: ${count} random programs from seed ${seed}, ${hits} results remembered, the calls that ran the body the model's: PASS`);
}

(async () => {
    const only = process.env.KON_CACHED_ONLY;
    const parts = { sameOutput, kept, threads, traps, refusals, plainBuilds, unitsAndCounts, random };
    for (const name in parts) if (!only || only.split(',').includes(name)) await parts[name]();
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    console.log('cached: PASS');
})().catch(error => { console.error(error); console.error('kept: ' + work); process.exit(1); });
