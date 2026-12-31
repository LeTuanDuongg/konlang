'use strict';
// Section 20: the signatures of the core library. A result is bound with its type, so another result type is refused.
// What allocators do is in interop.js (section 10.3), sizes and alignments beside C in generics.js (section 6.3).
const assert = require('node:assert/strict');
const path = require('node:path');
module.exports = ({ refuse, accept, runs, stops, job }) => {
    const main = (...lines) => `func main() {\n${lines.map(l => '    ' + l).join('\n')}\n}\n`;       // the first line of the body is line 2

    // spec: 20/to-keep-implementations-from-inventing-incompatible-apis
    // spec: 20/list-t-func-add-edit-self-value, 20/list-t-func-pop-edit-self-option, 20/list-t-func-remove-edit-self-index
    // spec: 20/list-t-func-set-edit-self-index, 20/list-t-func-clear-edit-self-drops, 20/list-t-length-u64-and-capacity-u64
    const owners = main('var xs: List<String> = list[]', 'let a = String("owned a")', 'xs.add(take a)', 'xs.add(String("owned b"))', 'xs.add(String("owned c"))',
        'let p: Option<String> = xs.pop()', 'let last: String = (take p).unwrap()', 'xs.set(1, String("owned d"))', 'let first: String = xs.remove(0)', 'let n: u64 = xs.length', 'let room: u64 = xs.capacity', 'let kept = room >= n',
        'print("{last} {first} {xs[0]} {n} {kept}")', 'xs.set(0, String("owned e"))', 'xs.add(String("owned f"))', 'xs.clear()', 'let gone = xs.pop().isNone()', 'print("{gone} {xs.length}")');
    runs('owned c owned a owned d 1 true\ntrue 0', owners, { modes: [[], ['--kon-opt'], ...(process.platform === 'win32' ? [['--sanitize=address']] : [])] });
    // What was replaced, cleared or taken out is dropped, and once: ASan above sees a second time, this a missing one.
    job('nothing is left', async ({ emitter, clang, run, write, root }) => {
        if (!emitter) { console.log('library.js: SKIP, no OWN_EMIT: blocks left on the heap are not counted'); return; }
        const said = await run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, '--debug', path.relative(root, write({ 'owners.kon': owners }).main)]);
        assert.match(said.text, /owners\s+exit 0 allocs=[1-9]\d* frees=\d+ live_blocks=0 live_bytes=0/);
    });
    refuse('K2-OWN-002:4', main('var xs: List<String> = list[]', 'let a = String("a")', 'xs.add(a)'), ['add(a)', 'add(take a)']);
    refuse('K2-BORROW-002:3', main('let xs: List<i64> = list[1]', 'xs.add(2)'), ['let xs', 'var xs']);
    refuse('K2-TYPE-002:3', main('var xs: List<i64> = list[1]', 'let p: i64 = xs.pop()'), ['p: i64', 'p: Option<i64>']);
    for (const outside of ['let r = xs.remove(2)', 'xs.set(2, 0)', 'let s = xs.editSlice(1, 3)', 'let s = xs.editSlice(2, 1)'])
        stops('', main('var xs: List<i64> = list[1, 2]', outside, 'print(xs.length)'), { modes: [[], ['--kon-opt'], ['--release']] });

    // spec: 20/list-t-func-editslice-edit-self-start
    runs('2 9 4', main('var xs: List<i64> = list[1, 2, 3, 4]', 'var s: EditSlice<i64> = xs.editSlice(1, 3)', 's[0] = 9', 'let n = s.length', 'print("{n} {xs[1]} {xs.length}")'));
    refuse('K2-BORROW-001:4', main('var xs: List<i64> = list[1, 2]', 'var s = xs.editSlice(0, 1)', 'print(xs[0])', 's[0] = 9'), ['    print(xs[0])\n', '']);

    // spec: 20/string-func-append-s-edit-self-source, 20/abi-api-distinction, 20/string-func-clear-edit-self-sets-empty
    // spec: 20/string-str-bytelength-u64-read-only-utf, 20/string-str-func-charactercount-view-self-u64
    // spec: 20/string-str-func-graphemecount-view-self-u64, 20/string-str-func-byte-view-self-index
    runs('5 4 3 97 é\n5 4 3 97\n0', main('var s = String("a")', 'let b = String("é")', 's.append("x")', 's.append(view b)',
        'let n: u64 = s.byteLength', 'let c: u64 = s.characterCount()', 'let g: u64 = s.graphemeCount()', 'let y: u8 = s.byte(0)', 'print("{n} {c} {g} {y} {b}")',
        'let t: str = "axé"', 'let n2: u64 = t.byteLength', 'let c2: u64 = t.characterCount()', 'let g2: u64 = t.graphemeCount()', 'let y2: u8 = t.byte(0)', 'print("{n2} {c2} {g2} {y2}")',
        's.clear()', 'print(s.byteLength)'));
    // An owner by its name is lent, never moved, and nothing else than text is a source.
    runs('ab b', main('var s = String("a")', 'let b = String("b")', 's.append(b)', 'print("{s} {b}")'));
    refuse('K2-TYPE-002:3', main('var s = String("a")', 's.append(4)'), ['append(4)', 'append("4")']);
    refuse('K2-BORROW-002:3', main('let s = String("a")', 's.clear()'), ['let s', 'var s']);
    stops('', main('let s = String("a")', 'print(s.byte(1))'), { modes: [[], ['--kon-opt'], ['--release']] });

    // spec: 20/map-k-v-insert-key-k-value, 20/map-k-v-get-key-view-k, 20/map-k-v-remove-key-view-k
    // spec: 20/set-t-add-value-t-bool-takes, 20/set-t-contains-value-view-t-bool
    const map = 'import "std/map.kon" as map\n';
    runs('w\ntrue v w true k\ntrue false true false x\ndone', map + main('var m = map.map<String, String>()', 'let k = String("k")',
        'let old: Option<String> = m.insert(String("k"), String("v"))', 'let second: Option<String> = m.insert(String("k"), String("w"))',
        'if true {', '    let found: Option<view String> = m.get(view k)', '    if some(v) = found { print(v) }', '}',
        'let gone: Option<String> = m.remove(view k)', 'let a = old.isNone()', 'let b = (take second).unwrap()', 'let c = (take gone).unwrap()', 'let d = m.get(view k).isNone()', 'print("{a} {b} {c} {d} {k}")',
        'var s = map.set<String>()', 'let x = String("x")', 'let e: bool = s.add(String("x"))', 'let f: bool = s.add(String("x"))', 'let g: bool = s.contains(view x)', 'let h: bool = s.contains(view k)', 'print("{e} {f} {g} {h} {x}")', 'print("done")'),
        { modes: [[], ['--kon-opt'], ...(process.platform === 'win32' ? [['--sanitize=address']] : [])] });
    refuse('K2-BORROW-001', map + main('var m = map.map<i64, String>()', 'let one: i64 = 1', 'let o = m.insert(1, String("v"))', 'let found = m.get(view one)', 'let r = m.remove(view one)', 'print(found.isNone())'), ['    print(found.isNone())\n', '']);
    refuse('K2-OWN-002', map + main('var s = map.set<String>()', 'let x = String("x")', 'let e = s.add(x)'), ['add(x)', 'add(take x)']);

    // spec: 20/equal-func-equals-view-self-other-view, 20/order-func-compare-view-self-other-view, 20/hash-func-hash-view-self-u64-equal
    // spec: 20/show-func-totext-view-self-string-explicit, 20/iterator-t-func-next-edit-self-option, 20/show-and-print
    for (const [name, method, wrong] of [
        ['Equal', 'func equals(view self, other: view P): bool { return true }', ['other: view P', 'other: P']],
        ['Order', 'func compare(view self, other: view P): i32 { return 0 }', ['i32', 'i64']],
        ['Hash', 'func hash(view self): u64 { return 1 }', ['view self', 'edit self']],
        ['Show', 'func toText(view self): String { return String("p") }', ['String { return String("p")', 'str { return "p"']],
        ['Iterator<i64>', 'func next(edit self): Option<i64> { return none }', ['edit self', 'view self']]]) {
        const good = `struct P implements ${name} {\n    n: u8\n    pub ${method}\n}\nfunc main() { }\n`;
        accept(good);
        refuse('K2-IFACE-001', good.replace(...wrong), [wrong[1], wrong[0]]);
    }
    const id = 'struct Id implements Show {\n    n: i64\n    pub func toText(view self): String { return "#{self.n}" }\n}\nstruct Up implements Iterator<i64> {\n    n: i64\n    pub func next(edit self): Option<i64> {\n        if self.n == 3 { return none }\n        self.n += 1\n        return some(self.n)\n    }\n}\n';
    // Printing reads: the owner is there afterwards.
    runs('#4\n#4 own\nown\n6 3 true', id + main('let i = Id { n: 4 }', 'let s = String("own")', 'print(i)', 'print("{i} {s}")', 'print(s)', 'var up = Up { n: 0 }', 'var sum = 0', 'for x in edit up { sum += x }', 'let more = up.next().isNone()', 'print("{sum} {up.n} {more}")'));

    // spec: 20/hash-behavior
    runs('true true 100', map + 'derive_line\nstruct K {\n    a: i64\n    b: i64\n}\n'.replace('derive_line\nstruct K', 'struct K derive(Copy, Equal, Hash)') + main('let one = K { a: 1, b: 2 }', 'let two = K { a: 1, b: 2 }', 'let same = one.hash() == two.hash()', 'let again = one.hash() == one.hash()',
        'var m = map.map<K, i64>()', 'for i in 0..100 { let o = m.insert(K { a: i, b: 0 - i }, i) }', 'var right: i64 = 0', 'for i in 0..100 {', '    let k = K { a: i, b: 0 - i }', '    if some(v) = m.get(view k) { if v == i { right += 1 } }', '}', 'print("{same} {again} {right}")'));

    // spec: 20/option-t-func-issome-view-self-bool, 20/result-t-e-func-isok-view-self
    // spec: 20/option-t-func-unwrap-take-self-t, 20/result-t-e-func-unwrap-take-self
    runs('true false false true\ntrue false false true\na b c', main('let a: Option<String> = some(String("a"))', 'let n: Option<String> = none', 'let r: Result<String, String> = ok(String("b"))', 'let e: Result<String, String> = err(String("c"))',
        'let a1: bool = a.isSome()', 'let a2: bool = a.isNone()', 'let a3 = n.isSome()', 'let a4 = n.isNone()', 'print("{a1} {a2} {a3} {a4}")',
        'let r1: bool = r.isOk()', 'let r2: bool = r.isErr()', 'let r3 = e.isOk()', 'let r4 = e.isErr()', 'print("{r1} {r2} {r3} {r4}")',
        'let x: String = (take a).unwrap()', 'let y: String = (take r).unwrap()', 'let z: String = (take e).unwrapError()', 'print("{x} {y} {z}")'));
    refuse('K2-OWN-002:3', main('let a: Option<String> = some(String("a"))', 'let x = a.unwrap()'), ['a.unwrap()', '(take a).unwrap()']);
    refuse('K2-OWN-001:4', main('let a: Option<String> = some(String("a"))', 'let x = (take a).unwrap()', 'print(a.isSome())'), ['    print(a.isSome())\n', '']);
    for (const wrong of ['let n: Option<i64> = none\n    print(n.unwrap())', 'let r: Result<i64, i64> = err(1)\n    print(r.unwrap())', 'let r: Result<i64, i64> = ok(1)\n    print(r.unwrapError())'])
        stops('', main(wrong), { modes: [[], ['--kon-opt'], ['--release']] });

    // spec: 20/const-sizeof-t-alignof-t-pure-target
    runs('16 8 12 4', 'struct A {\n    a: u8\n    b: u64\n}\nstruct B {\n    a: u8\n    b: u32\n    c: u8\n}\nconst S: u64 = sizeOf<A>()\n' + main('let a: u64 = alignOf<A>()', 'let b = sizeOf<B>()', 'let c = alignOf<B>()', 'print("{S} {a} {b} {c}")'));
};
