'use strict';
// Spec 26.50: `@ghost` functions and fields are checked, serve proofs, and are not in the image.
//  1. accepted: a program with ghosts runs, and in the four kinds of build its image has every byte of the same program
//     written without them (their text left blank, so that the lines and columns of the debug information agree);
//  2. refused with K2-GHOST-001, or with the rule it breaks: a ghost that the program that runs would need;
//  3. proofs: what a ghost promises is proved or refused, and a ghost computation that may stop the program, or not end,
//     is never leaned on, by its own function or by a caller.
// usage: node v2/compiler/tests/ghost.js KON CLANG Z3
// spec: 26.48/ghost-const-func-struct-field-only-proofs, 26.76/a-contract-changes-nothing
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const [konArg, clangArg, z3Arg] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/ghost.js KON CLANG Z3');
const kon = path.resolve(konArg);
const root = path.resolve(__dirname, '../../..');
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/ghost');
const windows = process.platform === 'win32';
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(process.env.KON_TEST_DIR || path.join(root, 'target'), 'ghost-'));
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_Z3: path.resolve(z3Arg) };

function run(program, args, more = {}) {
    return new Promise((done, fail) => {
        execFile(program, args, { cwd: work, env: { ...env, ...more }, timeout: 600000, maxBuffer: 64 << 20, windowsHide: true }, (error, stdout, stderr) => {
            if (error && typeof error.code !== 'number') { fail(error); return; }
            done({ status: error ? error.code : 0, text: stdout + stderr });
        });
    });
}
const read = name => fs.readFileSync(path.join(fixtures, name), 'utf8').replace(/\r\n/g, '\n');
let made = 0;
function write(text) {
    const file = `p${made++}.kon`;
    fs.writeFileSync(path.join(work, file), text);
    return file;
}

// The same program written without ghosts, by hand: each line that is only ghost is left empty, and a ghost inside a
// line is spaces.
function without(text, ghostLines, changes) {
    const lines = text.split('\n');
    const gone = new Set();
    for (const [from, to] of ghostLines) {
        const at = lines.findIndex((line, i) => line.includes(from) && !gone.has(i));
        assert.ok(at >= 0, `the fixture has no line with ${from}`);
        for (let i = at; i < at + to; i++) { lines[i] = ''; gone.add(i); }
    }
    let out = lines.join('\n');
    for (const [from, to] of changes) {
        assert.equal(out.split(from).length, 2, `"${from}" must stand once`);
        assert.equal(from.length, to.length, from);
        out = out.replace(from, to);
    }
    assert.ok(!/@ghost|pushed|popped|writes|from_|twice/.test(out), out);
    return out;
}
const good = read('good.kon');
const part = read('part.kon');
const plainGood = without(good, [
    ['// Spec 26.50', 1],
    ['@ghost', 2],
    ['@ghost', 2], ['@ghost', 2], ['@ghost', 4],
    ['@ensures(self.pushed', 1], ['self.pushed += 1', 1],
    ['@ensures(self.popped', 1], ['self.popped = twice', 1],
    ['@ghost', 2], ['@ensures(self.writes', 1], ['self.writes = self.writes', 1],
    ['@ensures(r => r == twice(n))', 1],
], [
    [' cell.writes = 0 ', '                 '],
    [', pushed: 0, popped: start }', '                           }'],
    ['{ writes: 0, value: 5 }', '{            value: 5 }'],
    ['{ value: true, writes: 3, }', '{ value: true             }'],
]);
const plainPart = without(part, [['@ghost', 2], ['@ensures(self.at == self.from_', 1], ['self.from_ = self.at', 1]], [[', from_: 0 }', '           }']]);

