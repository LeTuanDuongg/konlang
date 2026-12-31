'use strict';
// Spec 26.70: `kon build --prove=decoder` makes an image only when z3 proves that no run of the decoders stops or wraps,
// whatever bytes they are given.
//  1. accepted: the readers of v2/lib/binary.kon, and small ones that use every kind of step a decoder takes; the
//     image has the bytes of a build without the flag, in the four kinds of build, and arithmetic there wraps as ever;
//  2. refused with the line of the step, and no image made or replaced: an index, a slice, + - * that wrap (signed and
//     not, of every width), a division, an unwrap, a contract of a function it calls, a stop inside a function it calls,
//     `unsafe`, a loop in a function that is not proved itself, no decoder at all, a name the file does not have;
//  3. `@wraps` lets the arithmetic of one function wrap and nothing else.
// usage: node v2/compiler/tests/decoder_profile.js KON CLANG Z3   (KON_TEST_JOBS: how many at a time, 3)
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const [konArg, clangArg, z3Arg] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/decoder_profile.js KON CLANG Z3');
if (process.platform !== 'win32') {
    console.log('decoder-profile: --prove is for windows-x86_64 on Windows: SKIP');
    process.exit(0);
}
const kon = path.resolve(konArg);
const root = path.resolve(__dirname, '../../..');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(process.env.KON_TEST_DIR || path.join(root, 'target'), 'decoder-profile-'));
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_Z3: path.resolve(z3Arg) };

function run(program, args, more = {}) {
    return new Promise((done, fail) => {
        execFile(program, args, { cwd: work, env: { ...env, ...more }, timeout: 900000, maxBuffer: 64 << 20, windowsHide: true }, (error, stdout, stderr) => {
            if (error && typeof error.code !== 'number') { fail(error); return; }
            done({ status: error ? error.code : 0, text: stdout + stderr });
        });
    });
}
let made = 0;
function write(text, name) {
    const file = name || `p${made++}.kon`;
    fs.writeFileSync(path.join(work, file), text);
    return file;
}
const main = 'func main() { }\n';
async function accepted(text, count, names = '', more = {}) {
    const file = write(text + main);
    const r = await run(kon, ['build', file, '-o', file.replace('.kon', '.exe'), `--prove=decoder${names}`], more);
    assert.equal(r.status, 0, `${text}\n${r.text}`);
    assert.ok(r.text.includes(`K2-PROVE: ${count} of ${count} decoders proved never to stop`), r.text);
}
// Refused: exit code 4, an older image left as it was, and one line per place that may stop: [what, line].
async function refused(text, places, words = [], names = '', more = {}, flags = []) {
    const file = write(text + main);
    const exe = file.replace('.kon', '.exe');
    fs.writeFileSync(path.join(work, exe), 'older');
    const r = await run(kon, ['build', file, '-o', exe, `--prove=decoder${names}`, ...flags], more);
    assert.equal(r.status, 4, `must be refused: ${text}\n${r.text}`);
    const said = [...r.text.matchAll(/K2-PROVE-002: \w+ may stop: (.*?) at \S*?:(\d+)/g)].map(m => `${m[1]} ${m[2]}`);
    assert.deepEqual(said.sort(), places.map(([what, line]) => `${what} ${line}`).sort(), `${text}\n${r.text}`);
    for (const word of words) assert.ok(r.text.includes(word), `"${word}" expected in ${r.text}`);
    assert.equal(fs.readFileSync(path.join(work, exe), 'utf8'), 'older', 'no image is made');
}
const range = 'an index or a slice may be out of range';
const wraps = 'arithmetic may wrap';

const tests = [];
const test = (name, body) => tests.push([name, body]);

