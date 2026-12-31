'use strict';
// node v2/compiler/tests/spec_agreement.js KON
// Places where the specification and the compiler once disagreed (SPEC_SIMPLIFICATION_PROPOSAL.md, question 17). Each
// program is one statement of the specification: it is accepted, or refused with the message given.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const kon = process.argv[2] && path.resolve(process.argv[2]);
if (!kon) throw Error('usage: spec_agreement.js KON');
const root = path.resolve(__dirname, '../../..');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/spec-agreement-'));
const main = 'func main() { }\n';
const accepted = {
    // 6.2: Equal, Hash, Order and Show are built in, as a derive, by hand and as a bound.
    'interfaces-derive': `struct P derive(Copy, Equal, Hash, Order, Show) {\n    x: i64\n}\n${main}`,
    'interfaces-hand': 'struct P implements Equal, Hash {\n    x: i64\n    func equals(view self, other: view Self): bool { return self.x == other.x }\n' +
        `    func hash(view self): u64 { return self.x as u64 }\n}\n${main}`,
    'interfaces-module': 'import "std/interfaces.kon" as key\nfunc one<K>(a: view K): u64 where K: key.Hash { return a.hash() }\n' +
        'func two<K>(a: view K): u64 where K: Hash { return one<K>(view a) }\n' + main,
    'interfaces-bound': 'func same<T>(a: view T, b: view T): bool where T: Equal + Hash {\n    return a.hash() == b.hash() && a.equals(b)\n}\n' +
        'struct P derive(Equal, Hash) {\n    x: i64\n}\nfunc main() {\n    let a = P { x: 1 }\n    let b = P { x: 2 }\n    print(same(a, b))\n    let n: i64 = 3\n    print(same(n, n))\n}\n',
    'interfaces-map': 'import "std/map.kon" as table\nstruct P derive(Copy, Equal, Hash) {\n    x: i64\n}\nfunc main() {\n    var m = table.map<P, i64>()\n    m.insert(P { x: 1 }, 5)\n}\n',
    // 5.1 and 26.23: a repeat count may be a constant expression.
    'repeat': `const N: u64 = 3\nfunc main() {\n    let a = [0 as i64; N + 1]\n    print(a[3])\n}\n`,
    'large-type': `struct Big {\n    bytes: [u8; 100000]\n}\n${main}`,
    // 3.2: a function without a receiver may live in a type.
    'receiverless': 'struct P {\n    x: i64\n    func make(x: i64): P { return P { x: x } }\n}\nfunc main() {\n    let p = P.make(3)\n    print(p.x)\n}\n',
    // 3.4: a value made in the argument itself is held for the call.
    'temporary': 'struct P {\n    x: i64\n}\nfunc read(p: view P): i64 { return p.x }\nfunc main() { print(read(P { x: 4 })) }\n',
    // 2.1 and 5.3: a text literal becomes a String where one is expected.
    'literal-string': 'func f(s: String): u64 { return s.byteLength }\nfunc main() { print(f("abc")) }\n',
    // 3.1: default and named arguments.
    'arguments': 'func f(a: i64, b: i64 = 1): i64 { return a - b }\nfunc main() { print(f(2, b: 5) + f(2)) }\n',
    'swizzle': 'func main() {\n    var v = [1.0, 2.0, 3.0]\n    v.xz = [9.0, 8.0]\n    let w = v.xy\n    print(w[0])\n}\n',
    // 8.1: a branch that leaves on one side only does not end the block.
    'leaves-once': `func f(a: i64): i64 {\n    if a > 0 { return 1 }\n    return 2\n}\n${main}`,
    'loop': `func f(a: i64): i64 {\n    while true { return a }\n    return 2\n}\n${main}`,
};
const flow = 'K2-FLOW-001: this statement can never run';
const old = 'K2-SYN-003: syntax: ';
const refused = {
    'return': [`func f(): i64 {\n    return 1\n    print(2)\n}\n${main}`, flow, '3:5'],
    'both-branches': [`func f(a: i64): i64 {\n    if a > 0 { return 1 } else { return 3 }\n    return 2\n}\n${main}`, flow, '3:5'],
    'every-arm': [`func f(a: Option<i64>): i64 {\n    match a {\n        some(x) => { return x }\n        none => { return 0 }\n    }\n    return 2\n}\n${main}`, flow, '6:5'],
    'break': ['func main() {\n    while true {\n        break\n        print(1)\n    }\n}\n', flow, '4:9'],
    'continue': ['func main() {\n    for i in 0..3 {\n        continue\n        print(1)\n    }\n}\n', flow, '4:9'],
    'equal-operator': [`struct P {\n    x: i64\n}\nfunc f(a: view P, b: view P): bool { return a == b }\n${main}`, 'K2-TYPE-002', '4:'],
    'module-equal': [`import "std/vec.kon" as key\nstruct P derive(key.Equal) {\n    x: i64\n}\n${main}`, 'built in, so write them without a module name', '2:17'],
    'missing-equals': [`struct P implements Equal {\n    x: i64\n}\n${main}`, 'K2-IFACE-001', '1:'],
    'wrong-hash': [`struct P implements Hash {\n    x: i64\n    func hash(view self): bool { return true }\n}\n${main}`, 'K2-IFACE-001', '1:'],
    'arrow': [`func f() -> i32 { return 1 }\n${main}`, `${old}a result type is written \`: i32\``, '1:10'],
    'fn': [`fn f() { }\n${main}`, `${old}write \`func\` instead of \`fn\``, '1:1'],
    'let-mut': ['func main() {\n    let mut a = 1\n}\n', `${old}write \`var\` instead of \`let mut\``, '2:9'],
    'impl': [`struct C { a: i32 }\nimpl C { }\n${main}`, `${old}there is no \`impl\``, '2:1'],
    'self': [`struct C {\n    a: i32\n    func g(self: edit Self) { }\n}\n${main}`, `${old}a method's receiver is written`, '3:12'],
    'colons': ['enum E {\n    A\n}\nfunc main() { let a = E::A }\n', `${old}write \`.\` instead of \`::\``, '4:24'],
    'question': [`func g(): Result<i32, i32> { return ok(1) }\nfunc f(): Result<i32, i32> {\n    let a = g()?\n    return ok(a)\n}\n${main}`, `${old}write \`try\` before the call`, '3:16'],
    'long-repeat': ['func main() { let a = [0 as u8; 70000] }\n', 'K2-CONST-001', '1:'],
};
const check = (name, text, args = []) => {
    const file = path.join(work, name + '.kon');
    fs.writeFileSync(file, text);
    const r = spawnSync(kon, ['check', file, ...args], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000 });
    assert.ifError(r.error);
    return { status: r.status, out: r.stdout + r.stderr };
};
let failed = 0;
for (const [name, text] of Object.entries(accepted)) {
    const r = check(name, text);
    if (r.status !== 0) { failed++; console.log(`accepted/${name}: exit ${r.status}: ${r.out.trim()}`); }
}
for (const [name, [text, message, at]] of Object.entries(refused)) {
    const r = check(name, text);
    if (r.status !== 3 || !r.out.includes(message) || !r.out.includes(`${name}.kon:${at}`)) {
        failed++; console.log(`refused/${name}: wanted ${message} at ${at}\n  got exit ${r.status}: ${r.out.trim()}`);
    }
}
// 11.2: --json works, and a flag that does not exist says so.
const flag = check('flag', main, ['--diagnostic-format']);
assert.equal(flag.status, 2);
assert.match(flag.out, /K2-USAGE: kon check does not take --diagnostic-format/);
const json = check('json', refused.return[0], ['--json']);
assert.equal(json.status, 3);
assert.match(json.out, /"code"\s*:\s*"K2-FLOW-001"/);
assert.equal(failed, 0, `${failed} cases failed; sources in ${work}`);
fs.rmSync(work, { recursive: true, force: true });
console.log(`spec agreement: ${Object.keys(accepted).length} programs accepted, ${Object.keys(refused).length} refused with their message, 2 flags: PASS`);
