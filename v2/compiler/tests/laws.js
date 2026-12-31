'use strict';
// Spec 26.75: what an interface asks of its types besides their methods, as `@law((a, b) => ...)` before it, and the laws
// that Order, Equal and Hash have built in.
//  1. the image: in the four kinds of build a program with laws has every byte of the same program with blanks for them,
//     and so has the image that `--prove` makes;
//  2. refused with K2-LAW-001 in every build: what is no law, stands before no interface, or could change a value;
//  3. `--prove`: laws that hold are proved; what z3 cannot tell is tried with generated values and said to be tried, also by
//     `--trust-report`; a law that is false stops the build with values that show it, NaN among them; and a law that is
//     neither proved nor tried stops it too.
// usage: node v2/compiler/tests/laws.js KON CLANG Z3
// spec: 26.75/what-is-a-law, 26.75/order-a-compare-b-0-b-compare, 26.75/equal-a-equals-b-b-equals-a, 26.75/hash-of-a-type-with-equal-a
// spec: 26.120/what-can-be-joined
// spec: 26.75/what-prove-does, 26.75/what-is-tried, 26.75/tried-is-not-proved-no-proof-ever
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const [konArg, clangArg, z3Arg] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/laws.js KON CLANG Z3');
const kon = path.resolve(konArg);
const root = path.resolve(__dirname, '../../..');
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/laws');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(process.env.KON_TEST_DIR || path.join(root, 'target'), 'laws-'));
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_Z3: path.resolve(z3Arg) };

