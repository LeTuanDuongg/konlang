'use strict';
// 26.5 slices and structs handed to C; 26.6 workers, channels and task scopes.
module.exports = ({ refuse, accept, runs, stops, job, finding }) => {
    // spec: 26.5/extern-c-accepts-supported-c-compatible-copy
    const c = '#include <stdint.h>\nint64_t total(const int32_t *at, uint64_t n) { int64_t s = 0; for (uint64_t i = 0; i < n; i++) s += at[i]; return s * 100 + (int64_t)n; }\nvoid twice(int32_t *at, uint64_t n) { for (uint64_t i = 0; i < n; i++) at[i] *= 2; }\n';
    const externs = 'extern "C" func total(xs: ViewSlice<i32>): i64\nextern "C" func twice(xs: EditSlice<i32>)\n';
    runs('502 1 4 6 4\n0', { 'main.kon': externs + 'func main() {\n    var xs: List<i32> = list[1, 2, 3, 4]\n    unsafe {\n        let sum = total(xs.slice(1, 3))\n        twice(xs.editSlice(1, 3))\n        print("{sum} {xs[0]} {xs[1]} {xs[2]} {xs[3]}")\n        print(total(xs.slice(2, 2)))\n    }\n}\n', 'c.c': c });
    for (const element of ['String', 'List<i32>', 'Box<i32>'])
        refuse('K2-FFI-001:1', `extern "C" func f(xs: ViewSlice<${element}>)\nfunc main() { }\n`, [element, 'i32']);
    refuse('K2-FFI-001:1', 'extern "C" func f(): ViewSlice<i32>\nfunc main() { }\n', [': ViewSlice<i32>', ': *i32']);
    refuse('K2-UNSAFE-001:5', externs + 'func main() {\n    var xs: List<i32> = list[1]\n    let n = total(xs.slice(0, 1))\n}\n', ['let n = total(xs.slice(0, 1))', 'unsafe { let n = total(xs.slice(0, 1)) }']);
    // The loan is there for the whole call, and an edit slice's begins when both of its bounds are known.
    refuse('K2-BORROW-001', 'extern "C" func two(a: EditSlice<i32>, b: ViewSlice<i32>)\nfunc main() {\n    var xs: List<i32> = list[1, 2]\n    var ys: List<i32> = list[1, 2]\n    unsafe { two(xs.editSlice(0, 1), xs.slice(0, 2)) }\n}\n', ['xs.slice', 'ys.slice']);
    runs('2 4', { 'main.kon': externs + 'func main() {\n    var xs: List<i32> = list[1, 2]\n    unsafe { twice(xs.editSlice(0, xs.length)) }\n    print("{xs[0]} {xs[1]}")\n}\n', 'c.c': c });
    stops('bounds', { 'main.kon': externs + 'func main() {\n    var xs: List<i32> = list[1, 2]\n    unsafe { twice(xs.editSlice(0, 3)) }\n}\n', 'c.c': c });

    // spec: 26.6/send-is-a-compiler-verified-transfer-property
    // Send is worked out, and cannot be claimed.
    const relay = 'func relay<T>(value: T): T where T: Send { return take value }\n';
    refuse('K2-IFACE-001:4', relay + 'func main() {\n    var n: i64 = 1\n    let p = relay(view n)\n}\n', ['relay(view n)', 'relay(n)']);
    refuse('K2-IFACE-001:3', relay + 'struct Holds { at: *i32 }\nfunc f(h: Holds) { let p = relay(take h) }\nfunc main() { }\n', ['at: *i32', 'at: i32']);
    refuse('K2-IFACE-001:1', 'struct Holds implements Send { at: *i32 }\nfunc main() { }\n', [' implements Send', '']);
    // scopedJoin waits for both, and their borrows may not overlap.
    runs('true 500 500', 'func main() {\n    var a: i64 = 0\n    var b: i64 = 0\n    var one = capture(edit a) func() { for i in 0..500 { a += 1 } }\n    var two = capture(edit b) func() { for i in 0..500 { b += 1 } }\n    let done = scopedJoin(edit one, edit two)\n    print("{done} {a} {b}")\n}\n');
    refuse('K2-BORROW-001:4', 'func main() {\n    var a: i64 = 0\n    var one = capture(edit a) func() { a += 1 }\n    let two = capture(view a) func() { let n = 1 }\n    let done = scopedJoin(edit one, view two)\n}\n', ['let two = capture(view a)', 'let c: i64 = 1\n    let two = capture(view c)']);
    // A typed pair of a sender and a receiver; what is sent has moved.
    const pair = 'func main() {\n    let text = String("over")\n    var got: u64 = 0\n    var send = capture(edit left) func(out: view ChannelSender<String>) {\n        let made = String("hello")\n        let _ = out.send(take made)\n        left = 1\n    }\n    var receive = capture(edit got) func(input: view ChannelReceiver<String>) {\n        if some(s) = input.receive() { got = s.byteLength }\n        if input.receive().isSome() { got = 99 }\n    }\n    let done = scopedChannel(1, edit send, edit receive)\n    print("{done} {got} {left}")\n}\n'.replace('    let text = String("over")\n', '    var left: i64 = 0\n');
    runs('true 5 1', pair);
    refuse('K2-OWN-001:8', pair.replace('left = 1', 'left = made.byteLength as i64').replace('        let made', '        let extra = 0\n        let made'), ['left = made.byteLength as i64', 'left = 1']);
    refuse('K2-IFACE-001', pair.replace('got = s.byteLength', 'got = 1').replace('ChannelReceiver<String>', 'ChannelReceiver<u64>'), ['ChannelReceiver<u64>', 'ChannelReceiver<String>']);
    // Task scopes.
    const scope = (body, before = '') => `func main() {\n    var out: u64 = 0\n${before}    var body = capture(edit out) func(scope: view TaskScope) {\n        ${body.replace(/\n/g, '\n        ')}\n    }\n    let done = scopedTasks(edit body)\n    print("{done} {out}")\n}\n`;
    const work = 'let text = String("four")\nlet worker = capture(take text) func(): u64 => text.byteLength\n';
    runs('true 4', scope(work + 'if some(task) = scope.spawn(take worker) {\n    if some(n) = (take task).join() { out = n }\n}'));
    refuse('K2-OWN-001:8', scope(work + 'if some(task) = scope.spawn(take worker) {\n    let a = (take task).join()\n    let b = (take task).join()\n}'), ['\n            let b = (take task).join()', '']);
    refuse('K2-OWN-001:7', scope(work + 'let t = scope.spawn(take worker)\nout = text.byteLength'), ['out = text.byteLength', 'out = 1']);
    refuse('K2-IFACE-001', scope('let n: u64 = 1\nlet worker = capture(view n) func(): u64 => n\nlet t = scope.spawn(take worker)'), ['capture(view n)', 'capture(n)']);
    refuse('K2-IFACE-001', scope(work + 'kept = scope.spawn(take worker)', '    var kept: Option<ScopedTask<u64>> = none\n').replace('capture(edit out)', 'capture(edit out, edit kept)'));
    // Channels of a scope: tryReceive, close, and the end of the scope closes what is open and joins who is left.
    runs('true 47', scope('let ch = scope.channel<String>(2).unwrap()\nlet tx = scope.sender(ch)\nlet rx = scope.receiver(ch)\nif rx.tryReceive().isNone() { out += 1 }\nlet _ = tx.send(String("ab"))\nlet _ = tx.send(String("left"))\ntx.close()\nif tx.send(String("late")).isErr() { out += 4 }\n' +
        'if some(s) = rx.tryReceive() { out += s.byteLength * 21 }'));
    runs('true 1', scope('let ch = scope.channel<Box<u64>>(1).unwrap()\nlet rx = scope.receiver(ch)\nlet waits = capture(take rx) func(): u64 {\n    while true {\n        let m = rx.receive()\n        if m.isNone() { break }\n    }\n    return 1\n}\nlet t = scope.spawn(take waits)\nout = 1'));
    refuse('K2-IFACE-001', scope('let ch = scope.channel<u64>(1).unwrap()\nkept = some(scope.sender(ch))', '    var kept: Option<ScopeSender<u64>> = none\n').replace('capture(edit out)', 'capture(edit out, edit kept)'));
    refuse('K2-IFACE-001', scope('let ch = scope.channel<*u8>(1)'), ['<*u8>', '<u8>']);
};
