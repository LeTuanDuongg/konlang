'use strict';
// List<T>.addAll(items), spec 26.73.
// spec: 26.73/what-it-takes, 26.73/room-once, 26.73/too-long, 26.73/never-the-list-itself, 26.73/what-it-counts-as
// spec: 20/list-t-func-addall-edit-self-items
//   programs  fixtures/list-add-all: results in four kinds of build, `add` one by one as the model, and what is refused
//   stops     a length past the limit stops the program in four kinds of build, before anything is read
//   taint     untrusted bytes stay untrusted in the list they are added to
//   memory    ASan and the count of allocations: one for each growth, and every one given back (needs OWN_EMIT)
//   overrun   ASan, as asan_run.js uses it, still sees one byte too many beside values of no bytes (needs OWN_EMIT)
// Allocations that fail: windows_alloc_faults.js. Faults planted in the compiler: verify_mutants.js, suite list_add_all.
// usage: node v2/compiler/tests/list_add_all.js KON CLANG [OWN_EMIT]
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
// verify_mutants.js gives every suite z3 in this place.
const emitter = /own_emit/.test(process.argv[4] ?? '') && path.resolve(process.argv[4]);
process.argv.length = 4;
const { programs, run, kon, root } = require('./expected_programs.js');
const clang = path.resolve(process.argv[3]);
const folder = 'v2/compiler/tests/fixtures/list-add-all';

async function stops(work) {
    for (const name of ['over-limit', 'wraps']) {
        const source = path.join(root, folder, 'stops', `${name}.kon`), line = /^\/\/ stop at (\d+)/m.exec(fs.readFileSync(source, 'utf8'))[1];
        for (const mode of [[], ['--fast-dev'], ['--kon-opt'], ['--release']]) {
            const exe = path.join(work, `${name}${mode.join('')}.exe`);
            const made = await run(kon, ['build', source, '-o', exe, ...mode]);
            assert.equal(made.status, 0, made.text);
            const ran = await run(exe, []);
            assert.notEqual(ran.status, 0, `${name} ${mode}: it went on`);
            if (mode[0] !== '--release') assert.ok(/^trap: allocation failure/.test(ran.text) && ran.text.includes(`\n  main at ${name}.kon:${line}\n`), `${name} ${mode}: ${ran.text}`);
        }
    }
}
async function taint(work) {
    const program = given => `extern "C" func kon_taint_source_id(): i64
extern "C" func kon_taint_sink_exec(v: i64)
func main(): i32 {
    var raw: i64 = 0
    unsafe { raw = kon_taint_source_id() }
    let dirty: List<i64> = list[raw]
    let clean: List<i64> = list[1]
    var out: List<i64> = list[]
    out.addAll(${given})
    unsafe { kon_taint_sink_exec(out[0]) }
    return 0
}
`;
    for (const [from, code] of [['dirty', 'K2-TAINT-001'], ['clean', null]]) for (const whole of [false, true]) {
        const source = path.join(work, `taint-${from}${whole ? '-whole' : ''}.kon`);
        fs.writeFileSync(source, program(whole ? `take ${from}` : `${from}.slice(0, 1)`));
        const said = await run(kon, ['check', source, '--strict-taint']);
        if (code) assert.ok(said.status !== 0 && said.text.includes(code), `taint ${from}: ${said.text}`);
        else assert.equal(said.status, 0, `taint ${from}: ${said.text}`);
    }
}
async function memory() {
    const tools = 'benchmarks/v3/core/tools/', node = process.execPath;
    for (const mode of ['O0', 'O2']) {
        for (const name of ['basic', 'model', 'room', 'units', 'fieldless', 'whole', 'made-text']) {
            const source = `${folder}/${name}.kon`;
            const counted = await run(node, [tools + 'acct_run.js', emitter, clang, ...(mode === 'O0' ? ['--debug'] : []), source]);
            const counts = /exit 0 allocs=(\d+) frees=(\d+) live_blocks=0 live_bytes=0 /.exec(counted.text);
            assert.ok(counts, `${name} ${mode}: ${counted.text}`);
            // One for `filled`, one for the 5000 numbers and one for the four behind them.
            if (name === 'room') assert.equal(counts[1], '3', `room ${mode}: ${counted.text}`);
            const asan = await run(node, [tools + 'asan_run.js', emitter, clang, ...(mode === 'O2' ? ['--release'] : []), source]);
            assert.match(asan.text, /ASan programs: 1 passed, 0 failed/, `${name} ${mode}: ${asan.text}`);
        }
    }
}
// asan_run.js leaves out the stores and loads of values of no bytes, which ASan misjudges. In a program full of them it must
// still see one byte too many, on both sides of a block, written and read. Accesses of a struct that holds such a value and a byte stay.
async function overrun(work) {
    const program = (address, access) => `extern "C" func kon_v2_alloc(bytes: u64): *u8
extern "C" func kon_v2_free(block: *u8)
struct Nothing implements Copy {}
struct Byte implements Copy {
    nothing: Nothing
    value: u8
}
func main(): i32 {
    var empty: List<Nothing> = list[Nothing {}]
    empty.add(Nothing {})
    let bytes: List<Byte> = list[Byte { nothing: Nothing {}, value: 1 }]
    var seen: u64 = bytes[0].value as u64
    for one in view empty { seen += 1 }
    unsafe {
        let block = kon_v2_alloc(3)
        let at = (block as u64 ${address}) as *u8
        ${access}
        kon_v2_free(block)
    }
    print("{seen}")
    return 0
}
`;
    const write = '*at = 7', read = 'seen += *at as u64';
    const cases = [['last', '+ 2', write, false], ['past', '+ 3', write, true], ['before', '- 1', write, true], ['past-read', '+ 3', read, true]];
    for (const [name, address, access, wrong] of cases) {
        const source = path.join(work, `overrun-${name}.kon`);
        fs.writeFileSync(source, program(address, access));
        for (const mode of [[], ['--release']]) {
            const said = await run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, ...mode, path.relative(root, source)]);
            if (wrong) assert.ok(said.status !== 0 && /AddressSanitizer: heap-buffer-overflow/.test(said.text), `overrun ${name} ${mode}: not seen: ${said.text}`);
            else assert.match(said.text, /ASan programs: 1 passed, 0 failed/, `overrun ${name} ${mode}: ${said.text}`);
        }
    }
    const ir = fs.readFileSync(path.join(root, 'target/asan/overrun-last.ll'), 'utf8');
    const empty = /^(%t\d+) = type \{\s*\}/m.exec(ir)[1], both = new RegExp(`^(%t\\d+) = type \\{ ${empty}, i8 \\}`, 'm').exec(ir)[1];
    assert.ok(!new RegExp(`(store|load) ${empty}\\b`).test(ir) && new RegExp(`store ${both}\\b`).test(ir), 'overrun: which accesses are left out');
}
const extra = [{ name: 'stops', go: stops }, { name: 'taint', go: taint }];
if (emitter) extra.push({ name: 'memory', go: memory }, { name: 'overrun', go: overrun });
programs('list-add-all', extra).then(counts => {
    if (counts) console.log(`list-add-all: ${counts.run} programs the same in 4 kinds of build, ${counts.reject} refused, 2 lengths past the limit stopped, taint kept${emitter ? ', ASan clean and every growth counted at O0 and O2, one byte too many still seen' : ''}: PASS`);
});
