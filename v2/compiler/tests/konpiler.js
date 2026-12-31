'use strict';
// Konpiler coverage (docs/v3/research/FAST_DEV_BACKEND.md, "Traps, libraries and debug information"): what --fast-dev
// and --kon-opt make with no clang and no ld.lld.
//  1. A trap prints its kind, file and line, then each Kon frame found by walking the machine stack with the unwind
//     tables (RtlLookupFunctionEntry, RtlVirtualUnwind), also 200 calls deep.
//  2. --shared makes a DLL a C program loads and calls.
//  3. -g writes CodeView and a PDB: llvm-pdbutil reads its line table and functions, and lldb, when present, stops at a
//     source line and walks the stack.
// Each build runs with KON_BUILD_TIMINGS=1 and must start no clang or ld.lld.
// usage: node v2/compiler/tests/konpiler.js KON CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [konArg, clangArg] = process.argv.slice(2);
const root = path.resolve(__dirname, '../../..');
const kon = path.resolve(konArg), clang = path.resolve(clangArg);
const tools = path.dirname(clang);
const fixtures = path.join(__dirname, 'fixtures/konpiler');
const work = fs.mkdtempSync(path.join(root, 'target/konpiler-'));
const env = { ...process.env, KON_CC: clang, KON_BUILD_TIMINGS: '1', KON_OBJECT_CACHE: '0' };
const run = (program, args, more = {}) => spawnSync(program, args, { cwd: root, env: { ...env, ...more }, encoding: 'utf8', timeout: 180000, windowsHide: true });
const modes = ['--fast-dev', '--kon-opt'];

function build(name, mode, out, flags = []) {
    const made = run(kon, ['build', path.join(fixtures, name), '-o', out, mode, ...flags]);
    assert.equal(made.status, 0, `${name} ${mode} ${flags.join(' ')}\n${made.stdout}${made.stderr}`);
    const tools_ = made.stdout.split(/\r?\n/).filter(l => /^K2-TOOL: .*(clang|lld)/i.test(l));
    assert.deepEqual(tools_, [], `${name} ${mode}: a Konpiler build started clang or ld.lld`);
    assert.doesNotMatch(made.stdout, /left to clang|ld\.lld links this/, `${name} ${mode}`);
    return made;
}
const report = text => text.split(/\r?\n/).filter(Boolean).map(l => l.replace(/ at .*[\\/]([^\\/]+\.kon):/, ' at $1:'));

// 1. Traps.
for (const mode of modes) {
    const exe = path.join(work, `trap${mode}.exe`);
    build('trap.kon', mode, exe);
    const ran = run(exe, []);
    assert.notEqual(ran.status, 0, `trap ${mode} must stop the program`);
    const lines = report(ran.stderr);
    assert.equal(lines[0], 'trap: index out of bounds at trap.kon:3', `${mode}\n${ran.stderr}`);
    assert.equal(lines.splice(1, 1)[0], mode === '--kon-opt' ? '  index 6, length 3' : '  `xs[i]`: index 6, length 3; ask first: `if i < xs.length`', mode);
    assert.equal(lines[1], '  inner at trap.kon:3', `${mode}\n${ran.stderr}`);
    // --kon-opt inlines middle into main: main stands for both, at its own call.
    const expected = mode === '--fast-dev' ? ['  middle at trap.kon:6', '  main at trap.kon:10'] : ['  main at trap.kon:10'];
    assert.deepEqual(lines.slice(2), expected, `${mode}\n${ran.stderr}`);

    // --no-debug-traps: the bare trap of a release build, and nothing in the program that says where its source was.
    assert.ok(fs.readFileSync(exe).includes('trap.kon'));
    const bare = path.join(work, `bare${mode}.exe`);
    build('trap.kon', mode, bare, ['--no-debug-traps']);
    const silent = run(bare, []);
    assert.deepEqual([silent.status, silent.stderr], [ran.status, ''], `bare trap ${mode}`);
    assert.ok(!fs.readFileSync(bare).includes('trap.kon'), `${mode} --no-debug-traps holds a source path`);
    for (const more of ['--debug-traps', '--trace-failure', '-g']) {
        assert.equal(run(kon, ['build', path.join(fixtures, 'trap.kon'), '-o', bare, mode, '--no-debug-traps', more]).status, 2, more);
    }

    const deep = path.join(work, `deep${mode}.exe`);
    build('deep.kon', mode, deep);
    const walked = report(run(deep, []).stderr);
    assert.equal(walked[0], 'trap: index out of bounds at deep.kon:4', mode);
    assert.equal(walked.splice(1, 1)[0], mode === '--kon-opt' ? '  index 7, length 2' : '  `xs[n + 7]`: index 7, length 2; ask first: `if n + 7 < xs.length`', mode);
    assert.equal(walked[1], '  down at deep.kon:4', mode);
    // Frames that are the same are counted, and what lies below them is still told.
    assert.equal(walked[2], '  down at deep.kon:6', mode);
    assert.match(walked[3], /^  \.\.\. and 19\d more like it$/, mode);
    assert.match(walked[4], /^  main at deep\.kon:\d+$/, mode);
    assert.equal(walked.length, 5, mode);
}
console.log('konpiler: traps report the Kon call stack from the unwind tables, 200 calls deep, at --fast-dev and --kon-opt, and none with --no-debug-traps: PASS');

