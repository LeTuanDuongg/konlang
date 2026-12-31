'use strict';
// Sections 1 to 3: files, names, statements, types, inference, aliases, functions, methods and modules.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = ({ refuse, accept, runs, stops, job, finding }) => {
    const main = '\nfunc main() { }\n';

    // spec: 1.1/source-extension-kon-utf-8-input-invalid
    job('text that is not UTF-8', async t => {
        const { main: file } = t.write('func main() { }\n// x\n');
        fs.writeFileSync(file, Buffer.concat([Buffer.from('func main() { }\n// '), Buffer.from([0xc3, 0x28]), Buffer.from('\n')]));
        const said = await t.kon(['check', file]);
        assert.notEqual(said.status, 0, 'accepted');
        assert.match(said.text, /^K2-[A-Z]+-\d+: /, said.text);
    });
    // spec: 1.1/identifiers-an-ascii-letter-or-underscore-followed
    runs('1 2 3', 'func main() {\n    let _a1 = 1\n    let _A1 = 2\n    let z_9 = 3\n    print("{_a1} {_A1} {z_9}")\n}\n');
    refuse('K2-SYN-003:2', 'func main() {\n    let é = 1\n}\n', ['é', 'e']);
    refuse('K2-SYN-003:2', 'func main() {\n    let 1a = 1\n}\n', ['1a', 'a1']);
    // spec: 1.1/keywords-func-let-var-return-if-else
    job('no keyword is a name', async t => {
        const words = ['func', 'let', 'var', 'return', 'if', 'else', 'while', 'for', 'in', 'match', 'break', 'continue', 'defer', 'const', 'struct', 'enum',
            'interface', 'implements', 'where', 'type', 'Self', 'self', 'pub', 'export', 'extern', 'import', 'as', 'view', 'edit', 'take', 'try', 'unsafe', 'true',
            'false', 'none', 'some', 'ok', 'err', 'move', 'capture', 'from', 'when', 'async', 'await'];
        const free = [];
        for (const word of words) {
            const { main: file } = t.write(`func main() {\n    let ${word} = 1\n    print(${word})\n}\n`);
            if ((await t.kon(['check', file])).status === 0) free.push(word);
        }
        // 1.1 lists `from` and `when` too, and a variable may have those names; 26.160 frees the others.
        assert.deepEqual(free, ['match', 'where', 'type', 'export', 'view', 'edit', 'take', 'some', 'ok', 'err', 'move', 'capture', 'from', 'when']);
    });
    // spec: 1.1/line-comments-nested-block-comments-comments-are
    runs('3 7', '/* a /* nested */ still */\nfunc main() {\n    let a = 1 /* here */ + 2 // to the end { "\n    let b = 7 /* two\n    lines */\n    print("{a} {b}")\n}\n');
    refuse('K2-SYN-002:2', 'func main() {\n    let a = 1 /* no line break */ let b = 2\n}\n', ['/* no line break */', '/* a line\nbreak */']);
    // spec: 1.1/literal-forms-decimal-hex-binary-integers-with
    runs('1000 255 5 150 true false é 3 2', `func main() {
    let e: f64 = 1.5e2
    let h = 0xff
    let g = 1_000
    let i = 0b101
    let a: [i64; 3] = [1, 2, 3]
    let l: List<i64> = list[1, 2]
    let n: Option<i64> = none
    let s: Option<i64> = some(1)
    let _o: Result<i64, str> = ok(1)
    let _r: Result<i64, str> = err("no")
    let u: unit = ()
    print("{g} {h} {i} {e} {true} {false} é {a.length} {l.length}")
}
`);
    // spec: 1.1/no-implicit-null-nullable-application-state-uses
    refuse('K2-TYPE-002:2', 'func main() {\n    let a: i64 = none\n}\n', ['i64', 'Option<i64>']);
    refuse('K2-TYPE-002:2', 'func main() {\n    let a: Option<i64> = null\n}\n', ['null', 'none']);
    refuse('K2-TYPE-002:2', 'func main() {\n    let a: *i64 = 0\n    print(1)\n}\n', ['*i64', 'i64']);

    // spec: 1.2/the-v2-grammar-has-no-semicolon-statement, 1.2/multiple-simple-statements-on-one-line-are, 1.2/invalid
    refuse('K2-SYN-001:2', 'func main() {\n    let x = 1; let y = 2\n}\n', ['; ', '\n']);
    refuse('K2-SYN-001:2', 'func main() {\n    let x = 1;\n}\n', [';', '']);
    refuse('K2-SYN-002:2', 'func main() {\n    let x = 1 let y = 2\n}\n', ['1 let', '1\nlet']);
    runs('4 0', 'func f(n: i64): i64 { if n > 3 { return n } return 0 }\nfunc main() {\n    let z: [u8; 2] = [0; 2]\n    let n = f(4)\n    print("{n} {z[1]}")\n}\n');
    // spec: 1.2/a-line-beginning-with-a-binary-operator
    refuse('K2-SYN-003:3', 'func main() {\n    let x = 1\n        + 2\n}\n', ['1\n        + 2', '1 +\n        2']);
    runs('1', 'func main() {\n    let x = list[1]\n        .length\n    print(x)\n}\n');
    runs('3 3', 'func main() {\n    let x = 1 +\n        2\n    let y = (1\n        + 2)\n    print("{x} {y}")\n}\n');
    // spec: 1.2/return-alone-at-end-of-line-returns
    refuse('K2-TYPE-002:2', 'func f(): i64 {\n    return\n    (5)\n}\nfunc main() { }\n', ['return\n    (5)', 'return (\n    5)']);
    runs('a', 'func f(n: i64) {\n    print("a")\n    if n == 1 {\n        return\n    }\n    print("b")\n}\nfunc main() { f(1) }\n');
    // spec: 1.2/an-else-after-an-if-block-must
    runs('b', 'func main() {\n    let n = 2\n    if n == 1 {\n        print("a")\n    }\n    else {\n        print("b")\n    }\n}\n');
    refuse('K2-SYN-003:4', 'func main() {\n    if true { }\n    print("x")\n    else { }\n}\n', ['    print("x")\n', '']);
    // spec: 1.2/line-endings-crlf-and-lf-are-semantically
    runs('3\n1', 'func main() {\r\n    let x = 1 +\r\n        2\r\n    print(x)\r\n    /* a\r\n    b */\r\n    print(1)\r\n}\r\n');
    job('kon fmt writes LF', async t => {
        const { main: file } = t.write('func main() {\r\n    print(1)\r\n}\r\n');
        const said = await t.kon(['fmt', file]);
        assert.equal(said.status, 0, said.text);
        assert.equal(fs.readFileSync(file, 'utf8'), 'func main() {\n    print(1)\n}\n');
    });

    // spec: 1.3/struct-fields-and-enum-variants-are-one
    runs('3', 'struct P {\n    a: i64,\n    b: i64,\n}\nenum E {\n    A,\n    B\n}\nfunc main() {\n    let e = E.B\n    let p = P { a: 1, b: 2 }\n    print(p.a + p.b)\n}\n');
    refuse('K2-SYN-003:2', 'struct P {\n    a: i64,,\n    b: i64\n}' + main, ['a: i64,,', 'a: i64']);
    refuse('K2-SYN-003:2', 'enum E {\n    A,,\n    B\n}' + main, ['A,,', 'A']);
    refuse('K2-SYN-002:2', 'struct P {\n    a: i64 b: i64\n}' + main, ['a: i64 b', 'a: i64\nb']);
    refuse('K2-SYN-003', 'struct P {\n    a: i64\n    func f(view self): i64 { return 1 }\n    b: i64\n}' + main, ['    b: i64\n', '']);
    // spec: 1.3/func-parameter-lists-call-arguments-generic-type
    runs('6 2 2', 'func f(\n    a: i64,\n    b: i64,\n): i64 { return a + b }\nfunc main() {\n    let l = list[\n        1,\n        2,\n    ]\n    let a: [i64; 2] = [\n        1,\n        2,\n    ]\n    let s = f(\n        2,\n        4,\n    )\n    print("{s} {l.length} {a.length}")\n}\n');
    refuse('K2-SYN-003:3', 'func f(a: i64, b: i64) { }\nfunc main() {\n    f(1,, 2)\n}\n', [',,', ',']);
    refuse('K2-SYN-003:3', 'func f(a: i64, b: i64) { }\nfunc main() {\n    f(1 2)\n}\n', ['1 2', '1, 2']);
    // spec: 1.3/struct-field-value-uses-commas-between-initializer
    const pair = 'struct P {\n    a: i64\n    b: i64\n}\n';
    refuse('K2-TYPE-002', pair + 'func main() {\n    let p = P { a: 1 }\n}\n', ['a: 1 ', 'a: 1, b: 2 ']);
    refuse('K2-ALIAS-002', pair + 'func main() {\n    let p = P { a: 1, a: 2, b: 3 }\n}\n', ['a: 2, ', '']);
    refuse('K2-SYN-003', pair + 'func main() {\n    let p = P { a: 1 b: 3 }\n}\n', ['1 b', '1, b']);
    // spec: 1.3/match-arms-are-separated-by-the-end
    const arms = 'func f(n: Option<i64>): i64 {\n    match n {\n        some(x) => { return x }\n        none => { return 0 }\n    }\n}' + main;
    job('a comma after an arm and an arm without braces are taken', async t => {
        for (const form of [arms.replace('x }', 'x },'), arms.replace('{ return 0 }', 'return 0')]) {
            const { main: file } = t.write(form);
            const said = await t.kon(['check', file]);
            assert.equal(said.status, 0, said.text);
        }
    });
    refuse('K2-SYN-003:3', arms.replace('x }', 'x },,'), ['x },,', 'x }']);
    refuse('K2-SYN-003:4', arms.replace('none', 'else'), ['else', 'none']);
    // spec: 1.3/function-calls-use-generic-instantiations-use-type
    refuse('K2-SYN-003:3', 'enum E { A }\nfunc main() {\n    let e = E::A\n}\n', ['::', '.']);
    refuse('K2-SYN-002:3', 'struct W<T> { v: T }\nfunc main() {\n    let w = W[i64] { v: 1 }\n}\n', ['[i64]', '<i64>']);
    // spec: 1.3/alias-member-selects-imported-names-type-name
    refuse('K2-SYN-003:2', { 'main.kon': 'import "m.kon" as m\nfunc main() { print(m::two()) }\n', 'm.kon': 'pub func two(): i64 { return 2 }\n' }, ['::', '.']);
    refuse('K2-SYN-003:2', 'func main() {\n    type N = i64\n}\n', ['    type N = i64\n', '']);

    // spec: 1.4/the-language-retains-v1-precedence-for-arithmetic
    runs('7 1 20 -2 true true 5 2 true', `func main() {
    let a = 1 + 2 * 3
    let b = 10 - 5 - 4
    let c = 1 + 4 << 2
    let d = -5 as i64 + 3
    let e = 1 | 2 == 3
    let f = true || false && false
    let g = 7 & 12 >> 1 ^ 3
    let h = 300 as u8 as i64 / 22
    let i = 1 + 1 < 3 == true
    print("{a} {b} {c} {d} {e} {f} {g} {h} {i}")
}
`);
    refuse('K2-SYN-003', 'func f(a: i64, b: i64, c: i64): bool { return a < b > c }' + main, ['a < b > c', 'a < b < c']);
    refuse('K2-SYN-002:3', 'func main() {\n    var a = 1\n    let b = a = 2\n}\n', ['a = 2', 'a + 2']);
    // The place of a compound assignment is worked out once.
    runs('at\n7 0', 'func at(): u64 {\n    print("at")\n    return 0\n}\nfunc main() {\n    var l: List<i64> = list[5, 0]\n    l[at()] += 2\n    print("{l[0]} {l[1]}")\n}\n');
    // What does not fit stops; `@wraps` says that it is meant to wrap.
    stops('integer overflow', 'func f(a: u8): u8 { return a + 1 }\nfunc main() { print(f(255)) }\n');
    runs('0 -9223372036854775808 255', '@wraps\nfunc f(a: u8, b: i64, c: f64): (u8, i64, u8) { return (a + 1, b + 1, c as u8) }\nfunc main() {\n    let t = f(255, 9223372036854775807, 1000.0)\n    print("{t.0} {t.1} {t.2}")\n}\n');

    // spec: 2.1/str-is-a-static-nul-terminated-utf
    refuse('K2-TYPE-002:2', 'func f(s: str): String {\n    let o: String = s\n    return take o\n}' + main, ['= s', '= String(s)']);
    refuse('K2-TYPE-002:2', 'func main() {\n    let l: List<i64> = [1, 2]\n}\n', ['= [', '= list[']);
    refuse('K2-FRONTEND-001:3', 'func main() {\n    var s = "a"\n    s.append("b")\n}\n', ['"a"', 'String("a")']);
    // spec: 2.1/the-v1-runtime-s-lifetime-ownership-principles
    refuse('K2-OWN-001', 'struct P {\n    a: String\n    b: String\n}\nfunc main() {\n    let p = P { a: String("a"), b: String("b") }\n    let a = take p.a\n    print(p.a)\n}\n', ['print(p.a)', 'print(p.b)']);
    stops('index out of bounds', 'func f(l: view List<i64>, i: u64): i64 { return l[i] }\nfunc main() { print(f(list[1], 1)) }\n'.replace('f(list[1], 1)', 'g()').replace('func main', 'func g(): i64 {\n    let l = list[1]\n    return f(l, 1)\n}\nfunc main'));

    // spec: 2.2/let-name-expression-binds-once-var-name, 2.3/let-forbids-reassignment-through-that-binding-var
    refuse('K2-BORROW-002:3', 'func main() {\n    let a = 1\n    a = 2\n}\n', ['let', 'var']);
    refuse('K2-BORROW-002:3', 'func main() {\n    let l = list[1]\n    l.add(2)\n}\n', ['let', 'var']);
    refuse('K2-OWN-002:3', 'func main() {\n    let a = String("a")\n    let b = a\n    print(b)\n}\n', ['= a', '= take a']);
    // spec: 2.2/optional-annotations-let-name-type-expression-var
    refuse('K2-SYN-003:1', 'func f(a): i64 { return 1 }' + main, ['(a)', '(a: i64)']);
    refuse('K2-SYN-003:1', 'struct S { a }' + main, ['a }', 'a: i64 }']);
    refuse('K2-TYPE-002:1', 'func f() { return 1 }' + main, ['f()', 'f(): i64']);
    // spec: 2.2/unsuffixed-integers-default-to-i64-floats-default
    refuse('K2-TYPE-002:4', 'func main() {\n    let a = 1\n    let c: i64 = a\n    let b: i32 = a\n}\n', ['i32', 'i64']);
    refuse('K2-TYPE-002:4', 'func main() {\n    let a = 1.0\n    let c: f64 = a\n    let b: f32 = a\n}\n', ['f32', 'f64']);
    refuse('K2-CONST-001:2', 'func main() {\n    let a: u8 = 256\n}\n', ['256', '255']);
    refuse('K2-TYPE-002:3', 'func main() {\n    let a: i32 = 1\n    let b: i64 = a\n}\n', ['= a', '= a as i64']);
    refuse('K2-TYPE-002:3', 'func main() {\n    let a = 1\n    let b: f64 = a\n}\n', ['= a', '= a as f64']);
    // spec: 2.2/empty-and-list-require-an-expected-element, 2.2/invalid
    refuse('K2-TYPE-001:2', 'func main() {\n    let l = list[]\n}\n', ['l = list[]', 'l: List<i64> = list[]']);
    refuse('K2-TYPE-001:2', 'func main() {\n    let l = []\n}\n', ['l = []', 'l: [i64; 0] = []']);
    refuse('K2-TYPE-002:2', 'func main() {\n    let l = list[1, "a"]\n}\n', ['"a"', '2']);
    refuse('K2-TYPE-002:3', 'func main() {\n    var age = 20\n    age = "twenty"\n}\n', ['"twenty"', '21']);
    // spec: 2.2/generic-arguments-are-inferred-deterministically-from-expected
    refuse('K2-TYPE-002:3', 'func none_of<T>(): u64 { return 0 }\nfunc main() {\n    print(none_of())\n}\n', ['none_of())', 'none_of<i64>())']);
    refuse('K2-TYPE-002:3', 'func same<T>(a: T, b: T): T where T: Copy { return a }\nfunc main() {\n    print(same(1, true))\n}\n', ['true', '2']);
    // spec: 0/static-types, 2.2/there-is-no-any-dynamic-type-implicit
    refuse('K2-TYPE-002:1', 'func f(a: any) { }' + main, ['any', 'i64']);
    refuse('K2-TYPE-002:2', 'func main() {\n    let b: Box<i64> = 1\n}\n', ['= 1', '= Box(1)']);
    refuse('K2-TYPE-002:3', 'func main() {\n    let s = String("1")\n    let n = s as i64\n}\n', ['s as', '1 as']);

    // spec: 2.3/approved-2026-11-06-track-b-core
    refuse('K2-OWN-002:4', 'struct P { a: i64 }\nfunc main() {\n    let p = P { a: 1 }\n    let q = p\n    print(p.a + q.a)\n}\n', ['struct P {', 'struct P implements Copy {']);
    refuse('K2-TYPE-002:1', 'struct P implements Copy { a: String }' + main, ['String', 'i64']);
    refuse('K2-OWN-002:4', 'struct W<T> { v: T }\nfunc main() {\n    let p = W { v: String("a") }\n    let q = p\n}\n', ['String("a")', '1']);
    // spec: 2.3/x-is-an-unprojected-named-local-variable, 2.3/explicit-return-take-x-remains-permitted-as
    runs('n n', 'func f(): String {\n    let n = String("n")\n    return n\n}\nfunc g(n: String): String { return take n }\nfunc main() { \n    let a = f()\n    let b = g(f())\n    print("{a} {b}")\n}\n');
    refuse('K2-OWN-002:2', 'struct P { a: String }\nfunc f(p: P): String { return p.a }' + main, ['return p.a', 'return take p.a']);
    // spec: 2.3/the-function-s-declared-return-type-is
    refuse('K2-TYPE-002:3', 'func f(): Option<String> {\n    let n = String("n")\n    return n\n}' + main, ['return n', 'return some(take n)']);
    // spec: 2.3/x-is-initialized-and-has-not-been, 2.3/all-control-flow-paths-independently-satisfy-ownership
    refuse('K2-OWN-001:3', 'func f(n: String, b: bool): String {\n    if b { let t = take n }\n    return n\n}' + main, ['take n', 'view n']);
    // spec: 2.3/no-outstanding-view-or-edit-borrow-conflicts
    refuse('K2-BORROW-001', 'struct V { s: view String }\nfunc f(n: String): (String, u64) {\n    let v = V { s: view n }\n    return (take n, v.s.byteLength)\n}' + main, ['(take n, v.s.byteLength)', '(take n, 1)']);
    // spec: 2.3/no-pending-defer-block-in-an-active
    refuse('K2-OWN-004:3', 'func f(n: String): String {\n    defer { print(n) }\n    return n\n}' + main, ['print(n)', 'print(1)']);
    // spec: 2.3/the-transfer-is-purely-affine-without-hidden
    accept('@noalloc\nfunc f(n: String): String { return n }' + main);
    // spec: 2.3/take-applied-to-an-initialized-copy-place
    runs('1 1', 'func main() {\n    let a = 1\n    let b = take a\n    print("{a} {b}")\n}\n');
    refuse('K2-TYPE-002:1', 'func f(s: view String): String { return take s }' + main, ['take s', 's.clone()']);
    refuse('K2-SYN-003:3', 'func g(): String { return String("a") }\nfunc main() {\n    let a = take g()\n}\n', ['take g()', 'g()']);
    // spec: 2.3/must-reject
    const holder = 'struct Holder { name: String }\nfunc main() {\n    let a = String("a")\n';
    refuse('K2-OWN-002:4', holder + '    let h = Holder { name: a }\n}\n', ['name: a', 'name: take a']);
    refuse('K2-OWN-002:4', holder + '    let h = some(a)\n}\n', ['(a)', '(take a)']);
    refuse('K2-OWN-002:4', holder + '    let h = list[a]\n}\n', ['[a]', '[take a]']);
    // spec: 2.3/automatic-cleanup-follows-deterministic-reverse-initialization-order
    // Drops of the language say nothing, so `defer` shows the order; attack suites count the frees.
    runs('2 1\n2 1\n2 1', 'func out(n: i64): Option<i64> {\n    if n > 1 { return none }\n    return some(n)\n}\nfunc f(n: i64): Option<i64> {\n    var said = String("")\n    for i in 0..3 {\n        defer { print("2 1") }\n        if i == 0 { continue }\n        if i == 1 { let x = try out(n) }\n        break\n    }\n    return none\n}\nfunc main() {\n    let a = f(1)\n    defer { print("2 1") }\n}\n');

    // spec: 2.4/a-type-alias-gives-an-existing-type, 2.4/semantic-checking-expands-aliases-before-type-equality
    runs('3', 'type Names = List<String>\nfunc count(n: view List<String>): u64 { return n.length }\nfunc main() {\n    var n: Names = list["a", "b"]\n    n.add(String("c"))\n    let m: List<String> = take n\n    print(count(m))\n}\n');
    refuse('K2-OWN-002:4', 'type Names = List<String>\nfunc main() {\n    let n: Names = list["a"]\n    let m = n\n}\n', ['= n', '= take n']);
    // spec: 2.4/a-visible-alias-of-a-struct-can
    const walker = 'pub struct Wish {\n    pub run: bool\n    pub steps: i64\n}\npub type Aim = Wish\n';
    const goals = 'import "walker.kon" as walker\ntype Goal = walker.Wish\nfunc main() {\n    let previous = Goal { run: false, steps: 3 }\n    let next = Goal { run: true, ..previous }\n    let other = walker.Aim { run: false, ..next }\n    print("{next.run} {next.steps} {other.run} {other.steps}")\n}\n';
    runs('true 3 false 3', { 'main.kon': goals, 'walker.kon': walker });
    // spec: 2.4/type-alias-t-u-typeexpression-permits-generic
    accept('type Pairs<T, U> = List<(T, U)>\nfunc main() {\n    let p: Pairs<i64, bool> = list[(1, true)]\n}\n');
    refuse('K2-GEN-001:1', 'type Pairs<T, U> = List<T>' + main, ['<T, U>', '<T>']);
    refuse('K2-SYN-002:1', 'type Pairs<T> = List<T> where T: Copy' + main, [' where T: Copy', '']);
    // spec: 2.4/aliases-do-not-affect-nominal-identity-type
    runs('5', 'struct P {\n    a: i64\n    func get(view self): i64 { return self.a }\n}\ntype Q = P\nfunc main() {\n    let q: Q = P { a: 5 }\n    let p: P = take q\n    print(p.get())\n}\n');
    // spec: 2.4/alias-expansion-must-terminate, 2.4/invalid
    refuse('K2-ALIAS-001:1', 'type Loop = Box<Loop>' + main, ['Box<Loop>', 'Box<i64>']);
    refuse('K2-ALIAS-001', 'type A = List<B>\ntype B = Option<A>' + main, ['Option<A>', 'Option<i64>']);
    refuse('K2-ALIAS-002:2', 'type Count = i32\ntype Count = u32' + main, ['type Count = u32', 'type Many = u32']);
    for (const [at, other] of [[1, 'struct Count { a: i64 }'], [1, 'enum Count { A }'], [1, 'interface Count { func f(view self) }'], [2, 'struct Count { a: i64 }']])
        refuse(`K2-ALIAS-002:${at}`, (at === 1 ? `type Count = i32\n${other}` : `${other}\ntype Count = i32`) + main, ['type Count', 'type Many']);
    // spec: 2.4/visibility-pub-type-permits-imported-code-to
    refuse('K2-TYPE-002', { 'main.kon': 'import "m.kon" as m\nfunc main() {\n    let n: m.N = 1\n}\n', 'm.kon': 'type N = i64\n' }, ['type N', 'pub type N']);
    refuse('K2-ALIAS-002', { 'main.kon': 'import "m.kon" as m\nfunc f(n: view m.N) { }\nfunc main() { }\n', 'm.kon': 'struct S { a: i64 }\npub type N = S\n' }, ['struct S', 'pub struct S']);
    // spec: 2.4/a-type-declaration-has-no-runtime-initializer
    refuse('K2-TYPE-002:3', 'type N = i64\nfunc main() {\n    let n = N\n}\n', ['= N', '= 1']);
    refuse('K2-SYN-003:1', 'export type N = i64' + main, ['export ', '']);

    // spec: 3.1/func-name-params-type-the-type-annotation
    refuse('K2-TYPE-002:3', 'func f() { }\nfunc main() {\n    let a: i64 = f()\n}\n', ['f() { }', 'f(): i64 { return 1 }']);
    runs('a', 'func main(): i32 {\n    print("a")\n    return 0\n}\n');
    refuse('K2-TYPE-002:1', 'func main(n: i64) { }\n', ['n: i64', ''], { words: ['no parameters', '`func main(): i32`'] });
    refuse('K2-TYPE-002:1', 'func main(): i64 { return 0 }\n', ['i64', 'i32']);
    // A shader's entry takes what its stage gives it.
    accept('@compute(64, 1, 1)\nfunc main(gid: u32, out: EditSlice<f32>) { }\n');
    const gpu = name => fs.readFileSync(path.join(__dirname, '../../../gpu', name), 'utf8');
    accept({ 'main.kon': 'import "tile.kon" as tile\n@autotune(4, 8)\nfunc main<const N: u64>(t: tile.Program<N>, a: ViewSlice<f32>, out: EditSlice<f32>) {\n    var to = take out\n    let shape = tile.Shape { rows: 8, columns: 8 }\n    t.store(t.load(a, shape, 0, 0), edit to, shape, 0, 0)\n}\n',
        'tile.kon': gpu('tile.kon'), 'shader.kon': gpu('shader.kon') });
    // A module that is imported has no entry point.
    runs('3', { 'main.kon': 'import "m.kon" as m\nfunc main() { print(m.main(2)) }\n', 'm.kon': 'pub func main(n: i64): i64 { return n + 1 }\n' });
    // spec: 3.1/every-reachable-path-in-a-non-unit
    refuse('K2-TYPE-002', 'func f(n: i64): i64 {\n    if n > 1 { return n }\n}' + main, ['return n }', 'return n }\n    return 0']);
    refuse('K2-TYPE-002:1', 'func f(n: i64): i64 {\n    n\n}' + main, ['    n\n', '    return n\n']);
    // spec: 3.1/parameters-are-immutable-bindings-by-default-an
    refuse('K2-BORROW-002:1', 'func f(n: i32) { n += 1 }' + main, ['(n', '(var n']);
    runs('1', 'func f(var n: i32) { n += 1 }\nfunc main() {\n    let n: i32 = 1\n    f(n)\n    print(n)\n}\n');
    // spec: 3.1/default-and-named-arguments-are-described-in
    refuse('K2-SYN-003:1', 'func f(n: i64...) { }' + main, ['...', '']);
    // spec: 3.1/recursion-is-supported-backend-resource-and-stack
    runs('120', 'func f(n: i64): i64 {\n    if n < 2 { return 1 }\n    return n * f(n - 1)\n}\nfunc main() { print(f(5)) }\n');

    // spec: 3.2/a-struct-or-enum-declaration-contains-data
    refuse('K2-SYN-003', 'struct P { a: i64 }\nimpl P {\n    func f(view self) { }\n}' + main, ['impl P {\n    func f(view self) { }\n}', '']);
    refuse('K2-SYN-003', 'struct P { a: i64 }\nfunc P.f(view self) { }' + main, ['func P.f(view self) { }', '']);
    // spec: 3.2/the-first-parameter-of-a-method-is
    refuse('K2-SYN-003:3', 'struct P {\n    a: i64\n    func f(view self: Self) { }\n}' + main, [': Self', '']);
    runs('3', 'struct P {\n    a: i64\n    func make(n: i64): Self { return P { a: n } }\n}\nfunc main() { print(P.make(3).a) }\n');
    refuse('K2-CALL-001:7', 'struct P {\n    a: i64\n    func make(n: i64): i64 { return n }\n}\nfunc main() {\n    let p = P { a: 1 }\n    print(p.make(3))\n}\n', ['p.make', 'P.make']);
    // spec: 3.2/player-heal-20-translates-to-a-checked
    const player = 'struct Player {\n    name: String\n    hp: i64\n    func heal(edit self, n: i64) { self.hp += n }\n    func alive(view self): bool { return self.hp > 0 }\n    func consume(take self): String { return take self.name }\n}\nfunc make(): Player { return Player { name: String("A"), hp: 1 } }\n';
    runs('true A A', player + 'func main() {\n    var p = make()\n    p.heal(2)\n    let a = p.alive()\n    let n = (take p).consume()\n    let m = make().consume()\n    print("{a} {n} {m}")\n}\n');
    refuse('K2-BORROW-002', player + 'func main() {\n    let p = make()\n    p.heal(2)\n}\n', ['let p', 'var p']);
    refuse('K2-OWN-002', player + 'func main() {\n    let p = make()\n    let n = p.consume()\n}\n', ['p.consume', '(take p).consume']);
    refuse('K2-OWN-001', player + 'func main() {\n    let p = make()\n    let n = (take p).consume()\n    print(p.alive())\n}\n', ['    print(p.alive())\n', '']);
    // spec: 3.2/methods-are-private-to-their-declaring-module
    refuse('K2-TYPE-002', { 'main.kon': 'import "m.kon" as m\nfunc main() {\n    let p = m.make()\n    p.f()\n}\n', 'm.kon': 'pub struct P {\n    a: i64\n    func f(view self) { }\n}\npub func make(): P { return P { a: 1 } }\n' }, ['    func f', '    pub func f']);
    runs('2', { 'main.kon': 'import "m.kon" as m\nfunc main() {\n    var p = m.make()\n    p.a += 1\n    print(p.a)\n}\n', 'm.kon': 'pub struct P { a: i64 }\npub func make(): P { return P { a: 1 } }\n' });
    refuse('K2-TYPE-002', { 'main.kon': 'import "m.kon" as m\nfunc f(p: view m.P) { }\nfunc main() { }\n', 'm.kon': 'struct P {\n    a: i64\n    pub func f(view self) { }\n}\n' }, ['struct P', 'pub struct P']);
    // spec: 3.2/approved-clarification-a-private-implementation-may
    const named = 'pub interface Named { func size(view self): i64 }\npub struct P implements Named {\n    a: i64\n    func size(view self): i64 { return self.a }\n}\npub func make(): P { return P { a: 4 } }\n';
    runs('4', { 'main.kon': 'import "m.kon" as m\nfunc f<T>(t: view T): i64 where T: m.Named { return t.size() }\nfunc main() {\n    let p = m.make()\n    print(f(p))\n}\n', 'm.kon': named });
    refuse('K2-TYPE-002:4', { 'main.kon': 'import "m.kon" as m\nfunc main() {\n    let p = m.make()\n    print(p.size())\n}\n', 'm.kon': named }, ['    func size', '    pub func size']);
    // spec: 3.2/foo-bar-resolves-an-inherent-declared-method