// Real decoders of untrusted bytes: a cursor lent for writing beside the bytes, a stop in the function that moves it, loops.
const readers = ['readU64', 'readU32', 'readU16', 'readU8', 'readI64', 'readI32', 'readI16', 'readI8', 'readBool', 'finish'];
// spec: 26.70/kon-build-file-prove-decoder-and-kon, 26.70/what-is-proved
test('the readers of std/binary', async () => {
    const r = await run(kon, ['check', path.join(root, 'v2/lib/binary.kon'), `--prove=decoder:${readers}`]);
    assert.equal(r.status, 0, r.text);
    assert.ok(r.text.includes(`K2-PROVE: ${readers.length} of ${readers.length} decoders proved never to stop`), r.text);
});
// One of them with one check weakened: each is caught.
const binary = fs.readFileSync(path.join(root, 'v2/lib/binary.kon'), 'utf8').replace(/\r\n/g, '\n');
const part = start => { const at = binary.indexOf(start); assert.ok(at >= 0, start); return binary.slice(at, binary.indexOf('\n}\n', at) + 3); };
const reader = 'const TRUNCATED: u64 = 1\n' + part('func take_bytes(') + part('pub func readU32(');
const faults = {
    'the length is not looked at': ['if cursor > bytes.length || bytes.length - cursor < count { return err(TRUNCATED) }', '', range],
    'a cursor past the end': ['cursor > bytes.length || ', '', wraps],
    'one byte too few asked for': ['edit cursor, 4)', 'edit cursor, 3)', range],
    'one byte too many read': ['0..(4 as u64)', '0..(5 as u64)', range],
    'the cursor moved first': ['    let start: u64 = cursor\n    cursor = cursor + count\n', '    cursor = cursor + count\n    let start: u64 = cursor\n', range],
};
for (const [name, [was, is, what]] of Object.entries(faults)) test(`a reader: ${name}`, async () => {
    assert.ok(reader.includes(was), `${name}: the reader changed`);
    const file = write(reader.replace(was, is) + main);
    const r = await run(kon, ['check', file, '--prove=decoder:readU32']);
    assert.equal(r.status, 4, `${name}: ${r.text}`);
    assert.ok(r.text.includes(`K2-PROVE-002: readU32 may stop: ${what}`), `${name}: ${r.text}`);
});

const sums = `pub func total(data: view List<u8>): u64 {
    let bytes = data.slice(0, data.length)
    var sum: u64 = 0
    var at: u64 = 0
    while at < bytes.length {
        sum = (sum & 0xffffffff) + (bytes[at] as u64)
        at += 1
    }
    return sum
}
`;
test('a loop over the bytes', () => accepted(sums, 1));
test('the images are the same, and wrap', async () => {
    const program = sums + 'func main() {\n    var data: List<u8> = list[1, 2, 255]\n    let sum = total(view data)\n    var small: u8 = 250\n' +
        '    for i in 0..data.length { small += data[i] }\n    print("{sum} {small}")\n}\n';
    write(program, 'same.kon');
    for (const [kind, flags] of Object.entries({ O0: [], 'fast-dev': ['--fast-dev'], 'kon-opt': ['--kon-opt'], release: ['--release'] })) {
        const images = [];
        for (const prove of [false, true]) {
            const dir = `${kind}-${prove}`;
            fs.mkdirSync(path.join(work, dir));
            const r = await run(kon, ['build', 'same.kon', '-o', `${dir}/same.exe`, ...flags, '--no-check-overflow', ...(prove ? ['--prove=decoder'] : [])]);
            assert.equal(r.status, 0, r.text);
            const ran = await run(path.join(work, dir, 'same.exe'), []);
            assert.equal(ran.text.trim(), '258 252', kind);
            images.push(fs.readFileSync(path.join(work, dir, 'same.exe')));
        }
        if (kind !== 'O0') assert.ok(images[0].equals(images[1]), `${kind}: --prove=decoder changes no byte of the image`);
    }
});

