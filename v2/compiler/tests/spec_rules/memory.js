'use strict';
// Section 4: memory safety, `view` and `edit`.
module.exports = ({ refuse, accept, runs, stops, job, finding }) => {
    const player = 'struct Player {\n    name: String\n    health: i32\n}\n';                                  // lines 1 to 4
    const made = '    var p = Player { name: String("Alex"), health: 80 }\n';

    // ---- 4.1 Meaning

    // spec: 4.1/view-place-creates-a-read-only-shared
    refuse('K2-BORROW-002:8', player + 'func main() {\n' + made + '    let r = view p\n    r.health = 1\n}\n', ['r.health = 1', 'print(r.health)']);
    refuse('K2-OWN-001:9', player + 'func eat(p: Player) { }\nfunc main() {\n' + made + '    eat(take p)\n    let r = view p\n    print(r.health)\n}\n', ['eat(take p)', 'eat(Player { name: String("B"), health: 1 })']);
    runs('80 80', player + 'func main() {\n' + made + '    let r = view p\n    print("{r.health} {p.health}")\n}\n');

    // spec: 4.1/edit-place-creates-an-exclusive-loan-of
    refuse('K2-BORROW-002:3', 'func main() {\n    let n = 1\n    let e = edit n\n    print(e)\n}\n', ['let n', 'var n']);
    refuse('K2-BORROW-001:4', 'func main() {\n    var n = 1\n    let a = edit n\n    let b = edit n\n    a += 1\n    b += 1\n}\n', ['    a += 1\n', '']);
    refuse('K2-OWN-001:5', 'func eat(s: String) { }\nfunc main() {\n    var s = String("a")\n    eat(take s)\n    let e = edit s\n    e.append("b")\n}\n', ['    eat(take s)\n', '']);
    runs('3', 'func main() {\n    var n = 1\n    let e = edit n\n    e += 2\n    print(n)\n}\n');

    // spec: 4.1/loan-creation-is-from-a-named-place
    refuse('K2-SYN-003:4', 'func make(): String { return String("a") }\nfunc main() {\n    let s = make()\n    let v = view make()\n    print(v)\n}\n', ['view make()', 'view s']);
    refuse('K2-SYN-003:5', 'func make(): i32 { return 1 }\nfunc main() {\n    var s = make()\n    s += 1\n    let e = edit make()\n}\n', ['edit make()', 'edit s']);

    // spec: 4.1/a-bare-t-place-passed-to-a
    runs('4 4 5 1', 'func size(s: view String): u64 { return s.byteLength }\nfunc eat(s: String): u64 { return s.byteLength }\nfunc more(n: i32): i32 {\n    var m = n\n    m += 4\n    return m\n}\n' +
        'func main() {\n    let s = String("four")\n    let a = size(s)\n    let n: i32 = 1\n    let c = more(n)\n    print("{a} {s.byteLength} {c} {n}")\n    let d = eat(String("fresh"))\n    let e = eat(take s)\n}\n');
    refuse('K2-OWN-002:4', 'func eat(s: String) { }\nfunc main() {\n    let s = String("four")\n    eat(s)\n}\n', ['eat(s)', 'eat(take s)']);

    // spec: 4.1/a-view-loan-may-coexist-with-other
    const two = 'func eat(s: String) { }\nfunc main() {\n    var s = String("a")\n    let a = view s\n';
    accept(two + '    let b = view s\n    print(a)\n    print(b)\n    print(a)\n}\n');
    for (const act of ['s.append("x")', 's = String("b")', 'eat(take s)', 'let e = edit s'])
        refuse('K2-BORROW-001:5', two + `    ${act}\n    print(a)\n}\n`, ['    print(a)\n', '']);
    const held = 'func eat(s: String) { }\nfunc main() {\n    var s = String("a")\n    let e = edit s\n';
    for (const act of ['print(s)', 's.append("x")', 's = String("b")', 'eat(take s)', 'let v = view s'])
        refuse('K2-BORROW-001:5', held + `    ${act}\n    e.append("y")\n}\n`, ['    e.append("y")\n', '']);
    // A nested reborrow suspends its parent until its own last use.
    runs('axy', 'func main() {\n    var s = String("a")\n    let e = edit s\n    let inner = edit e\n    inner.append("x")\n    e.append("y")\n    print(s)\n}\n');
    refuse('K2-BORROW-001:5', 'func main() {\n    var s = String("a")\n    let e = edit s\n    let inner = edit e\n    e.append("y")\n    inner.append("x")\n}\n', ['    inner.append("x")\n', '']);

    // spec: 4.1/disjoint-struct-fields-and-statically-proven-disjoint
    runs('5 7', 'struct P {\n    a: i32\n    b: i32\n}\nfunc main() {\n    var p = P { a: 1, b: 2 }\n    let a = edit p.a\n    let b = edit p.b\n    a += 4\n    b += 5\n    print("{p.a} {p.b}")\n}\n');
    runs('5 7', 'func main() {\n    var p: [i32; 2] = [1, 2]\n    let a = edit p[0]\n    let b = edit p[1]\n    a += 4\n    b += 5\n    print("{p[0]} {p[1]}")\n}\n');
    refuse('K2-BORROW-001:4', 'func main() {\n    var p: [i32; 2] = [1, 2]\n    let a = edit p[1]\n    let b = edit p[1]\n    a += 4\n    b += 5\n}\n', ['edit p[1]\n    let b', 'edit p[0]\n    let b']);
    // Two indices only the run knows may be the same.
    refuse('K2-BORROW-001:4', 'func f(i: u64, j: u64) {\n    var p: [i32; 2] = [1, 2]\n    let a = edit p[i]\n    let b = edit p[j]\n    a += 4\n    b += 5\n}\nfunc main() { f(0, 1) }\n', ['    a += 4\n', '']);
    refuse('K2-BORROW-001:4', 'func f(i: u64) {\n    var p: [i32; 2] = [1, 2]\n    let a = edit p[0]\n    let b = edit p[i]\n    a += 4\n    b += 5\n}\nfunc main() { f(1) }\n', ['    a += 4\n', '']);

    // spec: 4.1/view-t-and-edit-t-are-checked
    refuse('K2-TYPE-002:4', 'func main() {\n    var s = String("a")\n    let v = view s\n    let n = v as u64\n}\n', ['v as u64', 'v.byteLength']);
    refuse('K2-TYPE-002:4', 'func main() {\n    var s = String("a")\n    let v = edit s\n    unsafe { let n = v as *u8 }\n}\n', ['v as *u8', 'v.byteLength']);
    refuse('K2-FFI-001:1', 'extern "C" func f(value: view i32)\nfunc main() { }\n', ['view i32', 'i32']);
    refuse('K2-FFI-001:1', 'extern "C" func f(value: edit i32)\nfunc main() { }\n', ['edit i32', 'i32']);

    // ---- 4.2 Access through loans

    // spec: 4.2/player-health-works-for-owning-player-view
    runs('80 80 81 Alexandra', player + 'func seen(p: view Player): i32 { return p.health }\nfunc heal(p: edit Player): i32 {\n    p.health += 1\n    return p.health\n}\n' +
        'func longer(s: view String): String {\n    var t = String(s)\n    t.append("andra")\n    return t\n}\nfunc main() {\n' + made +
        // The new value is made from the old one before the old one is dropped.
        '    let a = p.health\n    let b = seen(p)\n    let c = heal(edit p)\n    p.name = longer(view p.name)\n    print("{a} {b} {c} {p.name}")\n}\n');
    refuse('K2-BORROW-002:5', player + 'func f(p: view Player) { p.health = 1 }\nfunc main() { }\n', ['view Player', 'edit Player']);
    refuse('K2-BORROW-002:7', player + 'func main() {\n    let p = Player { name: String("Alex"), health: 80 }\n    p.health = 1\n}\n', ['let p', 'var p']);
    // A loan of a field is a loan of its parent.
    refuse('K2-BORROW-001:9', player + 'func eat(p: Player) { }\nfunc main() {\n' + made + '    let n = view p.name\n    eat(take p)\n    print(n)\n}\n', ['    print(n)\n', '']);

    // spec: 4.2/in-a-method-call-the-compiler-proves
    const bag = 'struct Bag {\n    n: i32\n    func put(edit self, by: i32) { self.n += by }\n    func join(edit self, other: view Bag) { self.n += other.n }\n}\n';   // lines 1 to 5
    refuse('K2-BORROW-001:8', bag + 'func main() {\n    var b = Bag { n: 1 }\n    b.join(view b)\n}\n', ['view b', 'view Bag { n: 2 }'].map((t, i) => i ? 'Bag { n: 2 }' : t));
    refuse('K2-BORROW-002:8', bag + 'func main() {\n    let b = Bag { n: 1 }\n    b.put(1)\n}\n', ['let b', 'var b']);
    runs('one\ntwo\n4', bag + 'func say(word: str, n: i32): i32 {\n    print(word)\n    return n\n}\nstruct Two {\n    n: i32\n    func put(edit self, a: i32, b: i32) { self.n += a + b }\n}\n' +
        'func main() {\n    var b = Two { n: 1 }\n    b.put(say("one", 1), say("two", 2))\n    print(b.n)\n}\n');

    // spec: 4.2/invalid
    refuse('K2-BORROW-001:4', 'func main() {\n    var n = 10\n    let reading = view n\n    let writing = edit n\n    print(reading)\n}\n', ['    print(reading)\n', '']);
    // spec: 4.2/invalid-2
    refuse('K2-BORROW-002:4', 'func append(s: edit String, t: str) { s.append(t) }\nfunc main() {\n    let buffer = String("abc")\n    append(edit buffer, "d")\n}\n', ['let buffer', 'var buffer']);

    // ---- 4.3 Returned borrows

    // spec: 4.3/any-function-returning-a-view-edit-or
    refuse('K2-BORROW-003:1', 'func f(a: view String): view String { return a }\nfunc main() { }\n', ['view String {', 'view String from a {']);
    refuse('K2-BORROW-003:1', 'func f(a: edit String): edit String { return edit a }\nfunc main() { }\n', ['edit String {', 'edit String from a {']);
    const pair = 'struct Pair {\n    first: view String\n    second: view String\n}\n';                                       // lines 1 to 4
    refuse('K2-BORROW-003:6', pair + 'func f(a: view String, b: view String): Pair {\n    return Pair { first: a, second: b }\n}\nfunc main() { }\n', ['Pair {\n    return', 'Pair from (a, b) {\n    return']);

    // spec: 4.3/origin-contract
    refuse('K2-BORROW-003:2', 'func f(a: view String, b: view String): view String from a {\n    return b\n}\nfunc main() { }\n', ['return b', 'return a']);
    refuse('K2-BORROW-003:3', 'func f(a: view String, b: view String, on: bool): view String from a {\n    if on { return a }\n    return b\n}\nfunc main() { }\n', ['from a', 'from (a, b)']);
    refuse('K2-BORROW-003:3', 'func f(a: view String): view String from a {\n    let s = String("local")\n    return view s\n}\nfunc main() { }\n', ['view s', 'a']);
    refuse('K2-BORROW-003:2', 'func f(a: String): view String from a {\n    return view a\n}\nfunc main() { }\n', ['a: String', 'a: view String']);
    refuse('K2-BORROW-003:2', 'func f(a: view String): view String from static {\n    return a\n}\nfunc main() { }\n', ['from static', 'from a']);
    accept('func f(): str from static { return "still here" }\nfunc main() { print(f()) }\n');
    refuse('K2-BORROW-003:3', 'struct S {\n    s: String\n    func get(take self): view String from self { return view self.s }\n}\nfunc main() { }\n', ['take self', 'view self']);
    // The annotation is an upper bound: what is returned is known field by field, so `b` is free here.
    accept(pair + 'func f(a: view String, b: view String): Pair from (a, b) { return Pair { first: a, second: a } }\nfunc main() {\n    var a = String("a")\n    var b = String("b")\n    let p = f(a, b)\n    b.append("x")\n    print(p.second)\n}\n');

    // spec: 4.3/field-sensitive-paths
    const join = pair + 'func join(a: view String, b: view String): Pair from (a, b) { return Pair { first: a, second: b } }\nfunc main() {\n    var a = String("a")\n    var b = String("b")\n    let p = join(a, b)\n';  // lines 1 to 9
    runs('b', join + '    a.append("x")\n    print(p.second)\n}\n');
    refuse('K2-BORROW-001:10', join + '    a.append("x")\n    print(p.first)\n}\n', ['p.first', 'p.second']);
    refuse('K2-BORROW-001:11', join + '    let alias = view p.first\n    a.append("x")\n    print(alias)\n}\n', ['view p.first', 'view p.second']);
    // The read is on one path of a loop only, and after the write in the text.
    refuse('K2-BORROW-001:12', join + '    for i in 0..2 {\n        if i == 0 { print(p.first) }\n        a.append("x")\n    }\n}\n', ['print(p.first)', 'print(p.second)']);

    // spec: 4.3/type-region-constraints
    accept(pair + 'func f(a: view String): Pair from a { return Pair { first: view a, second: a } }\nfunc main() { }\n');
    // spec: 11/k2-borrow-004-loan-cannot-be-shortened
    refuse('K2-BORROW-004', pair + 'func main() {\n    let z = String("z")\n    var p = Pair { first: view z, second: view z }\n    if true {\n        let s = String("short")\n        p.first = view s\n    }\n    print(p.first)\n}\n', ['    print(p.first)\n', '    print(p.second)\n']);
    // Moving the holder takes its origins along; a closure and `dyn` do too.
    refuse('K2-BORROW-001:11', join + '    let q = take p\n    a.append("x")\n    print(q.first)\n}\n', ['q.first', 'q.second']);
    refuse('K2-BORROW-001:11', join + '    let c = capture(view p) func(): u64 => p.first.byteLength\n    a.append("x")\n    print(c())\n}\n', ['    print(c())\n', '']);
    const shown = 'interface Shown { func size(view self): u64 }\nstruct R implements Shown {\n    v: view String\n    func size(view self): u64 { return self.v.byteLength }\n}\n';
    refuse('K2-BORROW-004:8', shown + 'func main() {\n    var s = String("a")\n    let d: Box<dyn Shown> = Box(R { v: view s }) as dyn Shown\n    print(d.size())\n}\n', { words: ['hides a borrow'] });
    runs('1', shown.replace('v: view String', 'v: String') + 'func main() {\n    let d: Box<dyn Shown> = Box(R { v: String("a") }) as dyn Shown\n    print(d.size())\n}\n');
    refuse('K2-TYPE-002:1', 'func f(a: view String): view String from other { return a }\nfunc main() { }\n', ['from other', 'from a']);
    refuse('K2-ALIAS-002:1', 'func f(a: view String, b: view String): view String from (a, a) { return a }\nfunc main() { }\n', ['(a, a)', '(a, b)'], { words: ['`a`'] });

    // spec: 4.3/control-flow
    const pick = 'func pick(on: bool, a: view String, b: view String): view String from (a, b) {\n    if on { return a }\n    return b\n}\nfunc main() {\n    var a = String("a")\n    var b = String("b")\n    let got = pick(true, a, b)\n';
    for (const name of ['a', 'b']) refuse('K2-BORROW-001:9', pick + `    ${name}.append("x")\n    print(got)\n}\n`, ['    print(got)\n', '']);
    refuse('K2-BORROW-001:9', pair.replace(/\n/g, ' ').replace('view String     second', 'view String\n second').trimEnd() + '\nfunc f(i: u64) {\n    var a = String("a")\n    var b = String("b")\n    var c = String("c")\n    let all = [Pair { first: view a, second: view b }, Pair { first: view c, second: view b }]\n    let one = view all[i]\n    a.append("x")\n    print(one.first)\n}\nfunc main() { f(1) }\n', ['one.first', 'one.second']);

    // spec: 4.3/exclusive-origin
    refuse('K2-BORROW-002:2', 'func f(a: view String): edit String from a {\n    return edit a\n}\nfunc main() { }\n', ['a: view', 'a: edit']);
    const both = 'struct Two {\n    a: String\n    b: String\n    func one(edit self): edit String from self { return edit self.a }\n}\nfunc main() {\n    var t = Two { a: String("a"), b: String("b") }\n    let x = t.one()\n';
    refuse('K2-BORROW-001:9', both + '    let y = t.one()\n    x.append("1")\n    y.append("2")\n}\n', ['    x.append("1")\n', '']);
    // A view made from an edit suspends it.
    refuse('K2-BORROW-001:5', 'func main() {\n    var s = String("a")\n    let e = edit s\n    let v = view e\n    e.append("x")\n    print(v)\n}\n', ['    print(v)\n', '']);

    // spec: 4.3/abi-effects
    const api = 'pub struct Pair {\n    pub first: view String\n    pub second: view String\n}\npub func join<T>(a: view String, b: view String, by: T): Pair from (a, b) where T: Copy { return Pair { first: a, second: b } }\nfunc inner(p: view Pair): u64 { return p.first.byteLength }\npub func size(p: view Pair): u64 { return inner(p) }\n';
    const across = 'import "api.kon" as api\nfunc main() {\n    var a = String("a")\n    var b = String("b")\n    let p = api.join(a, b, 1)\n    a.append("x")\n    print(p.second)\n}\n';
    refuse('K2-BORROW-001:6', { 'main.kon': across.replace('p.second', 'p.first'), 'api.kon': api }, ['p.first)', 'p.second)']);
    refuse('K2-BORROW-001:6', { 'main.kon': across.replace('print(p.second)', 'print(api.size(p))'), 'api.kon': api }, ['print(api.size(p))', 'print(p.second)']);
    runs('b', { 'main.kon': across, 'api.kon': api }, { modes: [[], ['--release'], ['--kon-opt']] });

    // spec: 4.3/invalid
    refuse('K2-BORROW-003:4', 'struct R { v: view String }\nfunc f(z: view String): R from z {\n    let s = String("local")\n    return R { v: view s }\n}\nfunc main() { }\n', ['view s', 'z']);
    refuse('K2-BORROW-003:2', 'func f(a: view String, b: view String, c: view String): (view String, view String) from (a, b) {\n    return (a, c)\n}\nfunc main() { }\n', ['(a, c)', '(a, b)']);

    // spec: 4.3/borrows-carried-inside-other-values
    const holder = 'struct R { v: view String }\nstruct Q { r: R }\nfunc eat(s: String) { }\nfunc id<T>(x: T): T { return take x }\n';                 // lines 1 to 4
    const kept = holder + 'func main() {\n    let z = String("z")\n    let s = String("s")\n    var q = Q { r: R { v: view z } }\n';                          // lines 5 to 8
    refuse('K2-BORROW-001:11', kept + '    let e = edit q.r\n    e.v = view s\n    eat(take s)\n    print(q.r.v)\n}\n', ['    print(q.r.v)\n', '']);
    refuse('K2-BORROW-003', holder + 'func f(e: edit R) {\n    let s = String("s")\n    e.v = view s\n}\nfunc main() { }\n', ['    e.v = view s\n', '']);
    refuse('K2-BORROW-003:5', holder + 'func f(o: Option<view String>): Option<view String> { return o }\nfunc main() { }\n', ['> { return o', '> from o { return o']);
    refuse('K2-BORROW-001:10', kept + '    let c = id(capture(view s) func(): u64 => s.byteLength)\n    eat(take s)\n    print(c)\n}\n'.replace('print(c)', 'let n = c()'), ['    let n = c()\n', '']);
    finding('4.3 rule 7: returning a value of a type parameter needs no `from`; with an Option<view T> for it the instance is refused', () =>
        refuse('K2-BORROW-003:4', kept + '    let o = id(some(view s))\n}\n', ['some(view s)', 'some(1)']));

    // spec: 4.3/no-value-holds-a-borrow-of-its-own
    const own = 'struct R {\n    names: List<String>\n    v: view String\n}\nfunc main() {\n    let z = String("z")\n    var r = R { names: list[String("a")], v: view z }\n';
    refuse('K2-BORROW-004:8', own + '    r.v = view r.names[0]\n}\n', ['view r.names[0]', 'view z'], { words: ['`r.v` would borrow from `r`, the value it is a part of'] });
    refuse('K2-BORROW-004', own + '    let first = view r.names[0]\n    r.v = first\n}\n', ['view r.names[0]', 'view z'], { words: ['`r.v` would borrow from `r`, the value it is a part of'] });
    // A reference that moves on along what it refers to, and a borrow copied between two fields, stay legal.
    accept('struct Node {\n    next: Option<Box<Node>>\n    n: i32\n}\nstruct D {\n    v: view String\n    w: view String\n}\nfunc copy(d: edit D) { d.v = d.w }\nfunc main() { }\n');

    // spec: 4.3/a-copy-is-a-place-of-its-own
    const copied = { words: ['the value that is lent here is a copy'] };
    refuse('K2-BORROW-003:3', 'func f(all: view List<u64>): view u64 from all {\n    let x = all[0]\n    return view x\n}\nfunc main() { }\n', ['return view x', 'return view all[0]'], copied);
    // spec: 26.209/what-is-lent-on
    accept('func f(all: view List<u64>): view u64 from all {\n    for x in all { return view x }\n    return view all[0]\n}\nfunc main() { }\n');
    refuse('K2-BORROW-004:3', 'func f(all: view List<u64>): u64 {\n    var best: view u64 = view all[0]\n    for i, x in all { best = view x }\n    return best\n}\nfunc main() { }\n', ['best = view x', 'best = view all[i]'], copied);
    // The name of an element that cannot be copied is a view of it.
    accept('func f(all: view List<String>): view String from all {\n    for x in all { return view x }\n    return view all[0]\n}\nfunc main() { }\n');

    // spec: 4.3/a-borrow-follows-its-value-into-another-type
    const parts = 'struct P { n: u64 }\nstruct W implements Copy {\n    t: view P\n    k: u64\n}\nfunc eat(x: P) { }\n';
    const kept35 = '    let p = P { n: 1 }\n';
    refuse('K2-BORROW-001:11', parts + 'func get(w: W): view P from w { return w.t }\nfunc f(): u64 {\n' + kept35 + '    let e = get(W { t: view p, k: 1 })\n    eat(take p)\n    return e.n\n}\nfunc main() { }\n', ['    eat(take p)\n', '']);
    refuse('K2-BORROW-001:12', parts + 'func f(d: view P): u64 {\n' + kept35 + '    var e = d\n    let ws = [W { t: view p, k: 1 }]\n    for w in ws { e = w.t }\n    eat(take p)\n    return e.n\n}\nfunc main() { }\n', ['    eat(take p)\n', '']);
    refuse('K2-BORROW-001:6', 'func eat(x: List<String>) { }\nfunc f(): u64 {\n    let xs = list[String("a")]\n    let s = xs.slice(0, 1)\n    let e = view s[0]\n    eat(take xs)\n    return e.byteLength\n}\nfunc main() { }\n', ['    eat(take xs)\n', '']);
    refuse('K2-BORROW-002:1', 'func f(s: ViewSlice<u64>) { let e = edit s[0] }\nfunc main() { }\n', ['edit s[0]', 'view s[0]']);
    // An element outlives the name of the slice, not the list.
    accept('func f(all: view List<String>): view String from all {\n    let s = all.slice(0, 1)\n    for x in s { return x }\n    return view s[0]\n}\nfunc main() { }\n');

    // spec: 4.3/a-value-given-to-itself-keeps-its-borrows
    refuse('K2-BORROW-001:7', 'struct P { n: u64 }\nfunc eat(x: P) { }\nfunc f(): u64 {\n    let p = P { n: 1 }\n    var e = view p\n    e = e\n    eat(take p)\n    return e.n\n}\nfunc main() { }\n', ['    eat(take p)\n', '']);
    refuse('K2-BORROW-001:9', 'struct P { n: u64 }\nfunc eat(x: P) { }\nfunc f(d: view P): u64 {\n    let p = P { n: 1 }\n    var g = [d, d, d]\n    let e = view p\n    g[0] = e\n    for i in 0..2 { g[i + 1] = g[i] }\n    eat(take p)\n    return g[2].n\n}\nfunc main() { }\n', ['    eat(take p)\n', '']);
    // The borrow it had before it was given another value is over.
    runs('1 2 2', 'struct P { n: u64 }\nfunc eat(x: P) { }\nfunc main() {\n    let p = P { n: 1 }\n    let q = P { n: 2 }\n    var e = view p\n    e = e\n    let first = e.n\n    e = view q\n    e = e\n    eat(take p)\n    var g = [e, e]\n    for i in 0..1 { g[i + 1] = g[i] }\n    print("{first} {e.n} {g[1].n}")\n}\n');

    // spec: 4.3/a-call-may-move-borrows-about-in-what
    const moving = 'struct P { n: u64 }\nstruct Two {\n    a: view P\n    b: view P\n    k: u64\n    func down(edit self) { self.a = self.b }\n}\nfunc step(w: edit Two) { w.k += 1 }\nfunc eat(x: P) { }\n';
    const afterCall = call => `${moving}func f(): u64 {\n    let p = P { n: 1 }\n    let q = P { n: 2 }\n    var w = Two { a: view p, b: view q, k: 0 }\n    ${call}\n    eat(take q)\n    return w.a.n\n}\nfunc main() { print(f()) }\n`;
    refuse('K2-BORROW-001:15', afterCall('w.down()'), ['w.down()', 'step(edit w)']);
    // What a function value does is not known.
    refuse('K2-BORROW-001:16', afterCall('let g: Func<edit Two, unit> = step\n    g(edit w)'), ['    g(edit w)\n', '    step(edit w)\n']);
    // Both owners stand, and a new value in the whole ends what the parts held.
    runs('2 3', `${moving}func main() {\n    let p = P { n: 1 }\n    let q = P { n: 2 }\n    let r = P { n: 3 }\n    var w = Two { a: view p, b: view q, k: 0 }\n    w.down()\n    let first = w.a.n\n    w = Two { a: view r, b: view r, k: 0 }\n    eat(take p)\n    eat(take q)\n    print("{first} {w.a.n}")\n}\n`);

    // spec: 4.3/an-edit-that-a-call-gives-back-changes
    const lent = 'struct Name { text: String }\nstruct Pair {\n    one: Name\n    two: Name\n}\nfunc mk(): Pair { return Pair { one: Name { text: String("one") }, two: Name { text: String("two") } } }\nfunc given(p: edit Pair): Option<edit Name> from p { return some(edit p.one) }\nfunc shown(p: edit Pair): Option<view Name> from p { return some(view p.one) }\n';
    refuse('K2-BORROW-001:12', `${lent}func main() {\n    var p = mk()\n    let o = given(edit p)\n    let v = view p.one\n    if some(n) = take o { n.text = String("new") }\n    print(v.text)\n}\n`, ['let v = view p.one', 'let v = view p.two']);
    // What only looks lets others look.
    runs('one one', `${lent}func main() {\n    var p = mk()\n    let o = shown(edit p)\n    let v = view p.one\n    if some(n) = o { print("{n.text} {v.text}") }\n}\n`);
    // It ends with its last use.
    runs('new two\nnewer', `${lent}func main() {\n    var p = mk()\n    if some(n) = given(edit p) {\n        n.text = String("new")\n        print("{n.text} {p.two.text}")\n    }\n    if some(n) = given(edit p) { n.text = String("newer") }\n    print(p.one.text)\n}\n`);

    // ---- 4.4 Box, raw pointers and unsafe

    // spec: 4.4/unsafe-allows-only-explicitly-enumerated-raw-operations
    refuse('K2-BORROW-001:5', 'func main() {\n    var s = String("a")\n    let v = view s\n    unsafe {\n        s.append("x")\n    }\n    print(v)\n}\n', ['    print(v)\n', '']);
    refuse('K2-OWN-001:6', 'func eat(s: String) { }\nfunc main() {\n    var s = String("a")\n    unsafe {\n        eat(take s)\n        print(s)\n    }\n}\n', ['        print(s)\n', '']);
    refuse('K2-UNSAFE-001:2', 'extern "C" func getpid(): i32\nfunc f(): i32 { return getpid() }\nfunc main() { }\n', ['return getpid()', 'unsafe { return getpid() }']);
    refuse('K2-UNSAFE-001:3', 'func main() {\n    var xs: List<u8> = list[1]\n    let p = xs.data()\n}\n', ['let p = xs.data()', 'unsafe { let p = xs.data() }']);
    refuse('K2-UNSAFE-001:3', 'func main() {\n    let n: u64 = 8\n    let p = n as *u8\n}\n', ['let p = n as *u8', 'unsafe { let p = n as *u8 }']);
    refuse('K2-UNSAFE-001:4', 'func main() {\n    let b = Box(1)\n    unsafe { let p = b.intoRaw() }\n    let c = Box.fromRaw(0 as *i64)\n}\n');

    // spec: 4.4/pointer-dereference
    runs('9 2 512', 'func main() {\n    var xs: List<u32> = list[1, 2]\n    unsafe {\n        let p = xs.data()\n        *p = 9\n        let odd = (p as u64 + 3) as *u32\n        let read = *odd\n        print("{xs[0]} {xs[1]} {read}")\n    }\n}\n');
    refuse('K2-UNSAFE-001', 'func f(p: *u32): u32 { return *p }\nfunc main() { }\n', ['return *p', 'unsafe { return *p }']);
    refuse('K2-UNSAFE-001', 'func f(p: *u32) { *p = 1 }\nfunc main() { }\n', ['*p = 1', 'unsafe { *p = 1 }']);
    refuse('K2-TYPE-002', 'func f(p: *String) {\n    unsafe { let s = *p }\n}\nfunc main() { }\n', ['*String', '*u8']);

    // ---- 4.5 A loan ends at its last use

    const healed = player.replace('}\n', '    func heal(edit self, by: i32) { self.health += by }\n}\n') + 'func main() {\n' + made + '    let reading = view p\n    print(reading.health)\n    p.heal(20)\n';  // the call is line 10
    // spec: 4.5/invalid-overlapping-uses-remain
    refuse('K2-BORROW-001:10', healed + '    print(reading.health)\n}\n', ['    p.heal(20)\n    print(reading.health)\n', '    p.heal(20)\n']);
    runs('80\n100', healed + '    print(p.health)\n}\n');

    // spec: 21/view-edit-preserve-v1-loan-alias-safety, 4.5/the-compiler-constructs-a-resolved-typed-control
    const word = 'func eat(s: String) { }\nfunc try1(on: bool): Result<i32, i32> {\n    if on { return ok(1) }\n    return err(2)\n}\n';                                 // lines 1 to 5
    // A use on any path after the write keeps the loan: a branch, a match arm, the next round of a loop, a closure,
    // the way out of a `try`. The control has the use on none.
    const after = body => word + 'func f(on: bool): Result<i32, i32> {\n    var s = String("a")\n    var t = String("t")\n    let v = view s\n' + body + '    return ok(0)\n}\nfunc main() { let _ = f(true) }\n';
    refuse('K2-BORROW-001:10', after('    s.append("x")\n    if on { print(v) } else { print(t) }\n'), ['print(v)', 'print(t)']);
    refuse('K2-BORROW-001:10', after('    s.append("x")\n    match on {\n        true => { print(v) }\n        false => { }\n    }\n'), ['print(v)', 'print(t)']);
    refuse('K2-BORROW-001:12', after('    while on {\n        print(v)\n        s.append("x")\n    }\n'), ['print(v)', 'print(t)']);
    refuse('K2-BORROW-001:11', after('    let c = capture(view v) func(): u64 => v.byteLength\n    s.append("x")\n    let n = c()\n'), ['    let n = c()\n', '']);
    refuse('K2-BORROW-001:11', after('    errdefer { print(v) }\n    s.append("x")\n    let n = try try1(on)\n'), ['errdefer { print(v) }', 'print(v)']);
    refuse('K2-BORROW-001:11', after('    let inner = view v\n    s.append("x")\n    print(inner)\n'), ['    print(inner)\n', '']);

    // spec: 4.5/a-loan-may-end-at-a-program
    // The last use of the name is not the last use of the loan: a projection of a holder of it is read later.
    refuse('K2-BORROW-001:8', 'struct H { v: view String }\nstruct G { h: H }\nfunc main() {\n    var s = String("a")\n    let h = H { v: view s }\n    let g = G { h: take h }\n    let deep = view g.h.v\n    s.append("x")\n    print(deep)\n}\n', ['    print(deep)\n', '']);
    // A last use ends the loan after that operation: the write may be the next one, not the same one.
    refuse('K2-BORROW-001:5', 'func join(s: edit String, t: view String) { s.append(view t) }\nfunc main() {\n    var s = String("a")\n    let v = view s\n    join(edit s, v)\n}\n', ['(edit s, v)', '(edit s, String("b"))']);
    // The parent resumes only when every loan made from it has ended.
    refuse('K2-BORROW-001:6', 'struct P {\n    a: String\n    b: String\n}\nfunc f(p: edit P) {\n    let x = edit p.a\n    let y = edit p.b\n    x.append("1")\n    p.a = String("2")\n    y.append("3")\n    x.append("4")\n}\nfunc main() { }\n'.replace('func f(p: edit P) {\n    let x = edit p.a\n    let y = edit p.b\n    x.append("1")\n', 'func f(p: edit P) { let x = edit p.a\n').replace('    y.append("3")\n', ''), ['    x.append("4")\n', '']);

    // spec: 4.5/owning-aggregates-and-closures-holding-a-borrowed
    // A deferred read, the error way out and a call through a moved holder count as uses.
    refuse('K2-BORROW-001:5', 'func main() {\n    var s = String("a")\n    let v = view s\n    defer { print(v) }\n    s.append("x")\n}\n', ['defer { print(v) }', 'print(v)']);
    refuse('K2-BORROW-001:6', 'func main() {\n    var s = String("a")\n    let read = capture(view s) func(): u64 => s.byteLength\n    let all = list[take read]\n    print(all.length)\n    s.append("x")\n    print(all.length)\n}\n', ['    print(all.length)\n}', '}']);
    accept('struct H { v: view String }\nfunc main() {\n    var s = String("a")\n    let h = H { v: view s }\n    print(h.v)\n    s.append("x")\n}\n');
    // What it frees could still be read by the holder.
    refuse('K2-BORROW-004', 'struct H { v: view String }\nfunc main() {\n    let z = String("z")\n    var h = H { v: view z }\n    if true {\n        let s = String("a")\n        h.v = view s\n    }\n    print(h.v)\n}\n', ['h.v = view s', 'h.v = view z']);

    // A value is live from its first part on: a later part may not take or edit what an earlier one borrows, whatever the value is.
    const shapes = 'struct A {\n    v: view String\n    xs: List<String>\n}\nstruct H {\n    v: view String\n    n: i64\n}\nstruct G {\n    h: H\n    n: i64\n}\nenum May {\n    Got(view String, i64)\n    No\n}\n' +
        'func names(): List<String> { return list[String("a text that is long enough for the heap"), String("and one more that is long enough")] }\n' +
        'func fresh(xs: edit List<String>): i64 {\n    xs.clear()\n    for i in 0..50 { xs.add(String("something else that is long enough")) }\n    return 0\n}\n' +
        'func fails(xs: edit List<String>): Result<i64, i64> { return ok(fresh(edit xs)) }\nfunc other(xs: edit List<String>): String {\n    let n = fresh(edit xs)\n    return String("other")\n}\n';
    const later = body => `${shapes}func work(): Result<i64, i64> {\n    var xs = names()\n    var ys = names()\n    let v = view xs[0]\n    ${body}\n    return ok(1)\n}\nfunc main() { let _ = work() }\n`;
    const line = later('').split('\n').findIndex(text => text.includes('let v =')) + 2;
    for (const [part, end] of [['(view v, fresh(edit xs))', 'print(t.0)'], ['(view xs[0], fresh(edit xs))', 'print(t.0)'], ['((view v, 1), fresh(edit xs))', 'print(t.0.0)'], ['(view v, try fails(edit xs))', 'print(t.0)'],
        ['H { v: view v, n: fresh(edit xs) }', 'print(t.v)'], ['G { h: H { v: view v, n: 1 }, n: fresh(edit xs) }', 'print(t.h.v)'], ['H { n: fresh(edit xs), ..H { v: view v, n: 1 } }', 'print(t.v)'],
        ['list[(view v, 0), (view v, fresh(edit xs))]', 'print(t[0].0)'], ['some((view v, fresh(edit xs)))', 'match t {\n        some(q) => { print(q.0) }\n        none => { }\n    }'],
        ['May.Got(view v, fresh(edit xs))', 'match t {\n        May.Got(q, n) => { print(q) }\n        May.No => { }\n    }'], ['(if ys.length == 2 { view v } else { view v }, fresh(edit xs))', 'print(t.0)'],
        ['(capture(view v) func() { print(v) }, fresh(edit xs))', 't.0()']])
        refuse(`K2-BORROW-001:${line}`, later(`let t = ${part}\n    ${end}`), [part, part.replace('edit xs', 'edit ys')]);
    for (const [part, end] of [['A { v: view v, xs: take xs }', 'print(t.v)'], ['(view v, take xs)', 'let (w, zs) = take t\n    print(w)']])
        refuse(`K2-BORROW-001:${line}`, later(`let t = ${part}\n    ${end}`), ['take xs', 'take ys']);
    refuse('K2-BORROW-001', `${shapes}func f(xs: edit List<String>): (view String, i64) from xs { return (view xs[0], fresh(edit xs)) }\nfunc main() { }\n`, ['(view xs[0], fresh(edit xs))', '(view xs[0], 1)']);
    refuse('K2-BORROW-001', 'func grow(xs: edit List<f32>): f32 {\n    for i in 0..900 { xs.add(1.0) }\n    return 2.0\n}\nfunc main() {\n    var a: List<f32> = list[1.0, 2.0]\n    var b: List<f32> = list[1.0, 2.0]\n    var o: List<f32> = list[0.0, 0.0]\n    o .= a .* grow(edit a)\n    print(o[0])\n}\n', ['grow(edit a)', 'grow(edit b)']);
    // What stays allowed: two views, parts that do not touch, a borrow that has ended, a value of the round before.
    runs('text 2\n1 3\ntext\n2 1', `struct P {\n    a: List<String>\n    b: List<String>\n}\nfunc size(xs: edit List<String>): u64 {\n    xs.add(String("more"))\n    return xs.length\n}\nfunc main() {\n    var p = P { a: list[String("text"), String("b")], b: list[] }\n` +
        '    let (one, all) = (view p.a[0], view p.a)\n    print("{one} {all.length}")\n    let (still, count) = (view p.a[0], size(edit p.b))\n    var steps: List<i64> = list[]\n    var look = capture(view p, edit steps) func(): u64 {\n        steps.add(1)\n        return p.a.length + p.b.length\n    }\n    let seen = look()\n    print("{count} {seen}")\n    print(still)\n' +
        '    let (size_of, moved) = (p.a[0].byteLength, take p.a)\n    print("{moved.length} {p.b.length}")\n}\n');
    runs('1\n2\n3', 'func more(xs: edit List<i64>): u64 {\n    xs.add(7)\n    return xs.length\n}\nfunc main() {\n    var xs: List<i64> = list[]\n    for i in 0..3 {\n        let t = (more(edit xs), view xs)\n        let f = capture(view xs) func(): u64 => xs.length\n        let n = f()\n        print(t.1.length)\n    }\n}\n');
    // The left side of a comparison waits for the right one.
    for (const [left, right] of [['xs[0]', 'other(edit xs)'], ['v', 'other(edit xs)'], ['xs[1]', 'if fresh(edit xs) == 0 { String("a") } else { String("b") }']])
        for (const op of ['==', '!=']) refuse(`K2-BORROW-001:${line}`, later(`let same = ${left} ${op} (${right})\n    print(same)`), [right, right.replace('edit xs', 'edit ys')]);
    refuse(`K2-BORROW-001:${line}`, later('let same = xs[0] in list[other(edit xs)]\n    print(same)'), ['list[other(edit xs)]', 'list[other(edit ys)]']);
    runs('false true 3', 'func count(xs: edit List<i64>): u64 {\n    xs.add(1)\n    return xs.length\n}\nfunc text(s: String): String { return take s }\nfunc main() {\n    var xs: List<i64> = list[1, 2]\n    let names = list[String("a"), String("b")]\n    let own = String("a")\n    let first = xs.length == count(edit xs)\n    let second = names[0] == text(take own)\n    print("{first} {second} {xs.length}")\n}\n');

    // spec: 4.5/an-actual-escape-returned-reference-or-holder
    refuse('K2-BORROW-003', 'func f(): view String from static {\n    let s = String("a")\n    return view s\n}\nfunc main() { }\n');
    refuse('K2-BORROW-003', 'func f(): Option<view String> {\n    let s = String("a")\n    return some(view s)\n}\nfunc main() { }\n', ['some(view s)', 'none']);
    // An argument the callee would store, where the caller could not see it.
    refuse('K2-BORROW-003:2', 'struct H { v: view String }\nfunc keep(h: edit H, s: view String) { h.v = s }\nfunc main() { }\n', ['h.v = s', 'print(s)']);

    // spec: 4.5/for-each-call-use-the-callee-s
    // The same call, by what its callee returns: a value ends the loan, a borrow keeps it.
    const look = out => `func look(s: view String): ${out}\nfunc main() {\n    var s = String("a")\n    let got = look(view s)\n    s.append("x")\n    print(got)\n}\n`;
    accept(look('u64 { return s.byteLength }'));
    refuse('K2-BORROW-001:5', look('view String from s { return s }'), ['    print(got)\n', '']);
    refuse('K2-BORROW-001:9', 'func run(f: Func<view String, u64>, s: view String): view String from s {\n    let n = f(s)\n    return s\n}\nfunc size(s: view String): u64 { return s.byteLength }\nfunc main() {\n    var s = String("a")\n    let got = run(size, view s)\n    s.append("x")\n    print(got)\n}\n', ['    print(got)\n', '']);

    // spec: 4.5/branches-join-loans-with-the-union-of
    const joined = 'func f(on: bool) {\n    var a = String("a")\n    var b = String("b")\n    var v = view a\n    if on { v = view b }\n';
    for (const name of ['a', 'b']) refuse('K2-BORROW-001:6', joined + `    ${name}.append("x")\n    print(v)\n}\nfunc main() { f(true) }\n`, ['    print(v)\n', '']);
    // The loan of one round is live in the next; a `break` and a `continue` are ways like any other.
    refuse('K2-BORROW-001', 'func main() {\n    let z = String("z")\n    var s = String("a")\n    var v = view z\n    for i in 0..3 {\n        s.append("x")\n        print(v)\n        v = view s\n    }\n}\n', ['v = view s', 'v = view z']);
    refuse('K2-BORROW-001:10', 'func main() {\n    let z = String("z")\n    var s = String("a")\n    var v = view z\n    while true {\n        v = view s\n        if z.byteLength == 1 { break }\n        v = view z\n    }\n    s.append("x")\n    print(v)\n}\n', ['{ break }', '{ return }']);

    // spec: 4.5/this-feature-may-only-remove-false-positive
    // The loans end early; the owners still end where their block does, in reverse, and a move stays a move.
    runs('80\nend\ndrop b\ndrop a', 'struct D {\n    name: str\n    n: i32\n    func done(view self) { print("drop {self.name}") }\n}\nfunc main() {\n    var a = D { name: "a", n: 80 }\n    defer { a.done() }\n    var b = D { name: "b", n: 1 }\n    defer { b.done() }\n    let v = view a\n    print(v.n)\n    a.n = 2\n    print("end")\n}\n');
    refuse('K2-OWN-001:6', 'func eat(s: String) { }\nfunc main() {\n    var s = String("a")\n    let v = view s\n    eat(take s)\n    print(s)\n}\n', ['    print(s)\n', '']);

    // spec: 4.5/both-old-lexical-examples-and-new-last
    // A path that no run takes, but that the checker cannot tell from one that is taken.
    refuse('K2-BORROW-001:6', 'func f(n: i32) {\n    var s = String("a")\n    let v = view s\n    let small = n < 5\n    if small {\n        s.append("x")\n    }\n    if !small { print(v) }\n}\nfunc main() { f(1) }\n', ['if !small { print(v) }', 'if !small { print(n) }']);

    // ---- 4.6 defer

    // spec: 4.6/the-new-defer-statement-registers-code-to
    runs('body\nout 1\nloop 0\nround\nloop 1\nout 2\nearly\nout 3\n7 failed\nout 4', 'func early(): i32 {\n    defer { print("out 3") }\n    print("early")\n    return 7\n}\nfunc fails(): Result<i32, i32> { return err(1) }\n' +
        'func passes(): Result<i32, i32> {\n    defer { print("out 4") }\n    print("7 failed")\n    let n = try fails()\n    print("never")\n    return ok(n)\n}\n' +
        'func main() {\n    if true {\n        defer { print("out 1") }\n        print("body")\n    }\n    for i in 0..5 {\n        defer { print("loop {i}") }\n        if i == 0 { continue }\n        print("round")\n        break\n    }\n    print("out 2")\n    let n = early()\n    let _ = passes()\n}\n');

    // spec: 4.6/canonical-syntax-is-defer-statements-a-defer
    for (const [body, line] of [['return ok(2)', 3], ['defer { print(1) }', 3], ['let n = try f()', 3]])
        refuse(`K2-DEFER-001:${line}`, `func f(): Result<i32, i32> { return ok(1) }\nfunc g(): Result<i32, i32> {\n    defer { ${body} }\n    return ok(1)\n}\nfunc main() { }\n`, [body, 'print(2)']);
    for (const word of ['break', 'continue'])
        refuse('K2-DEFER-001:3', `func main() {\n    for i in 0..3 {\n        defer { ${word} }\n    }\n}\n`, [word, 'print(i)']);
    refuse('K2-UNSAFE-001:3', 'extern "C" func getpid(): i32\nfunc main() {\n    defer { let n = getpid() }\n}\n', ['let n = getpid()', 'unsafe { let n = getpid() }']);
    refuse('K2-DEFER-003', 'func eat(s: String) { }\nfunc main() {\n    let s = String("a")\n    defer { print(s) }\n    eat(take s)\n}\n', ['    eat(take s)\n', '']);
    refuse('K2-SYN-003:1', 'defer { print(1) }\nfunc main() { }\n', ['defer { print(1) }\n', '']);
    refuse('K2-SYN-003:2', 'func main() {\n    defer print(1)\n}\n', ['print(1)', '{ print(1) }']);
    refuse('K2-CONST-001', 'const func f(): u64 {\n    defer { let n = 1 }\n    return 1\n}\nconst N: u64 = f()\nfunc main() { print(N) }\n', ['    defer { let n = 1 }\n', '']);

    // spec: 4.6/each-encountered-registration-executes-once-conditional-branches
    runs('in 2\nin 1\nbody 9\nsecond\nfirst 9', 'func f(on: bool) {\n    var n = 1\n    defer { print("first {n}") }\n    if on {\n        defer { print("in 1") }\n        defer { print("in 2") }\n    }\n    defer { print("second") }\n    if !on { defer { print("never") } }\n    n = 9\n    print("body {n}")\n}\nfunc main() { f(true) }\n');

    // spec: 4.6/drop-order
    // The deferred read runs before the owner is gone, and the owner cannot be moved away under it, on the way of an error either.
    runs('1 a\nfailed', 'func fails(): Result<i32, i32> { return err(1) }\nfunc f(): Result<i32, i32> {\n    let s = String("a")\n    defer { print("{s.byteLength} {s}") }\n    let n = try fails()\n    return ok(n)\n}\nfunc main() {\n    match f() {\n        ok(n) => { print(n) }\n        err(e) => { print("failed") }\n    }\n}\n');
    refuse('K2-DEFER-003', 'func eat(s: String) { }\nfunc f(on: bool) {\n    let s = String("a")\n    defer { print(s) }\n    if on { eat(take s) }\n}\nfunc main() { }\n', ['eat(take s)', 'print(s)']);
    refuse('K2-DEFER-003', 'func eat(s: String) { }\nfunc f() {\n    let s = String("a")\n    defer { print(s) }\n    defer { eat(take s) }\n}\nfunc main() { }\n', ['eat(take s)', 'print(s)']);

    // spec: 4.6/a-defer-action-is-lowered-into-validated
    refuse('K2-BORROW-001', 'func change(n: edit i32) { n += 1 }\nfunc f(n: edit i32): view i32 from n {\n    defer { change(edit n) }\n    return view n\n}\nfunc main() { }\n', ['    defer { change(edit n) }\n', '']);
    refuse('K2-BORROW-001:5', 'func main() {\n    var s = String("a")\n    let e = edit s\n    defer { e.append("y") }\n    print(s)\n}\n', ['defer { e.append("y") }', 'e.append("y")']);
    accept('func main() {\n    var s = String("a")\n    defer { s.append("y") }\n    let v = view s\n    print(v)\n}\n');

    // spec: 4.6/calls-inside-defer-use-normal-view-edit
    refuse('K2-CALL-001:4', 'func change(s: edit String) { s.append("x") }\nfunc main() {\n    var s = String("a")\n    defer { change(s) }\n}\n', ['change(s)', 'change(edit s)']);
    refuse('K2-OWN-002:4', 'func eat(s: String) { }\nfunc main() {\n    var s = String("a")\n    defer { eat(s) }\n}\n', ['eat(s)', 'eat(take s)']);
    runs('body\nhandled 7', 'func fails(): Result<i32, i32> { return err(7) }\nfunc main() {\n    defer {\n        match fails() {\n            ok(n) => { print(n) }\n            err(e) => { print("handled {e}") }\n        }\n    }\n    print("body")\n}\n');
    // A stop stays a stop.
    stops('trap: ', 'func main() {\n    var xs: List<i32> = list[]\n    defer { print("after") }\n    print(xs[3])\n}\n');

    // spec: 4.6/conformance
    // Every way out of nested blocks with owners in them, some moved: each is used and freed once (the sanitizer looks).
    const exits = 'func fails(on: bool): Result<String, i32> {\n    if on { return err(1) }\n    return ok(String("made"))\n}\nfunc eat(s: String): u64 { return s.byteLength }\n' +
        'func f(way: i32): Result<u64, i32> {\n    let a = String("a long string that needs the heap for its text")\n    defer { print("a {a.byteLength}") }\n    var sum: u64 = 0\n    for i in 0..4 {\n        let b = String("b long string that needs the heap for its text")\n        defer { print("b {i} {b.byteLength}") }\n' +
        '        let c = String("c long string that needs the heap for its text")\n        if way == 0 { continue }\n        if way == 1 { break }\n        sum = sum + eat(take c)\n        if way == 2 { return ok(sum) }\n        if way == 3 {\n            defer { print("inner") }\n            let d = try fails(i == 1)\n            defer { print(d) }\n        }\n    }\n    return ok(sum)\n}\n' +
        'func main() {\n    for way in 0..5 { let _ = f(way as i32) }\n}\n';
    const rounds = [0, 1, 2, 3].map(i => `b ${i} 46`);
    const said = [...rounds, 'a 46', 'b 0 46', 'a 46', 'b 0 46', 'a 46', 'made', 'inner', 'b 0 46', 'inner', 'b 1 46', 'a 46', ...rounds, 'a 46'].join('\n');
    runs(said, exits, { modes: [[], ['--kon-opt'], ...(process.platform === 'win32' ? [['--sanitize=address']] : [])] });
};
