'use strict';
// Spec 26.34: `str` in `const func`, and `@check("message")` on bool constants (K2-COMPTIME-001).
// usage: node v2/compiler/tests/comptime_checks.js KON CLANG
// spec: 26.34/a-const-func-may-take-and-use, 26.34/check-message-before-const-name-bool-expression
// spec: 26.48/check-message-const-of-type-bool-the
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: comptime_checks.js KON CLANG');
const env = { ...process.env, KON_CC: clang };
const work = fs.mkdtempSync(path.join(root, 'target/comptime-checks-'));
const run = (bin, args) => {
    const r = spawnSync(bin, args, { cwd: work, env, encoding: 'utf8', timeout: 300000, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, text: (r.stdout + r.stderr).replace(/\r\n/g, '\n') };
};
const query = (want) => `const func params(q: str): u64 {
    var n: u64 = 0
    var i: u64 = 0
    while i < q.byteLength {
        if q.byte(i) == 63 { n += 1 }
        i += 1
    }
    return n
}
const QUERY_PARAMS: u64 = params("SELECT name FROM users WHERE id = ? AND age > ?")
@check("the user query takes exactly two parameters")
const QUERY_OK: bool = QUERY_PARAMS == ${want}
func main(): i32 {
    print(QUERY_PARAMS)
    print(params("? ? ?"))
    return 0
}
`;
let checks = 0;
fs.writeFileSync(path.join(work, 'good.kon'), query(2));
let r = run(kon, ['build', 'good.kon', '-o', path.join(work, 'good.exe')]);
assert.equal(r.status, 0, r.text);
r = run(path.join(work, 'good.exe'), []);
assert.equal(r.text, '2\n3\n', 'counted while compiling, and the same function at run time');
checks++;
fs.writeFileSync(path.join(work, 'bad.kon'), query(3));
r = run(kon, ['check', 'bad.kon']);
assert.notEqual(r.status, 0, r.text);
assert.match(r.text, /K2-COMPTIME-001: the user query takes exactly two parameters at .*bad\.kon:12:1/, r.text);
checks++;
for (const [source, pattern] of [
    ['@check("x")\nconst N: u64 = 3\n', /K2-COMPTIME-001: @check needs a constant of type bool/],
    ['const func at(s: str): u8 { return s.byte(9) }\nconst B: u8 = at("abc")\n', /K2-CONST-001/],
    ['@check("bad")\nconst F: bool = 1 > 2\n', /K2-COMPTIME-001: bad/],
]) {
    fs.writeFileSync(path.join(work, 'case.kon'), source + 'func main(): i32 { return 0 }\n');
    r = run(kon, ['check', 'case.kon']);
    assert.notEqual(r.status, 0, source + r.text);
    assert.match(r.text, pattern, r.text);
    checks++;
}
fs.rmSync(work, { recursive: true, force: true });
console.log(`comptime checks: ${checks} checks passed`);
