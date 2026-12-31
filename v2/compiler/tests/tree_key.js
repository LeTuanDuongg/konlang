'use strict';

// The key of a unit in incremental builds (tree_key_v2.kon, docs/v3/roadmap/INCREMENTAL_CACHE.md).
//   node v2/compiler/tests/tree_key.js KON CLANG
// First the keys alone: edits that say the same keep the key, edits that say something else change it, by hand and at
// random (seeds 10600 to 10699). Then hot-reload unit builds of a small game: a comment, a line break or another name
// for a local lowers no unit, the library is byte for byte a clean build's, and a trap names the line the code is on now.
// spec: 26.60/the-result-of-an-incremental-build-is, 26.60/a-unit-is-unchanged-when-its-syntax
// spec: 26.60/an-unchanged-unit-is-not-lowered-again, 26.60/a-trap-report-names-the-file-and
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [kon, clang] = process.argv.slice(2).map(p => p && path.resolve(p));
assert.ok(kon && clang, 'usage: node v2/compiler/tests/tree_key.js KON CLANG');
const fixtures = path.join(__dirname, 'fixtures/tree-key');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-tree-key-'));
const plainEnv = { ...process.env, KON_CC: clang, PATH: path.dirname(clang) + path.delimiter + process.env.PATH };
for (const name of ['KON_UNITS', 'KON_CACHE_VERIFY', 'KON_BUILD_TIMINGS']) delete plainEnv[name];
const run = (program, args, env = plainEnv) => spawnSync(program, args, { env, encoding: 'utf8', timeout: 180000, windowsHide: true, maxBuffer: 32 << 20 });

// ---------- keys ----------

const wrap = body => `func f(items: view List<i64>, n: i64): i64 {\n${body}\n}\n`;
// [name, before, after, does the tree key stay, does the interface key stay]
const pairs = [];
const same = (name, a, b) => pairs.push([name, a, b, true, true]);
const body = (name, a, b) => pairs.push([name, a, b, false, true]);
const other = (name, a, b) => pairs.push([name, a, b, false, false]);

const sum = wrap('    var total: i64 = 0\n    for i in 0..items.length {\n        let v = items[i]\n        total += v * n\n    }\n    return total');
same('comment above', sum, '// a file\n\n' + sum);
same('comment inside', sum, sum.replace('let v =', '// why\n        let v ='));
same('comment at the end of a line', sum, sum.replace('items[i]\n', 'items[i] // the value\n'));
same('comment in an expression', sum, sum.replace('v * n', 'v /* each */ * n'));
same('blank lines and tabs', sum, sum.replace('    var total', '\n\n\t\tvar   total'));
same('lines broken in brackets', sum, sum.replace('f(items: view List<i64>, n: i64)', 'f(items: view List<i64>,\n    n: i64)'));
same('CRLF', sum, sum.replaceAll('\n', '\r\n'));
same('a local renamed', sum, sum.replaceAll('total', 'answer'));
same('a loop name renamed', sum, sum.replaceAll('[i]', '[index]').replace('for i in', 'for index in'));
same('a local renamed like a field elsewhere', 'struct P { total: i64 }\n' + sum, 'struct P { total: i64 }\n' + sum.replaceAll('total', 'answer'));
const text = wrap('    let shown = n + 1\n    print("n is {shown} of {items.length}, {{shown}}")\n    return shown');
same('a local renamed inside text', text, text.replace('let shown', 'let seen').replace('{shown} of', '{seen} of').replace('return shown', 'return seen'));
const closure = wrap('    let twice = func(x: i64): i64 {\n        let y = x * 2\n        return y\n    }\n    return twice(n)');
same('names inside a closure', closure, closure.replaceAll('y', 'doubled').replace(/\bx\b/g, 'given'));
const arms = 'enum E { A(i64)\n B }\n' + wrap('    let e = E.A(n)\n    match e {\n        E.A(held) => { return held }\n        E.B => { return 0 }\n    }');
same('a name in a pattern', arms, arms.replaceAll('held', 'inner'));
const member = 'struct P { total: i64 }\nfunc g(p: view P): i64 {\n    let total = p.total\n    return total + p.total\n}\n';
same('a local named like a field it reads', member, member.replace('let total', 'let t').replace('return total +', 'return t +'));
const twoLoops = wrap('    var s: i64 = 0\n    for i in 0..n { s += i }\n    for i in 0..n { s -= i }\n    return s');
same('one of two loops renamed', twoLoops, twoLoops.replace('for i in 0..n { s += i }', 'for k in 0..n { s += k }'));
const generic = 'func pick<T>(items: view List<T>, at: u64): u64 {\n    let seen = items.length\n    return seen + at\n}\n';
same('a local of a generic function', generic, generic.replaceAll('seen', 'count'));