function run(program, args, more = {}) {
    return new Promise((done, fail) => {
        execFile(program, args, { cwd: work, env: { ...env, ...more }, timeout: 600000, maxBuffer: 64 << 20, windowsHide: true }, (error, stdout, stderr) => {
            if (error && typeof error.code !== 'number') { fail(error); return; }
            // A place is named by its whole path, and a console line ends in two characters.
            const text = (stdout + stderr).replace(/\r\n/g, '\n').replaceAll('\\\\?\\', '').replaceAll(work + path.sep, '');
            done({ status: error ? error.code : 0, text });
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
const main = 'func main() { print("x") }\n';
const good = read('good.kon');
const plain = good.replace(/^@law\(.*$/gm, line => ' '.repeat(line.length));
assert.ok(good.includes('@law(') && !plain.includes('@law('));

// Two lists, each worked through by its own workers: what asks z3, one at a time, and the rest.
const tests = [];
const proofs = [];

const kinds = { O0: [], 'fast-dev': ['--fast-dev'], 'kon-opt': ['--kon-opt'], release: ['--release'] };
async function image(dir, text, flags) {
    // The same name in the same folder, one build after the other: a debug build writes its paths into the image.
    fs.mkdirSync(path.join(work, dir), { recursive: true });
    fs.writeFileSync(path.join(work, dir, 'good.kon'), text);
    const r = await run(kon, ['build', `${dir}/good.kon`, '-o', `${dir}/good.exe`, ...flags]);
    assert.equal(r.status, 0, `${dir}: ${r.text}`);
    const exe = path.join(work, dir, 'good.exe');
    const ran = await run(exe, []);
    assert.equal(ran.text.trim(), 'true false true 5 0', dir);
    const bytes = fs.readFileSync(exe);
    fs.rmSync(exe);
    return { bytes, text: r.text };
}
for (const [kind, flags] of Object.entries(kinds)) tests.push(async () => {
    const with_ = await image(kind, good, flags);
    const without = await image(kind, plain, flags);
    assert.ok(with_.bytes.equals(without.bytes), `${kind}: the image with laws has other bytes than the one without`);
    assert.ok(!with_.text.includes('K2-LAW'), `${kind}: only --prove asks laws: ${with_.text}`);
});

const A = 'interface Merge {\n    func join(view self, other: view Self): Self\n    func empty(): Self\n    func eat(take self): u64\n    func grow(edit self): u64\n    func with(view self, other: Self): u64\n}\n';
const C = 'K2-LAW-001';
const refused = [
    // Where it stands.
    ['@law((a) => a.size() > 0)\nstruct S { n: u64 }\n', ['goes before an `interface`', ':1:1']],
    ['@law((a) => a.size() > 0)\nfunc f(): u64 { return 1 }\n', ['goes before an `interface`']],
    ['struct S {\n    n: u64\n    @law((a) => a.size() > 0)\n    func size(view self): u64 { return self.n }\n}\n', ['goes before an `interface`', ':3:5']],
    // What the proving build writes for itself no program may: it would be a law that is said and not asked.
    ['struct S {\n    n: u64\n    @law("S", "Order", "a.compare(a) == 0", "", "")\n    @ensures(held => held)\n    func kon_law_1(view self): bool { return true }\n}\n', ['goes before an `interface`', ':3:5']],
    ['@law("S", "Order", "a.compare(a) == 0", "", "")\n@ensures(held => held)\nfunc kon_law_1(): bool { return true }\n', ['goes before an `interface`', ':1:1']],
    ['@law((a) => a.size() > 0)\ninterface Sized<T> { func size(view self): u64 }\n', ['type parameters']],
    // Its form.
    ['@law(Equal)\n' + A, ['a law says what holds of values']],
    ['@law()\n' + A, ['a law says what holds of values']],
    ['@law(() => 1 == 1)\n' + A, ['one to four values']],
    ['@law((a, b, c, d, e) => 1 == 1)\n' + A, ['one to four values']],
    ['@law(Equal, (a, a) => a.equals(a))\n' + A, ['two parameters have the same name', ':1:17']],
    ['@law(Equal, (a) => { return a.equals(a) })\n' + A, ['one condition, not a block']],
    ['@law(Equals, (a) => a.equals(a))\n' + A, ['there is none of this name', ':1:6']],
    // What it says.
    ['const LIMIT: u64 = 4\n@law((a) => LIMIT == 4)\n' + A, ['its own parameters only', ':2:13']],
    ['func pure(): bool { return true }\n@law((a) => pure())\n' + A, ['a law uses its parameters']],
    ['@law((a) => a.size() > 0)\n' + A, ['no method of the interface', ':1:13']],
    ['@law((a, b) => a.equals(b))\n' + A, ['no method of the interface; name the interface']],
    ['@law((a) => a.eat() == 1)\n' + A, ['a law only reads its values', 'changes or takes the one it is called on']],
    ['@law((a) => a.grow() == 1)\n' + A, ['changes or takes the one it is called on']],
    ['@law((a, b) => a.with(b) == 1)\n' + A, ['takes or changes its argument']],
    ['@law(Equal, (a) => a.empty().equals(a))\n' + A, ['this method has no `self`']],
    ['@law(Equal, (a) => Self.join(a).equals(a))\n' + A, ['this method needs a value']],
    ['@law(Equal, (a) => a.join().equals(a))\n' + A, ['another number of arguments']],
    // A type that lacks what the law needs.
    ['@law(Equal, (a) => a.twin().equals(a))\ninterface Twin { func twin(view self): Self }\nstruct S implements Twin derive(Copy) {\n    n: u64\n    func twin(view self): S { return S { n: self.n } }\n}\n', ['uses another interface, which this type does not have', ':3:21']],
];
for (const [text, words] of refused) tests.push(async () => {
    const file = write(text + main);
    const r = await run(kon, ['check', file]);
    assert.notEqual(r.status, 0, `${file} must be refused:\n${text}\n${r.text}`);
    for (const word of [C, ...words]) assert.ok(r.text.includes(word), `${file}: "${word}" expected in ${r.text}\n${text}`);
});
// `kon fmt` leaves the canonical text as it is, and brings another to it.
tests.push(async () => {
    const text = good.slice(good.indexOf('@law('), good.indexOf('// One bit')).trimEnd() + '\n';
    assert.ok(text.includes('interface Merge') && text.includes('func empty(): Self\n'));
    const file = write(text);
    let r = await run(kon, ['fmt', '--check', file]);
    assert.equal(r.status, 0, r.text);
    fs.writeFileSync(path.join(work, file), text.replace('@law(Equal, (a, b) => a.join', '@law( Equal,(a,b)=>a.join'));
    r = await run(kon, ['fmt', file]);
    assert.ok(r.status < 2, r.text);
    assert.equal(fs.readFileSync(path.join(work, file), 'utf8'), text);
});
// A type that has what the law needs.
tests.push(async () => {
    const twin = '@law(Equal, (a) => a.twin().equals(a))\ninterface Twin { func twin(view self): Self }\nstruct S implements Twin derive(Copy, Equal) {\n    n: u64\n    func twin(view self): S { return S { n: self.n } }\n}\n';
    const r = await run(kon, ['check', write(twin + main)]);
    assert.equal(r.status, 0, r.text);
});

if (process.platform === 'win32') {
    const prove = async (text, status, words, without = [], more = {}) => {
        const file = write(text + (/func main\(/.test(text) ? '' : main));
        const r = await run(kon, ['check', file, '--prove'], more);
        assert.equal(r.status, status, `${file}: ${r.text}\n${text}`);
        for (const word of words) assert.ok(word instanceof RegExp ? word.test(r.text) : r.text.includes(word), `${file}: ${word} expected in ${r.text}\n${text}`);
        for (const word of without) assert.ok(!r.text.includes(word), `${file}: "${word}" not expected in ${r.text}\n${text}`);
        return r.text;
    };
    proofs.push(async () => {
        const r = await image('prove', good, ['--prove', '--kon-opt', '--trust-report']);
        assert.ok(r.text.includes('K2-LAW: 15 of 15 laws proved, 0 tried with generated values'), r.text);
        assert.ok(r.text.includes('laws of interfaces: 15 proved, 0 tried, not proved\n') && r.text.includes('  Seen: Merge: a.join(b.join(c)).equals(a.join(b).join(c)): proved\n'), r.text);
        const without = await image('prove', plain, ['--kon-opt', '--trust-report']);
        assert.ok(r.bytes.equals(without.bytes), 'a build that proves its laws first has other bytes');
        assert.ok(without.text.includes('laws of interfaces: not asked; kon build --prove asks them\n'), without.text);
    });
    // Text and lists have loops, which z3 is not asked about: tried, and said so, here and in the report.
    // The same number of them in a build that checks for overflow: what makes the values wraps on purpose.
    for (const checks of ['--no-check-overflow', '--check-overflow']) proofs.push(async () => {
        fs.writeFileSync(path.join(work, 'tried.kon'), read('tried.kon'));
        const r = await run(kon, ['build', 'tried.kon', '-o', 'tried.exe', '--prove', '--trust-report', checks]);
        assert.equal(r.status, 0, r.text);
        assert.equal(r.text.match(/^K2-LAW: tried, not proved: Tag at /gm)?.length, 4, r.text);
        assert.ok(r.text.includes('K2-LAW: 0 of 4 laws proved, 4 tried with generated values'), r.text);
        const report = fs.readFileSync(path.join(work, 'tried.trust'), 'utf8');
        assert.ok(report.includes('laws of interfaces: 0 proved, 4 tried, not proved\n'), report);
        assert.equal(report.match(/^  Tag: \w+: .*: tried with 1000 sets of generated values, not proved \(/gm)?.length, 4, report);
        assert.ok(!/^  Tag: .*: proved$/m.test(report), report);
    });
    // False ones: every one of them is found, with values, and there is no image. `Level` is false because a difference wraps.
    proofs.push(async () => {
        fs.writeFileSync(path.join(work, 'bad.kon'), read('bad.kon'));
        const r = await run(kon, ['build', 'bad.kon', '-o', 'bad.exe', '--prove', '--no-check-overflow']);
        assert.equal(r.status, 4, r.text);
        assert.ok(!fs.existsSync(path.join(work, 'bad.exe')), 'a build whose laws are false made an image');
        const nan = '(?:-?nan(?:\\(ind\\))?|NaN)';
        const lines = [
            /Hand at bad\.kon:3 breaks a law of Order: a\.compare\(b\) > 0 \|\| .* is false for a = Hand\.\w+, b = Hand\.\w+, c = Hand\.\w+$/m,
            /Word at bad\.kon:31 breaks a law of Hash: !a\.equals\(b\) \|\| a\.hash\(\) == b\.hash\(\) is false for a = Word \{ text: "\w+" \}, b = Word \{ text: "\w+" \}$/m,
            new RegExp(`Real at bad\\.kon:42 breaks a law of Order: a\\.compare\\(b\\) > 0 .* is false for .*${nan}`, 'm'),
            new RegExp(`Real at bad\\.kon:42 breaks a law of Hash: a\\.equals\\(a\\) is false for a = Real \\{ value: ${nan} \\}$`, 'm'),
            /Real at bad\.kon:42 breaks a law of Hash: !a\.equals\(b\) .* is false for a = Real \{ value: -?0 \}, b = Real \{ value: -?0 \}$/m,
            /Level at bad\.kon:54 breaks a law of Order: \(a\.compare\(b\) < 0\) == .* is false for a = Level \{ number: -2147483648 \}/m,
            /Level at bad\.kon:54 breaks a law of Order: a\.compare\(b\) > 0 \|\| /m];
        for (const line of lines) assert.ok(line.test(r.text), `${line} expected in ${r.text}`);
        assert.equal(r.text.match(/^K2-LAW-002: /gm).length, lines.length, r.text);
        // The rest of the laws of these types do hold.
        assert.ok(/K2-LAW: \d+ of 14 laws proved/.test(r.text), r.text);
    });
    const order = (body, type = 'n: i32') => `struct S implements Order {\n    ${type}\n    func compare(view self, other: view S): i32 {\n${body}        return 0\n    }\n}\n`;
    const three = '        if self.n < other.n { return -1 }\n        if self.n > other.n { return 1 }\n';
    // Wrong for one number of four thousand million: no trial meets it, and z3 does.
    proofs.push(() => prove(order('        if self.n == 123456789 { return 1 }\n' + three), 4, [/K2-LAW-002: S at .* z3 found numbers for which .* is false, though it held for the \d+ sets/]));
    // Where a part is held to a range, the values tried are in it.
    proofs.push(() => prove('distinct type Small = i32 in -9..10\n' + order(three, 'n: Small'), 0, ['2 of 2 laws proved']));
    // One derived and one by hand is a pair that was written by nobody.
    proofs.push(() => prove('struct S implements Equal derive(Hash) {\n    n: i32\n    m: i32\n    func equals(view self, other: view S): bool { return self.n == other.n }\n}\n', 4, ['breaks a law of Hash', 'is false for a = S { n: ']));
    // What derive writes has its laws from its parts, and only a type of the program is asked.
    proofs.push(() => prove('enum E derive(Copy, Equal, Hash, Order) {\n    A\n    B\n}\nstruct S derive(Copy, Equal, Hash, Order) {\n    e: E\n    n: i32\n}\n', 0, [], ['K2-LAW']));
    // Its instances are not asked, and that is said.
    proofs.push(() => prove('struct Box2<T> implements Equal where T: Equal {\n    v: T\n    func equals(view self, other: view Box2<T>): bool { return self.v.equals(view other.v) }\n}\n', 0, ['K2-LAW: not asked: Box2 has type parameters']));
    // No value can be made of a map, and the hash of one is past z3.
    proofs.push(() => prove('struct S implements Order {\n    n: Map<u64, u64>\n    func compare(view self, other: view S): i32 {\n        var i: u64 = 0\n        while i < self.n.length { i += 1 }\n        if i < other.n.length { return -1 }\n        if i > other.n.length { return 1 }\n        return 0\n    }\n}\n', 4, ['K2-LAW-003: a law of Order is neither proved nor tried for S', 'can be made']));
    // Without a z3 nothing was asked, so nothing is let through.
    proofs.push(() => prove(order(three), 4, ['K2-LAW-003', 'z3 did not run'], ['laws proved, 2 tried'], { KON_Z3: path.join(work, 'no-such-z3.exe'), PATH: '', Path: '' }));
    // A law is about what the methods give back. One that stops gives nothing back, which a trial counts and says.
    proofs.push(() => prove(order('        assert(self.n > other.n)\n' + three), 4, [/K2-LAW-003: a law of Order is neither proved nor tried for S .*vacuous.*; a method stopped for each of the \d+ sets of values tried/]));
    // A type of the program owes the law of an interface of std as it owes one of its own: `Join` of std/parallel.kon.
    const std = path.relative(work, path.join(root, 'v2/lib/parallel.kon')).replaceAll(path.sep, '/');
    const total = sum => `import "${std}" as par\nstruct Total implements par.Join derive(Copy, Equal) {\n    sum: u32\n    func join(view self, other: view Total): Total { return Total { sum: ${sum} } }\n}\n`;
    proofs.push(() => prove(total('self.sum + other.sum'), 0, ['1 of 1 laws proved']));
    proofs.push(() => prove(total('self.sum - other.sum'), 4, [/K2-LAW-002: Total at .* breaks a law of Join: .* is false for a = Total \{ sum: \d+ \}, b = Total/]));
    // Two structs of two numbers that methods give back: their bodies are put into the law, and z3 sees four numbers.
    const pair = (laws, minus) => `${laws.map(law => `@law((${law[0]}) => ${law[1]})\n`).join('')}interface Ring {
    func plus(view self, o: view Self): Self
    func equals(view self, o: view Self): bool
}
struct P implements Ring derive(Copy) {
    a: i64
    b: i64
    @wraps
    func plus(view self, o: view P): P { return P { a: self.a + o.a, b: self.b ${minus ? '-' : '+'} o.b } }
    func equals(view self, o: view P): bool { return self.a == o.a && self.b == o.b }
}
`;
    const ring = [['a, b', 'a.plus(b).equals(b.plus(a))'], ['a, b, c', 'a.plus(b).plus(c).equals(a.plus(b.plus(c)))']];
    proofs.push(() => prove(pair(ring, false), 0, ['2 of 2 laws proved']));
    proofs.push(() => prove(pair(ring, true), 4, [/K2-LAW-002: P at .* a\.plus\(b\)\.equals\(b\.plus\(a\)\) is false for a = P \{ a: /, '0 of 2 laws proved']));
    const text = 't: String\n    func size(view self): i32 {\n        var s: i32 = 0\n        for i in 0..self.t.byteLength { s += 1 }\n        let k = 60 / s\n        return s + k - k\n    }';
    proofs.push(() => prove(order('        let a = self.size()\n        assert(a != 2)\n        let d = a - other.size()\n        if d != 0 { return d }\n', text.replace('60 / s', '60 / (s + 1)')), 0, [/K2-LAW: tried, not proved: S .* and for \d+ more a method stopped/]));
    proofs.push(() => prove(order('        let d = self.size() - other.size()\n        if d != 0 { return d }\n', text), 0, [/K2-LAW: tried, not proved: S .* and for \d+ more a method stopped/]));
}

async function all() {
    let failed = 0;
    const worker = async list => {
        while (list.length > 0) {
            const one = list.shift();
            try { await one(); } catch (error) { failed++; console.error(error); }
        }
    };
    const count = tests.length + proofs.length;
    await Promise.all([worker(tests), worker(tests), worker(proofs)]);
    assert.equal(failed, 0, `${failed} of ${count} parts failed`);
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
    console.log(`laws: same bytes as without them in 4 kinds of build, ${refused.length} forms refused${process.platform === 'win32' ? ', 15 of 15 good laws proved, every false one shown with values, what is only tried said to be tried' : ''}: PASS`);
}
all().catch(error => { console.error(error); process.exit(1); });