const tests = [];
const kinds = { O0: [], 'fast-dev': ['--fast-dev'], 'kon-opt': ['--kon-opt'], release: ['--release'] };
for (const [kind, flags] of Object.entries(kinds)) tests.push(async () => {
    // The same names in one folder, one build after the other: a debug build writes its paths into the image.
    const dir = path.join(work, kind);
    fs.mkdirSync(dir);
    const images = [];
    for (const [main, other] of [[good, part], [plainGood, plainPart]]) {
        fs.writeFileSync(path.join(dir, 'good.kon'), main);
        fs.writeFileSync(path.join(dir, 'part.kon'), other);
        const r = await run(kon, ['build', `${kind}/good.kon`, '-o', `${kind}/good.exe`, ...flags]);
        assert.equal(r.status, 0, `${kind}: ${r.text}`);
        const ran = await run(path.join(dir, 'good.exe'), []);
        assert.equal(ran.status, 0, ran.text);
        assert.equal(ran.text.trim(), '1 8 9 false 4');
        images.push(fs.readFileSync(path.join(dir, 'good.exe')));
        fs.rmSync(path.join(dir, 'good.exe'));
    }
    assert.ok(images[0].equals(images[1]), `${kind}: the image with ghosts has other bytes than the one without`);
});

// Refused by every build and by `kon check`: `code` and each of `words`.
async function refused(text, code, words = [], more = {}, args = ['check']) {
    const file = write(text);
    const r = await run(kon, [args[0], file, ...args.slice(1)], more);
    assert.notEqual(r.status, 0, `${file} must be refused:\n${text}\n${r.text}`);
    assert.ok(r.text.includes(code), `${file}: ${code} expected in ${r.text}\n${text}`);
    for (const word of words) assert.ok(r.text.includes(word), `${file}: "${word}" expected in ${r.text}`);
}
const struct = body => `struct S {\n    n: u64\n    @ghost\n    seen: u64\n${body || ''}}\n`;
const ghost = '@ghost\nconst func next(n: u64): u64 { return n + 1 }\n';
const bump = 'const func bump(n: edit u64): u64 {\n    n = n + 1\n    return n\n}\n';
const start = '    var s = S { n: 0, seen: 0 }\n';
const G = 'K2-GHOST-001';
const reads = 'the program that runs has no `@ghost`';
// spec: 26.50/where-a-ghost-may-be-named, 26.50/what-may-be-one, 26.50/how-it-is-erased
const cases = [
    // The program reads one.
    [struct() + `func main() {\n${start}    let x = s.seen\n}\n`, G, [reads, ':8:']],
    [struct() + `func main() {\n${start}    s.n = s.seen\n}\n`, G, [reads]],
    [struct() + `func main() {\n${start}    if s.seen == 0 { s.n = 1 }\n}\n`, G, [reads]],
    [struct() + `func main() {\n${start}    print("{s.seen}")\n}\n`, G, [reads]],
    [struct() + `func set(x: edit u64) { x = 1 }\nfunc main() {\n${start}    set(edit s.seen)\n}\n`, G, [reads]],
    [struct() + `func look(x: view u64): u64 { return x }\nfunc main() {\n${start}    s.n = look(view s.seen)\n}\n`, G, [reads]],
    [struct() + `func make(): S { return S { n: 1, seen: 2 } }\nfunc main() { let x = make().seen }\n`, G, [reads]],
    [struct() + `func main() {\n${start}    match s { S { seen: k } => { s.n = k } }\n}\n`, G, [reads]],
    [struct('    func get(view self): u64 { return self.seen }\n') + `func main() {\n${start}}\n`, G, [reads]],
    [ghost + 'func main() { let x = next(1) }\n', G, [reads, ':3:']],
    [ghost + 'func run(f: Func<u64, u64>): u64 { return f(1) }\nfunc main() { let x = run(next) }\n', G, [reads]],
    [ghost + 'const Two: u64 = next(1)\nfunc main() { let x = Two }\n', '', []],
    // A body of a generic no one calls.
    ['struct C<T> where T: Copy {\n    v: T\n    @ghost\n    seen: u64\n}\nfunc f<T>(c: view C<T>): u64 where T: Copy { return c.seen }\nfunc main() { }\n', G, [reads]],
    // Nothing would check the promise.
    [struct() + `@requires(s.seen == 0)\nfunc f(s: view S) { }\nfunc main() {\n${start}    f(view s)\n}\n`, G, ['only an `@ensures`']],
    [ghost + '@requires(next(n) > 0)\nfunc f(n: u64) { }\nfunc main() { f(1) }\n', G, ['only an `@ensures`']],
    [`@invariant(self.seen < 9)\n${struct('    func go(edit self) { self.n = 1 }\n')}func main() {\n${start}    s.go()\n}\n`, G, ['only an `@ensures`']],
    // The computation of one does something else.
    [struct() + `func tell(): u64 {\n    print("x")\n    return 1\n}\nfunc main() {\n${start}    s.seen = tell()\n}\n`, 'K2-CONST-001'],
    [struct() + `func tell(): u64 {\n    print("x")\n    return 1\n}\nfunc main() { var s = S { n: 0, seen: tell() } }\n`, G, ['starts as a literal']],
    [struct() + `func main() {\n    let z: u64 = 0\n    var s = S { n: 0, seen: 1 / z }\n}\n`, G, ['starts as a literal']],
    [struct() + `func main() {\n    var all: List<S> = list[]\n    all.add(S { n: 0, seen: 0 })\n    all[7].seen = 1\n}\n`, G, ['not an index']],
    ['@ghost\nfunc loud(): u64 {\n    print("x")\n    return 1\n}\nfunc main() { }\n', G, ['`const func`']],
    // It would change the program in a proof, and not in the image: `go` was said to add one, which it never did (X2.15).
    [bump + struct() + `@ensures(s.n == old(s.n) + 1)\nfunc go(s: edit S) { s.seen = bump(edit s.n) }\nfunc main() {\n${start}    go(edit s)\n}\n`, G, ['may not take or change a value']],
    [bump + ghost + '@ensures(bump(edit n) > next(1))\nfunc go(n: edit u64) { }\nfunc main() { }\n', 'K2-CONST-001', ['a contract only looks']],
    [bump + '@ensures(bump(edit n) > 0)\nfunc go(n: edit u64) { }\nfunc main() { }\n', 'K2-CONST-001', ['a contract only looks']],
    [bump + '@requires(bump(edit n) > 0)\nfunc go(n: edit u64) { }\nfunc main() { }\n', 'K2-CONST-001', ['a contract only looks']],
    [bump + '@ensures(old(bump(edit n)) > 0)\nfunc go(n: edit u64) { }\nfunc main() { }\n', 'K2-CONST-001', ['a contract only looks']],
    [bump + 'func go(k: u64) {\n    var n = k\n    @decreases(bump(edit n))\n    while n > 0 { n = n / 2 }\n}\nfunc main() { }\n', 'K2-CONST-001', ['a contract only looks']],
    // What a ghost may be.
    ['struct S {\n    n: u64\n    @ghost\n    log: List<u64>\n}\nfunc main() { }\n', G, ['an integer, a float or a `bool`']],
    ['struct S {\n    n: u64\n    @ghost\n    name: String\n}\nfunc main() { }\n', G, ['an integer, a float or a `bool`']],
    ['@ghost\nstruct S { n: u64 }\nfunc main() { }\n', 'K2-ATTR-001'],
    ['@ghost\nconst N: u64 = 4\nfunc main() { }\n', 'K2-ATTR-001'],
    ['@ghost(3)\nconst func f(): u64 { return 1 }\nfunc main() { }\n', 'K2-ATTR-001'],
    ['@pure\n' + ghost + 'func main() { }\n', 'K2-ATTR-001'],
    // A layout with the field in it is not the one of the image.
    ['@packed\n' + struct() + 'func main() { }\n', G, ['no `derive`']],
    [struct() + 'func main() { let x = sizeOf<S>() }\n', G, ['layout']],
    [struct() + 'struct Outer { inner: S }\nfunc main() { let x = sizeOf<Outer>() }\n', G, ['layout']],
    ['struct S derive(Equal) {\n    n: u64\n    @ghost\n    seen: u64\n}\nfunc main() { }\n', G, ['no `derive`']],
    // The compiler writes these functions again.
    [struct() + `func fill(s: edit S) {\n    for field in fieldsOf<S>() { field.set(edit s, 7) }\n    s.seen = 1\n}\nfunc main() {\n${start}    fill(edit s)\n}\n`, G, ['`fieldsOf`']],
    [struct() + `func main() {\n${start}    for field in fieldsOf<S>() { print("{field.name}") }\n}\n`, G, ['`fieldsOf`']],
];
for (const [text, code, words] of cases) tests.push(() => refused(text, code, words));
tests.push(() => refused(struct() + 'func main() { }\n', G, ['KON_UNITS=1'], { KON_UNITS: '1' }, ['build', '-o', 'units.exe', '--large-program']));
// An attribute before a `const` method went to the method after it.
tests.push(() => refused('struct S {\n    n: u64\n    @noalloc\n    pub const func one(): u64 { return 1 }\n    func fill(edit self) { self.n = 1 }\n}\nfunc main() { }\n', 'K2-ATTR-001'));

