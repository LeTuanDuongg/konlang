'use strict';
// A V2 seed builds the complete canonical compiler; V1 is only a recovery tool.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const flags = process.argv.slice(4);
const bootstrapOnly = flags.includes('--bootstrap-only');
// The official compiler on Windows is Konpiler's: Stage1 to Stage3 are built with --kon-opt and linked by Kon's linker
// with Kon's runtime, start and C library (decision of 2026-12-21, docs/v3/research/PURE_KON_RUNTIME.md §10).
// So are the programs beside it: kon-graph, kon-anything, kon-web, kon-sandbox and kon-debug.
// --release-compiler builds them all with clang's --release instead, as before, for comparison.
const releaseCompiler = flags.includes('--release-compiler');
// --suites-only makes no stage: V2_SEED is a finished compiler with everything beside it, and the suites run with that. Each
// runs whatever became of the others, and those that failed are named at the end.
const suitesOnly = flags.includes('--suites-only');
assert.ok(process.argv.length >= 4 && new Set(flags).size === flags.length &&
    flags.every(flag => ['--bootstrap-only', '--release-compiler', '--suites-only'].includes(flag)),
    'usage: node v2/compiler/self_host.js V2_SEED CLANG [--bootstrap-only] [--release-compiler] [--suites-only]');
const seed = path.resolve(process.argv[2]);
const clang = path.resolve(process.argv[3]);
const suffix = process.platform === 'win32' ? '.exe' : '';
// KON_SELFHOST_OUT builds and tests in another folder, so programs that use target/v2-selfhost keep working meanwhile.
const out = suitesOnly ? path.dirname(seed) : path.resolve(root, process.env.KON_SELFHOST_OUT || 'target/v2-selfhost');
fs.mkdirSync(out, { recursive: true });
const seedDirectory = path.dirname(seed);
const archive = path.join(out, 'kon-runtime.a');
function copySeedAsset(name) {
    const file = path.join(seedDirectory, name);
    if (seedDirectory !== out && fs.existsSync(file)) fs.copyFileSync(file, path.join(out, name));
}
if (seedDirectory !== out) fs.copyFileSync(path.join(seedDirectory, 'kon-runtime.a'), archive);
for (const name of [...(process.platform === 'win32' ? ['libclang_rt.asan_dynamic-x86_64.dll', 'libc++.dll', 'libunwind.dll'] : [])]) copySeedAsset(name);
// Each stage resolves its runtime relative to the executable. Install the
// trusted seed alongside the rebuilt archive so Stage1 uses it too.
const localSeed = path.join(out, 'kon-seed' + suffix);
if (seed !== localSeed) fs.copyFileSync(seed, localSeed);
for (const name of ['runtime', 'runtime/web', 'unicode/generated', 'std']) fs.mkdirSync(path.join(out, name), { recursive: true });
for (const name of ['io.c', 'text.c', 'text.h', 'alloc.c', 'memory.c', 'memory.h',
    'scoped_thread.c', 'scoped_channel.c', 'task_scope.c', 'task_scope.h', 'sync.c', 'sync.h', 'profile.c', 'trace_failure.c', 'hot_alloc.c']) {
    fs.copyFileSync(path.join(root, 'v2/runtime', name), path.join(out, 'runtime', name));
}
for (const name of fs.readdirSync(path.join(root, 'v2/runtime/web'))) {
    fs.copyFileSync(path.join(root, 'v2/runtime/web', name), path.join(out, 'runtime/web', name));
}
fs.copyFileSync(path.join(root, 'v2/unicode/generated/unicode_tables.h'), path.join(out, 'unicode/generated/unicode_tables.h'));
fs.copyFileSync(path.join(root, 'v2/lib/sys.c'), path.join(out, 'runtime', 'std_sys.c'));
for (const name of fs.readdirSync(path.join(root, 'v2/lib'))) {
    if (name !== '.kon' && name.endsWith('.kon') && !name.endsWith('_test.kon')) {
        fs.copyFileSync(path.join(root, 'v2/lib', name), path.join(out, 'std', name));
    }
}
// kon play and kon new --game read the play host's C bridges and the game templates from std/.
for (const name of ['play.c', 'play_host.c', 'hot_reload.c', 'tweak.c', 'sys.c']) {
    fs.copyFileSync(path.join(root, 'v2/lib', name), path.join(out, 'std', name));
}
fs.cpSync(path.join(root, 'v2/lib/templates'), path.join(out, 'std/templates'), { recursive: true });
const env = { ...process.env, KON_CC: clang, KON_BUILD_TIMINGS: '0' };
delete env.KON_OWN_LIBRARY;
const windows = process.platform === 'win32';
const cLinks = ['v2/compiler/cli_host.c', 'v2/lib/sys.c', 'v2/runtime/path_bridge.c',
    'v2/runtime/host_files.c', windows ? '-lshell32' : '-lm'];
