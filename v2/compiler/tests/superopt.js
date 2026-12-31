'use strict';
// `kon build --kon-opt --superopt` (spec 21 phase 1, superopt_v2.kon): shorter forms of small pieces, used only when proved.
//  1. The fixture's pieces become shorter, the program prints what its other builds print, and every changed function is
//     proved once more by the translation validator, as every pass result is.
//  2. The sidecar: a second build searches nothing and makes the same image. One that was changed by hand, made by another
//     compiler, or cannot be read is not used, and the forms are found again. A wrong form under a new, right sum is refused
//     by its proof. Without z3 nothing of a sidecar is used, right or wrong: the build is the ordinary one.
//  3. An ordinary --kon-opt build does not look at a sidecar.
//  4. Planted: a wrong form before its proof (KON_SUPEROPT_FAULT=form), and one put into the function after it
//     (KON_OPT_FAULT=53). Neither gets into the program; kept unchecked, the second makes it wrong.
//  5. Random calculations (KON_TEST_SEED, 10600) give what --fast-dev gives.
// usage: node v2/compiler/tests/superopt.js KON CLANG Z3 [PROGRAMS]
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [konArg, clangArg, z3Arg, programs = '4'] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/superopt.js KON CLANG Z3 [PROGRAMS]');
// spec: 26.117/kon-build-kon-opt-superopt-searches-small, 26.117/what-is-looked-at, 26.117/only-what-is-proved
// spec: 26.117/the-file-beside-the-program, 26.117/a-file-that-does-not-match-is-not, 26.117/without-z3, 26.117/an-ordinary-build
if (process.platform !== 'win32') {
    console.log('superopt: --kon-opt is for windows-x86_64 on Windows: SKIP');
    process.exit(0);
}
const kon = path.resolve(konArg), root = path.resolve(__dirname, '../../..');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(process.env.KON_TEST_DIR || path.join(root, 'target'), 'superopt-'));
// Functions stay apart, so that each piece is where it was written.
const z3 = { KON_Z3: path.resolve(z3Arg), KON_OPT_INLINE: '0' }, no_z3 = { ...z3, KON_Z3: path.join(work, 'no-z3-here.exe') };
fs.copyFileSync(path.join(__dirname, 'fixtures/tv/superopt.kon'), path.join(work, 'p.kon'));
const side = path.join(work, '.kon/superopt/p.txt');

function run(program, args, more = {}) {
    const r = spawnSync(program, args, { cwd: work, env: { ...process.env, KON_CC: path.resolve(clangArg), ...more }, encoding: 'utf8', windowsHide: true, timeout: 900000 });
    assert.ifError(r.error);
    return { status: r.status, out: r.stdout, err: r.stderr };
}
let serial = 0;
// An image, and what the build said.
function build(flags, more = z3, source = 'p.kon') {
    const exe = path.join(work, `b${serial++}.exe`);
    const made = run(kon, ['build', source, '-o', exe, ...flags], more);
    assert.equal(made.status, 0, `${flags.join(' ')}: ${made.out}${made.err}`);
    return { exe, said: made.out + made.err, image: fs.readFileSync(exe) };
}
function counts(said) {
    const m = /K2-SUPEROPT: (\d+) shorter forms in (\d+) places; (\d+) pieces searched, (\d+) questions to z3, (\d+) not proved/.exec(said);
    assert.ok(m, said);
    const [forms, places, searched, asked, refused] = m.slice(1).map(Number);
    return { forms, places, searched, asked, refused };
}
const out = made => {
    const r = run(made.exe, []);
    assert.equal(r.status, 0, r.err);
    return r.out;
};
let passed = 0;
function test(name, body) {
    body();
    passed++;
    console.log(`  ${name}`);
}
const superopt = ['--kon-opt', '--superopt'];
const plain = build(['--kon-opt']), expected = out(plain);
assert.equal(out(build(['--fast-dev'])), expected);
assert.equal(out(build(['--release'])), expected);

