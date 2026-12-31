'use strict';

// node v2/compiler/tests/lint.js KON CLANG
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

assert.ok(process.argv.length === 4, 'usage: lint.js KON CLANG');
const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-lint-'));
const env = { ...process.env, KON_CC: clang };
const run = args => spawnSync(kon, args, { cwd: work, env, encoding: 'utf8', windowsHide: true });
const write = (name, text) => fs.writeFileSync(path.join(work, name), text);
const read = name => fs.readFileSync(path.join(work, name), 'utf8');
const lines = r => r.stdout.trim().split(/\r?\n/).filter(Boolean);

write('helper.kon', 'pub func twice(n: i32): i32 { return n * 2 }\n');
write('spare.kon', 'pub func nothing(): i32 { return 0 }\n');
const source = `import "helper.kon" as helper
import "spare.kon" as spare

pub func shared() {}
func forgotten() {}
func used(): i32 { return 1 }

struct S {
    n: i32
    pub func unusedMethod(view self): i32 { return self.n }
}

func main(): i32 {
    let kept = helper.twice(used())
    let idle = 3
    var _ignored = 4
    let shown = 5
    print("{shown}")
    let s = S { n: kept }
    return s.n - 2
}
`;
write('a.kon', source);
let r = run(['lint', 'a.kon']);
assert.equal(r.status, 1, r.stdout + r.stderr);
assert.deepEqual(lines(r), [
    'a.kon:2: unused-import: `spare` is imported and never used',
    'a.kon:5: unused-function: `forgotten` is private and never used',
    'a.kon:15: unused-binding: `idle` is never read',
]);
assert.equal(read('a.kon'), source, 'lint alone must not write');

r = run(['lint', '--fix', 'a.kon']);
assert.equal(r.status, 1, r.stdout + r.stderr);
assert.match(r.stdout, /a\.kon:2: removed the import `spare`/);
assert.equal(read('a.kon'), source.replace('import "spare.kon" as spare\n', ''));
assert.equal(run(['check', 'a.kon']).status, 0);

// A file that does not check is reported and left alone.
const broken = 'import "spare.kon" as spare\nfunc main(): i32 { return true }\n';
write('b.kon', broken);
r = run(['lint', '--fix', 'b.kon']);
assert.equal(r.status, 1, r.stdout + r.stderr);
assert.match(r.stdout, /does not pass kon check; not changed/);
assert.equal(read('b.kon'), broken);

// A needless `view` and `return take` (spec 2.3, 3.4). `hold(view s)` keeps its word: it decides what T is.
const marks = `import "helper.kon" as helper

struct Bag {
    items: List<i64>
    func holds(view self, other: view Bag): bool { return self.items.length == other.items.length }
}
func total(items: view List<i64>, more: view List<i64>): u64 { return items.length + more.length }
func hold<T>(value: T): i32 { return 1 }
func size<T>(items: view List<T>): u64 { return items.length }
func pass<T>(items: view List<T>): u64 { return size<T>(view items) + size(view items) }
func change(items: edit List<i64>) { items.add(1) }
func named(s: String): String { return take s }
func same<T>(value: T): T { return take value }
func part(bag: Bag): List<i64> {
    var b = take bag
    return take b.items
}

func main(): i32 {
    var a = Bag { items: list[1, 2] }
    let b = Bag { items: list[3] }
    print(total(view a.items, more: view  b.items))
    print(total(a.items, b.items))
    change(edit a.items)
    let s = named(String("view s"))
    let kept = hold(view s)
    print(same(3))
    let borrowed = view a
    print(borrowed.holds(view b))
    print(pass(view a.items))
    print(s)
    print(part(take a).length)
    let last = String("last")
    let give = capture(take last) func(): String { return take last }
    print((take give)())
    return kept - 1
}
`;
write('d.kon', marks);
r = run(['lint', 'd.kon']);
assert.equal(r.status, 1, r.stdout + r.stderr);
assert.deepEqual(lines(r).filter(l => !l.includes('unused')).sort(), [
    'd.kon:10: needless-view: write `items`; the parameter already borrows it',
    'd.kon:10: needless-view: write `items`; the parameter already borrows it',
    'd.kon:12: needless-take: write `return s`; it already moves',
    'd.kon:22: needless-view: write `a.items`; the parameter already borrows it',
    'd.kon:22: needless-view: write `b.items`; the parameter already borrows it',
    'd.kon:29: needless-view: write `b`; the parameter already borrows it',
    'd.kon:30: needless-view: write `a.items`; the parameter already borrows it',
]);
r = run(['lint', '--fix', 'd.kon']);
assert.equal(r.status, 0, r.stdout + r.stderr);
assert.match(r.stdout, /d\.kon: removed 6 needless `view`\r?\nd\.kon: removed 1 needless `take`/);
assert.equal(read('d.kon'), marks.replace('import "helper.kon" as helper\n', '').replace('(view items) + size(view items)', '(items) + size(items)')
    .replace('return take s', 'return s').replace('total(view a.items, more: view  b.items)', 'total(a.items, more: b.items)')
    .replace('holds(view b)', 'holds(b)').replace('pass(view a.items)', 'pass(a.items)'));