const both = 'interface Named { func size(view self): i64 }\nstruct P implements Named {\n    a: i64\n    func size(view self): i64 { return self.a }\n}\n';
    runs('4 4', both + 'func f<T>(t: view T): i64 where T: Named { return t.size() }\nfunc main() {\n    let p = P { a: 4 }\n    let n = p.size()\n    let m = f(p)\n    print("{n} {m}")\n}\n');
    finding('3.2: `Interface.method(view value)` is not there: "`Named` is not defined here"', () =>
        refuse('K2-TYPE-002', both + 'func main() {\n    let p = P { a: 4 }\n    print(Named.size(view p))\n}\n', ['Named.size(view p)', 'p.size()']));
    // spec: 0/no-silent-owner-copies-or-allocations, 3.2/for-free-functions-a-formal-view-t, 3.4/explicit-edit, 3.4/explicit-ownership-everywhere, 3.4/invalid
    const three = 'struct Player { hp: i64 }\nfunc inspect(p: view Player) { print(p.hp) }\nfunc change(p: edit Player) { p.hp += 1 }\nfunc consume(p: Player) { print(p.hp) }\nfunc main() {\n    var p = Player { hp: 1 }\n';
    runs('1\n2\n9', three + '    inspect(p)\n    change(edit p)\n    consume(take p)\n    consume(Player { hp: 9 })\n}\n');
    refuse('K2-CALL-001:7', three + '    change(p)\n}\n', ['change(p)', 'change(edit p)']);
    refuse('K2-OWN-002:7', three + '    consume(p)\n}\n', ['consume(p)', 'consume(take p)']);
    refuse('K2-CALL-001:7', three + '    inspect(take p)\n}\n', ['inspect(take p)', 'inspect(p)']);
    refuse('K2-BORROW-002:7', three.replace('var p', 'let p') + '    change(edit p)\n}\n', ['let p', 'var p']);
    // spec: 3.3/import-relative-path-kon-as-alias-is
    refuse('K2-TYPE-002:3', { 'main.kon': 'import "a/m.kon" as m\nfunc main() {\n    m.two()\n}\n', 'a/m.kon': 'func two() { }\n' }, ['func two', 'pub func two']);
    runs('2', { 'main.kon': 'import "a/m.kon" as m\nfunc main() { print(m.two()) }\n', 'a/m.kon': 'import "../b/n.kon" as n\npub func two(): i64 { return n.two() }\n', 'b/n.kon': 'pub func two(): i64 { return 2 }\n' });
    refuse('K2-SYN-003:1', 'export extern "C" func labs(n: i64): i64' + main, ['export ', '']);

    // spec: 3.4/goal, 3.4/read-only-auto-loan
    // A value an expression makes is held for the call (26.14); it is never lent as `edit`.
    refuse('K2-SYN-003', 'func g(): List<i64> { return list[1] }\nfunc f(l: edit List<i64>): u64 { return l.length }\nfunc main() {\n    var l = list[1]\n    print(f(edit g()))\n}\n', ['f(edit g())', 'f(edit l)']);
    refuse('K2-TYPE-002', 'func f(n: view i64): i64 { return n }\nfunc main() {\n    let n: i32 = 1\n    print(f(n))\n}\n', ['n: i32', 'n: i64']);
    // spec: 3.4/generic-capability-resolution-revision-1-4
    refuse('K2-OWN-002:4', 'func use<T>(x: T): i64 { return 1 }\nfunc main() {\n    let s = String("a")\n    print(use(s))\n}\n', ['use(s)', 'use(take s)']);
    runs('1 a', 'func use<T>(x: T): i64 { return 1 }\nfunc main() {\n    let s = String("a")\n    let n = use(view s)\n    print("{n} {s}")\n}\n');
    // spec: 3.4/ordering-and-overlap
    runs('1\n2\n3', 'func say(n: i64): i64 {\n    print(n)\n    return n\n}\nfunc three(a: i64, b: i64, c: i64) { }\nfunc main() { three(say(1), say(2), say(3)) }\n');
    refuse('K2-BORROW-001:4', 'func f(a: edit List<i64>, b: view List<i64>) { }\nfunc main() {\n    var l = list[1]\n    f(edit l, l)\n}\n', ['f(edit l, l)', 'f(edit l, list[2])']);
    // spec: 3.4/debug-release-invariant
    refuse('K2-FFI-001:3', 'extern "C" func puts(s: *u8): i32\nfunc main() {\n    unsafe { puts("a") }\n}\n', ['    unsafe { puts("a") }\n', '']);
    refuse('K2-TYPE-002:3', 'func f(s: view String) { }\nfunc g(s: str) {\n    f(s)\n}' + main, ['    f(s)\n', '']);
};