// A loop over the fields does not take a ghost, in a proof either.
tests.push(async () => {
    const file = write('struct S {\n    @ghost\n    seen: u64\n    n: u64\n    m: u64\n}\n@ensures(r => r == 2)\nfunc fields(): u64 {\n    var k: u64 = 0\n' +
        '    for field in fieldsOf<S>() { k = k + 1 }\n    return k\n}\n' +
        'func show(s: view S) {\n    for field in fieldsOf<S>() {\n        let v = field.get(s)\n        print("{field.name} {v}")\n    }\n}\n' +
        'func main() {\n    let s = S { seen: 1, n: 2, m: 3 }\n    show(view s)\n    let k = fields()\n    print("{k}")\n}\n');
    const r = await run(kon, ['build', file, '-o', 'fields.exe', ...(windows ? ['--prove', '--no-check-overflow'] : [])]);
    assert.equal(r.status, 0, r.text);
    const ran = await run(path.join(work, 'fields.exe'), []);
    assert.equal(ran.text.trim().replace(/\r/g, ''), 'n 2\nm 3\n2');
});

// A second promise of a kind is checked like the first, in every build.
for (const [kind, flags] of Object.entries(kinds)) tests.push(async () => {
    const file = write('@requires(n > 1)\n@requires(n < 9)\n@ensures(r => r > 0)\n@ensures(r => r < 6)\nfunc f(n: u64): u64 { return n }\n' +
        `func main() {\n    let r = f(${{ O0: 9, 'fast-dev': 7, 'kon-opt': 1, release: 7 }[kind]})\n    print("after {r}")\n}\n`);
    const exe = file.replace('.kon', '.exe');
    const r = await run(kon, ['build', file, '-o', exe, ...flags]);
    assert.equal(r.status, 0, r.text);
    const ran = await run(path.join(work, exe), []);
    assert.notEqual(ran.status, 0, `${kind}: a broken second promise must stop the program`);
    assert.ok(!ran.text.includes('after'), ran.text);
});

