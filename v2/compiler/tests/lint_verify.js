'use strict';
// `kon lint --profile verify` (spec 26.55), on fixtures/lint-verify/:
//   open.kon    each shape is reported at its line, and it is what stands in the way: `@terminates` on a function with an
//               open loop or recursion is refused, and a promise that leans on an unread call is not proved
//   closed.kon  nothing is reported; `--prove` proves every promise, every function takes `@terminates`, and the program
//               does the same in the four kinds of build
// usage: node v2/compiler/tests/lint_verify.js KON CLANG Z3
// spec: 26.55/a-proof-26-49-and-terminates-26, 26.55/open-loop-a-while-without-decreases-a
// spec: 26.55/open-recursion-a-function-that-comes-back, 26.55/no-promise-a-function-that-loops-or
// spec: 26.55/unread-call-a-function-with-an-ensures, 26.55/unseen-code-a-function-with-an-ensures
// spec: 26.55/it-adds-no-rule-to-the-language
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

const [kon, clang, z3] = process.argv.slice(2).map(p => path.resolve(p));
assert.ok(kon && clang && z3, 'usage: node v2/compiler/tests/lint_verify.js KON CLANG Z3');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-lint-verify-'));
const fixture = name => fs.readFileSync(path.join(__dirname, 'fixtures/lint-verify', name), 'utf8').replace(/\r\n/g, '\n');
function run(program, args) {
    const result = spawnSync(program, args, { cwd: work, env: { ...process.env, KON_CC: clang, KON_Z3: z3 }, encoding: 'utf8', windowsHide: true, timeout: 120000 });
    assert.ifError(result.error);
    return { status: result.status, text: (result.stdout + result.stderr).replace(/\r\n/g, '\n') };
}
const write = (name, text) => fs.writeFileSync(path.join(work, name), text);
const lint = (name, ...flags) => run(kon, ['lint', ...flags, name]);

const open = fixture('open.kon'), closed = fixture('closed.kon');
write('open.kon', open);
write('closed.kon', closed);
let r = lint('open.kon', '--profile', 'verify');
assert.equal(r.status, 1, r.text);
const said = r.text.trim().split('\n').map(l => /^open\.kon:(\d+): ([\w-]+): (.*)$/.exec(l) || assert.fail(l));
assert.deepEqual(said.map(m => `${m[1]} ${m[2]} ${/`(\w+)`/.exec(m[3].replace('`while`', '').replace('`for`', ''))[1]}`), [
    '4 no-promise drain', '6 open-loop drain', '11 unseen-code top', '15 no-promise up', '17 open-recursion up',
    '26 no-promise even', '28 open-recursion even', '30 no-promise odd', '32 open-recursion odd', '36 unread-call sum',
    '45 unseen-code count', '54 open-loop main'], r.text);
// Without the profile, and in what --fix does, nothing of this shows.
r = lint('open.kon');
assert.equal(r.status, 0, r.text);
r = lint('open.kon', '--fix', '--profile', 'verify');
assert.equal(r.status, 1, r.text);
assert.equal(fs.readFileSync(path.join(work, 'open.kon'), 'utf8'), open);
r = lint('open.kon', '--profile', 'speed');
assert.equal(r.status, 2, r.text);
assert.equal(lint('open.kon', '--profile').status, 2);

