'use strict';

// node v2/compiler/tests/must_use.js KON CLANG
// spec: 26.48/must-use-function-extern-struct-enum-throwing
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

assert.ok(process.argv.length === 4, 'usage: must_use.js KON CLANG');
const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-must-'));
const env = { ...process.env, KON_CC: clang };
const file = path.join(work, 'a.kon');
const check = text => { fs.writeFileSync(file, text); return spawnSync(kon, ['check', file], { env, encoding: 'utf8', windowsHide: true }); };
const head = `struct S {
    n: i32
    @must_use
    pub func doubled(view self): i32 { return self.n * 2 }
}
@must_use
func number(): i32 { return 1 }
@must_use
func words(): String { return String("x") }
func plain(): i32 { return 2 }
`;
let r = check(head + `func main(): i32 {
    let a = number()
    let _ignored = words()
    plain()
    let s = S { n: a }
    if number() > 0 { print(s.doubled()) }
    return number()
}
`);
assert.equal(r.status, 0, r.stdout + r.stderr);
for (const [body, name, line] of [['number()', 'number', 12], ['words()', 'words', 12],
    ['let s = S { n: 1 }\n    s.doubled()', 'doubled', 13], ['if plain() > 0 {\n        number()\n    }', 'number', 13],
    ['for i in 0..3 {\n        number()\n    }', 'number', 13]]) {
    r = check(head + `func main(): i32 {\n    ${body}\n    return 0\n}\n`);
    assert.equal(r.status, 4, body + r.stdout + r.stderr);
    assert.match(r.stdout, new RegExp(`K2-USE-001: the result of @must_use function ${name} is not used at .*a\\.kon:${line}:`), body);
}
r = check('@must_use\nlet x: i32 = 1\nfunc main(): i32 { return 0 }\n');
assert.notEqual(r.status, 0, 'only functions, structs and enums take it');
// On a type: a call that returns it may not stand as a statement, whichever function it is.
const typed = `@must_use
struct Token { id: i32 }
@must_use
enum Outcome {\n    Done\n    Failed\n}
struct Plain { id: i32 }
func make(): Token { return Token { id: 1 } }
func finish(): Outcome { return Outcome.Done }
func plain(): Plain { return Plain { id: 2 } }
impl_marker
`.replace('impl_marker\n', '');
r = check(typed + `func main(): i32 {
    let t = make()
    let _o = finish()
    plain()
    print(t.id)
    return 0
}
`);
assert.equal(r.status, 0, r.stdout + r.stderr);
for (const [body, name] of [['make()', 'Token'], ['finish()', 'Outcome']]) {
    r = check(typed + `func main(): i32 {\n    ${body}\n    return 0\n}\n`);
    assert.equal(r.status, 4, body + r.stdout + r.stderr);
    assert.match(r.stdout, new RegExp(`K2-USE-001: the value of @must_use type ${name} is not used at .*a\\.kon:13:`), body);
}
fs.rmSync(work, { recursive: true, force: true });
console.log('must_use: used results pass, 5 discarded ones are named with their line, and a call that returns a marked struct or enum is refused');
