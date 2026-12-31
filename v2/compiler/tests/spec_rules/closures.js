'use strict';
// Section 7: closures and first-class calls.
module.exports = ({ refuse, accept, runs, stops, job, finding }) => {
    const eat = 'func eat(s: String) { }\n';

    // spec: 7/closures-are-expressions-syntax-is-func-params
    runs('5 12', 'const BASE: i32 = 10\nfunc two(): i32 { return 2 }\nfunc main() {\n    let add = func(x: i32): i32 => x + 1\n    let block = func(x: i32): i32 {\n        let y = x + BASE\n        return y + two() - 1\n    }\n    let a = add(4)\n    let b = block(1)\n    print("{a} {b}")\n}\n');
    refuse('K2-TYPE-002:3', 'func main() {\n    let offset: i32 = 5\n    let f = func(x: i32): i32 => x + offset\n    print(f(1))\n}\n', ['= func', '= capture(offset) func']);

    // spec: 7/four-explicit-capture-forms-capture-name-is
    runs('5 6 a 1 ab', 'func main() {\n    var n: i32 = 5\n    let copy = capture(n) func(): i32 => n\n    n = 6\n    let look = capture(view n) func(): i32 => n\n    let a = copy()\n    let b = look()\n    var s = String("a")\n    let own = String("a")\n    let keep = capture(take own) func(): u64 => own.byteLength\n    let c = keep()\n    let t = String(view s)\n' +
        '    var more = capture(edit s) func() { s.append("b") }\n    more()\n    print("{a} {b} {t} {c} {s}")\n}\n');
    refuse('K2-OWN-002:3', 'func main() {\n    let s = String("a")\n    let f = capture(s) func(): u64 => s.byteLength\n    print(f())\n}\n', ['capture(s)', 'capture(take s)']);
    refuse('K2-OWN-001:4', 'func main() {\n    let s = String("a")\n    let f = capture(take s) func(): u64 => s.byteLength\n    print(s)\n    print(f())\n}\n', ['    print(s)\n', '']);
    for (const [one, two] of [['n', 'n'], ['view n', 'n'], ['n', 'edit n']])
        refuse('K2-ALIAS-002:4', `func main() {\n    var n = 1\n    let m = 2\n    let f = capture(${one}, ${two}) func(): i64 => n\n    print(f())\n    print(m)\n}\n`, [`, ${two})`, ', m)'], { words: ['`n`'] });
    // The captures of one list are held together, in either order.
    const overlap = (captures, change = 'xs.clear()', call = 'f()') => `func main() {\n    var xs: List<String> = list[String("a")]\n    var ys: List<String> = list[String("b")]\n    let v = view xs[0]\n    ${captures} func() {\n        ${change}\n        print(v)\n    }\n    ${call}\n}\n`;
    refuse('K2-BORROW-001:5', overlap('var f = capture(edit xs, view v)'), ['view xs[0]', 'view ys[0]']);
    refuse('K2-BORROW-001:5', overlap('var f = capture(view v, edit xs)'), ['view xs[0]', 'view ys[0]']);
    refuse('K2-BORROW-001:5', overlap('let f = capture(view v, take xs)', 'let gone = take xs', '(take f)()'), ['view xs[0]', 'view ys[0]']);
    refuse('K2-BORROW-001:6', 'func main() {\n    var s = String("a")\n    var more = capture(edit s) func() { s.append("b") }\n    var hold = list[1]\n    hold.add(2)\n    s.append("c")\n    more()\n}\n', ['    s.append("c")\n    more()\n', '    more()\n    s.append("c")\n']);
    refuse('K2-BORROW-004', 'struct H<F> { f: F }\nfunc main() {\n    let z = String("z")\n    var h = H { f: view z }\n    if true {\n        let s = String("a")\n        h.f = view s\n    }\n    print(h.f)\n}\n', ['view s', 'view z']);

    // spec: 7/calling-a-closure-must-respect-its-inferred
    refuse('K2-OWN-001:6', eat + 'func main() {\n    let s = String("a")\n    let once = capture(take s) func() { eat(take s) }\n    (take once)()\n    (take once)()\n}\n', ['    (take once)()\n    (take once)()\n', '    (take once)()\n']);
    refuse('K2-OWN-002:5', eat + 'func main() {\n    let s = String("a")\n    let once = capture(take s) func() { eat(take s) }\n    once()\n}\n', ['    once()', '    (take once)()']);
    refuse('K2-BORROW-002:4', 'func main() {\n    var n = 1\n    let add = capture(edit n) func() { n += 1 }\n    add()\n    print(n)\n}\n', ['let add', 'var add']);
    runs('1 1 3', 'func main() {\n    let s = String("a")\n    let many = capture(take s) func(): u64 => s.byteLength\n    let a = many()\n    let b = many()\n    var n = 1\n    var add = capture(edit n) func() { n += 1 }\n    add()\n    add()\n    print("{a} {b} {n}")\n}\n');

    // spec: 7/func-argtypes-returntype-holds-noncapturing-functions-closures
    runs('3 4 5 6', 'func inc(x: i32): i32 { return x + 1 }\nfunc apply(f: Func<i32, i32>, x: i32): i32 { return f(x) }\nfunc keep<F>(f: F): F { return take f }\nfunc main() {\n    let a = apply(inc, 2)\n    let b = apply(func(x: i32): i32 => x + 2, 2)\n    let k: i32 = 3\n    let held = keep(capture(k) func(x: i32): i32 => x + k)\n    let c = held(2)\n    let f: Func<i32, i32> = inc\n    let d = f(5)\n    print("{a} {b} {c} {d}")\n}\n');
    runs('3', 'func any<F>(f: F): i32 where F: Call<i32> { return f() }\nfunc main() {\n    let k: i32 = 3\n    print(any(capture(k) func(): i32 => k))\n}\n');
    refuse('K2-TYPE-002', 'func apply(f: Func<i32, i32>, x: i32): i32 { return f(x) }\nfunc main() {\n    let k: i32 = 3\n    let c = apply(capture(k) func(x: i32): i32 => x + k, 2)\n}\n', ['capture(k) func(x: i32): i32 => x + k', 'func(x: i32): i32 => x']);
    refuse('K2-EFFECT-001', '@noalloc\nfunc f(k: i32): i32 {\n    let g = capture(k) func(x: i32): i32 => x + k\n    let b = Box(g(1))\n    return g(1)\n}\nfunc main() { }\n', ['    let b = Box(g(1))\n', '']);

    // spec: 7/closures-cannot-be-exported-through-the-c
    const c = 'int apply(int (*f)(int), int x) { return f(x); }\n';
    runs('42', { 'main.kon': 'extern "C" func apply(f: Func<i32, i32>, x: i32): i32\nfunc twice(x: i32): i32 { return x * 2 }\nfunc main() {\n    unsafe { print(apply(twice, 21)) }\n}\n', 'apply.c': c });
    refuse('K2-FFI-001', 'extern "C" func apply(f: Func<i32, i32>, x: i32): i32\nfunc main() {\n    let k: i32 = 2\n    unsafe { print(apply(capture(k) func(x: i32): i32 => x * k, 21)) }\n}\n', ['capture(k) func(x: i32): i32 => x * k', 'func(x: i32): i32 => x * 2']);
    refuse('K2-FFI-001', 'export func give(): Func<i32, i32> { return func(x: i32): i32 => x }\nfunc main() { }\n', ['export func', 'func']);

    // spec: 7/reentrant-or-parallel-invocation-must-honor-view
    refuse('K2-BORROW-001', 'func both<A, B>(a: A, b: B) { }\nfunc main() {\n    var n = 1\n    both(capture(edit n) func() { n += 1 }, capture(edit n) func() { n += 2 })\n}\n', ['capture(edit n) func() { n += 2 }', 'func() { }']);
    refuse('K2-BORROW-001:4', 'func main() {\n    var n = 1\n    var add = capture(edit n) func() { n += 1 }\n    print(n)\n    add()\n}\n', ['    print(n)\n', '']);
    refuse('K2-BORROW-001:4', 'func main() {\n    var n = 1\n    var a = capture(edit n) func() { n += 1 }\n    var b = capture(edit n) func() { n += 2 }\n    let ended = scopedJoin(edit a, edit b)\n}\n', ['    var b = capture(edit n) func() { n += 2 }\n', '    var m = 1\n    var b = capture(edit m) func() { m += 2 }\n']);

    // spec: 7/invalid
    refuse('K2-BORROW-001:4', 'func main() {\n    var value: i32 = 1\n    let closure = capture(edit value) func(): i32 => value\n    let other = edit value\n    print(closure())\n}\n', ['    print(closure())\n', '']);
};
