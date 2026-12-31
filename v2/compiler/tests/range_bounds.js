'use strict';

// node v2/compiler/tests/range_bounds.js KON CLANG
// `for i in 0..bound`: the number takes the bound's type when the bound is a call, at O0 and --release.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

assert.ok(process.argv.length === 4, 'usage: range_bounds.js KON CLANG');
const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-range-'));
const env = { ...process.env, KON_CC: clang };
const run = (program, args) => spawnSync(program, args, { cwd: root, env, encoding: 'utf8', windowsHide: true });
const file = path.join(work, 'range.kon');
const binary = path.join(work, 'range' + (process.platform === 'win32' ? '.exe' : ''));

fs.writeFileSync(file, `struct S {
    n: u64
    pub func count(view self): u64 { return self.n }
}

func wide(): u64 { return 4294967299 }
func three(): u64 { return 3 }
func small(): u8 { return 4 }
func signed(): i64 { return 2 }
func plain(): i32 { return 5 }

func main(): i32 {
    let s = S { n: 3 }
    var total: u64 = 0
    for i in 0..s.count() { total += i }
    for i in 1..three() { total += i }
    for i in 0..s.count() + 1 { total += i }
    for i in three()..5 { total += i }
    // A bound past 32 bits must not be cut.
    for i in 4294967296..wide() { total += i - 4294967296 }
    print(total)
    var bytes: u8 = 0
    for i in 0..small() { bytes += i }
    print(bytes)
    var negative: i64 = 0
    for i in -2..signed() { negative += i }
    print(negative)
    var ints: i32 = 0
    for i in 0..plain() { ints += i }
    print(ints)
    return 0
}
`);
for (const mode of [[], ['--release']]) {
    const built = run(kon, ['build', file, '-o', binary, ...mode]);
    assert.equal(built.status, 0, built.stdout + built.stderr);
    const ran = run(binary, []);
    assert.equal(ran.status, 0, ran.stdout + ran.stderr);
    assert.deepEqual(ran.stdout.trim().split(/\r?\n/), ['22', '6', '-2', '10'], mode[0] || 'O0');
}

// A number that does not fit the bound's type, and bounds of two different types, are still rejected.
for (const body of ['for i in 300..small() { print(i) }', 'for i in -1..three() { print(i) }',
    'let a: i32 = 0\n    for i in a..three() { print(i) }']) {
    fs.writeFileSync(file, `func three(): u64 { return 3 }\nfunc small(): u8 { return 4 }\nfunc main(): i32 {\n    ${body}\n    return 0\n}\n`);
    const checked = run(kon, ['check', file]);
    assert.notEqual(checked.status, 0, `accepted: ${body}`);
    assert.match(checked.stdout + checked.stderr, /K2-/, body);
}
fs.rmSync(work, { recursive: true, force: true });
console.log('range bounds: a number takes the call\'s type (u64, u8, i64, i32); 3 rejections');