let first, good;
const sums = 'in.i64 in.i64 xor.i64(0,1) and.i64(0,1) num.i64#1 shl.i64(3,4) add.i64(2,5)';
test('pieces become shorter, and the program stays what it was', () => {
    first = build(superopt);
    const n = counts(first.said);
    assert.ok(n.forms >= 6 && n.searched > n.forms, first.said);
    assert.equal(out(first), expected);
    assert.notDeepEqual(first.image, plain.image);
    good = fs.readFileSync(side, 'utf8');
    // x + y for (x ^ y) + 2 * (x & y), x for (x & y) | (x & ~y), and the bits above the low byte.
    for (const [piece, form] of [
        [sums, /^add\.i64\((0,1|1,0)\) =7$/],
        ['in.i64 num.i64#255 and.i64(0,1) sub.i64(0,2)', /^num\.i64#18446744073709551360 and\.i64\(0,4\) =5$/],
    ]) {
        const lines = good.split('\n'), at = lines.indexOf(`piece ${piece}`);
        assert.ok(at > 0, `${piece} is not a piece any more`);
        assert.match(lines[at + 1].slice(5), form);
    }
});
test('the validator proves every changed function', () => {
    const log = path.join(work, 'v.jsonl');
    const made = build(['--kon-opt-validate', '--superopt'], { ...z3, KON_OPT_VALIDATE_LOG: log, KON_OPT_VALIDATE_PASS: 'superopt' });
    const lines = fs.readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(l => l.pass === 'superopt');
    assert.ok(lines.length >= 6, `${lines.length} results`);
    for (const l of lines) assert.equal(l.status, 'proved', JSON.stringify(l));
    assert.equal(out(made), expected);
});
test('a second build searches nothing and makes the same image', () => {
    const again = build(superopt), n = counts(again.said);
    assert.equal(n.searched, 0);
    assert.equal(n.asked, n.forms, 'each form is proved again');
    assert.deepEqual(again.image, first.image);
    assert.equal(fs.readFileSync(side, 'utf8'), good);
});
test('a form z3 has no time for is left out of this build and stays in the file', () => {
    const made = build(superopt, { ...z3, KON_SUPEROPT_FAULT: 'late' }), n = counts(made.said);
    assert.equal(n.forms, 0);
    assert.ok(n.refused >= counts(first.said).forms);
    assert.doesNotMatch(made.said, /K2-SUPEROPT-00/);
    assert.deepEqual(made.image, plain.image, 'the ordinary code');
    const forms = text => text.split('\n').filter(l => /^(piece|form) /.test(l));
    assert.deepEqual(forms(fs.readFileSync(side, 'utf8')), forms(good));
    assert.deepEqual(build(superopt).image, first.image, 'and the next build has them');
    fs.writeFileSync(side, good);
});
// A build without z3 with this sidecar: the ordinary code, whatever the file says, and the file as it was.
function unproved(text) {
    fs.writeFileSync(side, text);
    const made = build(superopt, no_z3);
    assert.match(made.said, /K2-SUPEROPT: --superopt needs z3 to prove what it uses, and there is none/);
    assert.deepEqual(made.image, plain.image, 'the ordinary code');
    assert.deepEqual(fs.readFileSync(side), Buffer.from(text), 'the file is left alone');
}
test('without z3 no form is used, not of a right sidecar either', () => {
    unproved(good);
    fs.rmSync(side);
    const made = build(superopt, no_z3);
    assert.deepEqual(made.image, plain.image);
    assert.ok(!fs.existsSync(side));
    fs.writeFileSync(side, good);
});
const sum = text => crypto.createHash('sha256').update(text).digest('hex');
// The same lines under a sum that is right again.
const signed = text => { const body = text.slice(0, text.lastIndexOf('sum ')); return `${body}sum ${sum(body)}\n`; };
const wrong = good => good.replace('form num.i64#18446744073709551360', 'form num.i64#18446744073709551361');
test('a sidecar that was changed by hand is refused', () => {
    assert.notEqual(wrong(good), good);
    for (const text of [wrong(good), good.replace(/sum .*/, `sum ${'0'.repeat(64)}`), good.replace(/none .*\n/, '')]) {
        assert.notEqual(text, good);
        fs.writeFileSync(side, text);
        const made = build(superopt);
        assert.match(made.said, /K2-SUPEROPT-001: .* is not used: it was changed by hand/);
        assert.equal(counts(made.said).searched, counts(first.said).searched, 'all is searched again');
        assert.deepEqual(made.image, first.image);
        assert.equal(fs.readFileSync(side, 'utf8'), good);
        unproved(text);
    }
});
test('one of another compiler, or that cannot be read, is refused', () => {
    const cases = [
        [signed(good.replace(/^compiler .*/m, `compiler ${'a'.repeat(64)}`)), /it was made by another compiler/],
        ['', /it is not a kon-superopt 1 file/],
        ['kon-superopt 2\n' + good.slice(good.indexOf('\n') + 1), /it is not a kon-superopt 1 file/],
        [Buffer.from([255, 254, 0, 1]), /it is not text/],
        [signed(good.replace('\nnone ', '\nnine ')), /a line of it cannot be read/],
        [signed(good.replace(/\n(piece .*\nform .*\n)/, '\n$1$1')), /a piece is in it twice/],
        [signed(good.replace(/none .*/, 'none 12')), /a line of it cannot be read/],
        ...['xyz =1', 'add.i64(0,1)', 'add.i64(0,1) =', 'add.i64(0,1) =99999999999999999999999', 'add.i65(0,1) =2', 'load.i64(0) =2', 'num.i64#0 num.i64#0 num.i64#0 num.i64#0 num.i64#0 num.i64#0 =3', 'add.i64(0,1) =7 ']
            .map(form => [signed(good.replace(/form num\.i64#18446744073709551360.*/, `form ${form}`)), /a line of it cannot be read/]),
    ];
    for (const [text, why] of cases) {
        fs.writeFileSync(side, text);
        const made = build(superopt);
        assert.match(made.said, why, String(text).slice(0, 300));
        assert.match(made.said, /K2-SUPEROPT-001: /);
        assert.equal(counts(made.said).searched, counts(first.said).searched, 'all is searched again');
        assert.deepEqual(made.image, first.image);
        unproved(text);
    }
    // A compiler that cannot read itself does not know what it is: a file of such a one is not its own.
    fs.writeFileSync(side, signed(good.replace(/^compiler .*/m, 'compiler unknown')));
    assert.match(build(superopt, { ...z3, KON_SUPEROPT_FAULT: 'unknown' }).said, /K2-SUPEROPT-001: .*it was made by another compiler/);
    fs.writeFileSync(side, good);
});
test('a wrong form under a right sum is refused, with z3 and without', () => {
    const form = text => signed(good.replace(/form num\.i64#18446744073709551360.*/, `form ${text}`));
    const cases = [signed(wrong(good)),
        // Lines that name what is not before them, of types that do not go together, a number too large, a shift too far, a result of another type.
        form('and.i64(0,9) =4'), form('and.i64(0,4) =4'), form('=77'), form('and.i32(0,1) =4'), form('num.i8#256 and.i64(0,1) =5'),
        form('num.i64#64 shl.i64(0,4) =5'), form('trunc.i32(0) =4'), form('cmp.i1(0,1)#1 =4'), form('zext.i64(0) =4'), form('pick.i64(0,1,1) =4')];
    for (const text of cases) {
        fs.writeFileSync(side, text);
        const made = build(superopt);
        assert.match(made.said, /K2-SUPEROPT-002: a form in .* is not equal to its piece and is not used/);
        assert.equal(out(made), expected);
        assert.ok(counts(made.said).forms < counts(first.said).forms);
        unproved(text);
    }
    fs.writeFileSync(side, good);
});
test('a form that is wrong for one input of all is refused, with z3 and without', () => {
    const lines = good.split('\n'), at = lines.indexOf(`piece ${sums}`);
    lines[at + 1] = 'form add.i64(0,1) num.i64#123456789 cmp.i1(0,8)#4 pick.i64(9,0,7) =10';
    const text = signed(lines.join('\n'));
    fs.writeFileSync(side, text);
    const made = build(superopt);
    assert.match(made.said, /K2-SUPEROPT-002: a form in .* is not equal to its piece and is not used/);
    assert.equal(out(made), expected);
    unproved(text);
    fs.writeFileSync(side, good);
});
test('an ordinary build does not look at a sidecar', () => {
    for (const text of [good, wrong(good)]) {
        fs.writeFileSync(side, text);
        const made = build(['--kon-opt'], { ...z3, KON_SUPEROPT: side });
        assert.deepEqual(made.image, plain.image);
        assert.doesNotMatch(made.said, /SUPEROPT/);
    }
    const alone = run(kon, ['build', 'p.kon', '-o', path.join(work, 'x.exe'), '--superopt']);
    assert.equal(alone.status, 2);
    assert.match(alone.out + alone.err, /K2-USAGE: --superopt goes with --kon-opt/);
});
test('a wrong form is refused before it is used', () => {
    fs.rmSync(side);
    const made = build(superopt, { ...z3, KON_SUPEROPT_FAULT: 'form' }), n = counts(made.said);
    assert.ok(n.refused >= 6 && n.refused >= n.asked - 2, made.said);
    assert.equal(out(made), expected);
});
test('a wrong form in the function is refused by the validator', () => {
    fs.writeFileSync(side, good);
    const log = path.join(work, 'f.jsonl');
    const more = { ...z3, KON_OPT_FAULT: '53', KON_OPT_VALIDATE_PASS: 'superopt' };
    const made = build(['--kon-opt-validate', '--superopt'], { ...more, KON_OPT_VALIDATE_LOG: log });
    const broken = fs.readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(l => l.fault);
    assert.ok(broken.length >= 6, `${broken.length} broken results`);
    for (const l of broken) assert.notEqual(l.status, 'proved', JSON.stringify(l));
    assert.ok(broken.filter(l => l.status === 'refuted').length >= 5, JSON.stringify(broken));
    assert.equal(out(made), expected);
    const kept = run(build(['--kon-opt-validate', '--superopt'], { ...more, KON_OPT_FAULT_KEEP: '1' }).exe, []);
    assert.notEqual(kept.out, expected, 'the planted forms change nothing: they test nothing');
});

// ---------- random calculations ----------

let seed = BigInt(process.env.KON_TEST_SEED ?? 10600);
const mask = (1n << 64n) - 1n;
function random(n) {
    seed = seed + 0x9E3779B97F4A7C15n & mask;
    let z = seed;
    z = (z ^ z >> 30n) * 0xBF58476D1CE4E5B9n & mask;
    z = (z ^ z >> 27n) * 0x94D049BB133111EBn & mask;
    return Number((z ^ z >> 31n) % BigInt(n));
}
const pick = list => list[random(list.length)];
const bits = { u8: 8, u16: 16, u32: 32, u64: 64, i8: 8, i32: 32, i64: 64 };
function number(ty) {
    const top = (1n << BigInt(bits[ty] - (ty[0] === 'i' ? 1 : 0))) - 1n;
    return `${pick([0n, 1n, 2n, 3n, 7n, 8n, 15n, 31n, 63n, 127n, 255n, 256n, 65535n, 4294967295n, top, top - 1n, BigInt(random(1 << 30))].filter(x => x <= top))}`;
}
function value(ty, depth) {
    if (depth === 0) return `${pick(['a', 'b', 'c'])}_${ty}`;
    const go = () => value(ty, depth - 1 - random(2) < 0 ? 0 : depth - 1);
    const how = random(12);
    if (how < 7) return `(${go()} ${pick(['+', '-', '*', '&', '|', '^'])} ${random(3) ? go() : number(ty)})`;
    if (how < 9) return `(${go()} ${pick(['<<', '>>'])} ${random(bits[ty])})`;
    if (how < 10) return `pick_${ty}(${value(ty, depth - 1)} ${pick(['<', '>=', '==', '!=', '>', '<='])} ${random(2) ? value(ty, 0) : number(ty)}, ${go()}, ${go()})`;
    const other = pick(Object.keys(bits));
    return `(${value(other, depth - 1)} as ${ty})`;
}
function program(functions) {
    const types = Object.keys(bits);
    const params = ['a', 'b', 'c'].flatMap(n => types.map(ty => `${n}_${ty}: ${ty}`)).join(', ');
    let text = types.map(ty => `@wraps\nfunc pick_${ty}(c: bool, x: ${ty}, y: ${ty}): ${ty} {\n    if c { return x }\n    return y\n}\n`).join('');
    for (let i = 0; i < functions; i++) { const ty = pick(types); text += `@wraps\nfunc f${i}(a: u64, b: u64, c: u64): u64 {\n${['a', 'b', 'c'].flatMap(n => types.map(ty => `    let ${n}_${ty} = ${n} as ${ty}\n`)).join('')}    return ${value(ty, 3 + random(2))} as u64\n}\n`; }
    text += `@wraps\nfunc main() {\n    var t: u64 = 88172645463325252\n    var sums = List<u64>.filled(${functions}, 0)\n    for i in 0..(400 as u64) {\n        t = t ^ t << 13\n        t = t ^ t >> 7\n        t = t ^ t << 17\n        var a = t\n        var b = t * 11400714819323198485\n        var c = b ^ b >> 29\n        if i & 3 == 1 { a = a & 3 }\n        if i & 3 == 2 { b = a }\n        if i & 12 == 4 { c = 0 - (c & 3) }\n        if i & 12 == 8 { b = 1 << (b & 63) }\n`;
    for (let i = 0; i < functions; i++) text += `        sums[${i}] = sums[${i}] * 31 + f${i}(a, b, c)\n`;
    return `${text}    }\n    for i in 0..sums.length { print(sums[i]) }\n}\n`;
}
test(`${programs} programs of random calculations`, () => {
    let forms = 0;
    for (let k = 0; k < Number(programs); k++) {
        fs.writeFileSync(path.join(work, `r${k}.kon`), program(16));
        const wanted = out(build(['--fast-dev'], z3, `r${k}.kon`)), made = build(superopt, z3, `r${k}.kon`);
        assert.equal(out(made), wanted, `r${k}.kon`);
        forms += counts(made.said).places;
    }
    assert.ok(forms > 0, 'nothing was found');
    console.log(`    ${forms} places`);
});
fs.rmSync(work, { recursive: true, force: true });
console.log(`superopt: ${passed} tests, PASS`);