// 2. Libraries.
const host = path.join(work, 'use_shared.exe');
const hosted = run(clang, [path.join(fixtures, 'use_shared.c'), '-o', host]);
assert.equal(hosted.status, 0, hosted.stderr);
for (const mode of modes) {
    const dll = path.join(work, `shared${mode}.dll`);
    build('shared.kon', mode, dll, ['--shared']);
    const called = run(host, [dll]);
    assert.equal(called.status, 0, called.stderr);
    assert.equal(called.stdout.trim(), '42 285', mode);
}
console.log('konpiler: --shared libraries from --fast-dev and --kon-opt, called from C: PASS');

// An input whose path passes Windows' usual 260 characters, as a toolchain's in a deep folder: the compiler opens it.
{
    const pure = path.join(__dirname, 'fixtures/pure');
    const folder = path.join(work, 'a long folder name '.repeat(5).trim(), 'and one more inside'.repeat(5), 'x'.repeat(60));
    fs.mkdirSync(path.toNamespacedPath(folder), { recursive: true });
    const object = path.join(work, 'library.o');
    const made = run(kon, ['build', path.join(pure, 'library.kon'), '-o', object, '--kon-opt', '--shared']);
    assert.equal(made.status, 0, made.stdout + made.stderr);
    const far = path.join(folder, 'library.o');
    fs.copyFileSync(object, path.toNamespacedPath(far));
    assert.ok(far.length > 260);
    for (const spelled of [far, far.replaceAll('\\', '/')]) {
        const exe = path.join(work, 'far.exe');
        const linked = run(kon, ['build', path.join(pure, 'library-user.kon'), '-o', exe, '--kon-opt', '--link', spelled]);
        assert.equal(linked.status, 0, linked.stdout + linked.stderr);
        assert.equal(run(exe, []).stdout.replace(/\r/g, ''), '259\n2\n');
    }
}
console.log('konpiler: an object whose path passes 260 characters links: PASS');

// 2a. Forms once left to clang or, under --kon-opt, to --fast-dev: inline assembly (asm_v2.kon stubs), 64-byte aligned
// locals, the panic handler's file, the SHA-256 hardware path (cpuid with four results, scalar bswap).
const covered = [['v2/compiler/tests/fixtures/attributes/asm-run.kon', 0], ['v2/compiler/tests/fixtures/attributes/align-run.kon', 0],
    ['v2/compiler/tests/fixtures/attributes/panic-run.kon', 111], ['v2/lib/crypto_test.kon', 0]];
for (const [file, status] of covered) {
    for (const mode of modes) {
        const exe = path.join(work, `covered${mode}.exe`);
        const made = run(kon, ['build', path.join(root, file), '-o', exe, mode]);
        assert.equal(made.status, 0, `${file} ${mode}\n${made.stdout}`);
        assert.doesNotMatch(made.stdout, /not understood|left to clang|K2-TOOL: .*(clang|lld)/i, `${file} ${mode}\n${made.stdout}`);
        assert.equal(run(exe, []).status, status, `${file} ${mode}`);
    }
}
console.log(`konpiler: ${covered.length} programs of inline assembly, alignment, panics and SHA-256 hardware made whole by both backends: PASS`);