// spec: 26.50/an-ensures-that-names-a-ghost-leaves-the, 26.50/a-proof-leans-on-no-ghost
if (windows) {
    const prove = async (text, status, words) => {
        const file = write(text);
        const r = await run(kon, ['check', file, '--prove', '--no-check-overflow']);
        assert.equal(r.status, status, `${file}: ${r.text}\n${text}`);
        for (const word of words) assert.ok(r.text.includes(word), `${file}: "${word}" expected in ${r.text}`);
    };
    tests.push(async () => {
        const dir = path.join(work, 'prove');
        fs.mkdirSync(dir);
        fs.writeFileSync(path.join(dir, 'good.kon'), good);
        fs.writeFileSync(path.join(dir, 'part.kon'), part);
        const r = await run(kon, ['check', 'prove/good.kon', '--prove', '--no-check-overflow']);
        assert.equal(r.status, 0, r.text);
        assert.ok(r.text.includes('K2-PROVE: 6 of 6'), r.text);
    });
    const change = (from, to) => {
        assert.equal(good.split(from).length, 2, `"${from}" must stand once`);
        return good.replace('import "part.kon" as part\n', '').replace('part.moved(3)', '4').replace(from, to);
    };
    // A false promise about a ghost, which no run can show.
    tests.push(() => prove(change('self.pushed += 1', 'self.pushed += 2'), 4, ['what push promises', 'false for']));
    tests.push(() => prove(change('return n + n', 'return n + n + 1'), 4, ['what double promises']));
    // The image never stops here, so a proof may not count on it: an own computation, an old value, the promise itself.
    const div = '@ghost\nconst func over(n: u64): u64 { return 100 / n }\n';
    tests.push(() => prove(struct('    @ensures(self.n > 0)\n    func go(edit self, by: u64) {\n        self.seen = 100 / by\n        self.n = by\n    }\n') + `func main() {\n${start}    s.go(1)\n}\n`, 4, ['what go promises']));
    tests.push(() => prove(div + '@ensures(r => r > 0)\n@ensures(r => old(over(n)) <= 100)\nfunc f(n: u64): u64 { return n }\nfunc main() { let r = f(1) }\n', 4, ['what f promises']));
    tests.push(() => prove(div + '@ensures(r => over(n) <= 100)\nfunc f(n: u64): u64 { return n }\nfunc main() { let r = f(1) }\n', 4, ['what f promises']));
    // Only a ghost computation, no other promise: a caller's proof leans on it, so it is asked for by itself.
    const callee = 'func set(s: edit S, by: u64) { s.seen = 100 / by }\n@ensures(r => r > 0)\nfunc f(s: edit S, by: u64): u64 {\n    set(edit s, by)\n    return by\n}\n';
    tests.push(() => prove(struct() + callee + `func main() {\n${start}    let r = f(edit s, 1)\n}\n`, 4, ['what set promises']));
    // One that does not end.
    tests.push(() => prove('@ghost\nconst func spin(n: u64): u64 {\n    var k = n\n    while k < 10 { k = k * 1 }\n    return 5\n}\n' +
        '@ensures(r => r == 7 || spin(n) == 6)\nfunc f(n: u64): u64 { return n }\nfunc main() { let r = f(7) }\n', 4, ['what f promises']));
    // The same with what it needs stated.
    tests.push(() => prove(div + '@requires(n > 0)\n@ensures(r => r > 0)\n@ensures(r => old(over(n)) <= 100)\n@ensures(r => over(r) <= 100)\nfunc f(n: u64): u64 { return n }\nfunc main() { let r = f(1) }\n', 0, ['1 of 1']));
    tests.push(async () => {
        const file = write(struct('    func go(edit self, by: u64) { self.seen = 100 / by }\n') + `func main() {\n${start}    s.go(0)\n    print("ran")\n}\n`);
        let r = await run(kon, ['check', file, '--prove', '--no-check-overflow']);
        assert.equal(r.status, 4, r.text);
        assert.ok(r.text.includes('what go promises'), r.text);
        // In the image it is not there, so it does not stop the program.
        r = await run(kon, ['build', file, '-o', 'zero.exe']);
        assert.equal(r.status, 0, r.text);
        const ran = await run(path.join(work, 'zero.exe'), []);
        assert.equal(ran.status, 0, ran.text);
        assert.equal(ran.text.trim(), 'ran');
    });
}

async function all() {
    let next = 0;
    let failed = 0;
    const worker = async () => {
        while (next < tests.length) {
            const one = tests[next++];
            try { await one(); } catch (error) { failed++; console.error(error); }
        }
    };
    await Promise.all([worker(), worker(), worker()]);
    assert.equal(failed, 0, `${failed} of ${tests.length} parts failed`);
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
    console.log(`ghost: same bytes as without them in 4 kinds of build, ${cases.length + 2} programs refused, ${windows ? 'proofs lean on no ghost that may stop' : 'proofs not run here'}: PASS`);
}
all().catch(error => { console.error(error); process.exit(1); });
