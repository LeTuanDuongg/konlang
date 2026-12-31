'use strict';

// node v2/compiler/tests/distinct.js KON CLANG
// spec: 26.37/distinct-type-worldmeters-f32-makes-a-type, 26.37/the-named-type-must-be-an-integer
// spec: 26.37/a-literal-takes-the-distinct-type-where, 26.37/as-converts-in-both-directions-raw-as
// `distinct type Name = f32` (spec 26.37): a scalar type of its own. It runs like the type it names at O0 and --release,
// literals and arithmetic work inside it, `as` converts in both directions, and nothing else mixes with it.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

assert.ok(process.argv.length === 4, 'usage: distinct.js KON CLANG');
const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-distinct-'));
const env = { ...process.env, KON_CC: clang };
const file = path.join(work, 'a.kon');
const exe = path.join(work, 'a.exe');
const run = (program, args) => spawnSync(program, args, { env, encoding: 'utf8', windowsHide: true });

const head = `distinct type WorldMeters = f32
distinct type ScreenPixels = f32
distinct type Id = u32
func scale(m: WorldMeters, k: f32): WorldMeters { return m * (k as WorldMeters) }
`;
fs.writeFileSync(file, head + `func main(): i32 {
    let a: WorldMeters = 2.5
    let b = a + 1.5
    let c = scale(b, 2.0)
    let raw = c as f32
    let p = raw as ScreenPixels
    let id: Id = 7
    print(raw)
    print(p as f32)
    print(id as u32 + 1)
    if raw == 8.0 && b > a && c >= b { return 0 }
    return 1
}
`);
for (const flags of [[], ['--release']]) {
    let r = run(kon, ['build', file, '-o', exe, ...flags]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    r = run(exe, []);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.split(/\r?\n/).filter(Boolean).join(','), '8,8,8', flags.join(' '));
}
for (const [body, why] of [
    ['let a: WorldMeters = 1.0\n    let b: f32 = a', 'a distinct type is not the type it names'],
    ['let a: f32 = 1.0\n    let b: WorldMeters = a', 'the type it names is not the distinct type'],
    ['let a: WorldMeters = 1.0\n    let p: ScreenPixels = 2.0\n    let c = a + p', 'two distinct types of one shape do not mix'],
    ['let a: WorldMeters = 1.0\n    let k: f32 = 1.0\n    let c = a + k', 'arithmetic with the plain type'],
    ['let a: f32 = 1.0\n    let c = scale(a, 1.0)', 'an argument of the plain type'],
    ['let id: Id = 1\n    let n: u32 = 2\n    let c = id + n', 'integers too'],
]) {
    fs.writeFileSync(file, head + `func main(): i32 {\n    ${body}\n    return 0\n}\n`);
    const r = run(kon, ['check', file]);
    assert.equal(r.status, 3, why + r.stdout + r.stderr);
    assert.match(r.stdout, /K2-TYPE-002: type: .*a\.kon:\d+:\d+/, why);
}
fs.writeFileSync(file, 'distinct type Name = String\nfunc main(): i32 {\n    let n: Name = String("x")\n    return 0\n}\n');
const refused = run(kon, ['check', file]);
assert.notEqual(refused.status, 0, 'only integers and floats');
fs.rmSync(work, { recursive: true, force: true });
console.log('distinct: runs at O0 and --release, converts with `as`, and 6 mixings plus a non-scalar are refused');