body('a literal', sum, sum.replace('= 0\n', '= 1\n'));
body('an operator', sum, sum.replace('v * n', 'v + n'));
body('text', text, text.replace('n is', 'N is'));
body('spaces inside text', text, text.replace('n is', 'n  is'));
body('another variable read', sum, sum.replace('v * n', 'v * v'));
const early = 'func h() {}\nfunc g(n: i64) {\n    if n > 0 {\n        return h()\n    }\n}\n';
body('a line end that ends a return', early, early.replace('return h()', 'return\n        h()'));
const cut = 'func h() {}\nfunc g(n: i64) {\n    if n > 0 { return\n    }\n    h()\n}\n';
body('statements in another order', cut, 'func h() {}\nfunc g(n: i64) {\n    h()\n    if n > 0 { return\n    }\n}\n');
const minus = wrap('    var a = n\n    a = n\n    -a\n    return a');
body('a line end that ends an expression', minus, minus.replace('a = n\n    -a', 'a = n -a'));
other('a parameter renamed', sum, sum.replaceAll('n: i64', 'm: i64').replace('v * n', 'v * m'));
other('a text constant', 'const W: str = "a"\n' + sum, 'const W: str = "b"\n' + sum);
other('a constant', 'const K: i64 = 1\n' + sum, 'const K: i64 = 2\n' + sum);
other('a function added', sum, sum + 'func extra() {}\n');
other('the body of a generic function', generic, generic.replace('seen + at', 'seen - at'));
other('an attribute', sum, '@inline\n' + sum);
other('text moved over the edge of a body', 'func a() { b() }\nfunc b() {}\n', 'func a() {}\nfunc b() { b() }\nfunc c() {}\n');
// A name that means something besides the local keeps its spelling.
const global = 'const LIMIT: i64 = 10\n' + wrap('    let a = LIMIT\n    let cap = n\n    return a + cap');
body('a local renamed to a constant the function reads', global, global.replaceAll('cap', 'LIMIT'));
body('a reference that becomes a local\'s', global, global.replace('let a = LIMIT\n    let cap = n', 'let cap = n\n    let a = cap'));
const contract = 'const LIMIT: i64 = 10\n@ensures(r => r < LIMIT)\n' + wrap('    let cap: i64 = 100\n    return n + cap - 100');
body('a local renamed to a name in a contract', contract, contract.replaceAll('cap', 'LIMIT'));
const called = 'func help(x: i64): i64 { return x }\n' + wrap('    let a = n\n    return help(a)');
body('a local renamed to a called function', called, called.replace('let a', 'let help').replace('help(a)', 'help(help)'));
const shadow = wrap('    let a = n\n    if n > 0 {\n        let b = a + 1\n        return a + b\n    }\n    return a');
body('an inner local that hides an outer one', shadow, shadow.replace('let b = a + 1\n        return a + b', 'let a = a + 1\n        return a + a'));
const swapped = wrap('    let a = n\n    let b = n + 1\n    print("{a} {b}")\n    return a - b');
body('names swapped inside text', swapped, swapped.replace('{a} {b}', '{b} {a}'));
const captured = wrap('    let base = n\n    let add = func(x: i64): i64 { return x + base }\n    return add(1)');
body('a captured local renamed', captured, captured.replaceAll('base', 'start'));
const variant = 'enum E { Red\n Blue }\nfunc g(e: E): i64 {\n    match e {\n        other => { return 1 }\n        E.Red => { return 0 }\n    }\n}\n';
body('a pattern that takes the name of a variant', variant, variant.replace('other =>', 'Red =>'));
const typed = 'import "a.kon" as a\n' + wrap('    let q = n\n    let r: a.T = a.make()\n    return q');
body('a local renamed to an import a type names', typed, typed.replace('let q', 'let a').replace('return q', 'return a'));

// `?.` and `?:` (spec 26.80).
const chained = 'struct P { x: i64 }\nfunc g(p: Option<P>, q: Option<P>): i64 {\n    let held = p?.x ?: 1\n    return held + (q?.x ?: 2)\n}\n';
same('layout around `?:`', chained, chained.replace('p?.x ?: 1', 'p?.x /* or */ ?:   1'));
same('a local that holds a `?:`', chained, chained.replaceAll('held', 'kept'));
body('the other side of `?:`', chained, chained.replace('?: 1', '?: 3'));
body('the subject of `?.`', chained, chained.replace('q?.x', 'p?.x'));
const skipped = 'struct P { x: Option<i64> }\nfunc g(p: view P, q: Option<P>): bool { return p.x.isNone() }\n';
body('`.` that becomes `?.`', skipped, skipped.replace('p.x.isNone()', '(q?.x).isNone()'));
const grouped = wrap('    let a: Option<i64> = none\n    return a ?: n + 1');
body('what `?:` takes in', grouped, grouped.replace('a ?: n + 1', '(a ?: n) + 1'));

