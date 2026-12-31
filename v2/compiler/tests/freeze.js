'use strict';
// `kon freeze` and the calls `kon test` makes again (X6.18, docs/v3/language/FREEZE.md; freeze_v2.kon, std/freeze.kon).
//  1. Every kind of value goes to the file and back without losing a bit: a call that does would differ at once.
//  2. A change is shown by its place, `--accept` takes it, and the next run is clean.
//  3. A renamed field, a call that traps and a damaged file are failures that say what they are, and `--accept` does not
//     take them.
//  4. What cannot or must not be kept is refused: secrets, outside data, functions and types that are no plain values, a
//     program that failed, a call that does not repeat.
//  5. No file of the project changes but the kept one, nothing is left in the temporary folder.
// spec: 26.111/kon-freeze-file-function, 26.111/what-is-kept, 26.111/kon-test-file, 26.111/secrets-and-outside-data, 26.111/what-cannot-be-kept
// usage: node v2/compiler/tests/freeze.js KON CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/freeze.js KON CLANG');
const kon = path.resolve(konArg);
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/freeze-'));
const temp = path.join(work, 'temp');
fs.mkdirSync(temp);
const env = { ...process.env, KON_CC: path.resolve(clangArg), TEMP: temp, TMP: temp, TMPDIR: temp };
delete env.KON_SOURCE_OVERLAY;
const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true });
    fs.writeFileSync(path.join(work, name), text);
};
const read = name => fs.readFileSync(path.join(work, name), 'utf8');
function run(...args) {
    const r = spawnSync(kon, args, { cwd: work, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, text: (r.stdout + r.stderr).replace(/\r\n/g, '\n') };
}
const says = (r, status, ...words) => {
    assert.equal(r.status, status, r.text);
    for (const w of words) assert.ok(r.text.includes(w), `expected "${w}": ${r.text}`);
    return r;
};
let checks = 0;
const one = (name, text) => { write(`${name}/a.kon`, text); return `${name}/a.kon`; };
const step = (name, body) => { body(); checks++; console.log(`  ${name}`); };

// ---- 1. every kind of value ----
write('app/money.kon', `pub distinct type Cents = i64
pub func cents(value: i64): Cents { return value as Cents }
pub func value(of_: Cents): i64 { return of_ as i64 }
`);
const shop = `import "money.kon" as money
type Name = String
pub enum Kind implements Copy {
    Plain
    Weighed(f64, u32)
}
pub struct Item {
    pub name: Name
    pub price: money.Cents
    pub kind: Kind
    tags: List<String>
    note: Option<String>
    odd: [u8; 3]
}
pub struct Bill {
    pub total: i64
    pub lines: List<Item>
    pub raw: List<u8>
}
pub struct Edge implements Copy {
    big: u64
    low: i64
    small: i8
    third: f32
    tenth: f64
    zero: f64
    nan: f64
    far: f32
    yes: bool
}
func item(name: view str, price: i64, kind: Kind): Item {
    var out = Item { name: String(name), price: money.cents(price), kind: kind, tags: list[], note: none, odd: [1, 2, 255] }
    if price > 200 { out.tags.add(String("dear \\"one\\" {{x}} \\\\ \\n"))
        out.note = some(String("Kế toán\\t✓")) }
    return take out
}
@noalloc
func rebate(total: i64, percent: i32): i64 { return total - total * (percent as i64) / 100 }
@noalloc
func half_off(total: i64): i64 { return rebate(total, 50) }
pub func bill(items: List<Item>, percent: i32, label: view str, seen: edit u64): Bill {
    var total: i64 = 0
    for i in 0..items.length { total += money.value(items[i].price) }
    seen += items.length
    return Bill { total: rebate(total, percent) + (label.byteLength as i64), lines: take items, raw: list[0, 1, 255, 16] }
}
func biggest(values: ViewSlice<i64>): Option<i64> {
    if values.length == 0 { return none }
    var best = values[0]
    for i in 0..values.length { if values[i] > best { best = values[i] } }
    return some(best)
}
struct Counter {
    at: i32
    func next(edit self, by: i32): i32 {
        self.at += by
        return self.at
    }
    func shown(view self): i32 { return self.at }
}
func half(n: i32): Result<i32, String> {
    if n % 2 != 0 { return err(String("odd")) }
    return ok(n / 2)
}
func edges(e: Edge, more: List<Option<u64>>): Edge { return e }
func depth(n: u64): u64 {
    if n == 0 { return 0 }
    return depth(n - 1) + 1
}
@tailcall
func steps(n: u64, sum: u64): u64 {
    if n == 0 { return sum }
    return steps(n - 1, sum + 1)
}
func quiet(n: edit i32) { n += 1 }
func first(names: view List<String>): view String from names { return view names[0] }
func main(): i32 {
    var seen: u64 = 0
    for i in 0..(5 as i64) {
        var items: List<Item> = list[]
        items.add(item("tea", 100 * i, Kind.Plain))
        items.add(item("rice", 90, Kind.Weighed(0.25, 7)))
        let b = bill(take items, 10, "shop", edit seen)
        if b.total < 0 { return 1 }
    }
    let some_ = list[3, 9, -4]
    let top = biggest(some_.slice(0, some_.length))
    let nothing = biggest(some_.slice(0, 0))
    var c = Counter { at: 0 }
    for i in 0..(4 as i32) { let n = c.next(i) }
    let shown = c.shown()
    for i in 0..(3 as i32) { let _ = half(i) }
    let nought = 0.0
    let e = Edge { big: 18446744073709551615, low: -9223372036854775807 - 1, small: -128, third: 0.1, tenth: 0.1, zero: -nought, nan: nought / nought, far: (1.0 / nought) as f32, yes: true }
    let same = edges(e, list[none, some(18446744073709551615), some(0)])
    let d = depth(30)
    let many = steps(3000000, 0)
    let off = half_off(100)
    var q: i32 = 4
    quiet(edit q)
    let names: List<String> = list[String("a"), String("b")]
    let f = first(view names).byteLength
    return 0
}
`;
write('app/shop.kon', shop);
const kept = { bill: 5, item: 6, rebate: 6, 'Counter.next': 4, 'Counter.shown': 1, biggest: 2, half: 3, edges: 1, depth: 1, steps: 1, quiet: 1, first: 1 };
step('values: every kind is written, read back and gives the same', () => {
    for (const [name, count] of Object.entries(kept)) {
        says(run('freeze', 'app/shop.kon', name), 0, `${count} call${count === 1 ? '' : 's'} of ${name} kept`);
    }
    const bill = JSON.parse(read('app/frozen/shop.bill.json'));
    assert.equal(bill.function, 'bill');
    assert.deepEqual(bill.cases[3].given.items[0], { name: 'tea', price: 300, kind: ['Plain'], tags: ['dear "one" {x} \\ \n'], note: ['Kế toán\t✓'], odd: [1, 2, 255] });
    assert.deepEqual(bill.cases[0].given.items[1].kind, ['Weighed', 0.25, 7]);
    assert.equal(bill.cases[0].gives.raw, 'x:0001ff10');
    assert.deepEqual(bill.cases[0].leaves, { seen: 2 });
    const edges = read('app/frozen/shop.edges.json');
    for (const w of ['"big":18446744073709551615', '"low":-9223372036854775808', '"small":-128', '"tenth":0.1', '"zero":-0', '"nan":"0x', '"far":"0x7f800000"', '[null,[18446744073709551615],[0]]'])
        assert.ok(edges.includes(w), `${w} in ${edges}`);
    assert.deepEqual(JSON.parse(read('app/frozen/shop.quiet.json')).cases, [{ given: { n: 4 }, gives: null, leaves: { n: 5 } }]);
    assert.equal(JSON.parse(read('app/frozen/shop.first.json')).cases[0].gives, 'a');
});
step('a float kept as it was written before is no difference, and another one is', () => {
    const f = one('old', 'func give(n: i32): List<f64> {\n    if n == 0 { return list[100.0, 1e22, f64.fromBits(0x4790000000000000), 5e-324, 0.25, -3e6] }\n    return list[9007199254740992.0]\n}\nfunc main(): i32 {\n    for i in 0..(2 as i32) { let l = give(i) }\n    return 0\n}\n');
    says(run('freeze', f, 'give'), 0, '2 calls');
    const now = '[100,1e+22,5.316911983139664e+36,5e-324,0.25,-3000000]', file = read('old/frozen/a.give.json');
    assert.ok(file.includes(now), file);
    write('old/frozen/a.give.json', file.replace(now, '[1e+02,1e+22,5.3169119831396635e+36,5e-324,0.25,-3e+06]'));
    says(run('test', f), 0, 'frozen: give: 2 calls');
    write('old/frozen/a.give.json', file.replace(now, '[1e+03,1e+22,5.316911983139663e+36,5e-324,0.25,3e+06]').replace('[9007199254740992]', '[9007199254740993]'));
    const r = says(run('test', f), 1, 'gives[0]: was 1e+03, is 100', 'gives[2]: was 5.316911983139663e+36, is', 'gives[5]: was 3e+06, is -3000000', 'gives[0]: was 9007199254740993, is 9007199254740992');
    assert.equal(r.text.split(': was ').length, 5, r.text);
});
step('kon test: unchanged code passes, all functions in one build', () => {
    const r = says(run('test', 'app/shop.kon'), 0);
    for (const [name, count] of Object.entries(kept)) assert.ok(r.text.includes(`frozen: ${name}: ${count} call`), r.text);
});
step('nothing else is changed, nothing is left behind', () => {
    assert.equal(read('app/shop.kon'), shop);
    assert.deepEqual(fs.readdirSync(path.join(work, 'app')).filter(n => n !== 'target').sort(), ['frozen', 'money.kon', 'shop.kon']);
    assert.deepEqual(fs.readdirSync(temp).filter(n => n.startsWith('kon-freeze')), []);
});

// ---- 2. a change ----
const before = read('app/frozen/shop.half.json');
step('a change is shown by its place, and is a failure', () => {
    write('app/shop.kon', shop.replace('/ 100 }', '/ 90 }').replace('String("odd")', 'String("not even")'));
    says(run('test', 'app/shop.kon'), 1, 'frozen: bill, call 2: differs\n  gives.total: was 175, is ', 'gives.err: was "odd", is "not even"',
        '1 of 3 calls differ; if that is right, kon test app/shop.kon --accept', 'frozen: depth: 1 call');
    assert.equal(read('app/frozen/shop.half.json'), before, 'a plain test changes no kept file');
});
step('--accept takes the new result and keeps what was given', () => {
    says(run('test', 'app/shop.kon', '--accept'), 0, '1 of 3 calls taken as they are now');
    assert.equal(read('app/frozen/shop.half.json'), before.replace('"odd"', '"not even"'));
    says(run('test', 'app/shop.kon'), 0);
});
step('a field that is gone and a new one are said by name', () => {
    write('app/shop.kon', shop.replace(/\btotal: i64\n/, 'sum: i64\n').replace('Bill { total:', 'Bill { sum:').replace('b.total', 'b.sum'));
    says(run('test', 'app/shop.kon'), 1, 'gives.total: was ', ', is gone', 'gives.sum: was not there, is ');
});

// ---- 3. what is no answer ----
step('arguments that fit no more are said, and --accept leaves them', () => {
    const f = one('fit', 'struct P {\n    x: i32\n    y: i32\n}\nfunc sum(p: P): i32 { return p.x + p.y }\nfunc main(): i32 { return sum(P { x: 1, y: -1 }) }\n');
    says(run('freeze', f, 'sum'), 0);
    const file = read('fit/frozen/a.sum.json');
    write(f, read(f).replaceAll('y', 'z'));
    says(run('test', f), 1, 'fits its arguments no more, at `z`');
    says(run('test', f, '--accept'), 1, 'fits its arguments no more');
    assert.equal(read('fit/frozen/a.sum.json'), file);
    write(f, read(f).replaceAll('z', 'y'));
    write('fit/frozen/a.sum.json', file.replace('"x":1', '"x":4294967296'));
    says(run('test', f), 1, 'fits its arguments no more');
});
step('a call that stops the program is said, and those behind it are still made', () => {
    const f = one('trap', 'func at(i: u64): i32 {\n    let all: List<i32> = list[10, 20, 30]\n    return all[i]\n}\nfunc main(): i32 {\n    for i in 0..(3 as u64) { let n = at(i) }\n    return 0\n}\n');
    says(run('freeze', f, 'at'), 0, '3 calls');
    write(f, read(f).replace('return all[i]', 'if i == 1 { return all[i + 7] }\n    return all[i] + (i as i32)'));
    says(run('test', f), 1, 'frozen: at, call 2: stopped the program with status', 'frozen: at, call 3: differs\n  gives: was 30, is 32');
    says(run('test', f, '--accept'), 1, '1 of 3 calls taken');
    assert.deepEqual(JSON.parse(read('trap/frozen/a.at.json')).cases.map(c => c.gives), [10, 20, 32]);
});
step('a damaged file is a failure, not nothing to do', () => {
    const f = 'trap/a.kon';
    const file = read('trap/frozen/a.at.json');
    for (const bad of ['', '{', file.slice(0, -8), file.replace('"given"', '"gven"'), file.replace('"cases": [', '"cases": "')]) {
        write('trap/frozen/a.at.json', bad);
        says(run('test', f), 1, 'is not a file of kon freeze, or was damaged');
    }
    write('trap/frozen/a.at.json', file.replace('"at"', '"gone"'));
    assert.notEqual(run('test', f).status, 0);
});
step('--accept with nothing kept is an error', () => { says(run('test', 'fit/a.kon'.replace('fit', 'none'), '--accept'), 2, 'no calls of this file are kept'); });
step('fuzz targets of the file still run after the kept calls', () => {
    const f = one('both', 'func twice(n: i32): i32 { return n * 2 }\n@fuzz\nfunc even(n: u8): bool { return n < 200 }\nfunc main(): i32 { return twice(0) }\n');
    says(run('freeze', f, 'twice'), 0);
    const r = run('test', f);
    assert.ok(r.text.includes('frozen: twice: 1 call') && r.status !== 0, `the property is wrong and must be found: ${r.text}`);
});

// ---- 4. refusals ----
const refused = (name, func, code, ...words) => {
    const r = run('freeze', name, func);
    assert.notEqual(r.status, 0, r.text);
    for (const w of [code, ...words]) assert.ok(r.text.includes(w), `expected "${w}": ${r.text}`);
    assert.ok(!fs.existsSync(path.join(work, path.dirname(name), 'frozen')), `a file was made for ${func}`);
};
const no = one('no', `import "std/sys.kon" as sys
import "std/map.kon" as maps
struct Login {
    user: String
    api_key: String
}
struct Deep { all: List<Login> }
struct Pair<T> { a: T }
func clock(n: i64): i64 { return sys.monotonicMillis() * 1000003 + n }
func enter(all: Deep): bool { return all.all.length > 0 }
func unlock(name: view str, passWord: view str): bool { return name.byteLength > passWord.byteLength }
func login(n: i32): Login { return Login { user: String("a"), api_key: String("b") } }
func twice<T>(x: T): T { return take x }
func pair(p: Pair<Func<i32, i32>>): i32 { return p.a(1) }
func apply(f: Func<i32, i32>, n: i32): i32 { return f(n) }
func never(n: i32): i32 { return n }
func size(m: view maps.Map<i64, i64>): u64 { return 1 }
func holds(line: view List<u8>): u64 { return line.length }
func place(all: edit List<i32>): edit i32 from all { return edit all[0] }
func main(): i32 {
    let c = clock(1)
    let u = unlock("a", "b")
    var words: List<u8> = list[]
    let found = sys.environment("PATH", edit words)
    let n = holds(view words)
    return 0
}
`);
step('secrets are refused by name, at any depth, given or gives', () => {
    refused(no, 'enter', 'K2-FREEZE-003', '`Login.api_key`');
    refused(no, 'unlock', 'K2-FREEZE-003', '`passWord` of `unlock`');
    refused(no, 'login', 'K2-FREEZE-003', '`Login.api_key`');
});
step('outside data are refused with the place they come from; @sanitize lets them pass', () => {
    refused(no, 'holds', 'K2-FREEZE-004', 'a.kon:24');
    // Deep in a value, only in the result, only in what the call leaves behind, and written through another name.
    const deep = one('deep', `import "std/sys.kon" as sys
struct Line { words: List<Option<String>> }
struct Page { lines: List<Line> }
func fetch(): String {
    var words: List<u8> = list[]
    let found = sys.environment("PATH", edit words)
    return (String.fromBytes(take words)).unwrap()
}
func count(p: Page): u64 { return p.lines.length }
func gives(n: i32): Page { return Page { lines: list[Line { words: list[some(fetch())] }] } }
func leaves(all: edit List<String>) { all.add(fetch()) }
func renamed(line: view List<u8>): u64 { return line.length }
func main(): i32 {
    let n = count(gives(1))
    var all: List<String> = list[]
    leaves(edit all)
    var line: List<u8> = list[]
    let same = edit line
    let found = sys.environment("PATH", edit same)
    let n2 = renamed(view line)
    return 0
}
`);
    for (const f of ['count', 'gives', 'leaves', 'renamed']) refused(deep, f, 'K2-FREEZE-004', 'a.kon:');
    const f = one('clean', `import "std/sys.kon" as sys
@sanitize
func clean(line: view List<u8>): u64 { if line.length > 0 { return 1 }
    return 0 }
func seen(n: u64): u64 { return n + 1 }
func main(): i32 {
    var words: List<u8> = list[]
    let found = sys.environment("PATH", edit words)
    let n = seen(clean(view words))
    return 0
}
`);
    says(run('freeze', f, 'seen'), 0, '1 call of seen');
});
step('what is no plain value is refused', () => {
    refused(no, 'apply', 'K2-FREEZE-002', '`f` of `apply`');
    refused(no, 'size', 'K2-FREEZE-002', 'maps.Map');
    refused(no, 'pair', 'K2-FREEZE-002');
    refused(no, 'twice', 'K2-FREEZE-001', 'is generic');
    refused(no, 'place', 'K2-FREEZE-001');
    refused(no, 'main', 'K2-FREEZE-001');
    refused(no, 'nope', 'K2-FREEZE-001', 'no function `nope`');
    refused(no, 'Login.nope', 'K2-FREEZE-001');
});
step('a call that does not repeat, no call, and a program that failed keep nothing', () => {
    refused(no, 'clock', 'not kept: ', 'gives something else when it is called again');
    refused(no, 'never', 'did not call never');
    refused(one('fails', 'func f(n: i32): i32 { return n }\nfunc main(): i32 { return f(3) }\n'), 'f', 'ended with status 3');
    refused(one('wrong', 'func f(n: i32): i32 { return m }\nfunc main(): i32 { return f(3) }\n'), 'f', 'K2-TYPE-002');
    says(run('freeze', no), 2, 'usage: kon freeze');
    says(run('freeze', no, 'never', '--count', '0'), 2, 'usage: kon freeze');
});

// ---- --program, --count, arguments, threads ----
step('a function of another file, in the program that calls it, with arguments', () => {
    write('two/lib/work.kon', 'pub func square(n: i32): i32 { return n * n }\n');
    write('two/main.kon', 'import "lib/work.kon" as work\nfunc main(): i32 {\n    for i in 0..(9 as i32) { let n = work.square(i % 5) }\n    return 0\n}\n');
    says(run('freeze', 'two/lib/work.kon', 'square', '--program', 'two/main.kon', '--count', '3'), 0, '3 calls of square');
    assert.deepEqual(JSON.parse(read('two/lib/frozen/work.square.json')).cases.map(c => c.given.n), [0, 1, 2]);
    says(run('freeze', 'two/lib/work.kon', 'square', '--program', 'two/main.kon'), 0, '5 calls of square kept in place of 3');
    says(run('test', 'two/lib/work.kon'), 0, 'frozen: square: 5 calls');
    says(run('freeze', 'app/money.kon', 'cents', '--program', 'two/main.kon'), 2, 'is not part of the program');
});

step('structs with their types given', () => {
    write('concrete/a.kon', fs.readFileSync(path.join(__dirname, 'fixtures/freeze/concrete.kon'), 'utf8'));
    says(run('freeze', 'concrete/a.kon', 'choose'), 0, 'choose');
    says(run('test', 'concrete/a.kon'), 0, 'frozen: choose: 1 call');
});

console.log(`freeze: ${checks} groups pass`);
fs.rmSync(work, { recursive: true, force: true });
