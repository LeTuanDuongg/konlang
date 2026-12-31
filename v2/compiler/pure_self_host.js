'use strict';
// Roadmap item 15, Phase 5 step 1: the compiler builds itself with Kon alone (docs/v3/research/PURE_KON_RUNTIME.md
// §6, §10).
//
// Stage0 is the seed's build of this tree. The seed may predate Kon's own start and C library, so its link still
// reads llvm-mingw's start objects and import libraries (never a program: the toolchain it sees holds no clang or
// ld.lld). Stage0 then makes its own kon-crt.a, and from there nothing of llvm-mingw is used: Stage1 to Stage3 are each
// built by the stage before with KON_CC unset and no folder on PATH that holds clang, gcc, ld.lld or link.exe. Each
// stage builds the runtime (v2/runtime/kon) into library objects, the archive writer v2/tools/ar, kon-runtime.a and
// kon-crt.a, then the compiler with --kon-opt, linked by Kon's linker from those objects and kon-crt.a, importing by
// name from system DLLs. Stage1, Stage2 and Stage3 must be the same bytes, and so must every object and both archives
// of Stage2 and Stage3; each image may import only from system DLLs.
//
// usage: node v2/compiler/pure_self_host.js SEED CLANG
//   SEED   a compiler that makes library objects (spec 26.36), beside its std/
//   CLANG  the llvm-mingw clang.exe whose libraries Stage0's link borrows; it is never run
// KON_SELFHOST_OUT=FOLDER builds there (default target/pure-selfhost).
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const pe = require('./tests/pe_imports.js');

assert.equal(process.platform, 'win32', 'the pure self-host is for Windows x86-64');
const root = path.resolve(__dirname, '../..');
const [seedArg, clangArg] = process.argv.slice(2);
assert.ok(seedArg && clangArg, 'usage: node v2/compiler/pure_self_host.js SEED CLANG');
const seed = path.resolve(seedArg);
const clang = path.resolve(clangArg);
const out = path.resolve(root, process.env.KON_SELFHOST_OUT || 'target/pure-selfhost');
// What the compiler links, then the rest of the runtime, then Kon's start and C library.
const RUNTIME = ['alloc', 'io', 'text', 'threads', 'std_sys', 'host', 'sync'];
const REST = ['memory', 'scoped_channel', 'task_scope', 'profile', 'play', 'live_profile', 'net', 'trace_failure', 'hot_alloc', 'counts'];
const CRT = ['crt_start', 'crt_dll', 'crt', 'crt_numbers', 'crt_math', 'crt_c'];
// kon-runtime.a's members, in self_host.js's order.
const MEMBERS = ['io', 'text', 'alloc', 'memory', 'std_sys', 'net', 'threads', 'scoped_channel', 'task_scope', 'sync', 'profile', 'play', 'live_profile'];
const NAMES = [...RUNTIME, ...REST, ...CRT, 'linux'];

