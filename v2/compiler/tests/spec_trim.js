'use strict';
// Forms removed by a decision of 2026-12-22 (SPEC_SIMPLIFICATION_PROPOSAL items 1 to 6).
//  1. each removed form is refused with its code, and the message names what to write instead;
//  2. the form that stays is accepted, and a name that is no longer reserved may be declared;
//  3. a struct is indexed only when it says `implements Keyed<K>`, and std/deque.kon's queue is not.
// usage: node v2/compiler/tests/spec_trim.js KON
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
assert.ok(process.argv[2], 'usage: node v2/compiler/tests/spec_trim.js KON');
const kon = path.resolve(process.argv[2]);
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/spec-trim-'));

function check(name, lines) {
    const file = path.join(work, name + '.kon');
    fs.writeFileSync(file, lines.join('\n') + '\n');
    const r = spawnSync(kon, ['check', file], { cwd: root, encoding: 'utf8', timeout: 120000, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, out: r.stdout + r.stderr };
}
const shelf = (clause, slot = 'func slot(view self, key: u64): u64 { return key }') =>
    [`struct Shelf${clause} {`, '    items: List<i64>', `    ${slot}`, '}'];
const read = ['func main() {', '    let s = Shelf { items: list[10, 20] }', '    print(s[1 as u64])', '}'];
const deque = ['import "std/deque.kon" as dq', 'func main() {', '    var d = dq.deque<i64>()', '    d.pushBack(7)'];

const refused = [
    // 1. Spare constructor names.
    ['box', ['func main() { let b = box(1) }'], 'K2-TYPE-002: name: `box` is not defined here; write `Box(value)`'],
    ['box-typed', ['func main() { let b = Box<i64>(1) }'], 'K2-TYPE-002: type: write `Box(value)`'],
    ...['fromRawParts', 'vec_from_raw_parts', 'StringFromRawParts', 'text_from_raw_parts'].map(name =>
        [name, ['func main() {', '    let xs = list[1, 2]', `    unsafe { let again = ${name}((take xs).intoRawParts()) }`, '}'],
            `K2-TYPE-002: name: \`${name}\` is not defined here; write \`${/^(S|t)/.test(name) ? 'String' : 'List'}.fromRawParts(parts)\``]),
    // 16. embed_bytes.
    ['embed-const', ['const D: [u8; 4] = embed_bytes("a.bin")', 'func main() { }'], 'K2-TYPE-002: name: `embed_bytes` is not defined here; write `embedBytes("file")`'],
    ['embed-body', ['func main() { let a = embed_bytes("a.bin") }'], 'K2-TYPE-002: name: `embed_bytes` is not defined here; write `embedBytes("file")`'],
    // 2. usize and isize.
    ['usize', ['func f(n: usize): u64 { return 1 }', 'func main() { }'], 'K2-TYPE-002: name: `usize` is not a type; write `u64`'],
    ['isize', ['func f(n: List<isize>) { }', 'func main() { }'], 'K2-TYPE-002: name: `isize` is not a type; write `i64`'],
    ['usize-cast', ['func main() { print(1 as usize) }'], 'K2-TYPE-002: name: `usize` is not a type; write `u64`'],
    // 3. Shared and Foreign.
    ['shared', ['func f(a: view Shared<i64>) { }', 'func main() { }'], 'K2-TYPE-002: name: `Shared` is not a type; use `Pool<T>` with `Ref<T>`'],
    ['foreign', ['func f(a: Foreign<i64>) { }', 'func main() { }'], 'K2-TYPE-002: name: `Foreign` is not a type; keep the C handle in an `opaque struct`'],
    // 10. The built-in Pool and SharedAllocator. A module's own Pool is untouched (core_quality.js).
    ['pool-create', ['func main() { let p = Pool.create(128, 8, 2) }'], 'K2-TYPE-002: name: `Pool` is not a type; use `Pool<T>` of std/refs.kon, or an `Arena`'],
    ['pool-list', ['func f(xs: view AllocList<i64, Pool>) { }', 'func main() { }'], 'K2-TYPE-002: name: `Pool` is not a type; use `Pool<T>` of std/refs.kon'],
    ['shared-allocator', ['func f(a: view SharedAllocator<Arena>) { }', 'func main() { }'], 'K2-TYPE-002: name: `SharedAllocator` is not a type; give each `AllocList<T, Arena>`'],
    // 12. Task and channel functions are methods.
    ...[['scopeChannel', '<u64>(scope, 1)', 'scope.channel<T>(capacity)'],
        ['scopeSender', '(scope, 1)', 'scope.sender(channel)'],
        ['scopeReceiver', '(scope, 1)', 'scope.receiver(channel)'],
        ['channelSend', '(scope, 1)', 'sender.send(value)'],
        ['channelReceive', '(scope)', 'receiver.receive()'],
        ['channelTryReceive', '(scope)', 'receiver.tryReceive()'],
        ['channelClose', '(scope)', 'channel.close()']].map(([name, rest, now]) =>
        [name, ['func f(scope: view TaskScope) {', `    let a = ${name}${rest}`, '}', 'func main() { }'],
            `K2-TYPE-002: name: \`${name}\` is not defined here; write \`${now}\``]),
    ['receiver-send', ['func f(rx: view ChannelReceiver<u64>) { let a = rx.send(1) }', 'func main() { }'], 'K2-FRONTEND-001: no method `send` on `ChannelReceiver<u64>`'],
    // 7. sequence func.
    ['sequence', ['sequence func blink(n: i64) {', '    yield_frame', '}', 'func main() { }'], 'K2-ASYNC-002: async: `sequence func` is not in the language; write a struct'],
    // 4. A range type is declared as a new type, used or not; a mix-up names it.
    ['range-plain', ['type Slot = u64 in 0..4', 'func main() { }'], 'K2-RANGE-002: range: a range type is a new type; write `distinct type'],
    ['range-generic', ['pub type Slot<const N: u64> = u64 in 0..N', 'func main() { }'], 'K2-RANGE-002: range: a range type is a new type'],
    ['range-mix', ['distinct type Slot = u64 in 0..4', 'func f(n: Slot) { }', 'func main() {', '    let n: u64 = 2', '    f(n)', '}'],
        'expected `Slot`, found `u64`'],
    ['distinct-mix', ['distinct type Meters = f64', 'func f(n: f64) { }', 'func main() {', '    let m: Meters = 2.0', '    f(m)', '}'],
        'expected `f64`, found `Meters`'],
    // 5. Keyed structs.
    ['keyed-unsaid', [...shelf(''), ...read], 'K2-TYPE-002: type: this struct cannot be indexed; it does not say `implements Keyed<K>`'],
    ['keyed-deque', [...deque, '    print(d[3])', '}'], 'K2-TYPE-002: type'],
    ['keyed-no-slot', ['struct Shelf implements Keyed<u64> { items: List<i64> }', 'func main() { }'], 'interface: `Keyed<K>` needs a field'],
    ['keyed-no-items', ['struct Shelf implements Keyed<u64> {', '    rows: List<i64>', '    func slot(view self, key: u64): u64 { return key }', '}',
        'func main() { }'], 'interface: `Keyed<K>` needs a field'],
    ['keyed-other-key', [...shelf(' implements Keyed<i32>'), 'func main() { }'], 'interface: `Keyed<K>` needs a field'],
    ['keyed-edit-slot', [...shelf(' implements Keyed<u64>', 'func slot(edit self, key: u64): u64 { return key }'), 'func main() { }'],
        'interface: `Keyed<K>` needs a field'],
    ['keyed-generic-key', ['struct Ref<T> implements Copy { at: u64 }', 'struct Rows<A, B> implements Keyed<Ref<A>> {', '    items: List<A>', '    more: List<B>',
        '    func slot(view self, key: Ref<B>): u64 { return key.at }', '}', 'func main() { }'], 'interface: `Keyed<K>` needs a field'],
    ['keyed-bare', [...shelf(' implements Keyed'), ...read], 'K2-'],
    // An interface of the program's own is not the prelude's.
    ['keyed-own-interface', ['interface Keyed { func slot(view self, key: u64): u64 }', ...shelf(' implements Keyed'), ...read],
        'K2-TYPE-002: type: this struct cannot be indexed'],
    // 6. `for x in edit` on a list, an array and a slice.
    ['edit-list', ['func main() {', '    var xs = list[1, 2]', '    for x in edit xs { print(x) }', '}'], 'write `for edit x in items`'],
    ['edit-array', ['func main() {', '    var xs = [1, 2]', '    for x in edit xs { print(x) }', '}'], 'write `for edit x in items`'],
    ['edit-field', ['struct H { xs: List<i64> }', 'func f(h: edit H) { for x in edit h.xs { print(x) } }', 'func main() { }'], 'write `for edit x in items`'],
];
const accepted = [
    ['constructors', ['func main() {', '    let b = Box(1)', '    print(unbox(take b))', '    let xs = list[1, 2]',
        '    unsafe { let again = List.fromRawParts((take xs).intoRawParts())', '        print(again.length) }', '}']],
    // No longer reserved: a program may use the words for its own things.
    ['own-names', ['struct Shared<T> { value: T }', 'struct Foreign { id: u64 }', 'func box(n: i64): i64 { return n }',
        'func main() {', '    let s = Shared<i64> { value: box(3) }', '    print(s.value)', '}']],
    // Kept until the installed compiler knows the methods (v2/engine/render_ng/streaming.kon), then refused like the rest.
    ['old-spawn-join', ['func main() {', '    let n: u64 = 7', '    let body = capture(n) func(scope: view TaskScope) {', '        let work = capture(n) func(): u64 => n',
        '        if some(task) = scopeSpawn(scope, take work) { let got = taskJoin(take task) }', '    }', '    let ran = scopedTasks(view body)', '}']],
    ['own-send', ['func channelSend(a: u64): u64 { return a }', 'func main() { print(channelSend(1)) }']],
    ['own-usize', ['type usize = u64', 'func f(n: usize): u64 { return n }', 'func main() { print(f(1)) }']],
    ['range', ['pub distinct type Slot = u64 in 0..4', 'distinct type Row<const N: u64> = u64 in 0..N', 'type Count = u64',
        'func f(s: Slot, r: Row<3>, c: Count): u64 { return s + r + c }', 'func main() { print(f(1, 2, 3)) }']],
    ['keyed', [...shelf(' implements Keyed<u64>'), ...read]],
    ['keyed-generic', ['struct Ref<T> implements Copy { at: u64 }', 'struct Rows<T> implements Keyed<Ref<T>> {', '    items: List<T>',
        '    func slot(view self, key: Ref<T>): u64 { return key.at }', '}',
        'func bump(rows: edit Rows<i64>, r: Ref<i64>) { rows[r] += 1 }',
        'func main() {', '    var rows = Rows<i64> { items: list[4, 5] }', '    let r = Ref<i64> { at: 1 }', '    bump(edit rows, r)', '    print(rows[r])', '}']],
    ['deque', [...deque, '    print(d.count())', '}']],
    ['loops', ['func main() {', '    var xs = list[1, 2]', '    for edit x in xs { x += 1 }', '    for x in xs { print(x) }', '}']],
];

let failed = 0;
for (const [name, lines, message] of refused) {
    const r = check(name, lines);
    if (r.status !== 3 || !r.out.includes(message)) { failed++; console.log(`refused/${name}: wanted ${message}\n  got exit ${r.status}: ${r.out.trim()}`); }
}
for (const [name, lines] of accepted) {
    const r = check(name, lines);
    if (r.status !== 0) { failed++; console.log(`accepted/${name}: exit ${r.status}: ${r.out.trim()}`); }
}
// Question 9: a command, not a form of the language.
const migrate = spawnSync(kon, ['migrate', '--check', 'x.kon'], { encoding: 'utf8', timeout: 60000, windowsHide: true });
if (migrate.status !== 2 || !migrate.stdout.includes('kon migrate was removed with V1')) { failed++; console.log(`kon migrate: exit ${migrate.status}: ${migrate.stdout}`); }
if (failed === 0) fs.rmSync(work, { recursive: true, force: true });
assert.equal(failed, 0, `${failed} of ${refused.length + accepted.length} cases failed; sources in ${work}`);
console.log(`spec trim: ${refused.length} removed forms refused, ${accepted.length} programs accepted`);
