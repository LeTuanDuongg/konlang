'use strict';
// What contracts_ranges.js, ghost.js and expected_programs.kon do not ask of 26.38 and 26.50 to 26.52.
const assert = require('node:assert/strict');
module.exports = ({ refuse, accept, runs, stops, job, finding }) => {
    const every = { modes: [[], ['--fast-dev'], ['--kon-opt'], ['--release'], ['--max-perf']] };

    // spec: 26.38/it-is-checked-when-a-method-of
    // The order at a stop tells what is asked first: @requires, the invariant, the body, defer, @ensures, the invariant.
    const span = (body, more = '') => `@invariant(self.low <= self.high)\nstruct Span {\n    low: i64\n    high: i64\n${body}}\n${more}`;
    const bad = 'Span { low: 2, high: 1 }';
    stops('main.kon:1\n', span('    func edit1(edit self) { print("body") }\n', `func main() {\n    var s = ${bad}\n    s.low = 9\n    print("made")\n    s.edit1()\n}\n`));
    stops('main.kon:5\n', span('    @requires(by > 0)\n    func edit1(edit self, by: i64) { print("body") }\n', `func main() {\n    var s = ${bad}\n    s.edit1(0)\n}\n`));
    runs('1 5 3', span('    func look(view self): i64 { return self.high }\n    func end(take self): i64 { return self.low }\n    func none1(): i64 { return 3 }\n', `func main() {\n    let s = Span { low: 5, high: 1 }\n    let a = s.look()\n    let c = Span.none1()\n    let b = (take s).end()\n    print("{a} {b} {c}")\n}\n`));
    // The method's own `defer` mends it, or breaks it.
    runs('ok', span('    func go(edit self) {\n        defer { self.high = self.low }\n        self.high = self.low - 1\n    }\n', 'func main() {\n    var s = Span { low: 1, high: 2 }\n    s.go()\n    print("ok")\n}\n'));
    stops('main.kon:1\n', span('    func go(edit self) {\n        defer { self.high = self.low - 1 }\n    }\n', 'func main() {\n    var s = Span { low: 1, high: 2 }\n    s.go()\n    print("went on")\n}\n'));
    stops('main.kon:1\n', span('    func go(edit self): Result<i64, i64> {\n        errdefer { self.high = self.low - 1 }\n        let n = try fail()\n        return ok(n)\n    }\n', 'func fail(): Result<i64, i64> { return err(1) }\nfunc main() {\n    var s = Span { low: 1, high: 2 }\n    let _ = s.go()\n    print("went on")\n}\n'));
    // @ensures is asked before the invariant.
    stops('main.kon:5\n', span('    @ensures(self.high == 7)\n    func go(edit self) { self.high = self.low - 1 }\n', 'func main() {\n    var s = Span { low: 1, high: 2 }\n    s.go()\n}\n'));

    // spec: 26.38/an-edit-method-that-calls-another-edit
    const steps = first => span('    func set(edit self, to: i64) { self.high = to }\n' + `    func both(edit self) {\n        self.low = ${first}\n        self.set(20)\n    }\n`, 'func main() {\n    var s = Span { low: 1, high: 5 }\n    s.both()\n    print("{s.low} {s.high}")\n}\n');
    stops('10 <= 5 is false\n  Span.set', steps(10));
    runs('4 20', steps(4));

    // spec: 26.38/a-failure-traps-like-a-failed-requires, 26.38/every-build-checks-release-and-max-perf
    const shrink = 'func main() {\n    var s = Span { low: 0, high: 3 }\n    s.shrink(5)\n    print("went on")\n}\n';
    stops('is false\n  Span.shrink at main.kon:1\n  main at main.kon:', span('    func shrink(edit self, by: i64) { self.high -= by }\n', shrink), { modes: [[], ['--fast-dev'], ['--kon-opt']] });
    stops('', span('    func shrink(edit self, by: i64) { self.high -= by }\n', shrink), every);

    // spec: 26.38/generic-structs-check-every-instance-invariant-before
    const cell = type => `@invariant(self.count < 2)\nstruct Cell<T> {\n    count: i64\n    last: T\n    func put(edit self, value: T) {\n        self.last = take value\n        self.count += 1\n    }\n}\nfunc main() {\n    var c = Cell<${type}> { count: 0, last: ${type === 'String' ? 'String("a")' : '1'} }\n    c.put(${type === 'String' ? 'String("b")' : '2'})\n    c.put(${type === 'String' ? 'String("b")' : '2'})\n    print("went on")\n}\n`;
    for (const type of ['String', 'i32']) stops('assertion failed at main.kon:1\n', cell(type));
    for (const what of ['func f() { }', 'enum E { A }', 'const N: i64 = 1', 'interface I { func f(view self) }'])
        refuse('K2-CONTRACT-001:1', `@invariant(true)\n${what}\nfunc main() { }\n`, ['@invariant(true)\n', '\n']);

    // spec: 26.38/invariant-cond
    const counted = (cond, more = '') => `${cond}\nstruct S {\n    n: i64\n    func set(edit self, to: i64) { self.n = to }\n}\n${more}func main() { }\n`;
    refuse('K2-TYPE-002:1', counted('@invariant(self.n)'), ['self.n)', 'self.n > 0)']);
    refuse('K2-CONST-001:1', counted('@invariant(loud(self.n))', 'func loud(n: i64): bool {\n    print(n)\n    return n > 0\n}\n'), ['func loud(n: i64): bool {\n    print(n)\n', 'const func loud(n: i64): bool {\n']);
    finding('26.38 rule 2: a struct may have several `@invariant`; the second one is K2-ATTR-001', () => refuse('K2-ATTR-001:2', counted('@invariant(self.n > 1)\n@invariant(self.n < 9)'), ['@invariant(self.n < 9)', '']));
    // A struct without an `edit self` method: nothing checks it when the program runs, and the predicate is held to the same rules.
    const still = cond => `func loud(n: i64): bool {\n    print(n)\n    return n > 0\n}\nconst func good(n: i64): bool { return n > 0 }\n@invariant(${cond})\nstruct S { n: i64 }\nfunc main() {\n    let s = S { n: 1 }\n    print(s.n)\n}\n`;
    for (const [code, bad] of [['K2-TYPE-002:6', 'self.nothing > 0'], ['K2-TYPE-002:6', 'self.n'], ['K2-CONST-001:6', 'loud(self.n)']]) refuse(code, still(bad), [`(${bad})`, '(good(self.n))']);
    runs('1', still('good(self.n)'));
    finding('26.38 rule 2: the predicate of a generic struct without an `edit self` method is not looked at', () => accept('@invariant(self.nothing + "a")\nstruct S<T> { n: T }\nfunc main() { let s = S<i32> { n: 1 } }\n'));

    // spec: 26.38/old-expr
    const point = 'struct P implements Copy {\n    x: i64\n    y: i64\n}\n';
    runs('3 1', point + '@requires(p.x > 0)\n@ensures(p.x == old(p.x + 1) && p.y == old(p.y) && old(p.x) > 0)\nfunc up(p: edit P) { p.x += 1 }\nfunc old(n: i64): i64 { return n + 1 }\nfunc main() {\n    var p = P { x: 1, y: 1 }\n    up(edit p)\n    let o = old(p.x)\n    print("{o} {p.y}")\n}\n');
    stops('main.kon:1\n', '@ensures(r => r == old(n + 0))\nfunc f(n: edit i64): i64 {\n    n = 2\n    if n == 2 { return n }\n    return 1\n}\nfunc main() {\n    var x: i64 = 1\n    let r = f(edit x)\n    print("went on")\n}\n');
    refuse('K2-CONTRACT-002:1', '@ensures(old(s).byteLength == 1)\nfunc f(s: String) { }\nfunc main() { }\n', ['old(s).byteLength', 'old(1 as i64)']);
    refuse('K2-CONTRACT-002:1', '@ensures(old(view n) == 1)\nfunc f(n: i64) { }\nfunc main() { }\n', ['view n', 'n']);
    refuse('K2-CONTRACT-002:1', '@ensures(old(at) == at)\nfunc f(at: *i64) { }\nfunc main() { }\n', ['old(at) == at', 'true']);
    refuse('K2-CONTRACT-001:1', '@requires(old(n) == 1)\nfunc f(n: i64) { }\nfunc main() { }\n', ['old(n)', 'n']);
    refuse('K2-CONTRACT-001:1', counted('@invariant(old(self.n) == 1)'), ['old(self.n)', 'self.n']);
    refuse('K2-CONTRACT-001:1', '@ensures(old(old(n)) == 1)\nfunc f(n: i64) { }\nfunc main() { }\n', ['old(old(n))', 'old(n)']);

    // spec: 26.38/ensures-may-now-leave-out-the-bound
    // Every return and the end of the body, after `defer`; `try` that leaves early passes it by.
    const ends = at => `@ensures(n == 5)\nfunc f(n: edit i64, way: i64) {\n    if way == 1 { return }\n    n = 5\n    if way == 2 { return }\n    defer { n += 1 }\n}\nfunc main() {\n    var n: i64 = 0\n    f(edit n, ${at})\n    print("went on")\n}\n`;
    stops('main.kon:1\n', ends(1));
    runs('went on', ends(2));
    stops('main.kon:1\n', ends(3));
    runs('left 0', 'struct S { n: i64 }\n@ensures(s.n == 9)\nfunc f(s: edit S): Result<i64, i64> {\n    let v = try fail()\n    s.n = 9\n    return ok(v)\n}\nfunc fail(): Result<i64, i64> { return err(1) }\nfunc main() {\n    var s = S { n: 0 }\n    if f(edit s).isErr() { print("left {s.n}") }\n}\n');
    refuse('K2-TYPE-002:1', '@ensures(r => true)\nfunc f(n: i64) { }\nfunc main() { }\n', ['r => true', 'true']);

    // spec: 26.38/range-types, 26.38/a-range-type-is-a-distinct-type
    const slot = 'distinct type Slot<const N: u64> = u64 in 0..N\ndistinct type A = i32 in 0..4\ndistinct type B = i32 in 0..4\n';
    refuse('K2-RANGE-002:1', 'type A = i32 in 0..4\nfunc f(a: A) { }\nfunc main() { }\n', ['type A', 'distinct type A']);
    accept(slot + 'func f(s: Slot<4>): Slot<4> { return s }\nfunc main() {\n    let a: Slot<4> = 1\n    let b: Slot<4> = f(a)\n}\n');
    for (const [from, to] of [['Slot<4>', 'Slot<8>'], ['A', 'B'], ['A', 'i32'], ['i32', 'A']])
        refuse('K2-TYPE-002:4', slot + `func f(x: ${from}): ${to} { return x }\nfunc main() { }\n`, ['return x', `return x as ${to}`]);
    accept(slot + 'func main() {\n    let same = sizeOf<Slot<4>>() == sizeOf<u64>() && sizeOf<A>() == sizeOf<i32>()\n}\n');

    // spec: 26.38/low-and-high-are-constant-expressions-literals
    runs('7 true', 'const TOP: u64 = 4\nconst func more(n: u64): u64 { return n + 4 }\ndistinct type S = u64 in 1..more(TOP)\ndistinct type Wide = u64 in 0..18446744073709551615\nfunc main() {\n    let s: S = 7\n    let w: Wide = 18446744073709551614\n    let big = w > 9223372036854775807\n    let n = s as u64\n    print("{n} {big}")\n}\n');
    for (const [bounds, good] of [['0..300', '0..200'], ['4..4', '4..5'], ['5..4', '4..5'], ['-1..4', '0..4']])
        refuse('K2-RANGE-002:1', `distinct type S = u8 in ${bounds}\nfunc f(s: S) { }\nfunc main() { }\n`, [bounds, good]);
    refuse('K2-RANGE-002:1', 'distinct type S = f32 in 0..4\nfunc f(s: S) { }\nfunc main() { }\n', ['f32', 'i32']);

    // spec: 26.38/making-a-value
    refuse('K2-RANGE-001:5', slot + 'func main() {\n    let s: Slot<4> = 4\n}\n', ['= 4', '= 3']);
    refuse('K2-RANGE-001:5', slot + 'func main() {\n    let s = 9 as Slot<4>\n}\n', ['9 as', '3 as']);
    const convert = n => slot + `func to(n: i64): i64 {\n    let s = n as Slot<4>\n    return s as i64\n}\nfunc main() { print(to(${n})) }\n`;
    runs('3', convert(3), every);
    for (const n of [4, -1]) stops('', convert(n), every);
    stops('assertion failed at main.kon:5\n', convert(4));

    // spec: 26.38/using-a-value
    refuse('K2-TYPE-002:6', slot + 'func main() {\n    var s: Slot<4> = 1\n    s = s + 1\n}\n', ['s = s + 1', 's = (s + 1) as Slot<4>']);
    runs('5 8 -3 true 30', slot + 'func main() {\n    let a: A = 3\n    let xs: [i64; 4] = [0, 10, 20, 30]\n    let i: Slot<4> = 3\n    let p = a + 2\n    let q = a * 2 + 2\n    let r = -a\n    let s = a < 16\n    let t = xs[i]\n    print("{p} {q} {r} {s} {t}")\n}\n');

    // spec: 26.38/diagnostics
    // Each code has an entry that `kon explain` can print.
    job('contract codes', async tools => {
        for (const code of ['K2-CONTRACT-001', 'K2-CONTRACT-002', 'K2-RANGE-001', 'K2-RANGE-002']) assert.equal((await tools.kon(['explain', code])).status, 0, code);
    });

    // spec: 26.38/kon-ai-prove-treats-the-run-time, 26.38/with-kon-ai-prove
    job('ai-prove', async tools => {
        if (!tools.z3) return;
        const { folder } = tools.write(slot + '@invariant(self.n < 9)\nstruct S {\n    n: u64\n    @requires(by < 2)\n    @ensures(self.n >= old(self.n))\n    func add(edit self, by: u64) { if self.n + by < 9 { self.n += by } }\n    func leap(edit self, by: u64) { self.n = by }\n}\n' +
            'func safe(n: u64): Slot<4> {\n    var m = n\n    if m > 3 { m = 3 }\n    return m as Slot<4>\n}\nfunc any(n: u64): Slot<4> { return n as Slot<4> }\nfunc main() {\n    var s = S { n: 1 }\n    s.add(1)\n    s.leap(2)\n    let a = safe(1)\n    let b = any(2)\n}\n');
        const ask = async name => {
            const { text } = await tools.kon(['ai-prove', 'main.kon', name], { cwd: folder });
            return JSON.parse(text.slice(text.indexOf('{"tool"'))).results[0];
        };
        const add = await ask('add'), leap = await ask('leap'), safe = await ask('safe'), any = await ask('any');
        assert.equal(add.status, 'proved', JSON.stringify(add));
        assert.deepEqual(add.obligations.map(o => o.kind), ['ensures', 'ensures']);
        assert.equal(leap.status, 'counterexample', JSON.stringify(leap));
        assert.deepEqual([safe.checks, any.checks], [{ total: 1, never_trap: 1 }, { total: 1, never_trap: 0 }], JSON.stringify([safe, any]));
    });

    // spec: 26.38/known-limits
    refuse('K2-RANGE-002:1', 'distinct type S<const N: u64> = u64 in 0..N + 1\nfunc f(s: S<4>) { }\nfunc main() { }\n', ['N + 1', 'N']);
    refuse('K2-FRONTEND-001:4', slot + 'func wrap<const N: u64>(n: Slot<N>): u64 { return n as u64 }\nfunc main() {\n    let s: Slot<4> = 1\n    let w = wrap(s)\n}\n', ['wrap(s)', 'wrap<4>(s)']);
    refuse('K2-CONST-001:4', slot + 'const func f(n: u64): Slot<4> { return n as Slot<4> }\nconst C: Slot<4> = f(2)\nfunc main() { let c = C }\n', ['return n as', 'return (n % 4) as']);

    // ---- 26.51, what has no fixture of its own
    // spec: 26.51/no-while-without-decreases-and-no-for
    refuse('K2-EFFECT-001', '@terminates\nfunc f(n: u64) {\n    var i = n\n    while i > 0 { i -= 1 }\n}\nfunc main() { }\n', ['    while', '    @decreases(i)\n    while']);
    accept('@terminates\nfunc f(xs: view List<u64>): u64 {\n    var n: u64 = 0\n    for i in 0..10 { n += 1 }\n    for x in xs { n += x }\n    return n\n}\nfunc main() { }\n');
    // spec: 26.51/length-in-a-contract
    stops('main.kon:1\n', '@requires(xs.length > 1)\nfunc f(xs: view List<u64>) { }\nfunc main() {\n    let xs: List<u64> = list[1]\n    f(xs)\n}\n');
    accept('@requires(xs.length > 0)\n@ensures(r => r <= xs.length)\nfunc f(xs: ViewSlice<u64>): u64 {\n    var i = xs.length\n    @decreases(xs.length - (xs.length - i))\n    while i > 0 { i -= 1 }\n    return i\n}\n@invariant(self.xs.length < 9)\nstruct S { xs: List<u64> }\nfunc main() { }\n');
};