// Short functions and sections (spec 26.86).
const mapped = 'func apply(f: Func<i64, i64>, x: i64): i64 { return f(x) }\nfunc g(n: i64): i64 {\n    return apply(x => x * 2, n)\n}\n';
same('a short parameter renamed', mapped, mapped.replace('x => x * 2', 'y => y * 2'));
same('layout around `=>`', mapped, mapped.replace('x => x * 2', 'x  =>  x * 2'));
body('the value of a short function', mapped, mapped.replace('x * 2', 'x * 3'));
body('a short function that becomes a section', mapped, mapped.replace('x => x * 2', '(* 2)'));
const part = mapped.replace('x => x * 2', '(* 2)');
body('the sign of a section', part, part.replace('(* 2)', '(+ 2)'));
same('layout in a section', part, part.replace('(* 2)', '( * 2 )'));
body('the long form in place of the short', mapped, mapped.replace('x => x * 2', 'func(x: i64): i64 => x * 2'));

// `|>` (spec 26.87).
const piped = 'func add(x: i64, y: i64): i64 { return x + y }\nfunc g(n: i64): i64 {\n    let held = n |> add(1) |> add(2)\n    return held\n}\n';
same('a pipe over lines', piped, piped.replace('n |> add(1) |> add(2)', 'n\n        |> add(1)\n\n        |> add(2)'));
same('a local that holds a pipe', piped, piped.replaceAll('held', 'kept'));
body('the stages of a pipe in another order', piped, piped.replace('add(1) |> add(2)', 'add(2) |> add(1)'));
body('a stage left out', piped, piped.replace(' |> add(2)', ''));

// A free function after a dot (spec 26.90).
const dotted = 'func add(x: i64, y: i64): i64 { return x + y }\nfunc g(n: i64): i64 {\n    return n.add(1).add(2)\n}\n';
same('a chain over lines', dotted, dotted.replace('.add(1).add(2)', '.\n        add(1).\n        add(2)'));
body('the long form in place of the dot', dotted, dotted.replace('n.add(1)', 'add(n, 1)'));
body('the steps of a chain in another order', dotted, dotted.replace('.add(1).add(2)', '.add(2).add(1)'));

