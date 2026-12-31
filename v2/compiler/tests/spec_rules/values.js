'use strict';
// 26.14 temporaries, clone and two-phase arguments; 26.15 `from`, float bits and worded syntax errors; 26.16 `if` as a value and `try`.
module.exports = ({ refuse, accept, runs, stops, job, finding }) => {
    const main = body => 'func main() {\n    ' + body.replace(/\n/g, '\n    ') + '\n}\n';

    // spec: 26.14/a-value-an-expression-makes-a-call
    const bag = 'struct Bag {\n    n: i64\n    items: List<String>\n    func size(view self): i64 { return self.n }\n    func first(view self): view String from self { return view self.items[0] }\n}\n' +
        'func bag(n: i64): Bag {\n    print("make {n}")\n    return Bag { n: n, items: list[String("a")] }\n}\nfunc num(n: i64): i64 {\n    print("num {n}")\n    return n\n}\nfunc count(a: i64, b: view Bag, c: i64): i64 { return a * 100 + b.n * 10 + c }\n';
    runs('make 3\n3\nnum 1\nmake 2\nnum 3\n123', bag + main('print(bag(3).size())\nprint(count(num(1), bag(2), num(3)))'));
    refuse('K2-BORROW-004', bag + main('let kept = bag(5).first()\nprint(kept)'), ['let kept = bag(5).first()', 'let held = bag(5)\n    let kept = held.first()']);

    // spec: 26.202/what-has-it
    runs('1 9 3 3', main('let a: List<i32> = list[1, 2, 3]\nvar b = a.clone()\nb[0] = 9\nprint("{a[0]} {b[0]} {b.length} {b.capacity}")'));
    refuse('K2-TYPE-002:4', 'struct File { name: String }\n' + main('let a: List<File> = list[]\nlet b = a.clone()'), ['List<File> = list[]', 'List<String> = list[String("a")]']);

    // spec: 26.14/two-phase-arguments-a-copy-value-read
    const walker = 'struct W {\n    speed: i64\n    at: i64\n    name: String\n}\nfunc shift(w: edit W, by: i64) {\n    w.speed = 0\n    w.at += by\n}\nfunc label(w: edit W, name: view String) { w.at = 0 }\n';
    const made = 'var w = W { speed: 4, at: 1, name: String("w") }\n';
    runs('5 0', walker + main(made + 'shift(edit w, w.speed)\nprint("{w.at} {w.speed}")'));
    refuse('K2-BORROW-001:13', walker + main(made + 'label(edit w, view w.name)'), ['view w.name', 'String("x")']);

    // spec: 26.14/a-type-mismatch-at-an-argument-a
    const named = ['`str`', '`i64`'];
    const take = 'struct P { s: str }\nfunc f(s: str) { }\n';
    for (const [line, good] of [['f(n)', 'f("a")'], ['let s: str = n', 'let s: str = "a"'], ['t = n', 't = "b"'], ['let p = P { s: n }', 'let p = P { s: "a" }']])
        refuse('K2-TYPE-002:6', take + main(`let n: i64 = 1\nvar t = "a"\n${line}`), [line, good], { words: ['type: expected `str`, found `i64`'] });
    refuse('K2-TYPE-002:1', 'func f(n: i64): str { return n }\nfunc main() { }\n', ['return n', 'return "a"'], { words: ['type: expected `str`, found `i64`'] });
    refuse('K2-TYPE-002:4', main('let n: i64 = 1\nlet s = "a"\nlet both = n + s'), ['n + s', 'n + n'], { words: named });
    refuse('K2-TYPE-002:3', main('let n: i64 = 1\nif n { }'), ['if n {', 'if n == 1 {'], { words: ['`i64`'] });
    refuse('K2-TYPE-002:2', main('let n = nothing'), ['nothing', '1'], { words: ['`nothing`'] });
    refuse('K2-FRONTEND-001:3', main('let s = String("a")\nlet n = s.fly()'), ['s.fly()', 's.byteLength'], { words: ['`fly`', '`String`'] });

    // spec: 26.15/from-is-a-word-only-directly-after
    runs('3 4', 'struct R { from: i64 }\nfunc one(from: view List<i64>): view i64 from from { return view from[0] }\n' + main('let from = 3\nlet r = R { from: from + 1 }\nlet xs: List<i64> = list[r.from]\nlet got = one(xs)\nprint("{from} {got}")'));

    // spec: 26.15/the-price, 26.15/the-same-nan-is-seen-by-simdbits, 26.15/frombits-and-loading-keep-the-bits-they
    // The four kinds of build are asked by attack_fourth.js too (nan-1 to nan-5); here zero stays unknown to the compiler.
    const four = { modes: [[], ['--fast-dev'], ['--kon-opt'], ['--release']] };
    runs('true true true true\n4290772992 4290772992 18444492273895866368 4290772992\nnan nan\nfalse false true false', 'import "std/sys.kon" as sys\nimport "std/simd.kon" as simd\n' +
        main('let k = sys.argumentCount() as u32 - 1\nlet z = f32.fromBits(0x80000000 + k)\nlet i = f32.fromBits(0x7F800000 + k)\nlet s = f32.fromBits(1 + k)\nlet w = f64.fromBits(0x7FEFFFFFFFFFFFFF + k as u64)\n' +
            'let a = z.bits() == 0x80000000\nlet b = i.bits() == 0x7F800000\nlet c = s.bits() == 1\nlet d = w.bits() == 0x7FEFFFFFFFFFFFFF\nprint("{a} {b} {c} {d}")\n' +
            'let n = f32.fromBits(0x7FC00001 + k)\nlet m = f64.fromBits(0x7FF8000000000009 + k as u64)\nlet lanes = simd.F32x4 { v: [n, n, n, n] }\nlet nb = n.bits()\nlet more = (n + 1.0).bits()\nlet mb = m.bits()\nlet all = lanes.bits().v\nlet lb = all[2]\nprint("{nb} {more} {mb} {lb}")\nprint("{n} {m}")\nlet e = n == n\nlet l = n < 1.0\nlet ne = n != n\nlet g = n >= n\nprint("{e} {l} {ne} {g}")'),
        four);

    // spec: 26.15/outside-the-guarantee-bytes-copied-as-a
    // Raw memory gives the bits as they are.
    runs('2143289345 4290772992', main('var xs: List<f32> = list[f32.fromBits(0x7FC00001)]\nvar raw: u32 = 0\nunsafe { raw = *(xs.data() as *u32) }\nlet read = xs[0].bits()\nprint("{raw} {read}")'), four);

    // spec: 26.15/syntax-errors-keep-k2-syn-003-and
    for (const [line, good, ...words] of [
        ['let while = 1', 'let whale = 1', 'while'],
        ['let x = if true { 1 }', 'let x = if true { 1 } else { 2 }', 'else'],
        ['print("{[n]}")', 'print("{n}")', 'inside `{...}`'],
        ['print("\\q")', 'print("\\n")', '\\n'],
        ['print("open)', 'print("open")', 'quote']])
        refuse('K2-SYN-003:3', main(`let n = 1\n${line}`), [line, good], { words });

    // spec: 26.16/if-c-a-else-b-is-an
    runs('-1 0 1 7 b\ndrop', 'func pick(n: i64): i64 { return if n < 0 { -1 } else if n == 0 { 0 } else { 1 } }\nfunc id(n: i64): i64 { return n }\nfunc early(s: String, keep: bool): String {\n    let t = if keep { take s } else { return String("b") }\n    return t\n}\n' +
        main('let a = pick(-4)\nlet b = pick(0)\nlet c = pick(9)\nlet d = id(if c == 1 { 7 } else { 8 })\nlet s = early(String("a"), false)\nprint("{a} {b} {c} {d} {s}")\nif a < 0 { print("drop") }'));
    refuse('K2-TYPE-002', main('let n: i64 = 1\nlet x = if n { 1 } else { 2 }'), ['if n {', 'if n > 0 {']);
    refuse('K2-TYPE-002', main('let x = if true { 1 } else { "a" }'), ['"a"', '2']);
    refuse('K2-TYPE-002', 'func f(b: bool): i64 {\n    let x = if b { return 1 } else { return 2 }\n    return 3\n}\nfunc main() { }\n', ['else { return 2 }', 'else { 2 }']);
    refuse('K2-SYN-003:2', main('let x = if true { 1 }'), ['{ 1 }', '{ 1 } else { 2 }'], { words: ['else'] });
    refuse('K2-OWN-001:5', 'func f(b: bool) {\n    let s = String("a")\n    let n = String("n")\n    let t = if b { take s } else { take n }\n    print(s)\n}\nfunc main() { }\n', ['print(s)', 'print(t)']);
    job('fmt of an if value', async tools => {
        const { main: file } = tools.write('func main() {\n    let x = if true { 1 } else { 2 }\n}\n');
        const said = await tools.kon(['fmt', '--stdout', file]);
        if (!said.text.includes('    let x = if true { 1 } else { 2 }\n')) throw Error(said.text);
    });

    // spec: 26.16/try-x-where-x-is-result-t, 26.16/the-failure-path-is-then-return-err
    const parts = 'struct Low { n: i64 }\nstruct Other { n: i64 }\nstruct High {\n    n: i64\n    func from(e: Low): High {\n        print("from {e.n}")\n        return High { n: e.n + 1 }\n    }\n}\nfunc low(bad: bool): Result<i64, Low> {\n    if bad { return err(Low { n: 1 }) }\n    return ok(5)\n}\n' +
        'func high(bad: bool): Result<i64, High> {\n    errdefer { print("cleanup") }\n    defer { print("end") }\n    let n = try low(bad)\n    return ok(n * 2)\n}\n';
    runs('from 1\nend\ncleanup\n2\nend\n10', parts + main('match high(true) { ok(n) => { print(n) }\n err(e) => { print(e.n) } }\nmatch high(false) { ok(n) => { print(n) }\n err(e) => { print(e.n) } }'));
    refuse('K2-TYPE-002', parts.replace('func from(e: Low)', 'func from(e: Other)') + main('print(1)'), ['from(e: Other)', 'from(e: Low)'], { words: ['from'] });
    refuse('K2-ALIAS-002', 'struct Low { n: i64 }\nstruct High {\n    n: i64\n    func from(e: Low): High { return High { n: 1 } }\n    func from(e: Low): High { return High { n: 2 } }\n}\nfunc main() { }\n');
    // One hop: Low to Mid to High is not looked for.
    refuse('K2-TYPE-002', 'struct Low { n: i64 }\nstruct Mid {\n    n: i64\n    func from(e: Low): Mid { return Mid { n: 1 } }\n}\nstruct High {\n    n: i64\n    func from(e: Mid): High { return High { n: 2 } }\n}\nfunc low(): Result<i64, Low> { return ok(1) }\nfunc high(): Result<i64, High> { return ok(try low()) }\nfunc main() { }\n', ['Result<i64, Low> {', 'Result<i64, Mid> {']);
};