const marked = (text, name) => text.replace(new RegExp(`^( *)((?:@.*\\n *)*)func ${name}\\(`, 'm'), (_, space, before) => `${space}@terminates\n${space}${before}func ${name}(`);
for (const m of said.filter(m => m[2].startsWith('open-'))) {
    const name = /`(\w+)`/.exec(m[3].replace('`while`', '').replace('`for`', ''))[1];
    write('marked.kon', marked(open, name));
    r = run(kon, ['check', 'marked.kon']);
    assert.ok(r.status !== 0 && r.text.includes('@terminates'), `${name} was reported, and @terminates takes it: ${r.text}`);
}
// A promise that leans on a call: of a loop, or of a recursion that promises nothing, a proof knows nothing; a recursion
// with an `@ensures` is known by it.
const loop = '@ensures(r => r <= 9)\nfunc good(n: u8): u8 {\n    var i: u8 = 0\n    @decreases(9 - i)\n    while i < 9 { i += 1 }\n    return i\n}\n';
const deep = '@decreases(n)\n@ensures(r => r <= 9)\nfunc good(n: u8): u8 {\n    if n == 0 { return 0 }\n    return good(n - 1)\n}\n';
for (const [good, reported] of [[loop, true], [deep.replace('@ensures(r => r <= 9)\n', ''), true], [deep, false]]) {
    write('lean.kon', `${good}@ensures(r => r <= 9)\nfunc sum(m: u8): u8 { return good(m) }\nfunc main() { let x = sum(3) }\n`);
    r = lint('lean.kon', '--profile', 'verify');
    assert.equal(/unread-call: `sum`/.test(r.text), reported, r.text);
    r = run(kon, ['check', 'lean.kon', '--prove']);
    assert.equal(/K2-PROVE-001: what sum promises/.test(r.text), reported, r.text);
}

// Two that call each other and lean on each other's promise; one that calls the pair knows it.
write('pair.kon', `@decreases(n)
@ensures(r => r <= 9)
func even(n: u8): u8 {
    if n == 0 { return 0 }
    return odd(n - 1)
}
@decreases(n)
@ensures(r => r <= 9)
func odd(n: u8): u8 {
    if n == 0 { return 0 }
    return even(n - 1)
}
@ensures(r => r <= 9)
func use(n: u8): u8 { return even(n) }
func main() { let x = use(3) }
`);
r = lint('pair.kon', '--profile', 'verify');
assert.deepEqual(r.text.trim().split('\n').map(l => l.split(': ').slice(0, 2).join(' ')), ['pair.kon:5 unread-call', 'pair.kon:11 unread-call'], r.text);
r = run(kon, ['check', 'pair.kon', '--prove']);
assert.ok(r.status !== 0 && !/what use promises/.test(r.text), r.text);

r = lint('closed.kon', '--profile', 'verify');
assert.equal(r.status, 0, r.text);
assert.equal(r.text, '');
r = run(kon, ['check', 'closed.kon', '--prove']);
assert.equal(r.status, 0, r.text);
let all = closed;
for (const name of ['drain', 'top', 'down', 'count', 'total']) all = marked(all, name);
assert.equal(all.match(/@terminates\n/g).length, 5);
write('all.kon', all);
r = run(kon, ['check', 'all.kon']);
assert.equal(r.status, 0, r.text);
for (const mode of [[], ['--fast-dev'], ['--kon-opt'], ['--release']]) {
    r = run(kon, ['build', 'closed.kon', '-o', 'closed.exe', ...mode]);
    assert.equal(r.status, 0, r.text);
    r = run(path.join(work, 'closed.exe'), []);
    assert.deepEqual(r, { status: 0, text: '3\n3\n3\n60\n' });
}
// A name that is a parameter is that parameter, not the function of the file; a struct's method is its own.
write('names.kon', `func walk(n: u64): u64 {
    if n == 0 { return 0 }
    return n - 1
}
@ensures(r => r < 9)
func use(walk: Func<u64, u64>): u64 {
    let v = walk(1)
    if v < 9 { return v }
    return 0
}
struct A {
    n: u64
    func step(view self): u64 { return A.make(self.n) }
    func make(n: u64): u64 { return n }
}
struct B {
    n: u64
    func make(n: u64): u64 { return n }
    func step(view self): u64 { return B.make(self.n) }
}
func main() { let x = use(walk) }
`);
r = lint('names.kon', '--profile', 'verify');
assert.deepEqual(r.text.trim().split('\n').filter(l => !/unused/.test(l)).map(l => l.split(': ').slice(0, 2).join(' ')), ['names.kon:7 unseen-code'], r.text);
fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
console.log('lint verify: 12 shapes reported at their lines, each one that a proof or @terminates trips over; the closed program is proved whole: PASS');
