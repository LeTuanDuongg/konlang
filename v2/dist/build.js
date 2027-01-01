// Packs the compiler, its runtime and the parts of clang it uses into one kon.exe. No source of Kon goes in: the standard
// library is one compiled file, and the C parts of the runtime are objects (library/closed.js, docs/guide/CLOSED_PACKAGE.md).
// usage: node v2/dist/build.js <folder self_host.js built> <llvm-mingw folder> <output kon.exe>
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const closed = require('./library/closed.js');

const [compiler, llvm, output] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!compiler || !llvm || !output) throw new Error('usage: node build.js COMPILER_DIR LLVM_MINGW OUTPUT');
const clang = path.join(llvm, 'bin/clang.exe');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-dist-'));

function run(program, args, env) {
    const done = spawnSync(program, args, { stdio: 'inherit', env: { ...process.env, ...env } });
    if (done.status !== 0) throw new Error(`${program} ${args.join(' ')} exited ${done.status}`);
}

// What the toolchain needs at run time: published path, source path.
const library = closed.make(compiler, work);
const files = [
    ['bin/kon.exe', library.kon],
    ['bin/kon-graph.exe', library.graph],
    ['std/std.konlib', library.library],
];
// The compiler bundle and its editor extension take the release version
// from the same manifest. No package metadata depends on the build date.
const extension = require('../../editors/vscode/package.json');
const release = path.join(work, 'release.json');
fs.writeFileSync(release, JSON.stringify({
    name: extension.name, version: extension.version,
}, null, 2) + '\n');
files.push(['release.json', release]);
// kon-graph.exe and kon-anything.exe answer the commands of those names, kon-web.exe --web, kon-sandbox.exe kon sandbox, and kon-debug.exe kon debug.
for (const name of ['kon-anything.exe', 'kon-web.exe', 'kon-sandbox.exe', 'kon-debug.exe', 'libclang_rt.asan_dynamic-x86_64.dll']) {
    const from = path.join(compiler, name);
    if (!fs.existsSync(from)) throw new Error(`missing toolchain program: ${from}`);
    files.push(['bin/' + name, from]);
}
// Kon's entry points and C library: beside the compiler they make every --fast-dev and --kon-opt link take no
// llvm-mingw file (docs/v3/research/PURE_KON_RUNTIME.md §10 and §14).
files.push(['bin/kon-crt.a', path.join(compiler, 'kon-crt.a')]);
// The library's bridges join the runtime archive, which every program links; a program takes only what it calls. Its
// std/sys, std/net and std/play are already there in Kon. Hot reload and live tweaks join in Kon too; the window and
// sound of std/gfx and the TLS of std/tls are in C still.
const runtime = path.join(work, 'kon-runtime.a');
fs.copyFileSync(path.join(compiler, 'kon-runtime.a'), runtime);
const bridges = ['../gfx/kon_gfx.c', '../tls/schannel_windows.c'].map(relative =>
    closed.object(clang, path.resolve(__dirname, relative), path.join(work, 'std_' + path.basename(relative, '.c') + '.o')));