// Operators over whole lists (spec 26.91).
const elementwise = 'func g(out: edit List<f32>, a: view List<f32>) {\n    out .= a .* 2.0 .+ out\n}\n';
same('an elementwise expression over lines', elementwise, elementwise.replace(' .+ out', '\n        .+ out'));
body('another elementwise operator', elementwise, elementwise.replace('.+', '.-'));
body('the short elementwise assignment', elementwise, elementwise.replace('out .= a .* 2.0 .+ out', 'out .+= a .* 2.0'));
const orderless = wrap('    let xs = [n, 1, n]\n    match xs {\n        any [a, b, ..] => { return a }\n        _ => { return 0 }\n    }');
same('a name in a pattern without order', orderless, orderless.replace('any [a, b, ..] => { return a }', 'any [one, b, ..] => { return one }'));
body('a name that stands twice', orderless, orderless.replace('[a, b, ..]', '[a, a, ..]'));
body('a pattern with order', orderless.replace(', ..', ', _'), orderless.replace('any [a, b, ..]', '[a, b, _]'));
body('elements that may be left over', orderless.replace(', ..', ', _'), orderless.replace(', ..', ', _, ..'));
// Alternatives and ranges (spec 26.100).
const either = 'enum K {\n    A(i64)\n    B(i64)\n}\nfunc g(k: K, n: i64): i64 {\n    return match k {\n        K.A(v) | K.B(v) when n > 1 => { v }\n        K.A(1..5) | K.B(..3) => { 2 }\n        _ => { 0 }\n    }\n}\n';
same('a name in every alternative renamed', either, either.replace('K.A(v) | K.B(v) when n > 1 => { v }', 'K.A(w) | K.B(w) when n > 1 => { w }'));
same('alternatives over lines', either, either.replace('K.A(v) | K.B(v)', 'K.A(v)\n        | K.B(v)'));
body('alternatives in another order', either, either.replace('K.A(v) | K.B(v)', 'K.B(v) | K.A(v)'));
body('an alternative left out', either, either.replace(' | K.B(..3)', ''));
body('another end of a range', either, either.replace('1..5', '1..6'));
body('a range without an end', either, either.replace('1..5', '1..'));
body('a range from below', either.replace('1..5', '5..'), either.replace('1..5', '..5'));
// The index beside the element (spec 26.105).
const beside = 'func g(xs: view List<u64>): u64 {\n    var sum: u64 = 0\n    for i, x in xs { sum += x * 2 + i }\n    return sum\n}\n';
same('the index renamed', beside, beside.replace('for i,', 'for at,').replace('+ i }', '+ at }'));
same('a loop with an index over lines', beside, beside.replace('{ sum += x * 2 + i }', '{\n        sum += x * 2 + i\n    }'));
body('the index and the element change places', beside, beside.replace('for i, x', 'for x, i'));
body('an index that is not asked for', beside.replace('2 + i }', '2 }'), beside.replace('2 + i }', '2 }').replace('for i, x', 'for x'));
body('an index that hides a name', beside.replace('sum += x * 2 + i', 'sum += x'), beside.replace('sum += x * 2 + i', 'sum += x').replace('for i,', 'for xs,').replace('sum += x ', 'sum += x '));
// Lists in lists and items that may be missing (spec 26.107).
const gathered = 'func g(sale: bool, old: view List<i64>): List<i64> {\n    let more = list[7, 8]\n    return list[1, if sale { 2 }, ..old, ..take more]\n}\n';
same('a list over lines', gathered, gathered.replace('if sale { 2 }, ..old', '\n        if sale {\n            2\n        },\n        ..old'));
same('a list in a list renamed', gathered, gathered.replaceAll('more', 'rest'));
body('a list that is one item', gathered.replace('List<i64> {', 'List<List<i64>> {').replace('1, if sale { 2 }, ..old, ..', ''), gathered.replace('List<i64> {', 'List<List<i64>> {').replace('1, if sale { 2 }, ..old, ', ''));
body('a list that is copied', gathered, gathered.replace('..take more', '..more'));
body('an item that comes in another order', gathered, gathered.replace('if sale { 2 }, ..old', '..old, if sale { 2 }'));
body('an item for the other case', gathered, gathered.replace('{ 2 }', '{ 2 } else { ..old }'));
body('an item under another condition', gathered, gathered.replace('if sale', 'if !sale'));
// Chains of comparisons and `in` (spec 26.115).
const asked = 'func g(xs: view List<i64>, n: i64, m: i64): bool {\n    let low = n - 1\n    return 0 <= low + n < m && n in xs || low in 1..m\n}\n';
same('a chain over lines, a local renamed', asked, asked.replaceAll('low', 'least').replace('n in xs', 'n in\n        xs'));
body('a link of a chain', asked, asked.replace('< m', '<= m'));
body('the middle of a chain', asked, asked.replace('low + n', 'low + m'));
body('a chain written out', asked, asked.replace('0 <= low + n < m', '0 <= low + n && low + n < m'));
// The words and the line of an `assert` are in what it says, so they are in the key; elsewhere neither is.
const asserted = 'func g(n: i64): i64 {\n    let twice = n * 2\n    assert(twice > n && n != 7)\n    return twice\n}\n';
same('a line below an assert', asserted, asserted.replace('    return twice', '\n    return twice'));
body('a line above an assert', asserted, asserted.replace('    assert', '\n    assert'));
body('a local renamed that an assert names', asserted, asserted.replaceAll('twice', 'both'));
body('an assert laid out otherwise', asserted, asserted.replace('n && n', 'n  &&  n'));
body('another condition', asserted, asserted.replace('n != 7', 'n != 8'));
body('an assert taken out', asserted, asserted.replace('    assert(twice > n && n != 7)\n', ''));
// So are those of a `todo`.
const unwritten = 'func g(n: i64): i64 {\n    let twice = n * 2\n    if twice > 9 {\n        todo("large ones")\n    }\n    return twice\n}\n';
same('a line below a todo', unwritten, unwritten.replace('    return twice', '\n    return twice'));
body('a line above a todo', unwritten, unwritten.replace('    if', '\n    if'));
body('another text in a todo', unwritten, unwritten.replace('large', 'big'));
body('a todo written', unwritten, unwritten.replace('todo("large ones")', 'return 9'));
body('a range written out', asked, asked.replace('low in 1..m', '1 <= low && low < m'));
body('the end of a range', asked, asked.replace('1..m', '1..n'));
body('what is looked for', asked, asked.replace('n in xs', 'm in xs'));
// A method with a body in an interface (spec 26.108): other files' types take it, so the interface of the file has it.
const brought = 'pub interface Named {\n    func size(view self): i64\n    func twice(view self): i64 {\n        let n = self.size()\n        return n * 2\n    }\n}\n';
same('a brought body over lines', brought, brought.replace('return n * 2', 'return n *\n            2'));
other('a brought body', brought, brought.replace('n * 2', 'n * 3'));
other('a brought body that goes', brought, brought.replace(/ \{\n        let[^}]*\}/, ''));
// How a value is shown (spec 26.106): the form counts, and so does a name that is shown.
const told = 'func g(n: i64): String {\n    let twice = n * 2\n    return "{twice:>4} {n}"\n}\n';
same('a value with a form renamed', told, told.replaceAll('twice', 'more'));
body('another width', told, told.replace('>4', '>5'));
body('a form that comes', told.replace(':>4', ''), told);
body('a name that is shown', told, told.replace('twice:', 'twice=:'));
body('a shown name renamed', told.replace('twice:', 'twice=:'), told.replace('twice:', 'twice=:').replaceAll('twice', 'more'));
body('spaces that are shown', told.replace('twice:', 'twice=:'), told.replace('twice:', 'twice =:'));
// A loop with a name (spec 26.104).
const rounds = 'func g(n: i64): i64 {\n    var sum: i64 = 0\n    outer: for a in 0..n {\n        inner: for b in 0..n {\n            if b == a { continue outer }\n            sum += b\n        }\n    }\n    return sum\n}\n';
same('a named way out over lines', rounds, rounds.replace('{ continue outer }', '{\n                continue outer\n            }'));
body('a way out of another loop', rounds, rounds.replace('continue outer', 'continue inner'));
body('a way out without a name', rounds, rounds.replace('continue outer', 'continue'));
body('the end of a named loop', rounds, rounds.replace('continue outer', 'break outer'));
body('another loop has the name', rounds, rounds.replace('outer: for', 'x: for').replace('inner: for', 'outer: for'));
// A struct like another one (spec 26.103).
const like = 'struct P implements Copy {\n    x: i64\n    y: i64\n}\nfunc g(p: P, q: P): P {\n    return P { x: 1, ..p }\n}\n';
same('an update over lines', like, like.replace('{ x: 1, ..p }', '{\n        x: 1,\n        ..p\n    }'));
body('an update of another value', like, like.replace('..p }', '..q }'));
body('an update that moves', like, like.replace('..p }', '..take p }'));
body('another field in an update', like, like.replace('{ x: 1', '{ y: 1'));
// `while` with a pattern (spec 26.102).
const turns = 'func g(n: i64): i64 {\n    var left = n\n    while 1.. = left {\n        left -= 1\n    }\n    return left\n}\n';
same('a while with a pattern over lines', turns, turns.replace('left {', 'left { // again\n'));
body('the pattern of a while', turns, turns.replace('1..', '2..'));
body('if for while', turns, turns.replace('while', 'if'));
// Struct patterns with short fields (spec 26.101): a word that is a field and a name counts as it is spelled.
const apart = 'struct P {\n    x: i64\n    y: i64\n    z: i64\n}\nfunc g(p: P): i64 {\n    let P { x, y: a, .. } = p\n    return x + a\n}\n';
same('a name beside a field renamed', apart, apart.replace('y: a,', 'y: b,').replace('x + a', 'x + b'));
same('a struct pattern over lines', apart, apart.replace('{ x, y: a, .. }', '{\n        x,\n        y: a,\n        ..\n    }'));
body('another field alone', apart, apart.replace('{ x, y: a', '{ z, y: a').replace('return x', 'return z'));
body('another field for a name', apart, apart.replace('y: a', 'z: a'));
body('the assignment that adds or takes away', elementwise.replace('.=', '.+='), elementwise.replace('.=', '.-='));

