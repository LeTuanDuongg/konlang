'use strict';
// Section 6: generics, interfaces, constants and inference.
module.exports = ({ refuse, accept, runs, finding }) => {
    const main = '\nfunc main() { }\n';

    // spec: 6.1/generic-parameters-are-nominal-type-parameters-with
    runs('4 1 24', 'struct W<T> { v: T }\nfunc size<T>(w: view W<T>): u64 { return sizeOf<T>() }\nfunc main() {\n    let a = W<i32> { v: 1 }\n    let b = W<bool> { v: true }\n    let c = W<[i64; 3]> { v: [1, 2, 3] }\n    let x = size(a)\n    let y = size(b)\n    let z = size(c)\n    print("{x} {y} {z}")\n}\n');
    refuse('K2-TYPE-002', 'struct W<T> { v: T }\nfunc main() {\n    let a = W<i32> { v: 1 }\n    let b: W<i64> = a\n}\n', ['W<i64>', 'W<i32>']);
    // spec: 6.1/code-inside-a-generic-function-may-use
    refuse('K2-TYPE-002:1', 'func f<T>(a: T, b: T): T { return a + b }' + main, ['<T>(a: T, b: T): T', '(a: i64, b: i64): i64']);
    refuse('K2-FRONTEND-001:5', 'struct P {\n    a: i64\n    func size(view self): i64 { return 1 }\n}\nfunc f<T>(a: view T): i64 { return a.size() }\nfunc main() { print(f(P { a: 1 })) }\n', ['<T>(a: view T)', '(a: view P)']);
    // spec: 6.1/generic-recursion-specialization-explosion-must-have-finite
    refuse('K2-CONST-001:4', 'struct W<T> { v: T }\nfunc f<T>(a: T, n: i64): i64 {\n    if n == 0 { return 0 }\n    return f(W<T> { v: take a }, n - 1)\n}\nfunc main() { print(f(1, 3)) }\n', ['f(W<T> { v: take a }, n - 1)', 'f(take a, n - 1)']);
    // spec: 6.1/generic-instantiation-must-preserve-precise-ownership-drop
    accept('struct W<T> { v: T }\n@noalloc\nfunc f<T>(w: W<T>): T { return take w.v }\n@noalloc\nfunc g(w: W<String>): String { return f(take w) }' + main);
    refuse('K2-OWN-002', 'struct W<T> { v: T }\nfunc main() {\n    let a = W { v: String("a") }\n    let b = a\n    let c = a.v\n}\n'.replace('    let c = a.v\n', ''), ['String("a")', '1']);

    // spec: 6.2/interface-defines-required-method-signatures-a-type
    const named = 'interface Named {\n    func size(view self): i64\n}\nfunc f<T>(t: view T): i64 where T: Named { return t.size() }\n';
    const p = 'struct P implements Named {\n    a: i64\n    func size(view self): i64 { return self.a }\n}\nfunc main() {\n    let p = P { a: 3 }\n    print(f(p))\n}\n';
    runs('3', named + p);
    refuse('K2-IFACE-001', named + p.replace(' implements Named', ''), ['struct P', 'struct P implements Named']);
    refuse('K2-IFACE-001', named + p.replace('(view self): i64 { return self.a }', '(view self): i32 { return 1 }').replace('print(f(p))', ''), ['i32', 'i64']);
    refuse('K2-IFACE-001', named + p.replace('(view self): i64 { return self.a }', '(edit self): i64 { return 1 }').replace('print(f(p))', ''), ['edit self', 'view self']);
    refuse('K2-SYN-003', named + p + 'impl Named for i64 { }\n', ['impl Named for i64 { }\n', '']);
    // spec: 6.2/struct-name-implements-interfacea-interfaceb-and-enum
    runs('5 7', named + 'interface Big { func big(view self): bool }\nenum E implements Named, Big {\n    A\n    B\n    func size(view self): i64 { return 5 }\n    func big(view self): bool { return true }\n}\nstruct W<T> implements Named where T: Named {\n    v: T\n    func size(view self): i64 { return self.v.size() + 2 }\n}\nfunc main() {\n    let e = E.A\n    let w = W<E> { v: E.B }\n    let a = f(e)\n    let b = f(w)\n    print("{a} {b}")\n}\n');
    // A required method is the type's to write; one with a body need not be written.
    refuse('K2-IFACE-001', 'interface Named {\n    func size(view self): i64\n}\nstruct P implements Named { a: i64 }' + main, ['): i64\n}', '): i64 { return 1 }\n}']);
    // spec: 6.2/required-interface-methods-are-implemented-as-ordinary
    const two = 'interface A { func size(view self): i64 }\ninterface B { func size(view self): i32 }\nstruct P implements A, B {\n    a: i64\n    func size(view self): i64 { return 1 }\n}' + main;
    refuse('K2-IFACE-001', two, ['i32', 'i64']);
    // spec: 6.2/the-coherence-rule-allows-the-type-to
    refuse('K2-ALIAS-002', named + p.replace('implements Named', 'implements Named, Named'), ['Named, Named', 'Named']);
    // spec: 6.2/generic-constraints-use-where-t-show-equal
    refuse('K2-IFACE-001', 'struct P implements Show {\n    a: i64\n    func toText(view self): String { return String("p") }\n}\nfunc f<T>(a: view T) where T: Show + Equal { }\nfunc main() {\n    let p = P { a: 1 }\n    f(p)\n}\n', ['Show + Equal', 'Show']);
    // spec: 6.2/built-in-interfaces-include-copy-clone-26
    refuse('K2-TYPE-002:1', 'struct P implements Copy { a: Box<i64> }' + main, [' implements Copy', '']);
    refuse('K2-TYPE-002:1', 'struct P<T> implements Copy { a: T }' + main, [' implements Copy', '']);
    refuse('K2-IFACE-001', 'func f<T>(a: view T) where T: Equal { }\nstruct P { a: i64 }\nfunc main() {\n    let p = P { a: 1 }\n    f(p)\n}\n', ['f(p)', 'f(p.a)']);
    accept('func f<T>(a: T) where T: Copy + Equal + Order + Hash + Show { }\nfunc main() { f(1) }\n');
    // spec: 6.2/equal-and-hash-must-agree-on-equality
    refuse('K2-TYPE-002', 'struct P derive(Copy, Clone) { a: i64 }\nfunc f(a: P, b: P): bool { return a == b }' + main, ['derive(Copy, Clone)', 'derive(Copy, Equal)']);
    refuse('K2-TYPE-002', 'struct P derive(Copy, Equal) { a: i64 }\nfunc f(a: P, b: P): bool { return a < b }' + main, ['Equal)', 'Equal, Order)']);
    refuse('K2-TYPE-002', 'enum E {\n    A\n    B(i64)\n}\nfunc f(a: view E, b: view E): bool { return a == b }' + main, ['B(i64)', 'B']);
    // spec: 26.141/and
    // spec: 26.141/the-order-is-that-of-the-bytes
    runs('true true true true false', 'func main() {\n    let a = String("Bình")\n    let b: str = "Chi"\n    print("{a < b} {a <= "Bình"} {"Z" < "a"} {"an" < "anh"} {"ă" < "z"}")\n}\n');
    // spec: 26.141/order
    runs('-1 true', 'func least<T>(a: T, b: T): bool where T: Order { return a.compare(b) < 0 }\nstruct W derive(Order) { name: String }\nfunc main() {\n    let one: str = "a"\n    let first = one.compare("b")\n    let a = W { name: String("a") }\n    let b = W { name: String("b") }\n    let less = least(take a, take b)\n    print("{first} {less}")\n}\n');
    // spec: 26.141/a-text-and-something-else
    refuse('K2-TYPE-002', 'func f(name: str): bool { return name < 3 }' + main, ['name < 3', 'name < "3"']);
    refuse('K2-TYPE-002', 'struct P implements Copy { a: i64 }\nfunc f(a: P, b: P): P { return a + b }' + main, ['a + b', 'a']);
    // spec: 6.2/name-conflicts-and-interface-qualification-follow-3
    refuse('K2-IFACE-001', named + 'struct P implements Named {\n    a: i64\n}\nfunc size(p: view P): i64 { return 1 }' + main, [' implements Named', '']);

    // spec: 6.3/const-name-integralorbooltype-constexpression-is-evaluated-and
    runs('12 true', 'const A: i64 = 3 * 4\nconst B: bool = A > 2 && !false\nfunc main() { print("{A} {B}") }\n');
    refuse('K2-TYPE-002:1', 'const A: String = String("a")' + main, ['A: String = String("a")', 'A: i64 = 1']);
    refuse('K2-SYN-003:2', 'func main() {\n    const A: i64 = 1\n}\n', ['const', 'let']);
    refuse('K2-TYPE-002:3', 'const A: i64 = 1\nfunc main() {\n    A = 2\n}\n', ['    A = 2\n', '']);
    refuse('K2-SYN-003:1', 'struct W<const N: f64> { a: i64 }' + main, ['f64', 'u64']);
    // spec: 6.3/module-float-constants-an-f32-or-f64
    runs('-1.25 0.125', 'const SPEED: f64 = -1.25\npub const RATE: f32 = 0.125\nfunc main() { print("{SPEED} {RATE}") }\n');
    runs('2.5', 'const SPEED: f64 = 1.0 + 1.5\nfunc main() { print(SPEED) }\n');
    refuse('K2-TYPE-002', 'const SPEED: f32 = 1.0\nfunc f(): f64 { return SPEED }' + main, ['SPEED: f32', 'SPEED: f64']);
    // spec: 6.3/the-pure-evaluator-admits-literals-named-already, 6.3/negative-gates
    runs('8 8 44', 'const S: u64 = sizeOf<i64>()\nconst L: u64 = alignOf<f64>()\nconst C: u8 = 300 as u8\nfunc main() { print("{S} {L} {C}") }\n');
    refuse('K2-UNSAFE-001:2', 'extern "C" func abs(n: i32): i32\nconst A: i32 = abs(-1)' + main, ['abs(-1)', '1']);
    refuse('K2-CONST-001', 'func f(): i64 { return 1 }\nconst A: i64 = f()' + main, ['func f', 'const func f']);
    refuse('K2-CONST-001', 'const func f(n: i64): i64 { return f(n + 1) }\nconst A: i64 = f(1)' + main, ['return f(n + 1)', 'return n']);
    refuse('K2-CONST-001', 'const A: i64 = 1 / 0' + main, ['1 / 0', '1 / 1']);
    refuse('K2-CONST-001', 'const A: i64 = B\nconst B: i64 = A' + main, ['B: i64 = A', 'B: i64 = 1']);
    // spec: 6.3/t-count-requires-a-nonnegative-value-representable
    refuse('K2-CONST-001', 'const N: i64 = -1\nfunc f(a: [u8; N]) { }' + main, ['= -1', '= 1']);
    refuse('K2-TYPE-002', 'func f(a: [u8; 3]) { }\nfunc main() { f([1, 2]) }\n', ['[1, 2]', '[1, 2, 3]']);
    // spec: 6.3/the-standard-library-may-expose-additional-const
    accept('struct Buffer<T, const Count: u64> { data: [T; Count] }\nfunc f(): Buffer<i32, 3> { return Buffer<i32, 3> { data: [1, 2, 3] } }' + main);
    refuse('K2-TYPE-002', 'struct Buffer<T, const Count: u64> { data: [T; Count] }\nfunc f(): Buffer<i32, 3> { return Buffer<i32, 3> { data: [1, 2] } }' + main, ['[1, 2]', '[1, 2, 3]']);
    // spec: 6.3/neither-const-nor-specialization-may-create-an
    accept('const N: u64 = 3\nstruct B<const C: u64> { data: [u8; C] }\n@noalloc\nfunc f(b: view B<N>): u8 { return b.data[0] }' + main);

    // spec: 6.4/generic-inference-operates-on-resolved-unique-candidate
    runs('3', 'func count<T>(values: view List<T>): u64 { return values.length }\nfunc main() {\n    let data = list[1, 2, 3]\n    print(count(data))\n}\n');
    refuse('K2-TYPE-002', 'func pair<T>(a: T, b: T) { }\nfunc main() {\n    let a: i32 = 1\n    let b: i64 = 1\n    pair(a, b)\n}\n', ['a: i32', 'a: i64']);
    // spec: 6.4/value-generics-const-n-infer-from-exactly
    runs('3', 'func f<const N: u64>(a: view [u8; N]): u64 { return N }\nfunc main() {\n    let a: [u8; 3] = [1, 2, 3]\n    print(f(a))\n}\n');
    refuse('K2-GEN-001', 'func f<const N: u64>(): u64 { return N }\nfunc main() { print(f()) }\n', ['f())', 'f<3>())']);
    refuse('K2-IFACE-001', 'func f<T>(a: view T) where T: Order { }\nfunc main() {\n    let l = list[1.5]\n    f(l)\n}\n', ['list[1.5]', 'list[1]'], { words: ['Order'] });
    const held = 'enum E {\n    A\n    B(i64)\n}\nfunc f(e: view E): i64 { return 1 }\n';
    accept(held + 'func main() { print(f(E.B(1))) }\n');
    accept(held + 'func main() { print(f(E.A)) }\n');
    // spec: 26.135/the-compiler-examines-only-single-expression-branches
    const chosen = 'func width(): i32 { return 3 }\nfunc pick(hidden: bool): i32 {\n    let w = if hidden { 0 } else { width() }\n    return w\n}\nfunc main() {\n    print("{pick(true)} {pick(false)}")\n}\n';
    runs('0 3', chosen);
    refuse('K2-TYPE-002', chosen.replace('{ 0 } else', '{ let one = 1\n        print(one)\n        0 } else'));
    // spec: 26.142/try-f-where-f-is-generic-and
    runs('number 7\nnone', 'func first<T>(xs: view List<T>): Option<T> from xs where T: Copy { return if xs.length == 0 { none } else { some(xs[0]) } }\nfunc label(xs: view List<u64>): Option<String> {\n    let one = try first(xs)\n    return some("number {one}")\n}\nfunc main() {\n    print(label(list[7, 8]) ?: "none")\n    print(label(list[]) ?: "none")\n}\n');
};