for (const part of ['hot_reload', 'tweak']) {
    const object = path.join(work, 'std_' + part + '.o');
    fs.copyFileSync(path.join(compiler, 'runtime', part + '.o'), object);
    bridges.push(object);
}
run(path.join(llvm, 'bin/llvm-ar.exe'), ['rcs', runtime, ...bridges], {});
files.push(['bin/kon-runtime.a', runtime]);
// What a --race build links before it.
files.push(['bin/kon-race.a', path.join(compiler, 'kon-race.a')]);
// What a program that Konpiler makes for Linux links before it.
files.push(['bin/kon-linux.a', path.join(compiler, 'kon-linux.a')]);
// The parts a --hot-reload, --trace-failure or live-tweak build and the host of kon play link, in Kon.
for (const part of ['hot_alloc', 'trace_failure', 'hot_reload', 'tweak', 'play_host', 'counts', 'asan']) files.push(['bin/runtime/' + part + '.o', path.join(compiler, 'runtime', part + '.o')]);
// kon bench --allocs links this counting allocator in place of the runtime's.
files.push(['bin/runtime/bench_allocs.o', closed.object(clang, path.join(__dirname, 'bench_allocs.c'), path.join(work, 'runtime/bench_allocs.o'))]);
const targets = closed.targets(clang, work);
files.push(...targets.files);
// What a browser and kon sandbox give a program, and the few C declarations a program's own C may use there.
for (const name of ['imports.txt', 'sandbox.txt', 'stdlib.h', 'string.h']) files.push(['bin/runtime/web/' + name, path.resolve(__dirname, '../runtime/web', name)]);
// kon new, kon build --web and kon anything copy these: examples and templates are for reading.
const lib = path.resolve(__dirname, '../lib');
(function templates(relative) {
    for (const entry of fs.readdirSync(path.join(lib, relative), { withFileTypes: true })) {
        const inner = relative + '/' + entry.name;
        if (entry.isDirectory()) templates(inner); else files.push(['std/' + inner, path.join(lib, inner)]);
    }
})('templates');
const names = files.map(([name]) => name.toLowerCase());
if (new Set(names).size !== names.length) throw new Error('duplicate toolchain entry');
for (const name of ['clang.exe', 'clang-23.exe', 'ld.lld.exe', 'llvm-profdata.exe', 'x86_64-w64-windows-gnu.cfg', 'mingw32-common.cfg', 'libclang-cpp.dll', 'libLLVM-23.dll', 'libc++.dll', 'libunwind.dll', 'libwinpthread-1.dll']) {
    const from = path.join(llvm, 'bin', name);
    if (fs.existsSync(from)) files.push(['bin/' + name, from]);
}
function addFolder(relative, keep) {
    const from = path.join(llvm, relative);
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
        const inner = relative + '/' + entry.name;
        if (keep && !keep(inner, entry)) continue;
        if (entry.isDirectory()) addFolder(inner, keep);
        else files.push([inner, path.join(from, entry.name)]);
    }
}
// The compiler's IR names a slightly different target than clang's default, which clang would warn about on every build.
// The runtime archive extracts the native bridge objects only when a program calls them.
const config = path.join(work, 'mingw32-common.cfg');
fs.writeFileSync(config, fs.readFileSync(path.join(llvm, 'bin/mingw32-common.cfg'), 'utf8') + '-Wno-override-module\n-luser32\n-lgdi32\n-lwinmm\n-lws2_32\n-lsecur32\n-lcrypt32\n');
files.find(file => file[0] === 'bin/mingw32-common.cfg')[1] = config;
// Bridges are C, so the C++ headers would only add size and the deepest paths.
addFolder('include', inner => inner !== 'include/c++');
addFolder('x86_64-w64-mingw32/lib');
// The texts that have to travel with the toolchain.
const repository = path.resolve(__dirname, '../..');
const notices = path.join(work, 'notices.md');
fs.writeFileSync(notices, closed.notices());
for (const [name, from] of [
    ['LICENSE-MIT', path.join(repository, 'LICENSE-MIT')],
    ['LICENSE-APACHE', path.join(repository, 'LICENSE-APACHE')],
    ['LICENSE-PROGRAMS.md', path.join(repository, 'LICENSE-PROGRAMS.md')],
    ['THIRD_PARTY_NOTICES.md', notices],
    ['LLVM-LICENSE.txt', path.join(llvm, 'LICENSE.TXT')],
    ['mingw-w64.txt', path.join(llvm, 'x86_64-w64-mingw32/share/mingw32/COPYING.MinGW-w64.txt')],
    ['mingw-w64-runtime.txt', path.join(llvm, 'x86_64-w64-mingw32/share/mingw32/COPYING.MinGW-w64-runtime.txt')],
    ['winpthreads.txt', path.join(llvm, 'x86_64-w64-mingw32/share/mingw32/COPYING.winpthreads.txt')],
    ['Unicode-LICENSE.txt', path.resolve(__dirname, '../unicode/data/LICENSE')],
]) files.push(['licenses/' + name, from]);
addFolder('lib/clang/23/include');
files.push(['lib/clang/23/lib/windows/libclang_rt.builtins-x86_64.a', path.join(llvm, 'lib/clang/23/lib/windows/libclang_rt.builtins-x86_64.a')]);
// --pgo-gen links the profile runtime; --pgo-use merges raw profiles with the bundled llvm-profdata.
files.push(['lib/clang/23/lib/windows/libclang_rt.profile-x86_64.a', path.join(llvm, 'lib/clang/23/lib/windows/libclang_rt.profile-x86_64.a')]);
// J3: `--sanitize=address` links the dynamic ASan import library and its thunk; the DLL is in bin/.
for (const name of ['libclang_rt.asan_dynamic-x86_64.dll.a', 'libclang_rt.asan_dynamic_runtime_thunk-x86_64.a']) {
    files.push(['lib/clang/23/lib/windows/' + name, path.join(llvm, 'lib/clang/23/lib/windows', name)]);
}

const archive = path.join(work, 'toolchain.bin');
// Filesystem enumeration order must not change the package bytes.
files.sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
const out = fs.openSync(archive, 'w');
for (const [name, from] of files) {
    const data = fs.readFileSync(from);
    const nameBytes = Buffer.from(name, 'utf8');
    const header = Buffer.alloc(4 + nameBytes.length + 8);
    header.writeUInt32LE(nameBytes.length, 0);
    nameBytes.copy(header, 4);
    header.writeBigUInt64LE(BigInt(data.length), 4 + nameBytes.length);
    fs.writeSync(out, header);
    fs.writeSync(out, data);
}
fs.closeSync(out);

const launcher = path.join(work, 'launcher.exe');
const packer = path.join(work, 'pack.exe');
run(path.join(compiler, 'kon.exe'), ['build', path.join(__dirname, 'kon.kon'), '-o', launcher, '--release',
    '--link', path.join(__dirname, 'kon_dist.c'), path.resolve(__dirname, '../lib/sys.c'), '-lcabinet', '-lshell32'], { KON_CC: clang });
run(clang, ['-O2', path.join(__dirname, 'pack.c'), '-o', packer, '-lcabinet'], {});
fs.mkdirSync(path.dirname(output), { recursive: true });
run(packer, [launcher, archive, output], {});
fs.rmSync(work, { recursive: true, force: true });
console.log(`${output}: ${(fs.statSync(output).size / 1048576).toFixed(1)} MB, ${files.length} files inside`);
if (targets.left.length > 0) console.log('without the runtime for ' + targets.left.join(' and '));