// Numbers with units (spec 26.89): the mark belongs to what other files see.
const timed = '@unit("ms")\ndistinct type Millis = f64\n@unit("m")\ndistinct type Meters = f64\nfunc g(n: i64): i64 {\n    let held = 16.ms\n    return n + held as i64\n}\n';
same('a local with a unit renamed', timed, timed.replaceAll('held', 'kept'));
body('another unit', timed, timed.replace('16.ms', '16.m'));
body('another number with the unit', timed, timed.replace('16.ms', '17.ms'));
other('the mark of a type', timed, timed.replace('("ms")', '("msec")'));

// `transaction` (spec 26.81).
const drafted = 'struct S { x: i64 }\nstruct G { s: S\n t: S }\nfunc g(game: edit G) {\n    var own = S { x: 1 }\n    transaction own, held = edit game.s {\n        own.x += held.x\n    }\n}\n';
same('a state renamed', drafted, drafted.replaceAll('held', 'kept'));
same('a local that is a state renamed', drafted, drafted.replaceAll('own', 'mine'));
body('another state', drafted, drafted.replace('game.s', 'game.t'));
body('a state that takes the name of a local', drafted, drafted.replace('held = edit', 'own2 = edit').replace('held.x', 'own.x'));

// `handle` (spec 26.82).
const handled = 'struct C { x: i64 }\nfunc now(): i64 with c: view C { return c.x }\nfunc g(a: view C, b: view C): i64 {\n    handle d = C(1), view a {\n        return now() + d.x\n    }\n}\n'.replace('C(1)', 'view b');
same('a handler renamed', handled, handled.replaceAll('d', 'd').replace('handle d =', 'handle e =').replace('+ d.x', '+ e.x'));
body('another handler lent', handled, handled.replace('view a {', 'view b {'));
body('a handler left out', handled, handled.replace(', view a {', ' {'));
body('a call moved out of a handle', handled, handled.replace('        return now() + d.x\n    }\n', '        let n = d.x\n    }\n    return now()\n'));

