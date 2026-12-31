'use strict';
// Spec 26.76: a lemma, a `@ghost func` that gives nothing back, is proved once; a line that names it gives its `@ensures`.
//  1. the image: a program with lemmas runs, and in the four kinds of build it has every byte of the same program with
//     blanks where they and the lines that name them stood;
//  2. refused with K2-GHOST-001: what cannot be a lemma, one that leans on itself without a measure, a circle of them;
//  3. proofs: what leans on a true lemma is proved, by induction, in loops, from other files; a false lemma, one whose measure
//     does not fall, one that may stop or not end, and one that says nothing are not, and neither is anything that names
//     one; nor a function that names a true one where what it needs does not hold.
// usage: node v2/compiler/tests/lemmas.js KON CLANG Z3
// spec: 26.76/what-is-a-lemma, 26.76/what-naming-one-does, 26.76/what-is-proved-of-a-lemma, 26.76/what-may-lean-on-what
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const [konArg, clangArg, z3Arg] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/lemmas.js KON CLANG Z3');
const kon = path.resolve(konArg);
const root = path.resolve(__dirname, '../../..');
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/lemmas');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(process.env.KON_TEST_DIR || path.join(root, 'target'), 'lemmas-'));
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_Z3: path.resolve(z3Arg) };

function run(program, args) {
    return new Promise((done, fail) => {
        execFile(program, args, { cwd: work, env, timeout: 600000, maxBuffer: 64 << 20, windowsHide: true }, (error, stdout, stderr) => {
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
const blank = text => text.replace(/[^\n]/g, ' ');

// The same program without lemmas: blanks for each `@ghost` function, for each line that names one, and for the
// `@ensures` that names a ghost.
function without(text) {
    let out = text.replace(/^@ghost\n(?:@.*\n)*(?:pub )?(?:const )?func (?:.*\{ \}\n|[^]*?\n\}\n)/gm, blank);
    out = out.replace(/^@ensures\(.*power.*\)$/m, blank);
    out = out.replace(/k \|> facts\.halved\(\)|\b(?:facts\.halved|odd_power|small|next|more|square|first)\([^()]*\)/g, blank);
    assert.ok(!/@ghost|halved|odd_power|small|next|more|square|first|power/.test(out), out);
    return out;
}
const good = read('good.kon');
const facts = read('facts.kon');

const tests = [];
const kinds = { O0: [], 'fast-dev': ['--fast-dev'], 'kon-opt': ['--kon-opt'], release: ['--release'] };
for (const [kind, flags] of Object.entries(kinds)) tests.push(async () => {
    // The same names in one folder, one build after the other: a debug build writes its paths into the image.
    const dir = path.join(work, kind);
    fs.mkdirSync(dir);
    const images = [];
    for (const [main, other] of [[good, facts], [without(good), without(facts)]]) {
        fs.writeFileSync(path.join(dir, 'good.kon'), main);
        fs.writeFileSync(path.join(dir, 'facts.kon'), other);
        const r = await run(kon, ['build', `${kind}/good.kon`, '-o', `${kind}/good.exe`, ...flags]);
        assert.equal(r.status, 0, `${kind}: ${r.text}`);
        const ran = await run(path.join(dir, 'good.exe'), []);
        assert.equal(ran.status, 0, ran.text);
        assert.equal(ran.text.trim(), '3 13 9 4 5 2');
        images.push(fs.readFileSync(path.join(dir, 'good.exe')));
        fs.rmSync(path.join(dir, 'good.exe'));
    }
    assert.ok(images[0].equals(images[1]), `${kind}: the image with lemmas has other bytes than the one without`);
});

const main = 'func main() { print("x") }\n';
const G = 'K2-GHOST-001';
const same = '@ghost\n@ensures(n == n)\nfunc same(n: u64) { }\n';
const cases = [
    // What is not a lemma.
    ['@ghost\nfunc says(n: u64) { }\n', G, ['in an `@ensures`']],
    ['@ghost\n@ensures(r => r == n)\nfunc gives(n: u64): u64 { return n }\n', G, ['is a `const func`']],
    ['struct S {\n    n: u64\n    @ghost\n    @ensures(self.n == self.n)\n    func about(view self) { }\n}\n', G, ['a function, not a method']],
    ['@ghost\n@ensures(1 == 1)\nfunc any<T>(n: T) where T: Copy { }\n', G, ['no type parameters']],
    ['@ghost\n@ensures(n == n)\nfunc changes(n: edit u64) { }\n', G, ['takes Copy values and `view`s']],
    ['@ghost\n@ensures(1 == 1)\nfunc eats(n: String) { }\n', G, ['takes Copy values and `view`s']],
    ['@ghost\n@ensures(n == n)\nfunc prints(n: u64) { print("x") }\n', 'K2-CONST-001', []],
    ['@ghost\n@ensures(old(n) == n)\nfunc before(n: u64) { }\n', G, ['`old(x)` is `x`']],
    // One that would lean on nothing.
    ['@ghost\n@ensures(n < 100)\nfunc small(n: u64) { small(n) }\n', G, ['needs `@decreases(...)`', ':3:22']],
    ['@ghost\n@ensures(n < 100)\nfunc a(n: u64) { b(n) }\n@ghost\n@ensures(n < 100)\nfunc b(n: u64) { a(n) }\n', G, ['in a circle']],
    ['@ghost\n@ensures(n < 100)\nfunc a(n: u64) { b(n) }\n@ghost\n@ensures(n < 100)\nfunc b(n: u64) { c(n) }\n@ghost\n@ensures(n < 100)\nfunc c(n: u64) { b(n) }\n', G, ['in a circle']],
    ['@ghost\n@ensures(n == 7)\nfunc ever(n: u64) {\n    var k: u64 = 1\n    while k > 0 { k = 1 }\n}\n', G, ['a loop in a lemma needs `@decreases(...)`']],
    // Where one is named.
    [same + 'func f(n: u64) { let x = same(n) }\n', G, ['on a line of its own', ':4:26']],
    [same + 'func run(f: Func<u64, unit>) { f(1) }\nfunc f() { run(same) }\n', '', []],
    [same + 'const func f(n: u64): u64 {\n    same(n)\n    return n\n}\n', G, ['a `const func` promises nothing']],
    [same + 'func bump(n: edit u64): u64 {\n    n += 1\n    return n\n}\nfunc f(k: u64): u64 {\n    var n = k\n    same(bump(edit n))\n    return n\n}\n', 'K2-CONST-001', []],
    [same + 'const func bump(n: edit u64): u64 {\n    n = n + 1\n    return n\n}\nfunc f(k: u64): u64 {\n    var n = k\n    same(bump(edit n))\n    return n\n}\n', G, ['may not take or change a value']],
    [read('async.kon'), G, ['an async function', ':16:5']],
];
for (const [text, code, words] of cases) tests.push(async () => {
    const file = write(/func main\(/.test(text) ? text : text + main);
    const r = await run(kon, ['check', file]);
    assert.notEqual(r.status, 0, `${file} must be refused:\n${text}\n${r.text}`);
    for (const word of [code, ...words]) assert.ok(r.text.includes(word), `${file}: "${word}" expected in ${r.text}\n${text}`);
});

if (process.platform === 'win32') {
    const prove = async (text, status, words, without_ = []) => {
        const file = write(text + main);
        const r = await run(kon, ['check', file, '--prove', '--no-check-overflow']);
        assert.equal(r.status, status, `${file}: ${r.text}\n${text}`);
        for (const word of words) assert.ok(r.text.includes(word), `${file}: "${word}" expected in ${r.text}\n${text}`);
        for (const word of without_) assert.ok(!r.text.includes(word), `${file}: "${word}" not expected in ${r.text}\n${text}`);
    };
    tests.push(async () => {
        const dir = path.join(work, 'prove');
        fs.mkdirSync(dir);
        fs.writeFileSync(path.join(dir, 'good.kon'), good);
        fs.writeFileSync(path.join(dir, 'facts.kon'), facts);
        const r = await run(kon, ['check', 'prove/good.kon', '--prove', '--no-check-overflow']);
        assert.equal(r.status, 0, r.text);
        assert.ok(r.text.includes('K2-PROVE: 13 of 13'), r.text);
        // Asked for one function, its lemmas are proved for it, and it alone is reported.
        const one = await run(kon, ['ai-prove', 'prove/good.kon', 'parts', '--no-check-overflow']);
        assert.ok(one.text.includes('"status":"proved","functions":1,"proved":1'), one.text);
        // The lemmas are what does it.
        fs.writeFileSync(path.join(dir, 'good.kon'), good.replace('    odd_power(7, n)\n', ''));
        const bare = await run(kon, ['ai-prove', 'prove/good.kon', 'kept', '--no-check-overflow']);
        assert.ok(bare.text.includes('"status":"not_proved"'), bare.text);
    });
    // Each bad lemma, and a function that would be proved by it.
    const user = (name, claim) => `@ensures(r => r ${claim})\nfunc f(n: u64): u64 {\n    ${name}(n)\n    return n\n}\n`;
    const leans = name => [`the lemma ${name} is not proved`, `what f promises is not proved (it names the lemma ${name}, which is not proved)`, '0 of 2'];
    tests.push(() => prove('@ghost\n@ensures(n < 100)\nfunc small(n: u64) { }\n' + user('small', '< 100'), 4, [...leans('small'), 'false for n = ']));
    tests.push(() => prove('@ghost\n@ensures(n < 100)\n@decreases(n)\nfunc small(n: u64) { small(n) }\n' + user('small', '< 100'), 4, leans('small')));
    tests.push(() => prove('@ghost\n@ensures(n < 100)\n@decreases(n)\nfunc small(n: u64) { small(n + 1) }\n' + user('small', '< 100'), 4, leans('small')));
    // The step holds and the measure falls, but not where the induction begins.
    tests.push(() => prove('@ghost\n@ensures(n > 0)\n@decreases(n)\nfunc more(n: u64) {\n    if n > 1 { more(n - 1) }\n}\n' + user('more', '> 0'), 4, [...leans('more'), 'false for n = 0']));
    // It says it of nothing at all.
    tests.push(() => prove('@ghost\n@requires(n < 100)\n@requires(n > 200)\n@ensures(n == 7)\nfunc odd(n: u64) { }\n@requires(n < 100)\n' + user('odd', '== 7'), 4, [...leans('odd'), 'vacuous']));
    // It stops for some values, which it then says nothing of; nobody runs it, so nobody would see that.
    tests.push(() => prove('@ghost\n@ensures(n > 0)\nfunc some_(n: u64) { let k = 100 / n }\n' + user('some_', '> 0'), 4, [...leans('some_'), 'a division by zero']));
    tests.push(() => prove('@ghost\nconst func over(n: u64): u64 { return 100 / n }\n@ghost\n@ensures(over(n) <= 100)\nfunc some_(n: u64) { }\n@ensures(r => over(r) <= 100)\nfunc f(n: u64): u64 {\n    some_(n)\n    return n\n}\n', 4, leans('some_')));
    // It never ends, or is about something that does not.
    tests.push(() => prove('@ghost\n@ensures(n == 7)\nfunc ever(n: u64) {\n    var k: u64 = 5\n    @decreases(k)\n    while k > 0 { k = 5 }\n}\n' + user('ever', '== 7'), 4, leans('ever')));
    tests.push(() => prove('@ghost\nconst func spin(n: u64): u64 { return spin(n) + 1 }\n@ghost\n@ensures(spin(n) == 5)\nfunc about(n: u64) { }\n' + user('about', '== 7'), 4, [...leans('about'), 'not shown that spin ends']));
    // A lemma that leans on a false one falls with it.
    tests.push(() => prove('@ghost\n@ensures(n < 100)\nfunc wrong(n: u64) { }\n@ghost\n@ensures(n < 200)\nfunc small(n: u64) { wrong(n) }\n' + user('small', '< 200'), 4, ['the lemma wrong is not proved (false', 'the lemma small is not proved (it names the lemma wrong', 'what f promises', '0 of 3']));
    // A true lemma where what it needs does not hold: in a function that promises nothing too.
    const twice = '@ghost\n@requires(n < 100)\n@ensures(n * 2 < 200)\nfunc twice(n: u64) { }\n';
    tests.push(() => prove(twice + '@ensures(r => r < 200)\nfunc f(n: u64): u64 {\n    twice(n)\n    return n * 2\n}\n', 4, ['what f promises is not proved (what the lemma twice needs is false for n = ', '1 of 2'], ['the lemma twice is not proved']));
    tests.push(() => prove(twice + '@requires(n < 50)\n@ensures(r => r < 200)\nfunc f(n: u64): u64 {\n    twice(n)\n    return n * 2\n}\n', 0, ['2 of 2']));
    tests.push(() => prove(twice + 'func h(n: u64) { twice(n) }\n@ensures(r => r < 100)\nfunc f(n: u64): u64 {\n    h(n)\n    return n\n}\n', 4, ['what h promises is not proved (what the lemma twice needs']));
    tests.push(() => prove(twice + '@requires(n < 102)\n@ensures(r => r < 20000)\nfunc f(n: u64): u64 {\n    var best: u64 = 0\n    var i: u64 = 0\n    while i < n {\n        twice(i)\n        best = i\n        i += 1\n    }\n    return best\n}\n', 4, ['what the lemma twice needs is not shown']));
    tests.push(() => prove(twice + 'func f<T>(v: T, n: u64): u64 where T: Copy {\n    twice(n)\n    return n\n}\nfunc g(): u64 { return f(true, 3) }\n', 4, ['what f promises is not proved (what the lemma twice needs']));
    // What follows an `assert` knows its condition (spec 26.116): in a lemma it has to be shown first.
    tests.push(() => prove('@ghost\n@ensures(a == b)\nfunc same(a: u64, b: u64) { assert(a == b) }\n@ensures(r => r == 5)\nfunc f(a: u64): u64 {\n    same(a, 5)\n    return a\n}\n', 4,
        ['the lemma same is not proved (', 'it may stop: a contract may be broken', 'what f promises is not proved (it names the lemma same, which is not proved)', '0 of 2']));
    tests.push(() => prove(twice.replace('{ }', '{\n    assert(n < 101)\n    assert(n * 2 < 200)\n}') + '@requires(n < 50)\n@ensures(r => r < 200)\nfunc f(n: u64): u64 {\n    twice(n)\n    return n * 2\n}\n', 0, ['2 of 2']));
    tests.push(() => prove(twice + '@requires(n > 0)\n@ensures(r => r > 0)\nfunc f(n: u64): u64 {\n    twice(100 / (n - 1))\n    return n\n}\n', 4, ['what f promises is not proved']));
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
    console.log(`lemmas: same bytes as without them in 4 kinds of build, ${cases.length} programs refused, ${process.platform === 'win32' ? '13 of 13 proved in the good program, no bad lemma leaned on' : 'proofs not run here'}: PASS`);
}
all().catch(error => { console.error(error); process.exit(1); });
