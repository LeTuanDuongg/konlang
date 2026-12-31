'use strict';
// Spec 26.33: array constants from literals and from `const func` calls, stored as read-only data; wrong ones refused.
// usage: node v2/compiler/tests/array_constants.js KON CLANG
// spec: 26.33/const-name-t-n-expression-with-t, 26.33/table-i-reads-one-element-with-the
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: array_constants.js KON CLANG');
const env = { ...process.env, KON_CC: clang };
const work = fs.mkdtempSync(path.join(root, 'target/array-constants-'));
const run = (bin, args) => {
    const r = spawnSync(bin, args, { cwd: work, env, encoding: 'utf8', timeout: 300000, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, text: (r.stdout + r.stderr).replace(/\r\n/g, '\n') };
};
fs.mkdirSync(path.join(work, 'mods'));
fs.writeFileSync(path.join(work, 'mods/tables.kon'), 'pub const SQUARES: [u16; 5] = [0, 1, 4, 9, 16]\n');
fs.writeFileSync(path.join(work, 'main.kon'), `import "mods/tables.kon" as tables
const SMALL: [u32; 4] = [1, 2, 3, 4]
const FLAGS: [bool; 2] = [true, false]
const NEG: [i16; 3] = [-5, 7, -300]
const PRIMES: [u8; 5] = [2, 3, 5, 7, 11]
const func crcOf(n: u32): u32 {
    var c = n
    var k: u32 = 0
    while k < 8 {
        if (c & 1) != 0 { c = 3988292384 ^ (c >> 1) } else { c = c >> 1 }
        k += 1
    }
    return c
}
const func table(): [u32; 256] {
    var t: [u32; 256] = [0; 256]
    var i: u32 = 0
    while i < 256 {
        t[i as u64] = crcOf(i)
        i += 1
    }
    return t
}
const func third(): u8 { return PRIMES[2] }
const THIRD: u8 = third()
const func sum(): u32 {
    let p = PRIMES
    var total: u32 = 0
    var i: u64 = 0
    while i < 5 {
        total += p[i] as u32
        i += 1
    }
    return total
}
const TABLE: [u32; 256] = table()
const TOTAL: u32 = sum()
func main(): i32 {
    let t = TABLE
    var all: u64 = 0
    var i: u64 = 0
    while i < 256 {
        all += t[i] as u64
        i += 1
    }
    let s = SMALL
    let f = FLAGS
    let n = NEG
    let q = tables.SQUARES
    print(t[1])
    print(t[255])
    print(all)
    print(s[2])
    print(f[0])
    print(n[2])
    print(TOTAL)
    print(q[4])
    let k: u8 = 3
    print(SMALL[k] + TABLE[0])
    print(THIRD)
    return 0
}
`);
// The CRC32 table, computed here as a reference.
const crc = [];
for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? (0xEDB88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
    crc.push(c);
}
const expected = [crc[1], crc[255], crc.reduce((a, b) => a + b, 0), 3, 'true', -300, 28, 16, 4, 5].join('\n') + '\n';
let checks = 0;
for (const mode of [[], ['--release']]) {
    const exe = path.join(work, 'main' + mode.length + '.exe');
    let r = run(kon, ['build', 'main.kon', '-o', exe, ...mode]);
    assert.equal(r.status, 0, r.text);
    r = run(exe, []);
    assert.equal(r.status, 0, r.text);
    assert.equal(r.text, expected, mode.join(' '));
    checks++;
}
// Zero cost at run time: the release program holds the finished table as data (the CRC of 0..255 in little-endian
// order appears in the file), so nothing computes it when the program starts.
{
    const exe = path.join(work, 'main1.exe');
    const image = fs.readFileSync(exe);
    const bytes = Buffer.alloc(1024);
    crc.forEach((v, i) => bytes.writeUInt32LE(v, i * 4));
    assert.ok(image.indexOf(bytes) >= 0, 'the 256-entry table is stored whole in the release program');
    checks++;
}
// An index past the end traps where it is written.
fs.writeFileSync(path.join(work, 'past.kon'), 'const T: [u8; 3] = [1, 2, 3]\nfunc main(): i32 {\n    var i: u64 = 0\n    while i < 4 {\n        print(T[i])\n        i += 1\n    }\n    return 0\n}\n');
let r = run(kon, ['build', 'past.kon', '-o', path.join(work, 'past.exe')]);
assert.equal(r.status, 0, r.text);
r = run(path.join(work, 'past.exe'), []);
assert.notEqual(r.status, 0, r.text);
assert.match(r.text, /index out of bounds at .*past\.kon:5/, r.text);
checks++;
for (const bad of [
    'const A: [u8; 2] = [1, 2]\nfunc f() { A[0] = 3 }',
    'const A: [u32; 4] = [1, 2, 3]',
    'const A: [u8; 2] = [1, 300]',
    'const A: [str; 2] = ["a", "b"]',
    'const func f(): [u32; 2] {\n    var t: [u32; 2] = [0; 2]\n    t[5] = 1\n    return t\n}\nconst A: [u32; 2] = f()',
    'const A: [u8; 70000] = [0; 70000]',
]) {
    fs.writeFileSync(path.join(work, 'bad.kon'), bad + '\nfunc main(): i32 { return 0 }\n');
    const r = run(kon, ['check', 'bad.kon']);
    assert.notEqual(r.status, 0, bad + '\n' + r.text);
    assert.match(r.text, /K2-(CONST|TYPE)-00\d/, r.text);
    checks++;
}
// Written-out numbers are evaluated without the program's constants, the elements beside them with them.
fs.writeFileSync(path.join(work, 'mixed.kon'), `const LIMIT: i32 = 7
const T: [i32; 6] = [LIMIT, (3), -(4), -5, LIMIT * 2, ((-(-6)))]
const F: [bool; 3] = [!true, (false), !(!true)]
func main(): i32 {
    for i in 0..6 { print(T[i]) }
    for i in 0..3 { print(F[i]) }
    return 0
}
`);
const mixed = run(kon, ['build', 'mixed.kon', '--fast-dev', '-o', 'mixed.exe']);
assert.equal(mixed.status, 0, mixed.text);
assert.equal(run(path.join(work, 'mixed.exe'), []).text, '7\n3\n-4\n-5\n14\n6\nfalse\nfalse\ntrue\n');
checks++;
fs.rmSync(work, { recursive: true, force: true });
console.log(`array constants: ${checks} checks passed`);