// `actor` (spec 26.83): other files see its messages and its turn, so all of it is in what they read.
const acted = 'actor A {\n    n: i64\n    on Add(by: i64) { self.n += by }\n    on Stop { return s.Outcome.Done }\n    func restart(edit self) { self.n = 0 }\n}\n';
same('an actor laid out otherwise', acted, acted.replace('{ self.n += by }', '{\n        self.n += by\n    }'));
other('a message with another part', acted, acted.replace('Add(by: i64)', 'Add(by: u8)'));
other('a message renamed', acted, acted.replace('on Stop', 'on Halt'));
other('what a handler does', acted, acted.replace('+= by', '-= by'));
other('a method of an actor', acted, acted.replace('self.n = 0', 'self.n = 1'));

// Builder blocks (spec 26.84).
const built = 'func f(p: edit P): u64 {\n    begin(edit p, 2) { rows =>\n        .row(rows)\n        .begin(3) { inner =>\n            .row(inner)\n        }\n    }\n    return 1\n}\n';
same('a builder block laid out otherwise', built, built.replace('{ inner =>\n            .row(inner)\n', '{ inner => .row(inner)\n'));
same('the value of a block renamed', built, built.replaceAll('rows', 'all'));
body('another builder function', built, built.replace('.row(rows)', '.line(rows)'));
body('another argument to it', built, built.replace('.row(inner)', '.row(rows)'));
body('another opener', built, built.replace('.begin(3)', '.start(3)'));
body('a call moved out of a block', built, built.replace('            .row(inner)\n        }\n', '        }\n        .row(rows)\n'));
body('the head called in full', built, built.replace('.begin(3)', 'begin(edit p, 3)'));
body('no value named', built, built.replace(' rows =>\n        .row(rows)', '\n        .row(2)'));

// Macros (spec 26.85): what one says is part of what its file shows others; a name in a call may become text.
const said = 'macro big(a: expr, b: expr) {\n    let held = a + b\n    print(held)\n}\nfunc f(n: u64): u64 {\n    let here = n\n    big!(here, 2)\n    return here\n}\n';
same('a macro laid out otherwise', said, said.replace('    let held = a + b\n', '\n    let held =\n        a + b\n'));
// A constant in a pattern compares (spec 26.126), so its name says something, and a new constant changes what a pattern means.
const turned = 'const Left: i64 = 37\nconst Other: i64 = 38\n' + wrap('    return match n {\n        Left => { 1 }\n        rest => { rest }\n    }');
same('a name beside a constant in a pattern', turned, turned.replaceAll('rest', 'given'));
body('another constant in a pattern', turned, turned.replace('Left =>', 'Other =>'));
body('a name in place of a constant', turned, turned.replace('Left =>', 'left =>'));
const inside = 'const Left: i64 = 37\nconst Other: i64 = 38\n' + wrap('    if some(Left) = items.get(0) { return 1 }\n    if some(got) = items.get(1) { return got }\n    return 0');
body('another constant inside a pattern', inside, inside.replace('some(Left)', 'some(Other)'));
body('a name in place of a constant inside a pattern', inside, inside.replace('some(Left)', 'some(left)'));
same('a name beside a constant inside a pattern', inside, inside.replaceAll('got', 'given'));
const made = turned.replace('rest => { rest }', 'Rest => { Rest }');
other('a name that a new constant has', made, 'const Rest: i64 = 5\n' + made);
// The pattern after `else` (spec 26.127).
const failed = wrap('    let some(got) = items.get(0) else none { return n }\n    return got');
body('a pattern after else', failed, failed.replace('else none', 'else _'));
const named = wrap('    let (0, got) = (n, n) else (low, _) { return low }\n    return got');
same('a name after else', named, named.replaceAll('low', 'first'));
body('another part named after else', named, named.replace('(low, _)', '(_, low)'));
body('another argument of a macro', said, said.replace('big!(here, 2)', 'big!(here, 3)'));
body('a name that a macro may show', said, said.replaceAll('here', 'there'));

// Random edits of one function: layout and names keep the key; any one token changed does not.
let seed = 0;
const random = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
const program = 'const LIMIT: i64 = 9\nstruct P { total: i64\n    pub func add(edit self, by: i64) {\n        let next = self.total + by\n        self.total = next\n    } }\n' + sum + text.replace('func f', 'func t') + arms.replace('func f', 'func e') +
    wrap('    var low: i64 = 0\n    var high = n\n    while low < high {\n        let middle = (low + high) / 2\n        if middle * middle <= LIMIT { low = middle + 1 } else { high = middle }\n    }\n    return low').replace('func f', 'func s');
