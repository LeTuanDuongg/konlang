'use strict';
// Sections 26.1 to 26.72: what no suite of its own asks of them.
const assert = require('node:assert/strict');
const path = require('node:path');
module.exports = ({ refuse, accept, runs, stops, job, finding }) => {
    const main = (...lines) => `func main() {\n${lines.map(l => '    ' + l).join('\n')}\n}\n`;       // the first line of the body is line 2
    const none = 'func main() { }\n';

    // spec: 26.1/a-concrete-generic-struct-or-enum-is
    const wraps = 'struct W<T> { v: T }\nenum E<T> {\n    A(T)\n    B\n}\n';
    runs('3 3 1', wraps + main('let a = W<W<i64>> { v: W<i64> { v: 3 } }', 'let b = a', 'let e: E<W<i64>> = E.A(W<i64> { v: 1 })', 'let f = e', 'if some(x) = some(f) { }', 'match e {', '    E.A(x) => { print("{b.v.v} {a.v.v} {x.v}") }', '    E.B => { }', '}'));
    refuse('K2-OWN-002', wraps + main('let a = W<String> { v: String("a") }', 'let b = a'), ['= a', '= take a']);
    refuse('K2-OWN-002', wraps + main('let a: E<List<i64>> = E.B', 'let b = a'), ['= a', '= take a']);
    const eats = more => 'struct L<T> { xs: ' + more + ' }\nfunc eat<T>(w: L<T>) { }\nfunc f<T>(w: L<T>) where T: Copy {\n    eat(w)\n}\n' + none;
    refuse('K2-OWN-002:4', eats('List<T>'), ['eat(w)', 'eat(take w)']);
    finding('26.1: in a generic body a wrapper of a type parameter moves, also when the parameter is Copy; a wrapper that holds the parameter by value is copied. It is Copy in every instance, so nothing is unsafe', () =>
        accept(eats('T')));
    refuse('K2-TYPE-002:1', 'struct P implements Copy { s: String }\n' + none, ['s: String', 's: i64']);
    refuse('K2-TYPE-002:2', 'enum P derive(Copy) {\n    A(String)\n    B\n}\n' + none, ['A(String)', 'A(i64)']);

    // spec: 26.1/user-defined-enum-instances-specialize-by-declaration
    runs('7 x 3', 'enum E<T, const N: u64> {\n    A(T)\n    B([T; N])\n}\nfunc size<T, const N: u64>(e: view E<T, N>): u64 { return N }\n' +
        main('let a: E<i64, 2> = E.A(7)', 'let b: E<str, 3> = E.B(["x", "y", "z"])', 'let n = size(b)', 'if E.A(x) = a { if E.B(y) = b { print("{x} {y[0]} {n}") } }'));
    refuse('K2-TYPE-002', 'enum E<T> {\n    A(T)\n    B\n}\n' + main('let a: E<i64> = E.A(true)'), ['true', '1']);
    refuse('K2-TYPE-002', 'enum E<const N: u64> {\n    A([u8; N])\n    B\n}\n' + main('let a: E<2> = E.A([1, 2, 3])'), ['[1, 2, 3]', '[1, 2]']);
    refuse('K2-TYPE-002:3', 'enum T {\n    Leaf\n    Node(T)\n}\n' + none, ['Node(T)', 'Node(Box<T>)'], { words: ['Box'] });

    // spec: 26.2/an-explicit-expression-position-accepts-a-conditional
    const picked = 'func one(o: Option<i64>): i64 { return if some(n) = o { n + 1 } else { 0 } }\nfunc main() {\n    let r: Result<i64, i64> = err(7)\n    let delta = if ok(n) = r { n } else err(e) { -e }\n    let many = list[1, if some(n) = some(4) { n } else { 0 }]\n    let four: Option<i64> = some(4)\n    let empty: Option<i64> = none\n    let a = one(four)\n    let b = one(empty)\n    print("{a} {b} {delta} {many.length}")\n}\n';
    runs('5 0 -7 2', picked);
    refuse('K2-SYN-003', picked.replace('if some(n) = o { n + 1 } else { 0 }', 'if some(n) = o { n + 1 }'));
    // spec: 26.2/if-pat-expr-else-tests-a-pattern
    runs('once\n4\nno\nab', 'func one(n: i64): Option<i64> {\n    print("once")\n    if n > 0 { return some(n) }\n    return none\n}\n' + main('if some(x) = one(4) { print(x) } else { print("not here") }',
        'let o: Option<i64> = none', 'if some(x) = o { print(x) } else { print("no") }', 'let s: Option<String> = some(String("ab"))', 'if some(t) = take s { print(t) }'));
    refuse('K2-TYPE-002:3', main('if some(x) = some(1) { print(x) } else { print("no") }', 'print(x)'), ['    print(x)\n', '']);
    refuse('K2-TYPE-002:2', main('if some(x) = some(1) { print(x) } else { print("{x}") }'), ['{x}', 'x']);
    refuse('K2-OWN-001', main('let s: Option<String> = some(String("ab"))', 'if some(t) = take s { print(t) }', 'print(s.isSome())'), ['    print(s.isSome())\n', '']);
    runs('d2\nd1\n--\ne2\nd2\ne1\nd1\ng', 'func f(fail: bool): Result<i64, i64> {\n    defer { print("d1") }\n    errdefer { print("e1") }\n    defer { print("d2") }\n    errdefer { print("e2") }\n    if fail { return err(1) }\n    return ok(2)\n}\n' +
        'func g(): Option<i64> {\n    errdefer { print("g") }\n    if f(true).isErr() { return none }\n    return some(1)\n}\n' + main('let _ = f(false)', 'print("--")', 'let b = g()'));
    refuse('K2-TYPE-002:1', 'func f() { errdefer { print("e") } }\n' + none, ['errdefer', 'defer']);

    // spec: 26.3/const-func-marks-a-function-or-nominal
    const square = 'const func sq(n: u64): u64 { return n * n }\nstruct V<const N: u64> { d: [u8; N] }\n';
    runs('9 4 6', square + 'struct P {\n    n: u64\n    const func twice(view self): u64 { return self.n * 2 }\n}\nconst A: u64 = sq(3)\nconst B: u64 = P { n: 3 }.twice()\n' + main('let a = [0 as u8; sq(2)]', 'let v = V<sq(2)> { d: a }', 'print("{A} {v.d.length} {B}")'));
    refuse('K2-CONST-001:2', 'const func bad(n: u64): u64 { return 1 / n }\nconst B: u64 = bad(0)\n' + none, ['bad(0)', 'bad(1)'], { words: ['K2-RELATED', 'main.kon:1:'] });
    refuse('K2-CONST-001', 'const func turns(n: u64): u64 {\n    var i: u64 = 0\n    while i < n { i += 1 }\n    return i\n}\nconst B: u64 = turns(1000000000000)\n' + none, ['1000000000000', '10']);
    refuse('K2-CONST-001', 'const func says(n: u64): u64 {\n    print("a")\n    return n\n}\nconst B: u64 = says(1)\n' + none, ['    print("a")\n', '']);
    // Where a value is not required, one that stops is left for the run.
    stops('division by zero', 'const func bad(n: u64): u64 { return 1 / n }\n' + main('print("before")', 'let z: u64 = 0', 'print(bad(z))'));

    // spec: 26.3/derive-copy-equal-hash-order-show-on
    runs('false true true true false', 'struct P derive(Copy, Equal, Hash, Order, Show) {\n    a: i64\n    b: i64\n}\nenum K derive(Equal, Hash, Order) {\n    X\n    Y(i64)\n}\n' +
        main('let p = P { a: 1, b: 2 }', 'let q = P { a: 1, b: 3 }', 'let e = p.equals(view q)', 'let c = p.compare(view q) < 0', 'let h = p.hash() == P { a: 1, b: 2 }.hash()',
            'let k = K.Y(4)', 'let l = K.Y(4)', 'let x = K.X', 'let m = k.equals(view l)', 'let o = k.equals(view x)', 'print("{e} {c} {h} {m} {o}")'));
    refuse('K2-TYPE-002:2', 'struct Q { a: i64 }\nstruct P derive(Equal) { a: Q }\n' + none, ['a: Q', 'a: i64']);
    refuse('K2-ALIAS-002:1', 'struct P derive(Equal) {\n    a: i64\n    pub func equals(view self, other: view P): bool { return true }\n}\n' + none, ['derive(Equal)', 'implements Equal']);
    refuse('K2-IFACE-001', 'struct W<T> derive(Equal) where T: Equal { v: T }\nstruct Q { a: i64 }\nfunc f(w: view W<Q>) { }\n' + none, ['W<Q>', 'W<i64>']);

    // spec: 26.4/for-item-in-edit-iterator-exclusively-borrows
    const up = 'struct Up implements Iterator<i64> {\n    n: i64\n    pub func next(edit self): Option<i64> {\n        if self.n == 5 { return none }\n        self.n += 1\n        return some(self.n)\n    }\n}\n';
    runs('3\n4\n5\nend 5', up + main('var u = Up { n: 0 }', 'for x in edit u { if x == 2 { break } }', 'for x in edit u { print(x) }', 'print("end {u.n}")'));
    refuse('K2-BORROW-001', up + main('var u = Up { n: 0 }', 'for x in edit u { u.n = 3 }'), ['u.n = 3', 'print(x)']);
    refuse('K2-BORROW-002', up + main('let u = Up { n: 0 }', 'for x in edit u { }'), ['let u', 'var u']);
    refuse('K2-TYPE-002:3', main('var xs = list[1]', 'for x in edit xs { print(x) }'), ['x in edit xs', 'edit x in xs'], { words: ['for edit x in items'] });

    // spec: 26.8/tuple-types-such-as-i64-bool-and
    runs('true 42 7 5 own 1', 'func pair<T>(a: T): (T, i64) { return (take a, 1) }\n' + main('let p: ((i64, bool), i64) = ((42, true), 7)', 'let again = p', 'let one: (i64,) = (5,)', 'let u: unit = ()', 'let q = pair(String("own"))', 'print("{p.0.1} {again.0.0} {p.1} {one.0} {q.0} {q.1}")'));
    refuse('K2-TYPE-002:3', main('let p = (1, 2)', 'print(p.2)'), ['p.2', 'p.1']);
    refuse('K2-TYPE-002:2', main('let p: (i64,) = (5)'), ['(5)', '(5,)']);
    refuse('K2-OWN-002:3', main('let p = (1, String("a"))', 'let q = p'), ['= p', '= take p']);
    accept('@noalloc\nfunc f(a: i64): i64 {\n    let p = (a, true)\n    return p.0\n}\n' + none);

    // spec: 26.8/let-a-b-expr-binds-an-irrefutable
    runs('own 1\n4 5\nleft', 'func f(o: Option<i64>) {\n    let (some(x), y) = (o, 5) else {\n        print("left")\n        return\n    }\n    print("{x} {y}")\n}\n' + main('let q = (String("own"), 1)', 'let (a, b) = take q', 'print("{a} {b}")', 'f(some(4))', 'f(none)'));
    // Without `take` the source is only lent, as in a `match`.
    runs('own own', main('let q = (String("own"), 1)', 'let (a, b) = q', 'print("{a} {q.0}")'));
    refuse('K2-CALL-001:5', 'func eat(s: String) { }\n' + main('let q = (String("own"), 1)', 'let (a, b) = q', 'eat(take a)'), ['= q', '= take q']);
    refuse('K2-OWN-001:4', main('let q = (String("a"), String("b"))', 'let a = take q.0', 'print(q.0)'), ['print(q.0)', 'print(q.1)']);
    refuse('K2-BORROW-001:4', main('var q = (String("a"), 1)', 'let (a, b) = view q', 'q.0.append("b")', 'print(a)'), ['    print(a)\n', '']);
    refuse('K2-LET-001:2', 'func f(o: Option<i64>) {\n    let (some(x), y) = (o, 5) else { print("on") }\n}\n' + none, ['print("on")', 'return']);

    // spec: 26.17/methods-of-one-type-may-share-a
    const over = 'struct V {\n    x: i64\n    func f(view self, n: i64): i64 { return 1 }\n    func f(view self, n: i32): i64 { return 2 }\n    func of(n: i64): V { return V { x: n } }\n    func of(b: bool): V { return V { x: 0 } }\n}\n';
    runs('1 2 7 0', over + main('let v = V.of(7)', 'let w = V.of(true)', 'let a: i64 = 1', 'let b: i32 = 1', 'let c = v.f(a)', 'let d = v.f(b)', 'print("{c} {d} {v.x} {w.x}")'));
    refuse('K2-OVERLOAD-001', over + main('let v = V.of(7)', 'let c = v.f(1)'), ['v.f(1)', 'v.f(1 as i32)']);
    refuse('K2-OVERLOAD-002', over + main('let v = V.of(7)', 'let c = v.f("a")'), ['v.f("a")', 'v.f(1 as i32)']);
    refuse('K2-ALIAS-002:4', 'struct V {\n    x: i64\n    func f(view self, n: i64) { }\n    func f(edit self, n: i64) { }\n}\n' + none, ['edit self, n: i64', 'edit self, n: bool']);
    accept('interface Named { func name(view self, n: i64): i64 }\nstruct V implements Named {\n    x: i64\n    func name(view self, n: bool): i64 { return 1 }\n    func name(view self, n: i64): i64 { return 2 }\n}\n' + none);

    // spec: 26.17/add-sub-mul-div-and-neg-are
    const ops = 'struct V implements Copy, Add, Sub, Mul, Div, Neg {\n    x: i64\n' + [['add', '+'], ['sub', '-'], ['mul', '*'], ['div', '/']].map(([n, o]) => `    func ${n}(view self, other: V): V { return V { x: self.x ${o} other.x } }\n`).join('') + '    func neg(view self): V { return V { x: 0 - self.x } }\n}\n';
    runs('13 5 5 -12', ops + main('let a = V { x: 12 }', 'let b = V { x: 4 }', 'let c = a + b / b', 'let d = (a - b) * V { x: 2 } / V { x: 3 }', 'let e = -a', 'let f = V { x: 20 } / b', 'print("{c.x} {d.x} {f.x} {e.x}")'));
    refuse('K2-IFACE-001:1', 'struct V implements Copy, Add {\n    x: i64\n    func add(view self): V { return V { x: 1 } }\n}\n' + none, ['add(view self)', 'add(view self, other: V)']);
    refuse('K2-IFACE-001:1', 'struct V implements Neg {\n    x: i64\n    func neg(view self): V { return V { x: 1 } }\n}\n' + none, ['implements Neg', 'implements Copy, Neg']);
    refuse('K2-TYPE-002', ops + main('let a = V { x: 12 }', 'let c = a + 1'), ['a + 1', 'a + a']);
    refuse('K2-TYPE-002', ops + main('var a = V { x: 12 }', 'a %= a'), ['a %= a', 'a += a']);
    refuse('K2-TYPE-002', 'struct V implements Copy {\n    x: i64\n    func add(view self, other: V): V { return V { x: 1 } }\n}\n' + main('let a = V { x: 12 }', 'let c = a + a'), ['implements Copy', 'implements Copy, Add'], { words: ['implements Add', 'func add(view self, other: V): V'] });

    // spec: 26.26/the-effects-the-checker-sees-are-those
    refuse('K2-EFFECT-001', 'extern "C" func clock(): i32\n@boundary\nfunc now(): i32 {\n    unsafe { return clock() }\n}\n@deterministic\nfunc step(n: i32): i32 { return n + now() }\n' + none, ['n + now()', 'n + 1']);

    // spec: 26.36/kon-atomic-add64-address-value-and-kon
    runs('0 5 4 9\n40000', 'import "std/hw.kon" as hw\nimport "std/parallel.kon" as parallel\n@static_bytes(16)\nextern "C" func cell(): *u64\n'.replace('import "std/parallel.kon" as parallel\n', '') +
        'func count() {\n    for i in 0..20000 {\n        unsafe { let was = hw.kon_atomic_add64(cell() as u64, 1) }\n    }\n}\n' +
        main('unsafe {', '    let p = cell()', '    let at = p as u64', '    let a = hw.kon_atomic_add64(at, 5)', '    let b = hw.kon_atomic_add64(at, 18446744073709551615)', '    let c = hw.kon_atomic_swap64(at, 9)', '    let d = *p', '    print("{a} {b} {c} {d}")', '    *p = 0', '}',
            'count()', 'count()', 'unsafe {', '    let end = *cell()', '    print(end)', '}'));
    refuse('K2-UNSAFE-001', 'import "std/hw.kon" as hw\nfunc f(at: u64): u64 { return hw.kon_atomic_add64(at, 1) }\n' + none, ['return hw.kon_atomic_add64(at, 1)', 'unsafe { return hw.kon_atomic_add64(at, 1) }']);

    // spec: 26.37/pub-distinct-type-is-allowed-and-is, 26.37/a-mixing-error-names-the-types-as
    const lib = { 'lib.kon': 'pub distinct type Meters = f32\ndistinct type Hidden = f32\npub distinct type Never = u8\n' };
    runs('3', { 'main.kon': 'import "lib.kon" as lib\nfunc twice(m: lib.Meters): lib.Meters { return m + m }\n' + main('let m: lib.Meters = 1.5', 'let n = twice(m) as f32', 'print(n)'), ...lib });
    refuse('K2-TYPE-002:2', { 'main.kon': 'import "lib.kon" as lib\nfunc f(m: lib.Hidden) { }\n' + none, ...lib }, ['lib.Hidden', 'lib.Meters']);
    refuse('K2-TYPE-002', { 'main.kon': 'import "lib.kon" as lib\nfunc f(x: f32) { }\n' + main('let m: lib.Meters = 1.5', 'f(m)'), ...lib }, ['f(m)', 'f(m as f32)'], { words: ['expected `f32`', 'Meters`'] });
    refuse('K2-TYPE-002', 'distinct type WorldMeters = f32\nfunc f(x: f32) { }\n' + main('let m: WorldMeters = 1.5', 'f(m)'), ['f(m)', 'f(m as f32)'], { words: ['expected `f32`, found `WorldMeters`'] });

    // spec: 26.39/r-add-value-moves-value-into-the
    const region = 'import "std/region.kon" as region\nstruct Node {\n    v: i64\n    name: String\n}\n';
    runs('8 1 a 1', region + main('region r: Node {', '    let n = Node { v: 1, name: String("a") }', '    let h: region.Handle<Node> = r.add(take n)', '    let g = h', '    let s = sizeOf<region.Handle<Node>>()', '    print("{s} {r[h].v} {r[g].name} {r[h].v}")', '}'));
    refuse('K2-OWN-002', region + main('region r: Node {', '    let n = Node { v: 1, name: String("a") }', '    let h = r.add(n)', '}'), ['add(n)', 'add(take n)']);
    // spec: 26.39/known-limits-rule-1-is-per-variable
    const plain = 'import "std/region.kon" as region\nstruct Node { v: i64 }\n';
    refuse('K2-REGION-001', plain + main('var keep: Option<region.Handle<Node>> = none', 'region r: Node {', '    let h = r.add(Node { v: 1 })', '    keep = some(h)', '}'), ['        keep = some(h)\n', '']);
    refuse('K2-REGION-001', plain + 'func f(h: region.Handle<Node>, to: edit List<i64>) { }\n' + main('var out: List<i64> = list[]', 'region r: Node {', '    let h = r.add(Node { v: 1 })', '    f(h, edit out)', '}'), ['f(h, edit out)', 'print(out.length)']);
    accept(plain + 'func f(h: region.Handle<Node>, to: view List<i64>) { }\n' + main('var out: List<i64> = list[]', 'region r: Node {', '    let h = r.add(Node { v: 1 })', '    f(h, view out)', '}'));

    // spec: 26.48/assume-noalloc-function-the-programmer-promises-noalloc
    refuse('K2-EFFECT-001', 'func g() { let xs = list[1] }\n@noalloc\nfunc h() { g() }\n' + none, ['func g', '@assume_noalloc\nfunc g']);
    finding('26.48: `@assume_noalloc` is a promise for code the compiler cannot see through, but a C function called in it is still held against the caller', () =>
        refuse('K2-EFFECT-001', 'extern "C" func abs(n: i32): i32\n@assume_noalloc\nfunc g(): i32 {\n    unsafe { return abs(-3) }\n}\n@noalloc\nfunc h(): i32 { return g() }\n' + none, ['abs(-3)', '3']));

    // spec: 26.48/call-pointer-extern-calls-through-its-first
    runs('42', { 'main.kon': 'extern "C" func give(): u64\n@call_pointer\nextern "C" func call_it(f: u64, a: i32, b: i64): i32\n' + main('unsafe { print(call_it(give(), 20, 2)) }'),
        'given.c': '#include <stdint.h>\nstatic int32_t twice(int32_t a, int64_t b) { return a * 2 + (int32_t)b; }\nuint64_t give(void) { return (uint64_t)(uintptr_t)&twice; }\n' });
    refuse('K2-ATTR-001:1', '@call_pointer\nfunc call_it(f: u64): i32 { return 1 }\n' + none, ['@call_pointer\n', '']);

    // spec: 26.49/a-proof-does-not-show-that-a
    job('a proved function still checks', async ({ z3, build, run, windows }) => {
        if (!z3 || !windows) { console.log('later.js: SKIP, --prove needs Windows and z3'); return; }
        const source = '@ensures(r => r == want)\nfunc same(xs: view List<i64>, at: u64, want: i64): i64 {\n    let x = xs[at]\n    return want\n}\n' + main('let xs: List<i64> = list[4]', 'print(same(view xs, 0, 5))', 'print(same(view xs, 1, 5))');
        const made = await build(source, ['--prove'], {});
        assert.equal(made.status, 0, made.text);
        const ran = await run(made.exe, []);
        assert.ok(ran.status !== 0 && ran.text.startsWith('5\n') && ran.text.includes('out of bounds'), ran.text);
    });

    // spec: 26.68/it-never-traps-and-it-is-the, 26.68/both-sides-are-u64-for-u32-the
    const pairs = [['18446744073709551615', '18446744073709551615'], ['0', '18446744073709551615'], ['4294967296', '4294967296'], ['11400714819323198485', '14029467366897019727'], ['4294967295', '4294967297']];
    runs(pairs.map(([a, b]) => String(BigInt(a) * BigInt(b) >> 64n)).join('\n'), main(...pairs.flatMap(([a, b], i) => [`let a${i}: u64 = ${a}`, `let b${i}: u64 = ${b}`, `print(a${i}.mulHigh(b${i}))`])), { modes: [[], ['--kon-opt'], ['--release'], ['--fast-dev'], ['--max-perf']] });
    refuse('K2-TYPE-002:4', main('let a: u64 = 1', 'let b: u32 = 1', 'let c = a.mulHigh(b)'), ['High(b)', 'High(b as u64)']);
    refuse('K2-FRONTEND-001:3', main('let a: u32 = 1', 'let c = a.mulHigh(a)'), ['let a: u32', 'let a: u64']);
    // spec: 26.68/a-const-func-cannot-use-it-yet
    refuse('K2-CONST-001', 'const func f(a: u64): u64 { return a.mulHigh(a) }\nconst A: u64 = f(3)\n' + none, ['a.mulHigh(a)', 'a * a']);

    // spec: 26.69/what-there-is-not
    const lanes = text => 'import "std/simd.kon" as simd\n' + main('let l: List<u64> = list[1, 2, 3, 4]', 'let a = simd.u64x4Load(l.slice(0, 4), 0)', 'let b = a + a', text);
    for (const name of ['min', 'max']) refuse('K2-FRONTEND-001:6', lanes(`let c = a.${name}(b)`), [`a.${name}(b)`, 'a.xor(b)']);
    refuse('K2-TYPE-002:6', lanes('let c = a < b'), ['a < b', 'a - b']);

    // spec: 26.72/all-or-nothing
    refuse('K2-TYPE-002', 'func pair<A, B>(a: A, b: B) { }\n' + main('pair<i64>(1, 2)'), ['pair<i64>', 'pair<i64, i64>']);
    accept('func pair<A, B>(a: A, b: B) { }\n' + main('pair(1, 2)'));
    refuse('K2-GEN-001', 'struct S<A, B> {\n    a: A\n    b: B\n}\n' + main('let s = S<i64> { a: 1, b: 2 }'), ['S<i64> {', 'S {']);

    // spec: 26.119/what-a-line-is, 26.119/the-end, 26.119/a-question
    const typed = 'import "std/input.kon" as input\nfunc main() {\n    let name = input.ask("Name? ") ?: String("nobody")\n    print("<{name}>")\n    while some(line) = input.readLine() { print("<{line}>") }\n}\n';
    runs('Name? <An>\n< two  words>\n<>\n<last>', typed, { input: 'An\r\n two  words\n\nlast' });
    runs('Name? <nobody>', typed, { input: '' });

    // spec: 26.118/loans-come-with-the-code
    const lent = body => `func longest(xs: view List<String>): view String from xs {\n    ${body}\n}\nfunc main() {\n    var xs: List<String> = list["a"]\n    let place = longest(xs)\n    xs.add("b")\n    print(place)\n}\n`;
    accept(lent('todo("the longest")'));
    refuse('K2-BORROW-001:7', lent('return view xs[0]'), ['    print(place)\n', '']);
    // spec: 26.118/as-a-statement, 26.118/it-has-the-type-asked-for-there
    const half = text => 'func half(n: i64): i64 {\n' + text + '}\nfunc main() { print(half(4)) }\n';
    refuse('K2-TYPE-002:1', half('    todo("half of it")\n    print(n)\n'), ['    print(n)\n', '']);
    refuse('K2-TYPE-002:2', half('    let m = todo("half of it")\n    return n\n'), ['let m = todo', 'let m: i64 = todo']);
    // spec: 26.118/not-in-what-is-handed-out, 26.118/a-name-of-your-own
    job('a program with a `todo` is built, but not to be handed out', async ({ kon, write }) => {
        const program = { real: half('    todo("half of it")\n'), own: 'func todo(why: str): i64 { return 2 }\n' + half('    return todo("half of it")\n') };
        for (const [name, text] of Object.entries(program)) for (const flags of [[], ['--fast-dev'], ['--release'], ['--kon-opt'], ['--max-perf']]) {
            const { main, folder } = write(text);
            const built = await kon(['build', main, '-o', path.join(folder, 'made.exe'), ...flags]);
            const goes = name === 'own' || !flags.length || flags[0] === '--fast-dev';
            assert.equal(built.status, goes ? 0 : 3, `${name} ${flags}: ${built.text}`);
            assert.equal(built.text.includes('K2-TODO-001: todo: "half of it" is not written yet at '), !goes, built.text);
        }
    });
};