// Arithmetic: what cannot wrap passes, what can is named, for each operation, width and sign.
// spec: 26.70/no-or-negation-of-integers-gives-another
for (const type of ['u8', 'u16', 'u32', 'u64', 'i8', 'i16', 'i32', 'i64']) test(`arithmetic of ${type}`, async () => {
    const signed = type[0] === 'i';
    const top = { 8: signed ? '100' : '200', 16: '30000', 32: '2000000000', 64: '9000000000000000000' }[type.slice(1)];
    const low = signed ? ` || a < 0 - 10 || b < 0 - 10` : '';
    const f = (guard, body) => `pub func f(data: view List<u8>, a: ${type}, b: ${type}): ${type} {\n    if ${guard} { return 0 }\n    return ${body}\n}\n`;
    await accepted(f(`a > 10 || b > 10${low}`, 'a * b + a - b' + (signed ? '' : ' + b - b')).replace(/a \* b \+ a - b \+ b - b/, '(a * b + a + b) - b'), 1);
    await refused(f(`a > ${top}${signed ? ' || a < 0' : ''}`, 'a + b'), [[wraps, 3]]);
    await refused(f(signed ? 'a > 0' : 'a > 100', 'a - b'), [[wraps, 3]]);
    await refused(f(signed ? 'b > 3 || b < 0' : 'b > 3', 'a * b'), [[wraps, 3]]);
});
test('the least number of a signed type, negated', async () => {
    await refused('pub func f(data: view List<u8>, a: i32): i32 {\n    return -a\n}\n', [[wraps, 2]]);
    await accepted('pub func f(data: view List<u8>, a: i32): i32 {\n    if a < -2147483647 { return 0 }\n    return -a\n}\n', 1);
});
test('compound assignment and constants', async () => {
    await refused('pub func f(data: view List<u8>): u8 {\n    var n: u8 = 200\n    for i in 0..data.length { n += 1 }\n    return n\n}\n', [[wraps, 3]]);
    await refused('func more(a: u8): u8 { return a + 100 }\npub func f(data: view List<u8>): u8 {\n    return more(200)\n}\n', [[wraps, 1]]);
});

// spec: 26.70/no-index-and-no-slice-is-out, 26.70/no-division-by-zero-unwrap-of-nothing
test('an index', () => refused('pub func f(data: view List<u8>): u8 {\n    return data[3]\n}\n', [[range, 2]]));
test('a slice', () => refused('pub func f(data: view List<u8>): u64 {\n    let part = data.slice(1, 4)\n    return part.length\n}\n', [[range, 2]]));
test('one byte too far in a loop', () => refused(sums.replace('at < bytes.length', 'at <= bytes.length'), [[range, 6]]));
test('a division', async () => {
    await refused('pub func f(data: view List<u8>, n: u64): u64 {\n    return 100 / n\n}\n', [['a division by zero', 2]]);
    await accepted('pub func f(data: view List<u8>, n: u64): u64 {\n    if n == 0 { return 0 }\n    return 100 % n\n}\n', 1);
});
test('an unwrap', () => refused('pub func f(data: view List<u8>, n: Option<u64>): u64 {\n    return n.unwrap()\n}\n', [['an unwrap of nothing', 2]]));
test('its own @requires is given, one of a function it calls is not', async () => {
    const half = '@requires(n < 100)\nfunc twice(n: u64): u64 { return n * 2 }\n';
    await refused(half + 'pub func f(data: view List<u8>, n: u64): u64 {\n    return twice(n)\n}\n', [['a contract may be broken', 1]]);
    await accepted(half + '@requires(n < 50)\npub func f(data: view List<u8>, n: u64): u64 {\n    return twice(n)\n}\n', 1);
});
test('a stop two calls away', () => refused('func at(data: view List<u8>, i: u64): u8 {\n    return data[i]\n}\nfunc next(data: view List<u8>, i: u64): u8 { return at(data, i) }\n' +
    'pub func f(data: view List<u8>): u8 {\n    if data.length == 0 { return 0 }\n    return next(data, 1)\n}\n', [[range, 2]]));
test('memory it cannot have is no fault of it', () => accepted('pub func f(data: view List<u8>, n: u64): List<u8> {\n    var out: List<u8> = list[]\n    out.reserve(n)\n    out.add(1)\n    return take out\n}\n', 1));