// 2b. What Konpiler cannot make stops the build: no clang, no ld.lld (KON_CLANG_FALLBACK=1 would allow them).
for (const mode of modes) {
    const refused = run(kon, ['build', path.join(fixtures, 'no_fallback.kon'), '-o', path.join(work, 'no.exe'), mode]);
    assert.equal(refused.status, 14, `${mode}\n${refused.stdout}`);
    assert.match(refused.stdout, /K2-FAST-DEV: Konpiler cannot make 1 of \d+ functions; 1: linkage, calling convention or inline assembly/, mode);
    assert.deepEqual(refused.stdout.split(/\r?\n/).filter(l => /^K2-TOOL: .*(clang|lld)/i.test(l)), [], mode);
    assert.ok(!fs.existsSync(path.join(work, 'no.exe')), mode);
}
const unlinked = run(kon, ['build', path.join(root, 'v2/compiler/tests/fixtures/ffi-link.kon'), '-o', path.join(work, 'no.exe'), '--fast-dev']);
assert.equal(unlinked.status, 7);
assert.match(unlinked.stdout, /K2-LINK: Kon's linker cannot link this: undefined: linkedFirst/);
assert.doesNotMatch(unlinked.stdout, /K2-TOOL: .*(clang|lld)/i);
console.log('konpiler: what Konpiler cannot make or link stops the build, with no clang or ld.lld: PASS');

// 3. Debug information.
const pdbutil = path.join(tools, 'llvm-pdbutil.exe'), lldb = path.join(tools, 'lldb.exe');
let debugger_ = 0;
const names_ = path.join(work, 'dbghelp.exe');
assert.equal(run(clang, ['-O1', path.join(__dirname, 'fixtures/konpiler/dbghelp.c'), '-o', names_, '-ldbghelp']).status, 0);
for (const mode of modes) {
    const exe = path.join(work, `dbg2${mode}.exe`);
    build('dbg2.kon', mode, exe, ['-g']);
    const pdb = exe + '.pdb';
    assert.ok(fs.existsSync(pdb), `${mode}: no PDB`);
    assert.equal(run(exe, []).stdout.trim(), '121');
    const dumped = run(pdbutil, ['dump', '-summary', '-l', '-symbols', pdb]);
    assert.equal(dumped.status, 0, dumped.stderr);
    assert.match(dumped.stdout, /dbg2\.kon \(no checksum\)/, mode);
    assert.match(dumped.stdout, /S_GPROC32 \[size = \d+\] `step`/, mode);
    assert.match(dumped.stdout, /S_GPROC32 \[size = \d+\] `main`/, mode);
    // Line 8 (step calling itself) has code in both; line 4 only where leaf is not inlined.
    const table = dumped.stdout.slice(dumped.stdout.indexOf('Lines'), dumped.stdout.indexOf('Symbols'));
    const lines = [...table.matchAll(/\b(\d+) [0-9A-F]{8}\b/g)].map(m => +m[1]);
    assert.ok(lines.includes(8) && lines.includes(12), `${mode} lines ${lines}`);
    if (mode === '--fast-dev') assert.ok([2, 3, 4, 6, 7].every(n => lines.includes(n)), `${mode} lines ${lines}`);
    // The image's debug directory names this PDB with the same GUID.
    const guid = /GUID: (\{[0-9A-F-]+\})/.exec(dumped.stdout)[1];
    const directory = run(path.join(tools, 'llvm-readobj.exe'), ['--coff-debug-directory', exe]).stdout;
    assert.ok(directory.includes(`PDBGUID: ${guid}`) && directory.includes(path.basename(pdb)), `${mode}\n${directory}`);
    // Microsoft's reader, which WinDbg uses, wants the hash streams of the types (2026-12-22: without them it crashed).
    const named = run(names_, [exe, 'step', 'main']);
    assert.equal(named.status, 0, `${mode}: dbghelp\n${named.stdout}`);
    if (!fs.existsSync(lldb)) continue;
    const line = mode === '--fast-dev' ? 4 : 8;
    const session = run(lldb, ['-b', '-o', `b dbg2.kon:${line}`, '-o', 'run', '-o', 'bt', '-o', 'kill', exe]);
    assert.match(session.stdout, new RegExp(`stop reason = breakpoint 1\\.1[\\s\\S]*frame #0: .*at dbg2\\.kon:${line}`), `${mode}\n${session.stdout}`);
    assert.match(session.stdout, /frame #\d+: .*`main at dbg2\.kon:12/, `${mode}: the debugger's stack walk\n${session.stdout}`);
    debugger_++;
}
console.log(`konpiler: -g writes CodeView and a PDB that llvm-pdbutil reads${debugger_ ? ' and lldb stops in at a source line' : ''}: PASS`);
fs.rmSync(work, { recursive: true, force: true });
