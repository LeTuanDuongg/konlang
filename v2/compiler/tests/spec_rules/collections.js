'use strict';
// Section 5: collections, strings, iterators.
const assert = require('node:assert/strict');
module.exports = ({ refuse, accept, runs, stops, job, finding }) => {
    const main = body => `func main() {\n${body.trimEnd().split('\n').map(l => '    ' + l.trimStart()).join('\n')}\n}\n`;         // the first line of the body is line 2

    // spec: 5.1/fixed-arrays-t-n-have-compile-time
    runs('one\n4 1 1 0 3', 'const N: u64 = 2\nfunc one(): i32 {\n    print("one")\n    return 1\n}\n' + main('let a = [one(); 4]\nlet b = [0; N + 1]\nlet n: u64 = a.length\nprint("{n} {a[0]} {a[3]} {b[2]} {b.length}")'));
    refuse('K2-CONST-001', main('let a = [0; 65537]'), ['65537', '65536']);
    refuse('K2-CONST-001', 'func f(n: u64) { let a = [0; n] }\nfunc main() { }\n', ['; n]', '; 4]']);
    refuse('K2-TYPE-002', main('let a = [String("a"); 2]'), ['String("a")', '"a"']);
    refuse('K2-TYPE-001', main('let a = list[]'), ['let a', 'let a: List<i32>']);

    // spec: 0/simple-discoverable-apis, 5.1/length-is-a-read-only-property-returning
    runs('3 2', main('let c = [1, 2, 3]\nlet xs: List<i32> = list[1, 2]\nlet a: u64 = c.length\nlet b: u64 = xs.length\nprint("{a} {b}")'));
    accept('const func f(): u64 {\n    let c = [1, 2, 3]\n    return c.length\n}\n@check(f() == 3)\nconst N: u64 = f()\nfunc main() { let a: [i32; N] = [1, 2, 3] }\n'.replace('@check(f() == 3)\n', ''));
    refuse('K2-TYPE-002:3', main('var xs: List<i32> = list[1, 2]\nxs.length = 1'), ['xs.length = 1', 'xs.clear()']);
    refuse('K2-FRONTEND-001:3', main('var xs: List<i32> = list[1, 2]\nlet n = xs.length()'), ['xs.length()', 'xs.length']);

    // spec: 5.1/add-value-appends-and-may-reallocate-pop
    runs('4 true 9 1 3\n2 3\n5 7 0 true', main('var xs: List<i32> = list[1, 2, 3]\nxs.add(9)\nlet n = xs.length\nlet last = xs.pop()\nlet had = last.isSome()\nlet nine = last.unwrap()\nlet first = xs.remove(0)\nprint("{n} {had} {nine} {first} {xs[1]}")\nprint("{xs[0]} {xs[1]}")\n' +
        'xs.set(0, 5)\nxs[1] = 7\nlet a = xs[0]\nlet b = xs[1]\nxs.clear()\nlet none1 = xs.pop().isNone()\nprint("{a} {b} {xs.length} {none1}")'));
    for (const body of ['var xs: List<i32> = list[1]\nlet i: u64 = 1\nprint(xs[i])', 'let xs = [1, 2]\nfor i in 0..(3 as u64) { print(xs[i]) }', 'var xs: List<i32> = list[1]\nlet i: u64 = 1\nxs[i] = 2', 'var xs: List<i32> = list[1]\nlet i: u64 = 1\nlet x = xs.remove(i)'])
        stops('', main(body), { modes: [[], ['--fast-dev'], ['--kon-opt'], ['--release'], ['--max-perf']] });

    // spec: 5.1/crucial-ownership-distinction
    refuse('K2-OWN-002:3', main('var xs: List<String> = list[String("a")]\nlet x: String = xs[0]'), ['xs[0]', 'xs.remove(0)']);
    // Without a type it is a view, so the list still has it.
    refuse('K2-BORROW-001:4', main('var xs: List<String> = list[String("a")]\nlet x = xs[0]\nxs.clear()\nprint(x)'), ['    print(x)\n', '']);
    refuse('K2-BORROW-001:4', main('var xs: List<String> = list[String("a"), String("b")]\nlet x = view xs[0]\nxs[0].append("c")\nprint(x)'), ['print(x)', 'print(xs[1])']);
    refuse('K2-BORROW-001:4', main('var xs: List<String> = list[String("a"), String("b")]\nlet x = edit xs[0]\nprint(xs[0])\nx.append("c")'), ['print(xs[0])', 'print("b")']);
    runs('7 b bc', main('let ns: List<i32> = list[7]\nlet n = ns[0]\nvar xs: List<String> = list[String("a"), String("b")]\nxs[0] = String("new")\nlet last = xs.pop().unwrap()\nlet e = edit xs[0]\ne.clear()\ne.append("bc")\nprint("{n} {last} {xs[0]}")'),
        { modes: [[], ['--kon-opt'], ...(process.platform === 'win32' ? [['--sanitize=address']] : [])] });

    // spec: 5.1/fixed-array-indexed-owner-extraction-follows-v1
    // Rule 5: the message says that taking an element takes the whole array.
    refuse('K2-OWN-002:3', main('let xs = [String("a"), String("b")]\nlet x = xs[0]'), ['= xs[0]', '= take xs[0]'], { words: ['all of `xs` is gone with it'] });
    refuse('K2-OWN-001:4', main('let xs = [String("a"), String("b")]\nlet x = take xs[0]\nprint(xs[1])'), ['take xs[0]', 'view xs[0]']);
    runs('a b', main('let xs = [String("a"), String("b")]\nlet x = view xs[0]\nprint("{x} {xs[1]}")'));

    // spec: 5.1/no-collection-modification-that-reallocates-changes-length
    for (const act of ['xs.add(String("c"))', 'let p = xs.pop()', 'let r = xs.remove(0)', 'xs.clear()', 'xs.reserve(9)', 'xs.insert(0, String("c"))', 'xs = list[]'])
        refuse('K2-BORROW-001:4', main(`var xs: List<String> = list[String("a"), String("b")]\nlet x = view xs[0]\n${act}\nprint(x)`), ['print(x)', 'print("b")']);
    refuse('K2-BORROW-001:3', main('var xs: List<String> = list[String("a")]\nfor x in xs { xs.clear() }'), ['xs.clear()', 'print(x)']);

    // spec: 5.1/capacity-is-a-read-only-property-for
    runs('0 true 0', main('var xs: List<i32> = list[]\nlet none1 = xs.capacity\nxs.reserve(10)\nlet a = xs.capacity >= 10\nprint("{none1} {a} {xs.length}")'));
    refuse('K2-TYPE-002:3', main('var xs: List<i32> = list[]\nxs.capacity = 9'), ['xs.capacity = 9', 'xs.reserve(9)']);
    refuse('K2-EFFECT-001', '@noalloc\nfunc f(xs: edit List<i32>): u64 {\n    xs.reserve(3)\n    return xs.capacity\n}\nfunc main() { }\n', ['    xs.reserve(3)\n', '']);

    // spec: 5.1/list-t-filled-count-u64-value-t
    runs('3 3 7 0', main('let xs = List<i32>.filled(3, 7)\nlet none1 = List<i32>.filled(0, 7)\nprint("{xs.length} {xs.capacity} {xs[2]} {none1.length}")'));
    stops('', main('let n: u64 = 18446744073709551615\nlet xs = List<u64>.filled(n, 7)\nprint(xs.length)'));
    refuse('K2-TYPE-002', main('let xs = List<String>.filled(3, String("a"))'), ['String>.filled(3, String("a"))', 'str>.filled(3, "a")']);
    refuse('K2-FRONTEND-001', main('let s = String("a")\nlet v = view s\nlet xs = List<view String>.filled(3, v)'), ['List<view String>.filled(3, v)', 'v.byteLength']);
    // What a type parameter stands for is looked at in each instance.
    refuse('K2-FRONTEND-001', 'func f<T>(x: T): List<T> where T: Copy { return List<T>.filled(3, x) }\n' + main('let s = String("a")\nlet v = view s\nlet xs = f(v)'), ['f(v)', 'f(v.byteLength)']);

    // spec: 5.2/canonical-methods-map-insert-key-value-option
    runs('true one 1\nuno\n1 uno 0 true\ntrue false true 1 true false', main('var m = Map<String, String>.new()\nlet a = m.insert(String("1"), String("one")).isNone()\nlet one = String("1")\nlet n = m.length\nif some(got) = m.get(view one) { print("{a} {got} {n}") }\n' +
        'let old = m.insert(String("1"), String("uno")).unwrap()\nif some(got) = m.get(view one) { print(got) }\nlet k = m.length\nlet out = m.remove(view one).unwrap()\nlet gone = m.get(view one).isNone()\nprint("{k} {out} {m.length} {gone}")\n' +
        'var s = Set<String>.new()\nlet b = s.add(String("4"))\nlet c = s.add(String("4"))\nlet four = String("4")\nlet d = s.contains(view four)\nlet e = s.length\nlet f = s.remove(view four)\nlet g = s.contains(view four)\nprint("{b} {c} {d} {e} {f} {g}")'));
    finding('5.2 and 3.3: a local that is called like an import of std/map.kon hides it there', () =>
        refuse('K2-TYPE-002', main('let key = 1\nvar m = Map<i32, i32>.new()'), ['let key', 'let other'], { words: ['`key.Hash` is not defined here'] }));
    // `get` borrows: the map stays as it is while the value is read.
    refuse('K2-BORROW-001:6', main('var m = Map<i32, String>.new()\nlet none1 = m.insert(1, String("a"))\nlet one = 1 as i32\nlet got = m.get(view one)\nlet old = m.remove(view one)\nprint(got.isSome())'), ['    print(got.isSome())\n', '']);
    refuse('K2-TYPE-002:3', main('var m = Map<i32, i32>.new()\nlet x = m[1]'), ['m[1]', 'm.length']);
    refuse('K2-TYPE-002:3', main('var m = Map<i32, i32>.new()\nm[1] = 2'), ['m[1] = 2', 'let old = m.insert(1, 2)']);

    // ---- 5.3 Text

    // spec: 5.3/a-string-literal-is-static-str-without
    refuse('K2-EFFECT-001', '@noalloc\nfunc f(): u64 {\n    let s = "text"\n    let t = String(s)\n    return t.byteLength\n}\nfunc main() { }\n', ['String(s)', 's']);
    runs('a a a a', main('let l: str = "a"\nlet a = String(l)\nlet b = String(view a)\nlet v = view a\nlet c = String(v)\nvar xs: List<String> = list["a"]\nprint("{a} {b} {c} {xs[0]}")'));
    refuse('K2-CALL-001', main('let s = String("a")\nlet t = String(take s)'), ['take s', 'view s']);
    refuse('K2-TYPE-002:3', main('let l: str = "a"\nlet s: String = l'), ['= l', '= String(l)']);

    // spec: 5.3/string-and-str-expose-bytelength-read-only
    runs('5 6', main('let l = "h\u00e9llo"\nlet s = String("hello")\nlet a: u64 = s.byteLength\nprint("{a} {l.byteLength}")'));
    refuse('K2-TEXT-001:3', main('let s = String("a")\nlet n = s.length'), ['s.length', 's.byteLength']);
    refuse('K2-TEXT-001:2', main('let n = "a".length'), ['"a".length', '"a".byteLength']);
    refuse('K2-TYPE-002:3', main('var s = String("a")\ns.byteLength = 3'), ['s.byteLength = 3', 's.clear()']);

    // spec: 5.3/charactercount, 5.3/example-xin-cha-o-has-9-utf
    // Letters with marks, flags, joined emoji, a conjunct and CRLF: bytes, scalar values, clusters.
    runs('9 8 8\n3 2 1\n8 2 1\n11 3 1\n9 3 1\n2 2 1\n0 0 0', 'func count(s: view str) {\n    let a: u64 = s.characterCount()\n    let b: u64 = s.graphemeCount()\n    print("{s.byteLength} {a} {b}")\n}\n' +
        main(['Xin ch\u00e0o', 'a\u0301', '\u{1F1FB}\u{1F1F3}', '\u{1F469}\u200d\u{1F4BB}', '\u0915\u094d\u0937', '\\r\\n', ''].map(t => `count("${t}")`).join('\n')));
    refuse('K2-EFFECT-001', '@noalloc\nfunc f(s: view String): u64 {\n    let t = String(s)\n    return s.characterCount() + s.graphemeCount()\n}\nfunc main() { }\n', ['    let t = String(s)\n', '']);

    // spec: 5.3/valid
    for (const text of ['"a"', 'String("a")']) {
        for (const [bad, good] of [['length', 'byteLength'], ['length()', 'byteLength'], ['characters()', 'characterCount()'], ['graphemes()', 'graphemeCount()']])
            refuse('K2-TEXT-001:3', main(`let s = ${text}\nlet n = s.${bad}`), [bad, good], { words: [`\`${good}\``] });
    }

    // spec: 5.3/byte-i-returns-the-checked-utf-8
    runs('195 b', main('let s = "a\u00e9b"\nlet t = s.sliceBytes(3, 4)\nlet n = s.byte(1)\nprint("{n} {t}")'));
    refuse('K2-TYPE-002:3', main('let s = "abc"\nlet n = s[0]'), ['s[0]', 's.byte(0)']);
    for (const body of ['let n = s.byte(4)', 'let t = s.sliceBytes(0, 2)', 'let t = s.sliceBytes(2, 1)', 'let t = s.sliceBytes(0, 5)'])
        stops('', main(`let s = String("a\u00e9b")\n${body}`), { modes: [[], ['--kon-opt'], ['--release']] });

    // spec: 5.3/append-source-mutates-edit-string-if-invoked
    runs('ab 0 0 c', main('var s = String("a")\ns.append("b")\nprint_(view s)\ns.clear()\nlet n = s.characterCount()\nprint("{s.byteLength} {n} c")').replace('print_(view s)', 'let t = String(view s)').replace('print("{s', 'print("{t} {s'));
    refuse('K2-BORROW-002:3', main('let s = String("a")\ns.append("b")'), ['let s', 'var s']);
    refuse('K2-BORROW-001:4', main('var s = String("a")\nlet v = view s\ns.append("b")\nprint(v)'), ['    print(v)\n', '']);
    refuse('K2-BORROW-001:3', main('var s = String("a")\ns.append(view s)'), ['view s', '"b"']);

    // ---- 5.4 For loops

    // spec: 5.4/start-end-denotes-a-half-open-integer
    runs('low\nhigh\n2\n3\n4\nnone', 'func low(): i32 {\n    print("low")\n    return 2\n}\nfunc high(): i32 {\n    print("high")\n    return 5\n}\n' + main('for i in low()..high() { print(i) }\nfor i in 5..2 { print("never") }\nfor i in 3..3 { print("never") }\nprint("none")'));
    refuse('K2-TYPE-002', 'func f(a: i32, b: u64) {\n    for i in a..b { }\n}\nfunc main() { }\n', ['b: u64', 'b: i32']);
    for (const range of ['1.5..4.0', 'true..false', '"a".."b"'])
        refuse('K2-TYPE-002:2', main(`for i in ${range} { }`), [range, '1..4'], { words: ['counts integers'] });

    // spec: 5.4/for-built-in-fixed-arrays-lists-and
    runs('3\na\nb\n2 3', 'func sum(xs: ViewSlice<i32>): i32 {\n    var n: i32 = 0\n    for x in xs { n += x }\n    return n\n}\n' + main('let ns: List<i32> = list[1, 2]\nprint(sum(ns.slice(0, 2)))\nlet xs: List<String> = list[String("a"), String("b")]\nfor x in xs { print(x) }\nvar n: i32 = 0\nfor x in [1 as i32, 2] { n += x }\nprint("{xs.length} {n}")'));
    refuse('K2-CALL-001:4', 'func eat(s: String) { }\n' + main('let xs: List<String> = list[String("a")]\nfor x in xs { eat(take x) }'), ['eat(take x)', 'print(x)']);

    // spec: 5.4/when-collection-is-an-owned-temporary-such
    runs('a\na\nb\n1 0', 'func made(): List<String> { return list[String("a"), String("b"), String("c")] }\nfunc f(): i32 {\n    for x in made() { return 1 }\n    return 0\n}\nfunc g(): Option<i32> {\n    for x in made() { let n: i32 = try miss() }\n    return some(1)\n}\nfunc miss(): Option<i32> { return none }\n' +
        main('for x in made() {\nprint(x)\nbreak\n}\nfor x in made() {\nif x == "c" { continue }\nprint(x)\n}\nlet a = f()\nlet b = g().isSome()\nvar c = 0\nif b { c = 1 }\nprint("{a} {c}")'), { modes: [[], ['--kon-opt'], ...(process.platform === 'win32' ? [['--sanitize=address']] : [])] });
    refuse('K2-BORROW-004', main('let z = String("z")\nvar kept = view z\nfor x in list[String("a")] { kept = x }\nprint(kept)'), ['kept = x', 'print(x)']);
    refuse('K2-FRONTEND-001:2', main('for edit x in list[1, 2] { x += 1 }'), ['for edit x in list[1, 2] { x += 1 }', 'for x in list[1, 2] { print(x) }']);

    // spec: 5.4/for-edit-item-in-collection-requires-a
    runs('2 3', main('var xs: List<i32> = list[1, 2]\nfor edit x in xs { x += 1 }\nprint("{xs[0]} {xs[1]}")'));
    refuse('K2-BORROW-002:3', main('let xs: List<i32> = list[1, 2]\nfor edit x in xs { x += 1 }'), ['let xs', 'var xs']);
    refuse('K2-BORROW-001:3', main('var xs: List<i32> = list[1, 2]\nfor edit x in xs { xs.add(1) }'), ['xs.add(1)', 'x += 1']);
    refuse('K2-BORROW-001', main('var one = String("a")\nvar xs: List<String> = list[String("b")]\nvar kept: Option<edit String> = none\nfor edit x in xs { kept = some(edit x) }\nxs.clear()\nprint(kept.isSome())'), ['xs.clear()', 'print(one)']);

    // spec: 5.4/break-continue-run-normal-scope-cleanup-modifying
    runs('0\n1\nend', main('for i in 0..9 {\ndefer { print(i) }\nif i == 0 { continue }\nbreak\n}\nprint("end")'));
    refuse('K2-BORROW-001:3', main('var xs: List<i32> = list[1, 2]\nfor x in xs { let last = xs.pop() }'), ['let last = xs.pop()', 'print(x)']);

    // spec: 5.4/custom-iterator-objects-are-supported-through-an
    const down = 'struct Down implements Iterator<i32> {\n    n: i32\n    func intoIterator(take self): Down { return self }\n    func next(edit self): Option<i32> {\n        if self.n == 0 { return none }\n        self.n -= 1\n        return some(self.n)\n    }\n}\n';
    runs('1\n0', down + main('let it = Down { n: 2 }\nfor i in move it { print(i) }'));
    refuse('K2-OWN-001', down + main('let it = Down { n: 2 }\nfor i in move it { print(i) }\nprint(it.n)'), ['    print(it.n)\n', '']);
    refuse('K2-IFACE-001', down.replace(' implements Iterator<i32>', '') + main('let it = Down { n: 2 }\nfor i in move it { print(i) }'), ['struct Down ', 'struct Down implements Iterator<i32> ']);
    // What it gives is owned: a borrow of the iterator itself cannot be given.
    refuse('K2-BORROW-003:3', 'struct Names implements Iterator<view String> {\n    all: List<String>\n    func next(edit self): Option<view String> { return some(view self.all[0]) }\n    func intoIterator(take self): Names { return self }\n}\nfunc main() { }\n');
    // spec: 26.73/copying-a-view-into-a-list
    const copied = 'func main() {\n    var xs = list[String("a"), String("b")]\n    var ns = list[1, 2, 3]\n    let part = ns.slice(1, 3)\n    var copy = part.toList()\n    copy.add(9)\n    ns[1] = 7\n    print("{copy.length} {copy[0]} {copy[1]} {ns.length}")\n}\n';
    runs('3 2 3 3', copied);
    refuse('K2', copied.replace('part.toList()', 'part.toList(1)'));
};