// spec: 26.70/in-a-loop-the-length-of-the
test('the length kept in a let before the loop', async () => {
    const chunks = 'pub func f(data: ViewSlice<u8>): u64 {\n    var pos: u64 = 0\n    while pos < data.length {\n        if data.length - pos < 8 { return 0 }\n' +
        '        let count = (data[pos + 4] as u64) | ((data[pos + 7] as u64) << 8)\n        pos += 8\n        if count > data.length - pos { return 1 }\n        pos += count\n    }\n    return pos\n}\n';
    await accepted(chunks, 1);
    await refused(chunks.replace('{\n', '{\n    let end = data.length\n').replace('pos < data.length', 'pos < end').replaceAll('data.length - pos', 'end - pos'), [[range, 6]]);
});
// `List.filled` has a loop of its own, and stops only without memory; how long its list is, its caller has to ask.
test('a list made in one piece', async () => {
    const f = guard => `pub func f(data: view List<u8>, i: u64): f64 {\n    var out = List<f64>.filled(data.length, 0.5)\n${guard}    return out[i]\n}\n`;
    await accepted(f('    if i >= out.length { return 0.0 }\n'), 1);
    await refused(f(''), [[range, 3]]);
});
// Such a function is two in LLVM IR, a call and a body; both answered for its name once, and hid one that was not proved.
test('a large result is one function', async () => {
    const large = 'struct Piece implements Copy {\n    start: u64\n    size: u64\n    next: u64\n}\nenum Bad { Short }\n' +
        'func piece(data: view List<u8>, pos: u64): Result<Piece, Bad> {\n    if pos >= data.length { return err(Bad.Short) }\n' +
        '    return ok(Piece { start: pos, size: data[pos] as u64, next: 0 })\n}\n';
    const wrong = 'func wrong(data: view List<u8>, pos: u64): Result<Piece, Bad> {\n    return ok(Piece { start: pos, size: data[pos] as u64, next: 0 })\n}\n';
    await accepted(large, 1, ':piece');
    await refused(large + wrong, [[range, 12]], ['1 of 2 decoders'], ':piece,wrong');
});
// spec: 26.70/an-index-into-a-list-after-another
test('another list grows between two indexes', async () => {
    const grown = part => `pub func f(data: view List<u8>): u64 {\n    let bytes = data.slice(0, data.length)\n    var out: List<u64> = list[]\n` +
        `    if ${part}.length < 2 { return 0 }\n    out.add(${part}[0] as u64)\n    out.add(${part}[1] as u64)\n    return out.length\n}\n`;
    await accepted(grown('bytes'), 1);
    await refused(grown('data'), [[range, 6]]);
});
// spec: 26.70/a-product-of-two-64-bit-numbers
test('a product of two i64', async () => {
    const times = most => `pub func f(data: view List<u8>, a: i64, b: i64): i64 {\n    if a < 0 || a > ${most} || b < 0 || b > 4 { return 0 }\n    return a * b\n}\n`;
    await accepted(times('2147483647'), 1);
    await refused(times('9000000000000000000'), [[wraps, 3]]);
    // It never wraps, and z3 does not get that far: no answer is no proof.
    await refused('pub func f(data: view List<u8>, a: i64, b: i64): i64 {\n    if a < 0 || b < 1 || a > 9223372036854775807 / b { return 0 }\n    return a * b\n}\n',
        [[wraps, 3]], ['z3 ran out of work before it could tell']);
});
// spec: 26.70/a-loop-may-need-an-invariant-in
test('an invariant beside the file', async () => {
    const text = 'pub func big(data: view List<u8>): u64 {\n    let most = data.length\n    if most > 1000 { return 0 }\n    var n: u64 = 0\n    var at: u64 = 0\n' +
        '    while at < most {\n        if data[at] > 3 { n += 2 }\n        at += 1\n    }\n    return n\n}\n';
    await refused(text, [[wraps, 7]]);
    fs.mkdirSync(path.join(work, 'invariant'), { recursive: true });
    const file = write(text + main, 'invariant/big.kon');
    const spec = (a, b) => write(JSON.stringify({ loop_invariants: [{ loop: 0, smt: `(bvule ${a} (bvmul ${b} (_ bv2 64)))` }, { loop: 0, smt: `(bvule ${b} (_ bv1000 64))` }] }), 'invariant/big.json');
    const wrote = await run(kon, ['ai-prove', file, 'big', '--spec', spec('phi0', 'phi1'), '--write']);
    assert.equal(wrote.status, 0, wrote.text);
    const good = await run(kon, ['check', file, '--prove=decoder']);
    assert.ok(good.status === 0 && good.text.includes('1 of 1 decoders'), good.text);
    // It is only a suggestion: a false one proves nothing.
    const side = path.join(work, 'invariant/.kon/proofs/big.json');
    const kept = fs.readFileSync(side, 'utf8');
    const wrong = kept.replaceAll('(bvule phi0 (bvmul phi1 (_ bv2 64)))', '(bvule phi0 phi1)');
    assert.notEqual(wrong, kept);
    fs.writeFileSync(side, wrong);
    const bad = await run(kon, ['check', file, '--prove=decoder']);
    assert.ok(bad.status === 4 && bad.text.includes('0 of 1 decoders'), bad.text);
});
// spec: 26.70/unsafe-in-the-function-or-in-one
test('unsafe, here or in a function it calls', async () => {
    const peek = 'func peek(data: view List<u8>): u8 {\n    var got: u8 = 0\n    unsafe { got = *data.data() }\n    return got\n}\n';
    await refused(peek + 'pub func f(data: view List<u8>): u8 { return peek(data) }\n', [], ['peek has an `unsafe` block']);
    await refused(peek.replace('func peek', 'pub func f'), [], ['f has an `unsafe` block']);
});
const sum = 'func sum(data: view List<u8>): u64 {\n    var n: u64 = 0\n    for i in 0..data.length { n = (n & 255) + 1 }\n    return n\n}\n';
// spec: 26.70/a-call-of-a-function-with-a
test('a loop in a function it calls', async () => {
    const f = 'pub func f(data: view List<u8>): u64 {\n    return sum(data)\n}\n';
    await refused(sum + f, [], ['f may stop: it calls sum, whose body is not read here']);
    // Named too, it is proved first, and the caller leans on that.
    await accepted(sum + f, 2, ':sum,f');
    await refused(sum.replace('(n & 255)', 'n * 2') + f, [[wraps, 4], [wraps, 4]].slice(0, 1).map(([w]) => [w, 3]), ['it calls sum'], ':sum,f');
    // One that needs something of its caller is not leaned on.
    await refused('@requires(data.length > 3)\n' + sum + f, [], ['it calls sum'], ':sum,f');
});
// Of what a called decoder gives back, only which of the two a Result is, is known to its caller.
const summed = 'pub func g(data: view List<u8>): Result<u64, u64> {\n    var n: u64 = 0\n    for i in 0..data.length { n = (n & 255) + (data[i] as u64) }\n    if n > 7 { return err(n) }\n    return ok(n)\n}\n';
test('the Result of a decoder it calls', async () => {
    await accepted(summed + 'pub func f(data: view List<u8>): u64 {\n    let n = g(data)\n    if n.isErr() { return 0 }\n    return n.unwrap()\n}\n', 2);
    await accepted(summed + 'pub func f(data: view List<u8>): u64 {\n    match g(data) {\n        ok(n) => { return n }\n        err(why) => { return why / 2 }\n    }\n}\n', 2);
    await refused(summed + 'pub func f(data: view List<u8>): u64 {\n    let n = g(data)\n    return n.unwrap()\n}\n', [['an unwrap of nothing', 9]]);
    await refused(summed + 'pub func f(data: view List<u8>): u64 {\n    let n = g(data)\n    if n.isErr() { return 0 }\n    return n.unwrap() + 1\n}\n', [[wraps, 10]]);
    // A number is not taken for one of two.
    await refused('pub func g(data: view List<u8>): u64 {\n    var n: u64 = 0\n    for i in 0..data.length { n = data[i] as u64 }\n    return n\n}\n' +
        'pub func f(data: view List<u8>): u64 {\n    let n = g(data)\n    if n < 2 { return 0 }\n    return data[data.length] as u64\n}\n', [[range, 9]]);
});
test('a file named by another way to it', async () => {
    fs.mkdirSync(path.join(work, 'sub'), { recursive: true });
    write(sums + main, 'sub/there.kon');
    const r = await run(kon, ['check', 'sub/../sub/there.kon', '--prove=decoder']);
    assert.equal(r.status, 0, r.text);
    assert.ok(r.text.includes('1 of 1 decoders'), r.text);
});
test('nor one whose struct has an invariant', () => refused(`@invariant(self.at < 100)
pub struct Reader {
    at: u64
    pub func skip(edit self, data: view List<u8>): u64 {
        var n: u64 = 0
        for i in 0..data.length { n = (n & 255) + self.at }
        return n
    }
}
pub func f(data: view List<u8>, r: edit Reader): u64 { return r.skip(data) }
`, [], ['it calls skip'], ':skip,f'));
// spec: 26.70/which-functions
test('nothing to prove is an error', async () => {
    await refused('pub func f(n: u64): u64 { return n }\nfunc g(data: view List<u8>): u64 { return data.length }\n', [], ['no public function of the file is given bytes', '0 of 0']);
    await refused(sums, [], ['no function named `totl`'], ':totl');
    await refused(sums, [], ['no function named `totl`', '1 of 1'], ':total,totl');
});
test('the flag', async () => {
    write(sums + main, 'flag.kon');
    for (const flag of ['--prove=', '--prove=parser', '--prove=decoders', '--prove=decoder:']) {
        const r = await run(kon, ['build', 'flag.kon', '-o', 'flag.exe', flag]);
        assert.equal(r.status, 2, `${flag}: ${r.text}`);
        assert.ok(r.text.includes('--prove= takes decoder'), r.text);
    }
});
test('without z3', () => refused(sums, [], ['z3 did not run', '0 of 1'], '', { KON_Z3: path.join(work, 'no-z3.exe') }));
test('a promise is proved as the image computes, not as the profile does', () => refused(
    '@ensures(r => r > n)\nfunc more(n: u8): u8 { return n + 1 }\n' + sums, [], ['what more promises is not proved (false for n = '], '', {}, ['--no-check-overflow']));