const locals = ['next', 'total', 'v', 'shown', 'held', 'low', 'high', 'middle'];
// The local `total` of `f`, not the field.
const renamed = (source, name, to) => source.replace(new RegExp(`(?<![.\\w"{ ]{0}\\.)\\b${name}\\b(?!: i64\\n    pub)`, 'g'), to);
for (let s = 10600; s < 10700; ++s) {
    seed = s;
    let quiet = program;
    for (let k = 0; k < 3; ++k) {
        const name = locals[random(locals.length)];
        if (name === 'shown') quiet = quiet.replace('let shown', `let n${s}x${k}`).replace('{shown} of', `{n${s}x${k}} of`).replace('return shown', `return n${s}x${k}`);
        else quiet = renamed(quiet, name, `n${s}x${k}`);
    }
    const lines = quiet.split('\n');
    for (let k = 0; k < 6; ++k) lines.splice(random(lines.length), 0, ['', '// note', '    /* a\n b */', '\t'][random(4)]);
    for (let k = 0; k < 4; ++k) { const at = random(lines.length); if (lines[at].endsWith('{')) lines[at] += ' // open'; else lines[at] = '  ' + lines[at]; }
    same(`random layout ${s}`, program, lines.join('\n'));
    const tokens = [...program.matchAll(/\b(?:LIMIT|low|high|middle|total|held|next|n|by|\d+)\b/g)];
    const hit = tokens[random(tokens.length)];
    const to = /\d/.test(hit[0]) ? String(+hit[0] + 7) : ['low', 'high', 'middle', 'LIMIT', 'n', 'zz'].filter(w => w !== hit[0])[random(5)];
    pairs.push([`random token ${s}: ${hit[0]} at ${hit.index} to ${to}`, program, program.slice(0, hit.index) + to + program.slice(hit.index + hit[0].length), false, null]);
}

function keys(sources, lines) {
    const bundle = path.join(work, 'bundle');
    fs.writeFileSync(bundle, sources.join('\x01'));
    const r = run(path.join(work, 'probe.exe'), [bundle, lines ? '1' : '0']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const out = r.stdout.trim().split(/\r?\n/);
    assert.equal(out.length, sources.length);
    return out.map(l => l.split(' '));
}

function checkKeys() {
    const made = run(kon, ['build', path.join(fixtures, 'probe.kon'), '-o', path.join(work, 'probe.exe'), '--fast-dev', '--link', path.join(path.dirname(kon), 'runtime/host.o')]);
    assert.equal(made.status, 0, made.stdout + made.stderr);
    const found = keys(pairs.flatMap(p => [p[1], p[2]]), false);
    const wrong = [];
    pairs.forEach(([name, , , tree, outline], i) => {
        const [a, b] = [found[2 * i], found[2 * i + 1]];
        if (a[0] === 'none' || b[0] === 'none') wrong.push(`${name}: does not parse`);
        else if ((a[0] === b[0]) !== tree) wrong.push(`${name}: tree key ${tree ? 'changed' : 'stayed'}`);
        else if (outline !== null && (a[1] === b[1]) !== outline) wrong.push(`${name}: interface key ${outline ? 'changed' : 'stayed'}`);
    });
    assert.deepEqual(wrong, []);
    // A debug build's interface also holds where the bodies in it are.
    const lined = keys([generic, '\n' + generic, sum, '\n' + sum], true);
    assert.notEqual(lined[0][1], lined[1][1], 'a moved generic function changes a debug build\'s interface');
    assert.equal(lined[2][1], lined[3][1], 'a moved plain function does not');
}

// ---------- hot builds ----------

const game = {
    'game.kon': `import "lib.kon" as lib
import "far.kon" as far

pub struct World { tick: i64
    seen: i64 }

pub func init(): World { return World { tick: 0, seen: 0 } }

pub func step(world: edit World, dt: f64) {
    world.tick += 1
    let shown = lib.half(world.tick)
    world.seen += shown
    if world.tick == 3 { world.seen = far.reach(world.tick) }
}

pub func render(world: view World) { print("{world.seen}") }
`,
    'far.kon': `import "lib.kon" as lib

pub func reach(tick: i64): i64 {
    var row: List<i64> = list[1, 2]
    let place = (tick * WAY) as u64
    if tick == 3 { return lib.pick<i64>(view row, place) as i64 }
    return 0
}

const WAY: i64 = 5
`,
    'lib.kon': `pub func half(x: i64): i64 {
    let part = x / 2
    return part
}

pub func pick<T>(items: view List<T>, at: u64): u64 {
    let last = items.length
    let one = view items[at]
    return last
}
`,
};
const trapped = 'trap: index out of bounds at lib.kon:L\n  index I, length N\n  pick at lib.kon:L\n  reach at far.kon:R\n  step at game.kon:S\n';
const lineOf = (text, word) => text.slice(0, text.indexOf(word)).split('\n').length;

let turn = 0;
function hot(files, cache, extra = {}) {
    const folder = path.join(work, 'game');
    fs.mkdirSync(folder, { recursive: true });
    for (const [name, value] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), value);
    fs.mkdirSync(cache, { recursive: true });
    const library = path.join(work, 'game.dll');
    const r = run(kon, ['build', path.join(folder, 'game.kon'), '--hot-reload', '--large-program', '-o', library],
        { ...plainEnv, KON_UNITS: '1', KON_BUILD_TIMINGS: '1', KON_OBJECT_CACHE: cache, ...extra });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const rounds = [...r.stdout.matchAll(/K2-UNITS: lowering (\d+)\/(\d+)/g)].map(m => +m[1]);
    return { bytes: fs.readFileSync(library), rounds, text: r.stdout };
}
// Steps the library until it traps, and compares the report with where the code is in `files`.
function traps(name, files, bytes) {
    const library = path.join(work, `run-${++turn}.dll`);
    fs.writeFileSync(library, bytes);
    const r = run(path.join(work, 'host.exe'), [library, '3']);
    const expected = trapped.replaceAll('L', lineOf(files['lib.kon'], 'items[at]')).replace('R', lineOf(files['far.kon'], 'lib.pick')).replace('S', lineOf(files['game.kon'], 'far.reach'))
        .replace('I', 3 * /i64 = (\d)/.exec(files['far.kon'])[1]).replace('N', /list\[(.*?)\]/.exec(files['far.kon'])[1].split(',').length);
    assert.equal(r.stderr.replace(/\r/g, ''), expected, `${name}: the report`);
}