// The toolchain's folders are junctions to llvm-mingw's own: they are unlinked first, so removing the folder never
// reaches into llvm-mingw.
const JUNCTIONS = ['x86_64-w64-mingw32/lib', 'lib/clang/23/lib/windows'];
function removeToolchain(folder) {
    for (const junction of JUNCTIONS) {
        const at = path.join(folder, junction);
        if (fs.existsSync(at) || fs.lstatSync(path.dirname(at), { throwIfNoEntry: false })) {
            try { if (fs.lstatSync(at).isSymbolicLink()) fs.rmdirSync(at); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
        assert.equal(fs.existsSync(at), false, `${at} is still there`);
    }
    fs.rmSync(folder, { recursive: true, force: true });
}
removeToolchain(path.join(out, 'toolchain'));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// llvm-mingw without programs, for Stage0's link only: the CRT objects and import libraries, by junction.
function no_clang_toolchain(folder) {
    const home = path.dirname(path.dirname(clang));
    fs.mkdirSync(path.join(folder, 'bin'), { recursive: true });
    for (const name of fs.readdirSync(path.join(home, 'bin'))) {
        if (name.endsWith('.cfg')) fs.copyFileSync(path.join(home, 'bin', name), path.join(folder, 'bin', name));
    }
    fs.mkdirSync(path.join(folder, 'x86_64-w64-mingw32'), { recursive: true });
    fs.symlinkSync(path.join(home, 'x86_64-w64-mingw32/lib'), path.join(folder, 'x86_64-w64-mingw32/lib'), 'junction');
    fs.mkdirSync(path.join(folder, 'lib/clang/23/lib'), { recursive: true });
    fs.symlinkSync(path.join(home, 'lib/clang/23/lib/windows'), path.join(folder, 'lib/clang/23/lib/windows'), 'junction');
    return path.join(folder, 'bin', 'clang.exe');
}
const toolchainFolder = path.join(out, 'toolchain');
const borrowed = no_clang_toolchain(toolchainFolder);
assert.equal(fs.existsSync(borrowed), false);

// PATH without any folder that holds a clang, gcc, ld.lld or link.exe.
const tools = ['clang.exe', 'clang', 'gcc.exe', 'ld.lld.exe', 'lld-link.exe', 'link.exe', 'cc.exe'];
const searched = (process.env.PATH || '').split(path.delimiter).filter(folder => folder &&
    !tools.some(tool => fs.existsSync(path.join(folder, tool))));
const base = { ...process.env, PATH: searched.join(path.delimiter), KON_BUILD_TIMINGS: '1' };
for (const name of ['KON_CC', 'KON_WASM_CC', 'NDK_CLANG', 'KON_FAST_DEV_LLD', 'KON_LINK_MINGW', 'LIBRARY_PATH', 'COMPILER_PATH', 'CCC_OVERRIDE_OPTIONS']) delete base[name];
for (const folder of searched) for (const tool of tools) assert.equal(fs.existsSync(path.join(folder, tool)), false);
// Stage0's link: llvm-mingw's libraries through the borrowed toolchain.
const stage0Env = { ...base, KON_CC: borrowed, KON_LINK_MINGW: '1' };
let env = stage0Env;

function run(program, args) {
    const started = process.hrtime.bigint();
    const result = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 600000, maxBuffer: 256 << 20, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${path.basename(program)} ${args.join(' ')}:\n${result.stdout}\n${result.stderr}`);
    // A build that falls back to clang or ld.lld would say so before failing; none may. After Stage0 the link must be
    // Kon's alone.
    assert.doesNotMatch(result.stdout, /K2-FAST-DEV: ld\.lld|left to clang/, args.join(' '));
    if (env !== stage0Env) assert.doesNotMatch(result.stdout, /K2-LINK: Kon's linker cannot link this alone/, args.join(' '));
    return { output: result.stdout, ms: Number(process.hrtime.bigint() - started) / 1e6 };
}
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
// Every DLL an image imports from is one of Windows' own.
function systemOnly(image) {
    const dlls = pe.read(image).imports.map(i => i.dll.toLowerCase());
    for (const dll of dlls) assert.ok(pe.SYSTEM.has(dll), `${path.relative(root, image)} imports from ${dll}`);
    return dlls;
}

// A stage: std/ beside the compiler, the objects and both archives, then the compiler.
function stage(compiler, name) {
    const folder = path.join(out, name);
    fs.mkdirSync(path.join(folder, 'std'), { recursive: true });
    fs.mkdirSync(path.join(folder, 'obj'), { recursive: true });
    for (const file of fs.readdirSync(path.join(root, 'v2/lib'))) {
        if (file !== '.kon' && file.endsWith('.kon') && !file.endsWith('_test.kon')) fs.copyFileSync(path.join(root, 'v2/lib', file), path.join(folder, 'std', file));
    }
    const made_ = {};
    let runtimeMs = 0;
    for (const module of NAMES) {
        const object = path.join(folder, 'obj', `${module}.o`);
        runtimeMs += run(compiler, ['build', `v2/runtime/kon/${module}.kon`, '-o', object, '--kon-opt', '--no-check-overflow', '--shared']).ms;
        made_[module] = object;
    }
    const objects = RUNTIME.map(module => made_[module]);
    // The archive writer, kept apart from kon.exe, so the next stage's compiler links only the objects named.
    const ar = path.join(folder, 'obj', 'kon-ar.exe');
    run(compiler, ['build', 'v2/tools/ar/ar.kon', '-o', ar, '--kon-opt', '--link', ...objects.slice(0, 5)]);
    const archive = path.join(folder, 'obj', 'kon-runtime.a');
    run(ar, [archive, ...MEMBERS.map(module => made_[module])]);
    // Beside the compiler, for the links it makes.
    const crt = path.join(folder, 'kon-crt.a');
    run(ar, [crt, ...CRT.map(module => made_[module])]);
    run(ar, [path.join(folder, 'kon-linux.a'), made_.linux]);
    const binary = path.join(folder, 'kon.exe');
    const made = run(compiler, ['build', 'v2/compiler/cli_v2.kon', '-o', binary, '--kon-opt', '--large-program', '--link', ...objects]);
    const counts = /K2-OPT: (\d+) of (\d+) functions optimized/.exec(made.output);
    console.log(`${name}: runtime objects in ${Math.round(runtimeMs)} ms, compiler in ${Math.round(made.ms)} ms by ` +
        `${path.relative(root, compiler)}${counts ? ` (${counts[1]} of ${counts[2]} functions optimized)` : ''}`);
    return { binary, ar, objects: NAMES.map(module => made_[module]), archive, crt };
}

// Stage0, then its own kon-crt.a, and llvm-mingw is gone.
const stage0 = stage(seed, 'stage0');
fs.rmSync(stage0.crt);
const stage0Objects = path.join(out, 'stage0', 'own');
fs.mkdirSync(stage0Objects, { recursive: true });
const own = CRT.map(module => {
    const object = path.join(stage0Objects, `${module}.o`);
    run(stage0.binary, ['build', `v2/runtime/kon/${module}.kon`, '-o', object, '--kon-opt', '--no-check-overflow', '--shared']);
    return object;
});
run(stage0.ar, [stage0.crt, ...own]);
removeToolchain(toolchainFolder);
env = base;
console.log('stage0: built by the seed with llvm-mingw\'s libraries; kon-crt.a made by Stage0; llvm-mingw no longer visible');

const stage1 = stage(stage0.binary, 'stage1');
const stage2 = stage(stage1.binary, 'stage2');
const stage3 = stage(stage2.binary, 'stage3');
for (let i = 0; i < NAMES.length; i++) {
    assert.equal(digest(stage2.objects[i]), digest(stage3.objects[i]), `${NAMES[i]}.o differs between Stage2 and Stage3`);
}
assert.equal(digest(stage2.archive), digest(stage3.archive), 'kon-runtime.a differs between Stage2 and Stage3');
assert.equal(digest(stage2.crt), digest(stage3.crt), 'kon-crt.a differs between Stage2 and Stage3');
assert.equal(digest(stage2.binary), digest(stage3.binary), 'Stage2 and Stage3 differ');
assert.equal(digest(stage1.binary), digest(stage2.binary), 'Stage1 and Stage2 differ');
console.log(`Stage1 == Stage2 == Stage3: ${digest(stage3.binary)}`);
for (const s of [stage1, stage2, stage3]) {
    const dlls = systemOnly(s.binary);
    systemOnly(s.ar);
    if (s === stage3) console.log(`imports: ${dlls.join(', ')} (kon.exe), only system DLLs in every stage`);
}

// Programs Stage3 builds with no toolchain: a print, members of the Kon archive, and std/net over ws2_32.
const hello = path.join(out, 'hello.kon');
fs.writeFileSync(hello, 'func main(): i32 {\n    print("Hello from pure Kon")\n    return 0\n}\n');
const helloExe = path.join(out, 'hello.exe');
run(stage3.binary, ['build', hello, '-o', helloExe, '--kon-opt', '--link', ...stage3.objects.slice(0, 3)]);
assert.equal(run(helloExe, []).output.trim(), 'Hello from pure Kon');
systemOnly(helloExe);
const archived = path.join(out, 'archived.exe');
run(stage3.binary, ['build', 'v2/compiler/tests/fixtures/scoped-runtime/typed-channel.kon', '-o', archived, '--kon-opt',
    '--link', stage3.archive]);
run(archived, []);
systemOnly(archived);
const net = path.join(out, 'net-check.exe');
run(stage3.binary, ['build', 'v2/compiler/tests/fixtures/pure/net-check.kon', '-o', net, '--kon-opt', '--link',
    stage3.objects[NAMES.indexOf('net')], stage3.archive, '-lws2_32']);
const netLines = run(net, []).output.split('\n').length;
assert.ok(systemOnly(net).includes('ws2_32.dll'));
// play-check reads a 32-byte row through an extern that returns a struct: Kon's Win64 adapter, no C one.
const play = path.join(out, 'play-check.exe');
run(stage3.binary, ['build', 'v2/compiler/tests/fixtures/pure/play-check.kon', '-o', play, '--kon-opt', '--link', stage3.archive]);
run(play, []);
systemOnly(play);
console.log(`Stage3 with no toolchain: hello, kon-runtime.a's members, std/net over loopback (${netLines} lines) and ` +
    'an extern returning a struct, each importing only system DLLs');