test('@wraps', async () => {
    await refused('pub func f(data: view List<u8>, n: u8): u8 {\n    return n + 1\n}\n', [[wraps, 2]]);
    await accepted('@wraps\npub func f(data: view List<u8>, n: u8): u8 {\n    return n + 1\n}\n', 1);
    await refused('@wraps\npub func f(data: view List<u8>, n: u8): u8 {\n    return data[n as u64]\n}\n', [[range, 3]]);
    await refused('func g(n: u8): u8 { return n + 1 }\n@wraps\npub func f(data: view List<u8>, n: u8): u8 {\n    return g(n)\n}\n', [[wraps, 1]]);
    for (const bad of ['@wraps(1)\nfunc f(n: u8): u8 { return n }\n', '@wraps\nstruct S { n: u8 }\n']) {
        const file = write(bad + main);
        const r = await run(kon, ['check', file]);
        assert.notEqual(r.status, 0, bad);
        assert.ok(/K2-ATTR-001/.test(r.text), r.text);
    }
});

(async () => {
    const only = process.env.KON_TEST_ONLY;
    let failed = 0, ran = 0;
    const left = tests.filter(([name]) => !only || name.includes(only));
    await Promise.all(Array.from({ length: Number(process.env.KON_TEST_JOBS) || 3 }, async () => {
        for (let next = left.shift(); next; next = left.shift()) {
            const [name, body] = next;
            ran++;
            try { await body(); } catch (error) { failed++; console.log(`FAIL ${name}: ${error.message.slice(0, 1500)}`); }
        }
    }));
    assert.ok(ran > 0, 'no test has that name');
    if (failed) { console.log(`decoder-profile: ${failed} of ${ran} failed (${work})`); process.exit(1); }
    fs.rmSync(work, { recursive: true, force: true });
    console.log(`decoder-profile: ${ran} of ${ran} pass`);
})();