// On Windows the runtime is Kon (v2/runtime/kon, docs/v3/research/PURE_KON_RUNTIME.md): the compiler and the tools
// link its host object instead of the C files, once it is made below.
let links = cLinks;
// From the first suite on, one that fails does not keep the others from running.
let gathering = false;
const failed = [];
// Ten minutes for a step: suites that take a minute alone take two or more while other work loads the machine.
function run(program, args, overrides = {}, timeout = 600000) {
    const result = spawnSync(program, args, { cwd: root, env: { ...env, ...overrides },
        encoding: 'utf8', timeout, maxBuffer: 128 << 20, windowsHide: true });
    if (gathering && (result.error || result.status !== 0)) {
        const what = [program, ...args].find(word => /\.(js|kon)$/.test(word)) || program;
        failed.push(path.basename(what));
        return `RED ${path.basename(what)} (exit ${result.status}, ${result.error || 'signal ' + result.signal}):\n${result.stdout}\n${result.stderr}`;
    }
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${program} (signal: ${result.signal ?? "none"}): ${result.stdout}\n${result.stderr}`);
    return result.stdout;
}
function build(compiler, source, name, extraLinks = []) {
    const binary = path.join(out, name + suffix);
    const started = Date.now();
    // A whole compiler takes over a minute with clang -O2, more on a busy machine.
    run(compiler, ['build', source, '-o', binary, '--release', ...(source.endsWith('/cli_v2.kon') ? ['--large-program'] : []), '--link', ...extraLinks, ...links], {}, 900000);
    console.log(`${name}: built by ${path.basename(compiler)} in ${Date.now() - started} ms`);
    return binary;
}
// A program holds no path of the folder it was built in, so the same tree in another folder gives the same bytes.
function noFolderIn(binary, name) {
    const image = fs.readFileSync(binary).toString('latin1').toLowerCase();
    for (const folder of [root, root.replaceAll('\\', '/')]) assert.ok(!image.includes(folder.toLowerCase()), `${name} holds this folder's path`);
}
// A compiler stage. On Windows with Konpiler: --kon-opt, linked from kon-runtime.a, the host object and kon-crt.a beside
// the building compiler, with no clang and no llvm-mingw file, importing only system DLLs.
function buildCompiler(compiler, name) {
    if (!windows || releaseCompiler) return build(compiler, 'v2/compiler/cli_v2.kon', name);
    const binary = path.join(out, name + suffix);
    const started = Date.now();
    // --large-program: a compiler from before 2026-12-31 takes 1,048,576 nodes without it, and this one has more. It changes no byte.
    const said = run(compiler, ['build', 'v2/compiler/cli_v2.kon', '-o', binary, '--kon-opt', '--large-program', '--link', ...links],
        { KON_BUILD_TIMINGS: '1' }, 600000);
    assert.doesNotMatch(said, /K2-LINK: Kon's linker cannot link this alone|K2-FAST-DEV: ld\.lld|left to clang/, `${name}:\n${said}`);
    const pe = require('./tests/pe_imports.js');
    for (const dll of pe.read(binary).imports.map(i => i.dll.toLowerCase())) assert.ok(pe.SYSTEM.has(dll), `${name} imports from ${dll}`);
    noFolderIn(binary, name);
    const counted = /K2-OPT: (\d+) of (\d+) functions optimized/.exec(said);
    console.log(`${name}: built by ${path.basename(compiler)} with --kon-opt in ${Date.now() - started} ms` +
        `${counted ? ` (${counted[1]} of ${counted[2]} functions optimized)` : ''}, importing only system DLLs`);
    return binary;
}
// A program that ships beside the compiler. On Windows with Konpiler: --kon-opt and Kon's linker, importing exactly
// `dlls` besides kernel32 and ntdll, so neither the UCRT nor llvm-mingw's start can come back unnoticed.
// --no-debug-traps: it traps as a --release build does.
function buildTool(name, source, dlls = []) {
    // Beside a finished compiler it is made already, and other suites may be using it.
    if (suitesOnly && fs.existsSync(path.join(out, name + suffix))) return path.join(out, name + suffix);
    const libraries = dlls.map(dll => '-l' + dll);
    if (!windows || releaseCompiler) return build(stage3, source, name, libraries);
    const started = Date.now();
    const binary = path.join(out, name + suffix);
    const said = run(stage3, ['build', source, '-o', binary, '--kon-opt', '--no-debug-traps', '--link', ...libraries, ...links],
        { KON_BUILD_TIMINGS: '1' });
    assert.doesNotMatch(said, /K2-LINK: Kon's linker cannot link this|K2-FAST-DEV: ld\.lld|left to clang|K2-TOOL: .*(clang|lld)/i, `${name}:\n${said}`);
    const imported = require('./tests/pe_imports.js').read(binary).imports.map(i => i.dll.toLowerCase()).sort();
    assert.deepEqual(imported, ['kernel32', 'ntdll', ...dlls].map(dll => dll + '.dll').sort(), `${name}: the DLLs it imports from`);
    noFolderIn(binary, name);
    console.log(`${name}: built by ${path.basename(stage3)} with --kon-opt in ${Date.now() - started} ms, importing only ${imported.join(', ')}`);
    return binary;
}
// The runtime in Kon: kon-runtime.a's members, each named as the C object it replaces (print and text, the
// allocators, std/sys, std/net, threads, channels, task scopes, locks, the profiler, std/play), and the parts that are
// not members: the compiler's host and what --trace-failure, --hot-reload and --pgo-gen builds link.
const KON_MEMBERS = [['io', 'v2-io'], ['float_text', 'v2-float_text'], ['text', 'v2-text'], ['alloc', 'v2-alloc'], ['memory', 'v2-memory'], ['std_sys', 'std_sys'],
    ['net', 'std_net'], ['threads', 'v2-scoped_thread'], ['scoped_channel', 'v2-scoped_channel'], ['task_scope', 'v2-task_scope'],
    ['sync', 'v2-sync'], ['profile', 'v2-profile'], ['play', 'std_play'],
    ['live_profile', 'std_live_profile']];
const KON_PARTS = ['host', 'trace_failure', 'hot_alloc', 'hot_reload', 'tweak', 'play_host', 'counts', 'asan'];
// Kon's entry points and C library (docs/v3/research/PURE_KON_RUNTIME.md §10): kon-crt.a beside the compiler makes
// --fast-dev and --kon-opt links take no llvm-mingw file and import only system DLLs.
const KON_CRT = ['crt_start', 'crt_dll', 'crt', 'crt_numbers', 'crt_math', 'crt_c'];
// What --race builds link before kon-runtime.a (v2/compiler/race_v2.kon): the detector, and the parts of the runtime that
// start, stop or order threads, built once more with their Windows calls going to it.
const KON_RACE = ['threads', 'scoped_channel', 'task_scope', 'sync'];
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
// Every runtime object made by `compiler` into out/kon-objects/NAME, Kon's backend and linker only.
function konRuntime(compiler, name) {
    const folder = path.join(out, 'kon-objects', name);
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder, { recursive: true });
    const made = {};
    for (const [source, member] of [...KON_MEMBERS, ...[...KON_PARTS, ...KON_CRT, 'linux'].map(part => [part, part])]) {
        made[source] = path.join(folder, member + '.o');
        run(compiler, ['build', `v2/runtime/kon/${source}.kon`, '-o', made[source], '--kon-opt', '--no-check-overflow', '--shared']);
    }
    return made;
}
function konRace(compiler, name, ar, archive) {
    const folder = path.join(out, 'kon-objects', name);
    const objects = [path.join(folder, 'race.o')];
    run(compiler, ['build', 'v2/runtime/kon/race.kon', '-o', objects[0], '--kon-opt', '--no-check-overflow', '--shared']);
    for (const source of KON_RACE) {
        objects.push(path.join(folder, `race_${source}.o`));
        run(compiler, ['build', `v2/runtime/kon/${source}.kon`, '-o', objects.at(-1), '--kon-opt', '--no-check-overflow', '--shared', '--race']);
    }
    fs.rmSync(archive, { force: true });
    run(ar, [archive, ...objects]);
}
let stage1, stage2, stage3;
if (suitesOnly) {
    if (windows) links = [path.join(out, 'runtime', 'host.o')];
    stage1 = stage2 = stage3 = seed;
} else if (windows) {
    // Stage0, the seed's build of this tree with clang (the seed may predate --kon-opt's runtime, start and C library),
    // makes the runtime objects and kon-crt.a. Stage1 to Stage3 then link the same objects, and Stage3 makes them
    // again below, byte for byte.
    const stage0 = build(localSeed, 'v2/compiler/cli_v2.kon', 'kon-stage0');
    const objects = konRuntime(stage0, 'stage0');
    // The archive writer is Kon too (v2/tools/ar), linked with the Kon runtime only.
    const ar = path.join(out, 'kon-ar' + suffix);
    run(stage0, ['build', 'v2/tools/ar/ar.kon', '-o', ar, '--kon-opt', '--link',
        ...['alloc', 'io', 'text', 'threads', 'std_sys'].map(name => objects[name])]);
    fs.rmSync(archive, { force: true });
    run(ar, [archive, ...KON_MEMBERS.map(([source]) => objects[source])]);
    const crtArchive = path.join(out, 'kon-crt.a');
    fs.rmSync(crtArchive, { force: true });
    run(ar, [crtArchive, ...KON_CRT.map(source => objects[source])]);
    // Beside it for programs for Linux: the functions of Windows the runtime calls (docs/v3/research/KON_ON_LINUX.md).
    run(ar, [path.join(out, 'kon-linux.a'), objects.linux]);
    konRace(stage0, 'stage0', ar, path.join(out, 'kon-race.a'));
    for (const part of KON_PARTS) fs.copyFileSync(objects[part], path.join(out, 'runtime', part + '.o'));
    links = [path.join(out, 'runtime', 'host.o')];
    stage1 = buildCompiler(stage0, 'kon-stage1');
} else {
    const runtimeFlags = ['-fPIC', '-pthread'];
    const runtimeObjects = ['alloc', 'memory', 'scoped_thread', 'scoped_channel', 'task_scope', 'sync', 'profile', 'live_profile'].map(name => {
        const object = path.join(out, `v2-${name}.o`);
        run(clang, ['-O2', ...runtimeFlags, '-c', `v2/runtime/${name}.c`, '-o', object]);
        return object;
    });
    // A native compiler's installed std/ must link the same host IO as the release package.
    const sys = path.join(out, 'std_sys.o');
    run(clang, ['-O2', ...runtimeFlags, '-c', 'v2/lib/sys.c', '-o', sys]);
    // std/play.kon's bridge, so games and their tests link without --link.
    const playBridge = path.join(out, 'std_play.o');
    run(clang, ['-O2', ...runtimeFlags, '-c', 'v2/lib/play.c', '-o', playBridge]);
    // The allocator of `--sanitize=address`: every block comes from malloc, which AddressSanitizer watches.
    run(clang, ['-O2', ...runtimeFlags, '-DKON_V2_ALLOC_PASSTHROUGH', '-c', 'v2/runtime/alloc.c', '-o', path.join(out, 'runtime', 'asan.o')]);
    const archiver = process.platform === 'darwin'
        ? run('/usr/bin/xcrun', ['--find', 'ar']).trim()
        : path.join(path.dirname(fs.realpathSync(clang)), 'llvm-ar' + suffix);
    run(archiver, ['rcs', archive, ...runtimeObjects, sys, playBridge]);
    stage1 = build(localSeed, 'v2/compiler/cli_v2.kon', 'kon-stage1');
}
if (!suitesOnly) stage2 = buildCompiler(stage1, 'kon-stage2');
if (!suitesOnly) stage3 = buildCompiler(stage2, 'kon-stage3');
assert.equal(digest(stage2), digest(stage3), 'Stage2/Stage3 executable hashes differ');
assert.equal(digest(stage1), digest(stage2), 'Stage1/Stage2 executable hashes differ');
console.log(suitesOnly ? `the suites with ${seed}` : `Stage1 == Stage2 == Stage3: ${digest(stage3)}`);
if (windows && !suitesOnly) {
    const again = konRuntime(stage3, 'stage3');
    const first = path.join(out, 'kon-objects', 'stage0');
    for (const [source, object] of Object.entries(again)) {
        assert.equal(digest(object), digest(path.join(first, path.basename(object))), `${source}.o differs between Stage0 and Stage3`);
    }
    const raceAgain = path.join(out, 'kon-objects', 'stage3', 'kon-race.a');
    konRace(stage3, 'stage3', path.join(out, 'kon-ar' + suffix), raceAgain);
    assert.equal(digest(raceAgain), digest(path.join(out, 'kon-race.a')), 'kon-race.a differs between Stage0 and Stage3');
    console.log(`Kon runtime: ${Object.keys(again).length} objects, the same from Stage0 and Stage3; kon-runtime.a written by kon-ar`);
}
const helloSource = path.join(out, 'hello.kon');
const helloBinary = path.join(out, 'hello' + suffix);
fs.writeFileSync(helloSource, 'func main(): i32 {\n    print("Hello from Kon V2!")\n    return 0\n}\n');
run(stage3, ['build', helloSource, '-o', helloBinary, '--release']);
assert.equal(run(helloBinary, []).trim(), 'Hello from Kon V2!');
if (windows) {
    // And with Konpiler alone: Kon's linker with kon-crt.a, system DLLs only.
    const said = run(stage3, ['build', helloSource, '-o', helloBinary, '--kon-opt'], { KON_BUILD_TIMINGS: '1' });
    assert.doesNotMatch(said, /K2-LINK: Kon's linker cannot link this alone/);
    const pe = require('./tests/pe_imports.js');
    for (const dll of pe.read(helloBinary).imports.map(i => i.dll.toLowerCase())) assert.ok(pe.SYSTEM.has(dll), `hello imports from ${dll}`);
    assert.equal(run(helloBinary, []).trim(), 'Hello from Kon V2!');
}
console.log('V2 hello: built and ran with Stage3');
// What a program for the browser is joined with when no clang makes it (v2/compiler/wasm_build_v2.kon).
if (windows && !suitesOnly) run(stage3, ['build', 'v2/runtime/web/kon_web.kon', '--target', 'wasm32-freestanding', '--kon-opt', '--no-check-overflow', '--shared', '-o', path.join(out, 'runtime/web/kon_web.ll')]);
if (bootstrapOnly) {
    fs.copyFileSync(stage3, path.join(out, 'kon' + suffix));
    process.exit(0);
}
gathering = true;
// `kon graph` runs this program from beside the compiler.
buildTool('kon-graph', 'v2/tools/graph/graph.kon');
// `kon anything`. It starts and limits programs through kernel32 directly, so it is for Windows.
if (windows) buildTool('kon-anything', 'v2/tools/port/anything/main.kon', ['bcrypt']);
// `kon build --web` and `kon play --web`.
if (windows) buildTool('kon-web', 'v2/tools/web/main.kon', ['ws2_32']);
// `kon sandbox`: the AppContainer calls are in these system libraries.
if (windows) buildTool('kon-sandbox', 'v2/tools/sandbox/main.kon', ['advapi32', 'userenv', 'bcrypt']);
// `kon debug`: it goes through a Windows program from outside.
if (windows) buildTool('kon-debug', 'v2/tools/debug/main.kon');
// The two ownership tools the suites run.
buildTool('own_emit', 'v2/ownership/tools/own_emit_v2.kon');
buildTool('own_driver', 'v2/ownership/tools/own_driver_v2.kon');
const program = path.join(out, 'bootstrap-smoke' + suffix);
run(stage3, ['build', 'v2/compiler/tests/fixtures/native-drops.kon', '-o', program, '--release']);
const smoke = spawnSync(program, [], { cwd: root, encoding: 'utf8', timeout: 10000 });
assert.ifError(smoke.error);
assert.equal(smoke.status, 8, smoke.stdout + smoke.stderr);
const rejected = spawnSync(stage3, ['build', 'v2/ownership/tests/fixtures/edit-scalar-write-loan-live.kon',
    '-o', program], { cwd: root, env, encoding: 'utf8', timeout: 30000 });
assert.ifError(rejected.error);
assert.equal(rejected.status, 4, rejected.stdout + rejected.stderr);
assert.match(rejected.stdout, /K2-BORROW-001:/);
console.log(run(process.execPath, [path.join(__dirname, 'tests/lexical_cases.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/effect_budget.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/ir_byte_budget.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/specialization_budget.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/source_graph_budget.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/embed_assets.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/bounded_reader.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/overlays.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/analyze.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/resource_boundaries.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/lsp_transport.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/lsp_semantics.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/lsp_queries.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/lsp_imports.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/lsp_symbols.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/lsp_editor.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/lsp_session.js'), stage3, '4']).trim());
console.log(run(process.execPath, [path.join(root, 'editors/vscode/tests/lsp_client_test.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/foreign_redeclaration.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/aggregate_abi.js'), stage3]).trim());
// The C library in Kon against the UCRT: numbers through text and the maths (docs/v3/research/PURE_KON_RUNTIME.md §10).
if (windows) console.log(run(process.execPath, [path.join(__dirname, 'tests/pure_numbers.js'), stage3, clang], {}, 600000).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/range_inference.js'), stage3]).trim());
// Programs that run right in every kind of build or are refused at their place, and what the test for them has to notice itself.
if (windows) {
    for (const [name, source] of [['cases-test', 'v2/tools/common/cases_test.kon'], ['language-cases', 'v2/compiler/tests/language_cases.kon']]) {
        run(stage3, ['build', source, '--kon-opt', '-o', path.join(out, name + suffix)]);
        console.log(run(path.join(out, name + suffix), [stage3, clang], {}, 1800000).trim());
    }
}
console.log(run(process.execPath, [path.join(__dirname, 'tests/arena_string_length.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/scoped_send.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/track_b_core.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/copy_semantics.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/provenance_a1.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/generic_methods_a2.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/errdefer_a4.js'), stage3, clang,
    path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/const_func_a5.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/float_constants.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/tweak_constants.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/const_func_a6.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/const_generics.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/const_generics_full.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/derive_a7.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/typed_pools.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/apex2_control.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/owned_reads.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/import_rings.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/overloads.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/contexts.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/references.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/core_quality.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/phase2_values.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/phase3_dispatch.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/alias_scopes.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
if (process.platform === 'win32') console.log(run(process.execPath, [path.join(__dirname, 'tests/fast_dev.js'), stage3, clang, path.join(out, 'own_emit' + suffix)], {}, 600000).trim());
if (process.platform === 'win32') console.log(run(process.execPath, [path.join(__dirname, 'tests/optimizer.js'), stage3, clang], {}, 900000).trim());
// The register allocator's checker accepts what it makes and refuses six planted faults (KON_OPTIMIZER.md).
if (process.platform === 'win32') console.log(run(process.execPath, [path.join(__dirname, 'tests/regcheck.js'), stage3, clang], {}, 600000).trim());
if (process.platform === 'win32') console.log(run(process.execPath, [path.join(__dirname, 'tests/konpiler.js'), stage3, clang], {}, 600000).trim());
if (process.platform === 'win32') console.log(run(process.execPath, [path.join(__dirname, 'tests/trap_table.js'), stage3, clang], {}, 600000).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/build_paths.js'), stage3, clang], {}, 600000).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/raw_pointer.js'), stage3, clang]).trim());
// The checker's attack findings stay refused (docs/v3/security).
console.log(run(process.execPath, [path.join(__dirname, 'tests/attack_rehearsal.js'), stage3, clang], {}, 600000).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/attack_second.js'), stage3, clang], {}, 900000).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/hardware_ops.js'), stage3, path.join(out, 'own_emit' + suffix), clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/attributes.js'), stage3, path.join(out, 'own_emit' + suffix), clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/contracts.js'), stage3, path.join(out, 'own_emit' + suffix), clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/h7.js'), stage3, path.join(out, 'own_emit' + suffix), clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/match_reachability.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/object_cache.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/hot_reload.js'), stage3, clang]).trim());
if (process.platform === 'win32') console.log(run(process.execPath, [path.join(__dirname, 'tests/hot_host.js'), stage3, clang], {}, 600000).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/module_objects.js'), stage3, clang]).trim());
if (process.platform === 'win32') console.log(run(process.execPath, [path.join(__dirname, 'tests/unit_builds.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/lang_upgrades.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/i3_sync_runtime.js'), clang, stage3, path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/i3_atomics.js'), stage3, path.join(out, 'own_emit' + suffix), clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/i6_profile.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/j2_traps.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/j3_contracts.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/contracts_ranges.js'), stage3, clang], {}, 600000).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/i8_callback_effects.js'), stage3, path.join(out, 'own_emit' + suffix), clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/i10_snapshot_compare.js'), stage3, path.join(out, 'own_emit' + suffix), clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/h4_replay.js'), stage3, path.join(out, 'own_emit' + suffix), clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/h4_deterministic.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/h4_layout.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/h4_bulk.js'), path.join(out, 'own_emit' + suffix), clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/h4_regions.js'), stage3, path.join(out, 'own_emit' + suffix), clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/h4_trace.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/i11_introspection.js'), stage3, path.join(out, 'own_emit' + suffix), clang]).trim());
run(build(stage3, 'v2/compiler/tests/fixtures/attributes/verifier.kon', 'attributes-verifier'), []);
console.log(run(process.execPath, [path.join(__dirname, 'tests/soa.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/aosoa.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/list_add_all.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/tbaa.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/capabilities.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/portable_simd.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/simd8.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/replay.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/perf2_lto.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/apex4_tuning.js'), stage3, clang]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/apex1_attrs.js'), stage3, clang, path.join(out, 'own_emit' + suffix)]).trim());
if (process.platform === 'win32') {
    console.log(run(process.execPath, [path.join(__dirname, 'tests/windows_alloc_faults.js'), stage3, clang]).trim());
    const allocator = path.join(out, 'compiler-fault-allocator.o');
    run(clang, ['-O2', '-Dkon_v2_alloc=kon_test_real_alloc', '-Dkon_v2_realloc=kon_test_real_realloc',
        '-Dkon_v2_free=kon_test_real_free', '-c', 'v2/runtime/alloc.c', '-o', allocator]);
    const faultCompiler = build(stage3, 'v2/compiler/cli_v2.kon', 'kon-compiler-faults',
        [allocator, 'v2/compiler/tests/fixtures/allocation-faults/compiler_hooks.c']);
    console.log(run(process.execPath, [path.join(__dirname, 'tests/windows_compiler_alloc_faults.js'), faultCompiler, clang]).trim());
}
console.log(run(process.execPath, [path.join(__dirname, 'tests/source_ir_policy.js')]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/source_ir_edit_copy.js')]).trim());
// Track B library checks: each exits 0 only if every case passes.
for (const name of ['iter_test', 'result_test']) {
    const exe = build(stage3, `v2/lib/${name}.kon`, name);
    const result = spawnSync(exe, [], { cwd: root, encoding: 'utf8', timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${name}: case ${result.status}`);
}
run(build(stage3, 'v2/dist/fmt_test.kon', 'fmt-test'), []);
console.log(run(process.execPath, [path.join(__dirname, 'tests/format_layout.js'), stage3]).trim());
console.log(run(process.execPath, [path.join(__dirname, 'tests/fmt_flags.js'), stage3]).trim());
const parseAsync = build(stage3, 'v2/compiler/tests/parse_golden.kon', 'parse-async');
console.log(run(process.execPath, [path.join(__dirname, 'tests/async_syntax.js'), stage3, parseAsync]).trim());
run(build(stage3, 'v2/async/ready_test.kon', 'async-ready-test', ['v2/async/identity.c']), []);
run(build(stage3, 'v2/async/reactor_test.kon', 'async-reactor-test', ['v2/async/identity.c', 'v2/async/reactor_win.c', '-lws2_32']), []);
run(build(stage3, 'v2/async/http_reactor_test.kon', 'async-http-reactor-test', ['v2/async/identity.c', 'v2/async/reactor_win.c', 'v2/lib/net.c', '-lws2_32']), []);
for (const fixture of ['verifier', 'certification', 'lowering', 'plan']) {
    run(build(stage3, `v2/compiler/tests/fixtures/async-frame/${fixture}.kon`, `async-frame-${fixture}`), []);
}
run(build(stage3, 'v2/compiler/tests/fixtures/async-frame/driver.kon', 'async-frame-driver', ['v2/async/identity.c']), []);
run(build(stage3, 'v2/compiler/tests/fixtures/async-frame/cross-module/main.kon', 'async-frame-cross-module'), []);
run(build(stage3, 'v2/compiler/tests/fixtures/async-frame/generic-future.kon', 'async-generic-future'), []);
run(build(stage3, 'v2/compiler/tests/fixtures/async-frame/generic-future-cross-module/main.kon', 'async-generic-future-cross-module'), []);
run(build(stage3, 'v2/async/await_reactor_test.kon', 'async-await-reactor-test', ['v2/async/identity.c', 'v2/async/reactor_win.c', '-lws2_32']), []);
if (process.platform === 'win32') console.log(run(process.execPath, [path.join(__dirname, 'tests/reactor_kon.js'), stage3, clang], {}, 600000).trim());
// Each of these builds and runs many programs of its own.
for (const name of process.platform === 'win32' ? ['graph', 'anything', 'web', 'sandbox', 'ui_replay'] : ['graph']) {
    console.log(run(process.execPath, [path.join(__dirname, `tests/${name}.js`), stage3, clang], {}, 600000).trim());
}
if (failed.length) {
    console.log(`${failed.length} suites failed: ${failed.join(', ')}`);
    process.exit(1);
}
if (!suitesOnly) fs.copyFileSync(stage3, path.join(out, 'kon' + suffix));
console.log(`Canonical compiler and checker/emitter built in ${out}; native execution and borrow rejection passed.`);