assert.equal(run(['check', 'd.kon']).status, 0);
assert.equal(lines(run(['lint', 'd.kon'])).length, 0);

// `isSome()` followed by `unwrap()`: written as one step when the block starts by opening it.
const openings = `struct Box2 { first: Option<i64> }
func a(name: Option<String>): String {
    if name.isSome() {
        let n = (take name).unwrap()
        return n
    }
    return String("")
}
func b(box: Box2): i64 {
    if box.first.isSome() { // kept
        let n = box.first.unwrap()
        return n
    } else {
        return 0
    }
}
func c(value: Result<i64, i32>): i64 {
    if value.isOk() { return value.unwrap() }
    return 0
}
func d(value: Option<i64>, limit: i64): i64 {
    if value.isSome() && limit > 0 { return value.unwrap() }
    if value.isSome() { return limit }
    if value.isSome() {
        let n: i64 = value.unwrap()
        return n
    }
    return 0
}
func main() {
    print(a(some(String("x"))))
    print(b(Box2 { first: some(2) }))
    print(c(ok(3)) + d(some(4), 5))
}
`;
write('e.kon', openings);
r = run(['lint', 'e.kon']);
assert.deepEqual(lines(r), [
    'e.kon:3: test-then-unwrap: `if some(value) = name` tests and opens in one step',
    'e.kon:10: test-then-unwrap: `if some(value) = box.first` tests and opens in one step',
    'e.kon:18: test-then-unwrap: `if ok(value) = value` tests and opens in one step',
    'e.kon:24: test-then-unwrap: `if some(value) = value` tests and opens in one step',
]);
const runs = name => {
    const exe = path.join(work, 'e.exe');
    const built = run(['build', name, '-o', exe]);
    assert.equal(built.status, 0, built.stdout + built.stderr);
    return spawnSync(exe, [], { encoding: 'utf8', windowsHide: true }).stdout;
};
const before = runs('e.kon');
r = run(['lint', '--fix', 'e.kon']);
assert.equal(r.status, 1, r.stdout + r.stderr);
assert.equal(read('e.kon'), openings.replace('if name.isSome() {\n        let n = (take name).unwrap()\n', 'if some(n) = take name {\n')
    .replace('if box.first.isSome() { // kept\n        let n = box.first.unwrap()\n', 'if some(n) = box.first { // kept\n'));
assert.equal(runs('e.kon'), before);

// A generic body is checked once, for a type that owns something. With a type that is copied a loop names a copy.
const lent = `pub func last<T>(all: view List<T>): view T from all {
    if all.length > 1 {
        let x = all[1]
        return view x
    }
    return view all[0]
}
pub struct Shelf<T> {
    items: List<T>
    pub func first(view self): Option<view T> from self {
        let one = self.items[0]
        return some(view one)
    }
    pub func good(view self): view T from self { return view self.items[0] }
}
pub func copied<T>(all: view List<T>): T from all where T: Copy { return all[0] }
// What the function gives is a value of its own when every type is one.
pub func mapped<T, R>(all: view List<T>, f: Func<view T, R>): List<R> from all {
    var out: List<R> = list[]
    for one in all { out.add(f(one)) }
    return out
}
`;
write('f.kon', lent);
assert.equal(run(['check', 'f.kon']).status, 0);
const copies = 'not-for-copies: with a type that is copied, such as `i64`, this generic code does not compile:';
r = run(['lint', 'f.kon']);
assert.equal(r.status, 1, r.stdout + r.stderr);
assert.deepEqual(lines(r), [4, 12].map(n => `f.kon:${n}: ${copies} the value that is lent here is a copy, and the borrow outlives it`));
write('g.kon', `${lent}func main() {\n    let items = list[1, 2]\n    print(last(items))\n}\n`);
assert.match(run(['check', 'g.kon']).stdout, /^K2-BORROW-003: the value that is lent here is a copy.* at g\.kon:4:/m);
write('f.kon', lent.replace('view x\n', 'x\n'));
assert.equal(run(['check', 'f.kon']).status, 0);
assert.deepEqual(lines(run(['lint', 'f.kon'])), [`f.kon:4: ${copies} type: expected \`view T\`, found \`T\``]);
// The loan of a copy that is kept past its round, and used.
write('k.kon', `pub func kept<T>(all: view List<T>): bool {
    var held: Option<view T> = none
    for one in all {
        held = some(view one)
    }
    return held.isSome()
}
`);
assert.equal(run(['check', 'k.kon']).status, 0);
assert.deepEqual(lines(run(['lint', 'k.kon'])), [`k.kon:4: ${copies} the value that is lent here is a copy, and the borrow outlives it`]);
// What an imported file does wrong is said of that file only, and the right way to write it is no finding.
write('h.kon', 'import "f.kon" as f\npub func one<T>(all: view List<T>): view T from all { return f.last(all) }\n');
assert.deepEqual(lines(run(['lint', 'h.kon'])), []);
write('f.kon', lent.replace('let x = all[1]\n        return view x', 'for x in all { return view x }')
    .replace('let one = self.items[0]\n        return some(view one)', 'return some(view self.items[0])'));
