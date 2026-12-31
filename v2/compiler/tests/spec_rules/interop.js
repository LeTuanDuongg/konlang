'use strict';
// Section 10: C, targets, shaders, allocators.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
module.exports = ({ refuse, accept, runs, stops, job, finding }) => {
    // ---- 10.1

    // spec: 10.1/c-abi-support-must-preserve-v1-0
    const pack = 'struct Pack implements Copy {\n    ready: bool\n    value: f64\n    tag: i16\n}\n';
    runs('false 7 -6 21', {
        'main.kon': pack + 'extern "C" func turn(p: Pack): Pack\nextern "C" func sum(at: *i32, n: u64): i32\nfunc main() {\n    var xs: List<i32> = list[1, 20]\n    unsafe {\n        let r = turn(Pack { ready: true, value: 3.5, tag: -7 })\n        let s = sum(xs.data(), xs.length)\n        print("{r.ready} {r.value} {r.tag} {s}")\n    }\n}\n',
        'c.c': '#include <stdbool.h>\n#include <stdint.h>\ntypedef struct { bool ready; double value; int16_t tag; } Pack;\nPack turn(Pack p) { p.ready = !p.ready; p.value *= 2; p.tag++; return p; }\nint32_t sum(const int32_t *at, uint64_t n) { int32_t s = 0; while (n--) s += *at++; return s; }\n'
    });
    for (const type of ['String', 'List<i32>', 'Box<i32>', 'view i32', 'edit i32'])
        refuse('K2-FFI-001:1', `extern "C" func f(a: ${type})\nfunc main() { }\n`, [type, 'i32']);
    refuse('K2-FFI-001', 'struct P { name: String }\nextern "C" func f(a: P)\nfunc main() { }\n', ['P { name: String }', 'P implements Copy { name: i32 }']);

    // spec: 10.1/extern-c-func-imports-a-foreign-symbol
    const answer = { 'c.c': 'int konTestAdd(int a, int b);\nint ask(void) { return konTestAdd(40, 2); }\n' };
    runs('42 5', {
        'main.kon': 'import "lib.kon" as lib\nextern "C" func ask(): i32\nfunc main() {\n    let two = lib.konTestAdd(2, 3)\n    unsafe {\n        let a = ask()\n        print("{a} {two}")\n    }\n}\n',
        'lib.kon': 'pub export func konTestAdd(a: i32, b: i32): i32 { return a + b }\n', ...answer
    });
    refuse('K2-TYPE-002:2', { 'main.kon': 'import "lib.kon" as lib\nfunc main() { print(lib.konTestAdd(2, 3)) }\n', 'lib.kon': 'export func konTestAdd(a: i32, b: i32): i32 { return a + b }\n' }, ['export func', 'pub export func']);
    refuse('K2-UNSAFE-001:2', 'extern "C" func ask(): i32\nfunc main() { print(ask()) }\n', ['print(ask())', 'unsafe { print(ask()) }']);

    // spec: 10.1/existing-explicit-raw-ownership-transfer-apis-remain
    runs('42 2 Kon', 'func main() {\n    let box = Box(42)\n    var values: List<i64> = list[10, 20]\n    let text = String("Kon")\n    unsafe {\n        let at = (take box).intoRaw()\n        let back = Box.fromRaw(at)\n        let a = unbox(take back)\n        let xs: List<i64> = List.fromRawParts((take values).intoRawParts())\n        let s: String = String.fromRawParts((take text).intoRawParts())\n        print("{a} {xs.length} {s}")\n    }\n}\n');
    for (const [make, use] of [['Box(1)', 'intoRaw()'], ['String("a")', 'intoRawParts()'], ['list[1]', 'intoRawParts()']]) {
        refuse('K2-UNSAFE-001:3', `func main() {\n    let a = ${make}\n    let b = (take a).${use}\n}\n`, [`let b = (take a).${use}`, `unsafe { let b = (take a).${use} }`]);
        refuse('K2-OWN-001:4', `func main() {\n    let a = ${make}\n    unsafe { let b = (take a).${use} }\n    let c = take a\n}\n`, ['    let c = take a\n', '']);
    }
    refuse('K2-UNSAFE-001:2', 'func f(at: *i64) {\n    let a = Box.fromRaw(at)\n}\nfunc main() { }\n', ['let a = Box.fromRaw(at)', 'unsafe { let a = Box.fromRaw(at) }']);
    refuse('K2-FRONTEND-001:3', 'func main() {\n    let a = Box(1)\n    unsafe { let b = (take a).fromRawBox() }\n}\n', ['fromRawBox', 'intoRaw']);

    finding('10.1 rule 4: the canonical names have no other spelling; `into_raw` is taken for `intoRaw`', () =>
        accept('func main() {\n    let a = Box(1)\n    unsafe { let b = (take a).into_raw() }\n}\n'));

    // spec: 10.1/raw-t-pointers-and-c-function-pointer
    refuse('K2-UNSAFE-001:1', 'func f(at: *i32): i32 { return *at }\nfunc main() { }\n', ['return *at', 'unsafe { return *at }']);
    refuse('K2-UNSAFE-001:3', 'func main() {\n    var xs: List<i32> = list[1]\n    let at = xs.data()\n}\n', ['let at = xs.data()', 'unsafe { let at = xs.data() }']);
    for (const type of ['ViewSlice<u8>', 'P'])
        refuse('K2-ATTR-001:2', `struct P implements Copy { a: i32 }\n@call_pointer\nextern "C" func f(at: u64, a: ${type})\nfunc main() { }\n`, [`a: ${type}`, 'a: *u8']);

    // spec: 10.1/slice-addresses
    runs('50', {
        'main.kon': 'extern "C" func sum(at: *i32, n: u64): i32\nfunc main() {\n    var xs: List<i32> = list[1, 20, 30, 4]\n    let part = xs.slice(1, 4)\n    unsafe { print(sum(part.data(), 2)) }\n}\n',
        'c.c': 'int sum(const int *at, unsigned long long n) { int s = 0; while (n--) s += *at++; return s; }\n'
    });
    refuse('K2-UNSAFE-001:4', 'func main() {\n    var xs: List<i32> = list[1, 2]\n    let part = xs.slice(0, 1)\n    let at = part.data()\n}\n', ['let at = part.data()', 'unsafe { let at = part.data() }']);

    // spec: 10.1/c-callbacks
    runs('11\n2.5', {
        'main.kon': 'extern "C" func call(f: Func<i32, f64, f64>, g: Func<*i32, unit>): f64\nfunc half(n: i32, x: f64): f64 { return x / (n as f64) }\nfunc main() {\n    unsafe {\n        let r = call(half, func(at: *i32) { unsafe { print(*at) } })\n        print(r)\n    }\n}\n'.replace('print(r)', 'print("{r}")'),
        'c.c': 'double call(double (*f)(int, double), void (*g)(int *)) { int n = 11; g(&n); return f(2, 5); }\n'
    });
    for (const type of ['Func<bool, i32>', 'Func<i32, bool>', 'Func<String, i32>', 'Func<i32, String>'])
        refuse('K2-FFI-001:1', `extern "C" func call(f: ${type})\nfunc main() { }\n`, [type, 'Func<i32, i32>']);
    refuse('K2-FFI-001', 'extern "C" func call(f: Func<i32, i32>)\nfunc id(x: i32): i32 { return x }\nfunc main() {\n    let f: Func<i32, i32> = id\n    unsafe { call(f) }\n}\n', ['call(f)', 'call(id)']);

    // ---- 10.2

    // spec: 10.2/the-kon-check-kon-sources-kon-build
    job('commands', async tools => {
        const good = 'func main(): i32 {\n    print("hi")\n    return 0\n}\n';
        const { folder, main } = tools.write({ 'main.kon': good, 'bad.kon': 'func main() { print(x) }\n', 'loose.kon': 'func main()   {   }\n' });
        const at = name => path.join(folder, name);
        const kon = async (status, ...given) => { const said = await tools.kon(given); assert.equal(said.status, status, `${given.join(' ')}: ${said.text}`); return said.text; };
        const files = fs.readdirSync(folder).sort().join();
        await kon(0, 'check', main);
        assert.equal(fs.readdirSync(folder).sort().join(), files, 'check writes nothing');
        // The program is never written over its own source, and a build that fails leaves the old output as it was.
        assert.match(await kon(6, 'build', main, '-o', main), /K2-OUTPUT/);
        assert.equal(fs.readFileSync(main, 'utf8'), good);
        fs.writeFileSync(at('old.exe'), 'keep');
        await kon(3, 'build', at('bad.kon'), '-o', at('old.exe'));
        assert.equal(fs.readFileSync(at('old.exe'), 'utf8'), 'keep');
        assert.equal(fs.readdirSync(folder).sort().join(), 'bad.kon,loose.kon,main.kon,old.exe', 'nothing half made is left');
        // A name with a space and a quote's neighbours goes to the tools as it is.
        const odd = at(`it's 100% & odd${tools.suffix}`);
        await kon(0, 'build', main, '-o', odd);
        assert.equal((await tools.run(odd, [])).text, 'hi\n');
        await kon(1, 'fmt', '--check', at('loose.kon'));
        await kon(0, 'fmt', at('loose.kon'));
        await kon(0, 'fmt', '--check', at('loose.kon'));
        assert.match(await kon(0, 'explain', 'K2-OWN-001'), /already moved/);
    });
    // The dash of a title, on a console whose code page is not UTF-8.
    job('a console of code page 437', async tools => {
        if (!tools.windows) return;
        const { folder } = tools.write('func main() { }\n');
        const screen = path.join(folder, 'screen.exe');
        const made = await tools.run(tools.clang, ['-municode', '-O1', path.join(tools.root, 'v2/runtime/io_console_test.c'), '-o', screen]);
        assert.equal(made.status, 0, made.text);
        await tools.run(screen, [tools.compiler, '', 'kon explain K2-OWN-001'], { cwd: folder });
        assert.match(fs.readFileSync(path.join(folder, 'io_console_result.txt'), 'utf8'), /K2-OWN-001 — /);
    });

    finding('10.2: there is no `kon sources`; like any unknown command it exits 2 and says so', () => job('kon sources', async tools => {
        const { main } = tools.write('func main() { }\n');
        for (const command of ['sources', 'no-such-command']) assert.deepEqual(await tools.kon([command, main]),
            { status: 2, text: `K2-USAGE: kon has no command \`${command}\`.\nkon help lists the commands, kon guide teaches the language.\n` });
    }));

    // Sizes of a compute shader; the rest of the rule is in spirv_ir.js.
    const compute = size => `@compute(${size})\nfunc main(gid: u32, out: EditSlice<f32>) {\n    var o = take out\n    let i = gid as u64\n    if i < o.length { o[i] = 1.0 }\n}\n`;
    const gpu = { flags: ['--target', 'spirv'] };
    accept(compute('1024, 1, 1'), gpu);
    for (const size of ['0, 1, 1', '1025, 1, 1', '1, 1, 1025']) refuse('K2-ATTR-001:1', compute(size), [size, '8, 1, 1'], gpu);

    // ---- 10.3

    const cells = (type = 'i32') => `    var cells = AllocList<${type}, Arena>.withAllocator(Arena.create(4096))\n`;
    // spec: 10.3/arena-create-capacity-u64-arena-returns-an
    // spec: 20/arena-func-create-capacity-u64-arena-creates
    refuse('K2-OWN-002:3', 'func main() {\n    let arena = Arena.create(4096)\n    var cells = AllocList<i32, Arena>.withAllocator(arena)\n}\n', ['(arena)', '(take arena)']);
    refuse('K2-OWN-001:4', 'func main() {\n    var arena = Arena.create(4096)\n    var cells = AllocList<i32, Arena>.withAllocator(take arena)\n    arena.reset()\n}\n', ['    arena.reset()\n', '']);
    refuse('K2-FRONTEND-001:3', 'func main() {\n' + cells() + '    cells.reset()\n}\n', ['cells.reset()', 'cells.clear()']);
    runs('defer 2\n2 b', 'func make(): AllocList<String, Arena> {\n' + cells('String') + '    cells.add(String("a"))\n    cells.add(String("b"))\n    return cells\n}\nfunc fail(): Result<i32, i32> { return err(3) }\nfunc go(): Result<i32, i32> {\n    let kept = make()\n    defer { print("defer {kept.length}") }\n    let x = try fail()\n    return ok(x)\n}\nfunc main() {\n    let _ = go()\n    let kept = make()\n    print("{kept.length} {kept[1]}")\n}\n');

    // spec: 10.3/allocator-is-a-versioned-compile-time-interface
    // spec: 20/rawblock-stdlib-private-data-u8-size-u64, 20/allocator-func-allocate-edit-self-bytes-u64
    refuse('K2-TYPE-002:2', 'func main() {\n    let block = RawBlock { data: 1, size: 1, alignment: 1 }\n}\n', { words: ['RawBlock'] });
    refuse('K2-FRONTEND-001:3', 'func main() {\n    var arena = Arena.create(64)\n    let block = arena.allocate(8, 8)\n}\n', ['let block = arena.allocate(8, 8)', 'arena.reset()']);
    refuse('K2-FRONTEND-001:2', 'func main() {\n    let cells = AllocList<i32, String>.withAllocator(String("a"))\n}\n', ['String>.withAllocator(String("a"))', 'Arena>.withAllocator(Arena.create(64))']);
    finding('10.3 rule 2: `Allocator` is an interface with `allocate` and `deallocate`; there is no such name, and `Arena` is the only allocator', () =>
        refuse('K2-TYPE-002:1', 'struct Mine implements Allocator { n: i32 }\nfunc main() { }\n', { words: ['`Allocator` is not defined here'] }));

    // spec: 10.3/an-arena-serves-one-owning-container-give
    refuse('K2-OWN-001:4', 'func main() {\n    let arena = Arena.create(4096)\n    var a = AllocList<i32, Arena>.withAllocator(take arena)\n    var b = AllocList<i32, Arena>.withAllocator(take arena)\n}\n', ['    var b = AllocList<i32, Arena>.withAllocator(take arena)\n', '']);
    refuse('K2-TYPE-002', 'func main() { let p = Pool.create(128, 8, 2) }\n', { words: ['`Pool` is not a type'] });
    refuse('K2-TYPE-002', 'func f(a: view SharedAllocator<Arena>) { }\nfunc main() { }\n', { words: ['`SharedAllocator` is not a type'] });

    // spec: 10.3/alloclist-t-a-is-a-distinct-generic
    // spec: 20/alloclist-t-a-func-withallocator-allocator-a, 20/alloclist-t-a-func-add-edit-self, 20/sequence-t-length-add-pop-remove-clear
    runs('4 5 6 4\n7 8\n0', 'func main() {\n' + cells() + '    cells.add(4)\n    cells.add(5)\n    cells.add(6)\n    let gone = cells.remove(0)\n    print("{gone} {cells[0]} {cells[1]} {cells.length + 2}")\n    cells[0] = 7\n    cells[1] = 8\n    let last = cells.pop().unwrap()\n    print("{cells[0]} {last}")\n    cells.clear()\n    print(cells.length)\n}\n');
    refuse('K2-TYPE-002', 'func f(xs: view List<i32>) { }\nfunc main() {\n' + cells() + '    f(view cells)\n}\n', ['view List<i32>', 'view AllocList<i32, Arena>']);
    refuse('K2-TYPE-002:3', 'func main() {\n    let xs: List<i32> = list[1]\n    let ys = xs as AllocList<i32, Arena>\n}\n', ['    let ys = xs as AllocList<i32, Arena>\n', '']);
    refuse('K2-TYPE-002:3', 'func main() {\n    var arena = Arena.create(64)\n    var xs = List<i32>.withAllocator(edit arena)\n}\n', ['    var xs = List<i32>.withAllocator(edit arena)\n', '']);
    finding('10.3 rule 4: both lists share an interface `Sequence<T>`; there is no such name', () =>
        refuse('K2-TYPE-002:1', 'func f<S>(xs: view S) where S: Sequence<i32> { }\nfunc main() { }\n', { words: ['`Sequence<i32>` is not defined here'] }));

    // spec: 10.3/allocation-failure-for-existing-infallible-constructors-retains
    // spec: 20/alloclist-t-a-func-trywithallocator-allocator-a, 20/allocationfailure-a-affine-struct-pub-allocator-a, 20/alloclist-t-a-func-tryreserve-edit-self
    runs('out 0\nkept 2 2 true\n1', 'func main() {\n    let empty = Arena.create(0)\n    match AllocList<i32, Arena>.tryWithAllocator(take empty, 1) {\n        ok(cells) => { print("made") }\n        err(failure) => {\n            match failure.error { AllocationError.OutOfMemory => { print("out 0") }\n _ => { } }\n            let back = take failure.allocator\n            let again = AllocList<i32, Arena>.withAllocator(take back)\n        }\n    }\n' +
        '    var cells = AllocList<i32, Arena>.tryWithAllocator(Arena.create(4096), 2).unwrap()\n    cells.add(1)\n    cells.add(2)\n    let room = cells.capacity\n    let grown = cells.tryReserve(1000000)\n    let same = cells.capacity == room\n    if grown.isErr() { print("kept {cells.length} {cells[1]} {same}") }\n    print(cells[0])\n}\n');
    refuse('K2-OWN-001:4', 'func main() {\n    var arena = Arena.create(0)\n    let _ = AllocList<i32, Arena>.tryWithAllocator(take arena, 1)\n    arena.reset()\n}\n', ['    arena.reset()\n', '']);
    refuse('K2-OWN-002:5', 'func main() {\n    match AllocList<i32, Arena>.tryWithAllocator(Arena.create(0), 1) {\n        ok(cells) => { }\n        err(failure) => {\n            let back = failure.allocator\n        }\n    }\n}\n', ['= failure', '= take failure']);
    stops('allocation failure', 'func main() {\n    var cells = AllocList<i64, Arena>.withAllocator(Arena.create(32))\n    for i in 0..100 { cells.add(i) }\n    print(cells.length)\n}\n');

    // spec: 10.3/the-standard-library-must-pin-exact-layout
    runs('0 0 true true\nerr err', 'func main() {\n    let none1 = AllocList<i64, Arena>.tryWithAllocator(Arena.create(0), 0)\n    match take none1 { ok(cells) => { print("{cells.length} {cells.capacity} true true") }\n err(e) => { print("err") } }\n    var cells = AllocList<i64, Arena>.withAllocator(Arena.create(64))\n    let a = cells.tryReserve(18446744073709551615)\n    let b = cells.tryReserve(2305843009213693953)\n    if a.isErr() && b.isErr() { print("err err") }\n}\n');
    // There is no allocator in the air: a function that allocates in an arena is given one.
    refuse('K2-CALL-001:2', 'func f(arena: view Arena) {\n    let cells = AllocList<i32, Arena>.withAllocator(take arena)\n}\nfunc main() { }\n', ['arena: view Arena', 'arena: Arena']);

    // spec: 10.3/no-allocation-magic
    accept('struct P { name: String\n xs: List<i32> }\n@noalloc\nfunc f(p: view P, cells: edit AllocList<i32, Arena>): u64 {\n    let n = view p.name\n    let e = edit cells\n    return n.byteLength + p.xs.length + e.length + e.capacity\n}\nfunc main() { }\n');
    for (const allocates of ['cells.add(1)', 'let _ = cells.tryReserve(4)', 'let b = Box(1)', 'let s = String("a")', 'let a = Arena.create(8)'])
        refuse('K2-EFFECT-001', `@noalloc\nfunc f(cells: edit AllocList<i32, Arena>) {\n    ${allocates}\n}\nfunc main() { }\n`, [allocates, 'let n = cells.length']);
};
