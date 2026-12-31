'use strict';
// Sections 8 and 9 (conditions, match, try, branch facts, text), and what 19, 21 and 25 say of them.
module.exports = ({ refuse, accept, runs, stops, finding }) => {
    const main = '\nfunc main() { }\n';

    // spec: 8.1/if-condition-else-if-else-while-condition
    refuse('K2-TYPE-002:2', 'func f(n: i64): i64 {\n    if n { return 1 }\n    return 0\n}' + main, ['if n', 'if n != 0']);
    refuse('K2-TYPE-002:2', 'func f(n: i64) {\n    while n { }\n}' + main, ['while n', 'while n != 0']);
    refuse('K2-SYN-003:2', 'func f(n: i64) {\n    if n == 1 return\n}' + main, ['return', '{ return }']);
    refuse('K2-TYPE-002:1', 'func f(n: i64): i64 {\n    if n == 1 { return 1 } else { print(n) }\n}' + main, ['print(n)', 'return n']);
    refuse('K2-FLOW-001:3', 'func f(): i64 {\n    return 1\n    print(2)\n}' + main, ['    print(2)\n', '']);
    refuse('K2-FLOW-001:4', 'func main() {\n    for i in 0..3 {\n        break\n        print(i)\n    }\n}\n', ['        break\n', '']);
    accept('func f(): i64 {\n    while true { return 1 }\n}' + main);
    refuse('K2-TYPE-002:1', 'func f(n: i64): i64 {\n    while true {\n        if n == 1 { break }\n        return 1\n    }\n}' + main, ['break', 'return 2']);
    // A block at the end of a function or of a closure: accepted when its body returns on every way, refused when one does not.
    const ends = 'import "std/region.kon" as region\nimport "std/atomic_tx.kon" as tx\nimport "std/outside.kon" as outside\nstruct Cell { v: i64 }\nstruct Page { depth: i64 }\n@builder("shut")\nfunc open(p: edit Page) { p.depth += 1 }\n' +
        'func shut(p: edit Page) { p.depth -= 1 }\nfunc now(): i64 with clock: view outside.Clock { return clock.unix() }\n';
    const blocks = [['unsafe', body => `unsafe {\n${body}\n    }`, 'i64', 'n'], ['region', body => `region r: Cell {\n${body}\n    }`, 'i64', 'n'],
        ['handle', body => `handle clock = outside.manualClock(n) {\n${body}\n    }`, 'i64', 'now()'], ['builder', body => `open(edit page) {\n${body}\n    }`, 'i64', 'n'],
        ['transaction', body => `transaction n {\n        n += 1\n${body}\n    }`, 'Result<i64, i64>', 'err(n)'],
        ['region in unsafe', body => `unsafe {\n    region r: Cell {\n${body}\n    }\n    }`, 'i64', 'n'],
        ['handle in region', body => `region r: Cell {\n    handle clock = outside.manualClock(n) {\n${body}\n    }\n    }`, 'i64', 'now()']];
    for (const [name, block, type, value] of blocks) {
        const first = name === 'builder' ? '    var page = Page { depth: 0 }\n' : name === 'transaction' ? '    var n = start\n' : '';
        const parameter = name === 'transaction' ? 'start' : 'n';
        const code = `${first}    ${block(`        if n > 3 { return ${value} } else { print(1) }`)}`;
        for (const program of [`${ends}func f(${parameter}: i64): ${type} {\n${code}\n}${main}`, `${ends}func main() {\n    let f = func(${parameter}: i64): ${type} {\n${code}\n    }\n    let _ = f(4)\n}\n`])
            refuse('K2-TYPE-002', program, ['print(1)', `return ${value}`], { words: ['ends without `return`'] });
    }
    refuse('K2-TYPE-002', 'struct Page { depth: i64 }\n@builder("shut")\nfunc open(p: edit Page): bool { return p.depth > 0 }\nfunc shut(p: edit Page) { }\nfunc f(n: i64): i64 {\n    var page = Page { depth: n }\n    open(edit page) { return 1 }\n}' + main,
        ['{ return 1 }', '{ return 1 }\n    return 0'], { words: ['ends without `return`'] });
    refuse('K2-FLOW-001:6', 'import "std/region.kon" as region\nstruct Cell { v: i64 }\nfunc f(n: i64): i64 {\n    region r: Cell { return n }\n\n    return 0\n}' + main, ['    return 0\n', '']);

    // spec: 8.2/match-value-is-an-expression-or-a, 19/match-arm-result-typing-is-contextually-determined
    const message = 'enum Message {\n    Quit\n    Count(i64)\n    Text(String)\n}\n';
    runs('quit 3 hi', message + 'func say(m: view Message): String {\n    return match m {\n        Message.Quit => { String("quit") }\n        Message.Count(n) => {\n            let twice = n * 2\n            "{twice}"\n        }\n        Message.Text(w) => { w.clone() }\n    }\n}\nfunc main() {\n    let q = Message.Quit\n    let c = Message.Count(1)\n    let t = Message.Text(String("hi"))\n    let a = say(q)\n    let b = say(c)\n    let d = say(t)\n    print("{a} {b} {d}")\n}\n'.replace('n * 2', 'n + 2'));
    const pick = 'func f(o: Option<i64>): i64 {\n    let x = match o {\n        some(n) => { n }\n        none => { 0 }\n    }\n    return x\n}' + main;
    refuse('K2-TYPE-002', pick.replace('{ 0 }', '{ true }'), ['true', '0']);
    refuse('K2-TYPE-002:3', pick.replace('{ n }', '{ x = n }'), ['x = n', 'n']);
    // spec: 8.2/match-must-be-exhaustive-for-known-enum
    const three = 'enum E {\n    A\n    B\n    C\n}\n';
    refuse('K2-MATCH-001:7', three + 'func f(e: view E): i64 {\n    match e {\n        E.A => { return 1 }\n        E.B => { return 2 }\n    }\n}' + main, ['        E.B => { return 2 }\n', '        _ => { return 2 }\n'], { words: ['C'] });
    refuse('K2-MATCH-002:9', three + 'func f(e: view E): i64 {\n    match e {\n        other => { return 1 }\n        E.B => { return 2 }\n    }\n}' + main, ['        E.B => { return 2 }\n', '']);
    refuse('K2-MATCH-002', three + 'func f(e: view E): i64 {\n    match e {\n        A => { return 1 }\n        E.B => { return 2 }\n        _ => { return 3 }\n    }\n}' + main, ['        A =>', '        E.A =>'], { words: ['E.A'] });
    refuse('K2-MATCH-003', three + 'func f(e: view Option<E>): i64 {\n    match e {\n        some(A) => { return 1 }\n        _ => { return 3 }\n    }\n}' + main, ['some(A)', 'some(E.A)']);
    refuse('K2-MATCH-003', three + 'func f(e: view Option<E>, n: i64): i64 {\n    match e {\n        some(A) when n > 1 => { return 1 }\n        _ => { return 3 }\n    }\n}' + main, ['some(A)', 'some(other)']);
    // spec: 8.2/pattern-binding-on-an-owned-non-copy
    const held = message + 'func eat(s: String) { }\nfunc f(m: Message) {\n    match m {\n        Message.Text(w) => { eat(take w) }\n        _ => { }\n    }\n}' + main;
    refuse('K2-CALL-001', held, ['match m', 'match take m']);
    refuse('K2-OWN-001', message + 'func f(m: Message): u64 {\n    match take m {\n        Message.Text(w) => { print(w) }\n        _ => { }\n    }\n    match m {\n        Message.Text(w) => { return w.byteLength }\n        _ => { return 0 }\n    }\n}' + main, ['match take m', 'match view m']);
    runs('2', 'func f(): Option<List<i64>> { return some(list[1]) }\nfunc main() {\n    var o = f()\n    match edit o {\n        some(edit n) => { n.add(1) }\n        none => { }\n    }\n    match o {\n        some(n) => { print(n.length) }\n        none => { }\n    }\n}\n');
    // A number too is lent, and a value that is not lent has no `edit` parts.
    const five = 'func f(): Option<i64> { return some(4) }\nfunc main() {\n    var o = f()\n    match edit o {\n        some(edit n) => { n += 1 }\n        none => { }\n    }\n    match o {\n        some(n) => { print(n) }\n        none => { }\n    }\n}\n';
    runs('5', five);
    refuse('K2-TYPE-002:5', five.replace('match edit o', 'match o'), ['match o {\n        some(edit', 'match edit o {\n        some(edit']);
    // spec: 8.2/a-guard-when-condition-runs-in-a, 8.2/automatic-guard-effect-inference-decision-2, 25.3/a-when-guard-with-a-mutating-call
    // spec: 25.5/automatic-interprocedural-effect-inference-for-when-pattern
    const guard = (func, call) => `extern "C" func abs(n: i32): i32\nvar\nfunc inner(n: i64): bool { ${func} }\nfunc ask(n: i64): bool { return inner(n) }\nfunc f(o: Option<i64>, l: edit List<i64>): i64 {\n    match o {\n        some(n) when ${call} => { return 1 }\n        _ => { return 2 }\n    }\n}\n`.replace('var\n', '') + 'func add(l: edit List<i64>): bool {\n    l.add(1)\n    return true\n}' + main;
    accept(guard('return n > 50', 'ask(n)'));
    refuse('K2-GUARD-002', guard('print(n)\n    return true', 'ask(n)'), ['print(n)\n    ', '']);
    refuse('K2-GUARD-001', guard('return true', 'add(edit l)'), ['when add(edit l)', 'when ask(n)']);
    refuse('K2-GUARD-003', guard('let s = list[1]\n    return s.length > 0', 'ask(n)'), ['let s = list[1]\n    return s.length > 0', 'return true']);
    refuse('K2-GUARD-004', guard('unsafe { return abs(1) > 0 }', 'ask(n)'), ['unsafe { return abs(1) > 0 }', 'return true']);
    refuse('K2-MATCH-001', 'func f(o: Option<i64>): i64 {\n    match o {\n        some(n) when n > 1 => { return 1 }\n        some(n) when n < 2 => { return 3 }\n        none => { return 2 }\n    }\n}' + main, [' when n < 2', '']);
    // spec: 8.2/use-type-variant-for-constructors-and-case
    refuse('K2-TYPE-002', three + 'func main() {\n    let e = A\n}\n', ['= A', '= E.A']);
    refuse('K2-MATCH-002', three + 'func f(e: view E): i64 {\n    match e {\n        B => { return 1 }\n        _ => { return 2 }\n    }\n}' + main, ['        B', '        E.B']);

    // spec: 8.3/try-expression-unwraps-ok-t-or-some, 21/try-is-result-option-propagation-never-an
    const read = 'func read(n: i64): Result<i64, str> {\n    if n < 0 { return err("below") }\n    return ok(n)\n}\n';
    runs('asked\n4\nasked\nbelow', read + 'func ask(n: i64): Result<i64, str> {\n    print("asked")\n    return read(n)\n}\nfunc twice(n: i64): Result<i64, str> {\n    let x = try ask(n)\n    return ok(x * 2)\n}\nfunc show(r: Result<i64, str>) {\n    match r {\n        ok(n) => { print(n) }\n        err(e) => { print(e) }\n    }\n}\nfunc main() {\n    show(twice(2))\n    show(twice(-1))\n}\n');
    refuse('K2-TYPE-002', read + 'func f(): Result<i64, i64> {\n    let x = try read(1)\n    return ok(x)\n}' + main, ['Result<i64, i64>', 'Result<i64, str>']);
    refuse('K2-TYPE-002', read + 'func f(): Option<i64> {\n    let x = try read(1)\n    return some(x)\n}' + main, ['let x = try read(1)', 'let x = 1']);
    refuse('K2-TYPE-002', 'func f(): Option<i64> {\n    let x = try 1\n    return some(x)\n}' + main, ['try 1', '1']);
    refuse('K2-TYPE-002', read + 'func f(): i64 { return try read(1) }' + main, ['f(): i64 { return try read(1) }', 'f(): Result<i64, str> { return read(1) }']);
    stops('index out of bounds', 'func at(l: view List<i64>, i: u64): Result<i64, str> { return ok(l[i]) }\nfunc f(): Result<i64, str> {\n    let l = list[1]\n    let x = try at(l, 5)\n    return ok(x)\n}\nfunc main() { print(f().isErr()) }\n');

    // spec: 8.4/to-use-the-value-prefer-the-pattern
    runs('4', 'func main() {\n    let o: Option<i64> = some(4)\n    if some(n) = o { print(n) }\n}\n');
    // spec: 8.4/canonical-issome-isnone-and-isok-iserr-are
    runs('true false true false 4 4 no', read + 'func main() {\n    let o: Option<i64> = some(4)\n    let r = read(4)\n    let bad = read(-1)\n    let a = o.isSome()\n    let b = o.isNone()\n    let c = r.isOk()\n    let d = r.isErr()\n    let e = o.unwrap()\n    let f = r.unwrap()\n    let g = bad.unwrapError()\n    print("{a} {b} {c} {d} {e} {f} {g}")\n}\n'.replace('{g}', 'no'));
    stops('unwrap', 'func f(n: i64): Option<i64> {\n    if n > 1 { return some(n) }\n    return none\n}\nfunc main() { print(f(1).unwrap()) }\n');
    // spec: 8.4/refinement-facts-hold-only-for-a-stable, 8.4/any-optimization-based-on-refinement-must-be
    stops('unwrap', 'func change(o: edit Option<i64>) { o = none }\nfunc main() {\n    var o: Option<i64> = some(4)\n    if o.isSome() {\n        change(edit o)\n        print(o.unwrap())\n    }\n}\n');
    refuse('K2-TYPE-002', 'func change(o: edit Option<i64>) { o = none }\nfunc main() {\n    var o: Option<i64> = some(4)\n    if o.isSome() {\n        change(edit o)\n        let n: i64 = o\n        print(n)\n    }\n}\n', ['        change(edit o)\n', '']);
    refuse('K2-TYPE-002', 'func f(b: bool): i64 {\n    var o: Option<i64> = some(4)\n    if o.isNone() { return 0 }\n    if b { o = none }\n    let n: i64 = o\n    return n\n}' + main, ['    if b { o = none }\n', '']);
    // spec: 8.4/an-owned-option-t-may-be-explicitly
    refuse('K2-OWN-002', 'func f(o: Option<String>): String {\n    if o.isSome() { return o.unwrap() }\n    return String("")\n}' + main, ['return o.unwrap()', 'return (take o).unwrap()']);
    refuse('K2-FRONTEND-001:2', 'func f(o: view Option<String>): String {\n    if o.isSome() { return o.unwrap() }\n    return String("")\n}' + main, ['return o.unwrap()', 'return String("a")']);

    // spec: 9/only-scalar-values-and-types-implementing-the
    runs('n p n', 'struct P implements Show {\n    a: i64\n    func toText(view self): String { return String("p") }\n}\nfunc main() {\n    let n = String("n")\n    let p = P { a: 1 }\n    let s = "{n} {p} {n}"\n    print(s)\n}\n');
    refuse('K2-IFACE-001', 'struct P { a: i64 }\nfunc main() {\n    let p = P { a: 1 }\n    print("{p}")\n}\n', ['"{p}"', '"{p.a}"']);
    // spec: 9/the-expression-inside-is-a-path-a
    const inside = what => refuse('K2-SYN-003:5', 'func g(): i64 { return 1 }\nfunc f(): Option<i64> {\n    var n = 1\n    let o: Option<i64> = some(1)\n    print("{' + what + '}")\n    return some(n)\n}' + main, [`"{${what}}"`, '"{n + 1}"']);
    for (const what of ['n = 2', 'edit n', 'unsafe { n }', 'try o', 'g(take n)', 'await g()', 'if true { 1 } else { 2 }']) inside(what);
    runs('1 2', 'func g(): i64 { return 1 }\nfunc main() { print("{g()} {g() + 1}") }\n');
    // spec: 9/print-value-is-the-standardized-stdlib-printing
    runs('a\nb\np\n1\n1.5\ntrue\nb', 'struct P implements Show {\n    a: i64\n    func toText(view self): String { return String("p") }\n}\nfunc main() {\n    let b = String("b")\n    let p = P { a: 1 }\n    print("a")\n    print(b)\n    print(p)\n    print(1)\n    print(1.5)\n    print(true)\n    print(b)\n}\n');
    // spec: 9/multi-line-raw-text
    runs('a {n} \\n "\n\n    b', 'func main() {\n    print("""\n        a {n} \\n "\n  \n            b\n        """)\n}\n');
    refuse('K2-SYN-003', 'func main() {\n    print("""\n        a\n      b\n        """)\n}\n', ['      b\n', '        b\n']);
    refuse('K2-SYN-003', 'func main() {\n    print("""a\n        b\n        """)\n}\n', ['"""a', '"""']);
    refuse('K2-SYN-003', 'func main() {\n    print("""\n        b """)\n}\n', ['b """', 'b\n        """']);
    refuse('K2-SYN-003', 'func main() {\n    print("""\n        b\n}\n');

    // spec: 9.1/konlang-keeps-no-hidden-copy-allocation-or
    accept('struct P { name: String }\n@noalloc\nfunc f(p: view P, l: view List<i64>): u64 { return p.name.byteLength + l.length }' + main);
    refuse('K2-TYPE-002', 'struct P {\n    a: i64\n    func size(view self): i64 { return 1 }\n}\nfunc f(p: view P): i64 { return p.size }' + main, ['p.size', 'p.size()']);
    // spec: 9.1/a-string-list-box-map-new-or
    for (const [what, plain] of [['let x = String("a")', 'let x = "a"'], ['let x = list[1]', 'let x = [1]'], ['let x = Box(1)', 'let x = 1'], ['s.append("a")', 's.clear()'], ['let x = "{s}"', 'let x = s.byteLength']])
        refuse('K2-EFFECT-001', `@noalloc\nfunc f(s: edit String) {\n    ${what}\n}` + main, [what, plain]);

    // spec: 19/this-compact-ebnf-pins-the-main-v2, 19/physical-line-endings-and-automatic-newline-tokens, 19/the-final-statement-before-is-terminated-by
    runs('3', 'func f(): i64 { return 3 }\nfunc main() { print(f()) }\n');
    refuse('K2-SYN-002', 'func main() { let a = 1 print(a) }\n', ['1 print', '1\nprint']);
    // spec: 19/module-level-type-aliases-are-single-declarations
    refuse('K2-SYN-003', 'struct P {\n    a: i64\n    type T = i64\n}' + main, ['    type T = i64\n', '']);
    refuse('K2-SYN-003', 'enum E {\n    A\n    func f(view self) { }\n    B\n}' + main, ['    B\n', '']);
    refuse('K2-ALIAS-002', 'struct P {\n    a: i64\n    func f(view self) { }\n    func f(edit self) { }\n}' + main, ['(edit self)', '(edit self, n: i64)']);
    // spec: 19/an-implements-clause-is-part-of-a
    refuse('K2-SYN-003', 'interface A { func f(view self) }\ninterface B implements A { func g(view self) }' + main, [' implements A', '']);
    // spec: 19/struct-literal-occurs-in-expression-context-only
    refuse('K2-SYN-002:3', 'struct P implements Copy { a: bool }\nfunc main() {\n    if P { a: true }.a { print(1) }\n}\n', ['P { a: true }.a', '(P { a: true }).a']);
    // spec: 19/is-generic-syntax-only-in-a-syntactically
    runs('true true 2', 'struct F<const N: u64> { a: [u8; N] }\nfunc less(a: f64, b: f64): bool { return a < 0.0 && a > -b }\nfunc main() {\n    let a = less(-1.0, 2.0)\n    let x = 1\n    let y = 2\n    let b = (x < y) == true\n    let f = F<(4 >> 1)> { a: [0; 2] }\n    print("{a} {b} {f.a.length}")\n}\n');
    // spec: 19/if-some-x-result-and-ok-and
    runs('4 2', read + 'enum E {\n    A(i64)\n    B\n}\nfunc main() {\n    let r = read(4)\n    let e = E.A(2)\n    if ok(x) = r {\n        if E.A(y) = e { print("{x} {y}") }\n    }\n}\n');
    // spec: 19/take-takes-a-syntactically-valid-named-place, 25.1/consuming-method-receiver-take-p-consume-reject
    const bag = 'struct Bag {\n    name: String\n    func eat(take self): String { return take self.name }\n}\nfunc main() {\n    let b = Bag { name: String("a") }\n';
    refuse('K2-SYN-003:7', bag + '    let n = take b.eat()\n}\n', ['take b.eat()', '(take b).eat()']);
    refuse('K2-OWN-002:7', bag + '    let n = b.eat()\n}\n', ['b.eat()', '(take b).eat()']);
    runs('a', bag + '    let n = take b.name\n    print(n)\n}\n');
    // spec: 19/the-type-or-const-grammar-is-resolved
    refuse('K2-TYPE-002', 'struct F<T, const N: u64> { a: [T; N] }\nfunc f(a: view F<2, u8>) { }' + main, ['F<2, u8>', 'F<u8, 2>']);

    // spec: 21/func-is-canonical-the-v2-compiler-does, 25.5/canonical-returntype-enforced-throughout-rejecting-legacy-returntype
    refuse('K2-SYN-003:1', 'fn f() { }' + main, ['fn', 'func']);
    refuse('K2-SYN-003:1', 'func f() -> i64 { return 1 }' + main, [' ->', ':']);
    // spec: 21/var-describes-a-mutable-binding-not-a
    refuse('K2-TYPE-002:3', 'func main() {\n    var a = 1\n    a = "x"\n}\n', ['"x"', '2']);
    // spec: 21/no-implicit-heap-allocation-to-convert-str
    refuse('K2-TYPE-002', 'func f(l: view List<i64>) { }\nfunc main() {\n    let a: [i64; 1] = [1]\n    f(a)\n}\n', ['a: [i64; 1] = [1]', 'a = list[1]']);
    refuse('K2-TYPE-002', 'func eat(s: String) { }\nfunc f(s: str) { eat(s) }' + main, ['eat(s)', 'eat(String(s))']);
    // spec: 21/method-calls-may-borrow-a-receiver-implicitly
    refuse('K2-CALL-001', 'func add(l: edit List<i64>) { l.add(1) }\nfunc main() {\n    var l = list[1]\n    l.add(2)\n    add(l)\n}\n', ['add(l)', 'add(edit l)']);
    // spec: 21/for-item-in-list-does-not-consume
    runs('1 2', 'func main() {\n    var l = list[1]\n    for n in l { }\n    for edit n in l { n += 1 }\n    print("{l.length} {l[0]}")\n}\n');
    refuse('K2-BORROW-001', 'func main() {\n    var l = list[1]\n    for edit n in l { l.add(2) }\n}\n', ['l.add(2)', 'n = 2']);
    // spec: 21/default-map-set-key-access-is-explicit
    refuse('K2-TYPE-002', 'func f(m: view Map<i64, i64>): i64 { return m[1] }' + main, ['return m[1]', 'return 1']);

    // spec: 25.1/for-an-initialized-place-p-of-a, 25.1/owning-function-argument-use-take-p-reject, 25.1/new-local-binding-let-q-take-p
    // spec: 25.1/reassignment-replacement-q-take-p-reject, 25.1/struct-or-enum-payload-bag-value-take, 25.1/option-result-payload-some-take-p-ok
    // spec: 25.1/closure-owning-capture-capture-take-p-reject, 25.3/invalid
    for (const form of ['use(#)', 'let q = #', 'q0 = #', 'let q = Bag { value: # }', 'let q = E.A(#)', 'let q = some(#)', 'let _q: Result<String, i64> = ok(#)', 'let q = capture(#) func() { print(1) }'])
        refuse('K2-OWN-002:6', `struct Bag { value: String }\nenum E { A(String) }\nfunc use(s: String) { }\nfunc f(p: String) {\n    var q0 = String("")\n    ${form.replace('#', 'p')}\n}` + main, [form.replace('#', 'p'), form.replace('#', 'take p')]);
    // spec: 25.1/owned-return-of-local-return-p-or, 25.5/safe-implicit-move-on-return-rule-formalized
    accept('func f(p: String): String { return p }\nfunc g(p: String): String { return take p }' + main);
    finding('25.3: `return x` in a generic function is refused, though it is said to be valid for every `T`', () =>
        refuse('K2-OWN-002:1', 'func id<T>(x: T): T { return x }' + main, ['return x', 'return take x']));
    // spec: 25.1/owned-return-of-projection-field-return-take
    refuse('K2-OWN-002', 'struct Bag { value: String }\nfunc f(p: Bag): String { return p.value }' + main, ['return p.value', 'return take p.value']);
    // spec: 25.1/owned-pattern-destructuring-match-take-p-non
    refuse('K2-OWN-001', 'func f(p: Option<String>) {\n    match take p {\n        some(s) => { print(s) }\n        none => { }\n    }\n    print(p.isSome())\n}' + main, ['match take p', 'match p']);
    // spec: 25.1/fresh-owning-expressions-string-x-makeplayer-list
    runs('a b 1', 'func use(s: String): String { return s }\nfunc main() {\n    var l: List<String> = list[String("a"), String("b")]\n    let a = use(l.remove(0))\n    let b = use(l.pop().unwrap())\n    l = list[String("c")]\n    print("{a} {b} {l.length}")\n}\n');

    // spec: 25.2/an-aggregate-origin-summary-is-a-mapping, 25.3/valid-if-proven, 25.5/field-sensitive-origin-mapping-from-a-b
    const two = 'struct Config { id: i64 }\nstruct Two {\n    left: view Config\n    right: view Config\n}\nfunc both(a: view Config, b: view Config): Two from (a, b) { return Two { left: a, right: b } }\nfunc main() {\n    var a = Config { id: 1 }\n    var b = Config { id: 2 }\n    let t = both(a, b)\n';
    refuse('K2-BORROW-001:11', two + '    a.id = 5\n    print(t.left.id)\n}\n', ['t.left.id', 'b.id']);
    // spec: 25.2/last-use-shortening-of-a-s-view
    refuse('K2-BORROW-001:11', two + '    a.id = 5\n    print(t.right.id)\n    print(t.left.id)\n}\n', ['    print(t.right.id)\n    print(t.left.id)\n', '']);
};