assert.equal(run(['check', 'f.kon']).status, 0);
assert.deepEqual(lines(run(['lint', 'f.kon'])), []);

// spec: 26.211/kon-lint-says-level-kon-3-always, 26.211/what-is-found
// What stops the program whenever it is reached, with the numbers that make it.
const stops = [
    ['let a: u8 = 200\n    print(a + 100)', 3, '`a + 100` stops the program every time: 200 + 100 here, which does not fit `u8`'],
    ['let n: u64 = 0\n    print(n - 1)', 3, '`n - 1` stops the program every time: 0 - 1 here, which does not fit `u64`'],
    ['var n: i32 = 7\n    n = 2_000_000_000\n    let m = n * 2\n    print(m)', 4, '`n * 2` stops the program every time: 2000000000 * 2 here, which does not fit `i32`'],
    ['let low: i64 = -9_223_372_036_854_775_807 - 1\n    print(low / -1)', 3, '`low / -1` stops the program every time: -9223372036854775808 / -1 here, which does not fit `i64`'],
    ['print(10 / (3 - 3))', 2, '`10 / (3 - 3)` stops the program every time: the number after `/` is 0 here'],
    ['let t = 0\n    print(10 % t)', 3, '`10 % t` stops the program every time: the number after `%` is 0 here'],
    ['let xs = [1, 2, 3]\n    let i: u64 = 3\n    print(xs[i])', 4, '`xs[i]` stops the program every time: the place is 3 here, and the array has 3, from 0 on'],
    ['let n = 5\n    if n / 0 > 1 { print(1) }', 3, '`n / 0` stops the program every time: the number after `/` is 0 here'],
];
for (const [body, line, words] of stops) {
    write('s.kon', `func main() {\n    ${body}\n}\n`);
    r = run(['lint', 's.kon']);
    assert.deepEqual(lines(r), [`s.kon:${line}: always-stops: ${words}`], body);
}
// spec: 26.211/only-what-surely-runs, 26.211/what-is-not-said
// What fits, what may not run, what is not known, and what is meant to go round.
for (const body of [
    'let a: u8 = 200\n    print(a + 55)',
    'let low: i64 = -9_223_372_036_854_775_807\n    print(low - 1)',
    'let n = 0\n    if n > 0 { print(10 / n) }',
    'let n = 0\n    if n == 0 { return }\n    print(10 / n)',
    'let n = 0\n    print(n > 0 && 10 / n > 1)',
    'var n = 0\n    grow(edit n)\n    print(10 / n)',
    'var n: u8 = 250\n    for i in 0..3 { n += 1 }\n    print(n + 2)',
    'let xs = [1, 2, 3]\n    print(xs[2])',
]) {
    write('s.kon', `func grow(n: edit i64) { n += 1 }\nfunc main() {\n    ${body.replace('let n = 0', 'let n: i64 = 0').replace('var n = 0', 'var n: i64 = 0')}\n    var used: i64 = 0\n    grow(edit used)\n}\n`);
    r = run(['lint', 's.kon']);
    assert.deepEqual(lines(r), [], body);
}
write('s.kon', '@wraps\nfunc main() {\n    let a: u8 = 200\n    print(a + 100)\n}\n');
assert.deepEqual(lines(run(['lint', 's.kon'])), []);

write('c.kon', 'func main(): i32 {\n    return 0\n}\n');
r = run(['lint', 'c.kon']);
assert.equal(r.status, 0, r.stdout);
assert.equal(r.stdout, '');
assert.equal(run(['lint', '--fixx', 'c.kon']).status, 2);
assert.equal(run(['lint']).status, 2);
assert.equal(run(['lint', 'missing.kon']).status, 2);
fs.rmSync(work, { recursive: true, force: true });
console.log('lint: 8 rules, --fix makes only changes that mean the same, a failing file is left alone');