function checkBuilds() {
    const made = run(clang, [path.join(fixtures, 'host.c'), '-o', path.join(work, 'host.exe')]);
    assert.equal(made.status, 0, made.stderr);
    const cache = path.join(work, 'cache');
    let files = game;
    const first = hot(files, cache);
    assert.deepEqual(first.rounds, [3], 'the first build lowers every unit');
    traps('first', files, first.bytes);
    // Each edit goes on from the last. [name, file, from, to, units lowered in the first round]
    const edits = [
        ['a comment above a function', 'lib.kon', 'pub func half', '// one\n// two\npub func half', 0],
        ['a comment inside a body above a generic function', 'lib.kon', '    let part', '    // three\n    let part', 0],
        ['a comment inside a generic function', 'lib.kon', '    let one', '\n    // four\n    let one', 0],
        ['a renamed local', 'game.kon', /shown/g, 'step_size', 0],
        ['a renamed local of a generic function', 'lib.kon', /last/g, 'length', 0],
        ['a broken line before a trap', 'far.kon', 'pick<i64>(view row, place)', 'pick<i64>(view row,\n        place)', 0],
        ['spacing between functions', 'game.kon', 'pub func step', '\n\n\npub func step', 0],
        ['code above a generic function other units hold copies of', 'lib.kon', 'x / 2', 'x / 2 + 1 - 1', 1],
        ['a literal', 'far.kon', '[1, 2]', '[1, 2, 3]', 1],
        ['a renamed parameter', 'lib.kon', /\bx\b/g, 'given', 3],
        ['the body of a generic function', 'lib.kon', 'items.length', 'items.length + 1', 3],
        ['a constant', 'far.kon', 'i64 = 5', 'i64 = 6', 3],
    ];
    const cleans = [];
    for (const [name, file, from, to, lowered] of edits) {
        const next = { ...files, [file]: files[file].replace(from, to) };
        assert.notEqual(next[file], files[file], `${name}: the edit applies`);
        files = next;
        const made = hot(files, cache);
        assert.equal(made.rounds[0], lowered, `${name}: units lowered, ${JSON.stringify(made.rounds)}`);
        traps(name, files, made.bytes);
        cleans.push([name, files, made.bytes]);
    }
    // The last three states and the one with every layout edit, built from nothing: the same bytes.
    for (const at of [6, 7, 8, 10, 11]) {
        const [name, state, bytes] = cleans[at];
        assert.ok(hot(state, path.join(work, `clean-${at}`)).bytes.equals(bytes), `${name}: a clean build differs`);
    }
    // KON_CACHE_VERIFY=1 compares every object key and the line table with a clean build's.
    const moved = { ...files, 'lib.kon': '// moved\n' + files['lib.kon'] };
    const verified = hot(moved, cache, { KON_CACHE_VERIFY: '1' });
    assert.equal(verified.rounds[0], 0);
    assert.match(verified.text, /verified 3 units against a clean build, 0 differ/);
    // One line table is kept, and a damaged manifest starts over.
    const folder = path.join(cache, fs.readdirSync(cache).find(n => n.startsWith('units-')));
    assert.equal(fs.readdirSync(folder).filter(n => n.startsWith('lines-')).length, 1, 'old line tables are removed');
    const manifest = path.join(folder, 'manifest');
    const whole = fs.readFileSync(manifest);
    fs.writeFileSync(manifest, whole.subarray(0, whole.length - 9));
    const again = hot(moved, cache);
    assert.equal(again.rounds[0], 3, 'a damaged manifest starts over');
    assert.ok(again.bytes.equals(verified.bytes));
}

try {
    checkKeys();
    checkBuilds();
    console.log(`Tree keys: ${pairs.length} pairs of sources keep or change their key as they should; layout and names lower no unit, traps name today's lines, clean builds are the same bytes.`);
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}
