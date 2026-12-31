'use strict';
// Roadmap item 15: Kon builds without clang (docs/v3/research/PURE_KON_RUNTIME.md).
//  1. @static_bytes and @thread_bytes give the same program with clang, --fast-dev and --kon-opt; a block with a
//     parameter, or on a Kon function, is refused.
//  2. `--kon-opt --shared -o NAME.o` makes a library object, and a program links it, with a toolchain that has no
//     clang or any other program in it (no_clang_toolchain).
//  3. The runtime in Kon (v2/runtime/kon) builds that way, kon-runtime.a is written from it by the archive writer in
//     Kon (v2/tools/ar), and programs built with it behave as with the C runtime, each file checked by programs of
//     its own (written first, against the C file):
//       alloc       alloc-stress.kon: every size class, big blocks, frees on another thread; alloc-grow.kon: blocks that
//                   grow and shrink, looked at after each move; alloc-faults.kon: growing again uses the pages it had;
//                   alloc-twice.kon: a program that gives blocks back twice still ends
//       io, text    alloc-stress.kon's prints; every Unicode grapheme test case and random bytes (text_cases.js);
//                   float-print.kon: floats printed and made shortest, ties and 3,000 bit patterns
//       threads     parallelFor, plain and with a shared value
//       std_sys     std/sys's own checks
//       memory      memory-check.kon: heap blocks, arenas, pools, lists on them, shared allocators, every status
//       sync        sync-check.kon: locks and every atomic order; two threads through one Mutex; the same-thread
//                   relock and write-after-read traps, message and exit status
//       scoped_channel, task_scope   channels, typed channels, owned tasks, select, cancellation, supervisors
//       profile     --profile builds, trace and aggregate files, one thread and parallel
//       play        play-check.kon: input, frames, events, rows read back as a 32-byte value, widgets, attaching
//       net         net-check.kon over loopback (TCP, UDP, lookups, poll, errors), and std/net's own checks
//       trace_failure  --trace-failure reports and KTR traces byte for byte, and replays of them
//       hot_alloc   a hot-reload game library reloaded 100 times by the H3 host, which counts its blocks
//     The C side is a copy of the compiler's folder with kon-runtime.a made from the C files by clang and llvm-ar,
//     linked with llvm-mingw's start objects and the UCRT; the Kon side a copy with the Kon archive, whose runtime/
//     holds trace_failure.o and hot_alloc.o and not their C files, so the compiler must take the objects, and with
//     kon-crt.a, so its --fast-dev and --kon-opt links take Kon's start and C library and no llvm-mingw file
//     (§10). The compiler's host is checked by pure_self_host.js.
// usage: node v2/compiler/tests/pure_runtime.js KON CLANG
// spec: 26.36/static-bytes-n-on-an-extern-c, 26.36/kon-build-file-kon-kon-opt-shared
// spec: 26.48/static-bytes-n-thread-bytes-n-extern
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.platform, 'win32', 'the pure runtime is for Windows x86-64');
const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/pure_runtime.js KON CLANG');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/pure-runtime-'));
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/pure');

// llvm-mingw's libraries and configuration, without clang, ld.lld or any other program: what is left of the
// toolchain for Kon's own backend and linker. Folders are junctions, so nothing large is copied.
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
    const programs = fs.readdirSync(path.join(folder, 'bin')).filter(name => !name.endsWith('.cfg'));
    assert.deepEqual(programs, [], 'the toolchain without clang has no programs');
    return path.join(folder, 'bin', 'clang.exe');
}

function run(program, args, compiler = clang) {
    const result = spawnSync(program, args, { cwd: root, encoding: 'utf8', timeout: 300000, windowsHide: true,
        env: { ...process.env, KON_CC: compiler, KON_BUILD_TIMINGS: '1' } });
    assert.ifError(result.error);
    return result;
}
function build(source, output, flags, compiler = clang) {
    const result = run(kon, ['build', source, '-o', output, ...flags], compiler);
    assert.equal(result.status, 0, `${source} ${flags.join(' ')}:\n${result.stdout}${result.stderr}`);
    return result.stdout;
}
function output(program) {
    const result = run(program, []);
    assert.equal(result.status, 0, `${program}: ${result.status}\n${result.stdout}${result.stderr}`);
    return result.stdout.replace(/\r/g, '');
}

const pure = no_clang_toolchain(path.join(work, 'toolchain'));
assert.equal(fs.existsSync(pure), false);

// 1. Storage.
const storage = path.join(fixtures, 'storage.kon');
for (const flags of [['--release'], ['--fast-dev'], ['--kon-opt']]) {
    const exe = path.join(work, `storage${flags[0]}.exe`);
    const said = build(storage, exe, flags);
    if (flags[0] === '--kon-opt') assert.doesNotMatch(said, /K2-FAST-DEV:/, 'the optimizer makes the whole module');
    assert.equal(output(exe), '165\n', flags[0]);
}
build(storage, path.join(work, 'storage-pure.exe'), ['--kon-opt'], pure);
assert.equal(output(path.join(work, 'storage-pure.exe')), '165\n');
const refused = run(kon, ['build', path.join(fixtures, 'storage-parameter.kon'), '-o', path.join(work, 'refused.exe')]);
assert.notEqual(refused.status, 0);
assert.match(refused.stdout + refused.stderr, /K2-ATTR/);

// 2. A library object, linked without clang.
const object = path.join(work, 'library.o');
build(path.join(fixtures, 'library.kon'), object, ['--kon-opt', '--shared'], pure);
const bytes = fs.readFileSync(object);
assert.equal(bytes.readUInt16LE(0), 0x8664, 'an x86-64 COFF object');
const user = path.join(work, 'library-user.exe');
build(path.join(fixtures, 'library-user.kon'), user, ['--kon-opt', '--link', object], pure);
assert.equal(output(user), '259\n2\n');
// Without --kon-opt, or with --hot-reload, an object is not made.
assert.notEqual(run(kon, ['build', path.join(fixtures, 'library.kon'), '-o', object, '--shared', '--fast-dev']).status, 0);

// 3. The runtime in Kon against the C one.
const { spawnSync: started } = require('node:child_process');
const KON = ['alloc', 'io', 'float_text', 'text', 'threads', 'std_sys', 'host', 'memory', 'sync', 'scoped_channel', 'task_scope', 'profile',
    'play', 'live_profile', 'net', 'trace_failure', 'hot_alloc', 'counts', 'crt_start', 'crt_dll', 'crt', 'crt_numbers', 'crt_math', 'crt_c'];
const CRT = ['crt_start', 'crt_dll', 'crt', 'crt_numbers', 'crt_math', 'crt_c'];
const runtime = {};
for (const name of KON) {
    runtime[name] = path.join(work, `v2-${name}.o`);
    build(path.join(root, `v2/runtime/kon/${name}.kon`), runtime[name], ['--kon-opt', '--no-check-overflow', '--shared'], pure);
}
// kon-runtime.a's members, named and ordered as self_host.js does, by each side's compiler.
// `null`: in C it is a part of the member before it.
const MEMBERS = [['io', 'v2-io', 'io'], ['float_text', 'v2-float_text', null], ['text', 'v2-text', 'text'], ['alloc', 'v2-alloc', 'alloc'], ['memory', 'v2-memory', 'memory'],
    ['std_sys', 'std_sys', '../lib/sys'], ['net', 'std_net', '../lib/net'], ['threads', 'v2-scoped_thread', 'scoped_thread'],
    ['scoped_channel', 'v2-scoped_channel', 'scoped_channel'], ['task_scope', 'v2-task_scope', 'task_scope'], ['sync', 'v2-sync', 'sync'],
    ['profile', 'v2-profile', 'profile'], ['play', 'std_play', '../lib/play'],
    ['live_profile', 'std_live_profile', 'live_profile']];
const ar = path.join(work, 'kon-ar.exe');
build(path.join(root, 'v2/tools/ar/ar.kon'), ar, ['--kon-opt', '--link', ...['alloc', 'io', 'text', 'threads', 'std_sys'].map(n => runtime[n])], pure);
const members = path.join(work, 'members');
fs.mkdirSync(path.join(members, 'kon'), { recursive: true });
fs.mkdirSync(path.join(members, 'c'), { recursive: true });
for (const [source, member, c] of MEMBERS) {
    fs.copyFileSync(runtime[source], path.join(members, 'kon', member + '.o'));
    if (!c) continue;
    const flags = c.startsWith('..') ? ['-mno-incremental-linker-compatible'] : [];
    const made = run(clang, ['-O2', ...flags, '-c', path.join(root, 'v2/runtime', c + '.c'), '-o', path.join(members, 'c', member + '.o')]);
    assert.equal(made.status, 0, made.stderr);
}
// A copy of the compiler's folder with the given archive.
function folder(name, archive, kon_parts) {
    const home = path.dirname(kon);
    const bin = path.join(work, name);
    fs.mkdirSync(bin);
    for (const entry of fs.readdirSync(home)) {
        const from = path.join(home, entry);
        if (['std', 'runtime', 'unicode'].includes(entry)) fs.cpSync(from, path.join(bin, entry), { recursive: true });
        else if (/\.dll$/i.test(entry)) fs.copyFileSync(from, path.join(bin, entry));
    }
    for (const part of ['trace_failure', 'hot_alloc']) {
        fs.rmSync(path.join(bin, 'runtime', part + '.o'), { force: true });
        if (kon_parts) {
            fs.rmSync(path.join(bin, 'runtime', part + '.c'));
            fs.copyFileSync(runtime[part], path.join(bin, 'runtime', part + '.o'));
        }
    }
    const made = run(archive[0], [...archive.slice(1), path.join(bin, 'kon-runtime.a'), ...MEMBERS.filter(([, , c]) => kon_parts || c).map(([, member]) =>
        path.join(members, kon_parts ? 'kon' : 'c', member + '.o'))]);
    assert.equal(made.status, 0, made.stdout + made.stderr);
    if (kon_parts) {
        const crt = run(archive[0], [...archive.slice(1), path.join(bin, 'kon-crt.a'), ...CRT.map(name => runtime[name])]);
        assert.equal(crt.status, 0, crt.stdout + crt.stderr);
    }
    fs.copyFileSync(kon, path.join(bin, 'kon.exe'));
    return path.join(bin, 'kon.exe');
}
const cKon = folder('c-bin', [path.join(path.dirname(fs.realpathSync(clang)), 'llvm-ar.exe'), 'rcsD'], false);
const kKon = folder('kon-bin', [ar], true);
// The two archives agree in what they offer: every symbol of a C member is defined by the Kon member of that name.
const index = file => {
    const b = fs.readFileSync(file);
    assert.equal(b.toString('latin1', 0, 8), '!<arch>\n');
    const count = b.readUInt32BE(68);
    return new Set(b.toString('latin1', 72 + count * 4, 60 + 8 + Number(b.toString('latin1', 56, 66).trim())).split('\0').filter(Boolean));
};
const cSymbols = index(path.join(path.dirname(cKon), 'kon-runtime.a'));
const kSymbols = index(path.join(path.dirname(kKon), 'kon-runtime.a'));
for (const symbol of cSymbols) if (/^kon_/.test(symbol)) assert.ok(kSymbols.has(symbol), `the Kon archive lacks ${symbol}`);

const plain = (exe, extra = {}) => {
    const result = started(exe, [], { cwd: root, encoding: 'utf8', timeout: 300000, windowsHide: true, env: { ...process.env, ...extra } });
    assert.ifError(result.error);
    return result;
};
function buildBy(compiler, source, output, flags, toolchain = clang) {
    const result = run(compiler, ['build', source, '-o', output, ...flags], toolchain);
    assert.equal(result.status, 0, `${source} ${flags.join(' ')}:\n${result.stdout}${result.stderr}`);
    if (toolchain === pure) assert.doesNotMatch(result.stdout, /K2-FAST-DEV: ld\.lld|left to clang/, source);
    // Kon's side links with Kon's start and C library alone, importing only system DLLs.
    if (toolchain === pure && compiler === kKon && flags.includes('--kon-opt')) {
        assert.doesNotMatch(result.stdout, /K2-LINK: Kon's linker cannot link this alone/, source);
        for (const dll of require('../tests/pe_imports.js').read(output).imports.map(i => i.dll.toLowerCase())) {
            assert.ok(require('../tests/pe_imports.js').SYSTEM.has(dll), `${source}: the Kon side imports ${dll}`);
        }
        pureLinked++;
    }
}
// The C side built with clang's toolchain, the Kon side with none (or with `toolchain`); the same exit status, output
// and error output. `normal` takes out what differs from run to run.
function same_both_ways(source, name, links = [[], []], normal = text => text, toolchain = pure) {
    const c = path.join(work, `${name}-c.exe`), k = path.join(work, `${name}-kon.exe`);
    buildBy(cKon, source, c, ['--kon-opt', ...(links[0].length ? ['--link', ...links[0]] : [])]);
    buildBy(kKon, source, k, ['--kon-opt', ...(links[1].length ? ['--link', ...links[1]] : [])], toolchain);
    const expected = plain(c), got = plain(k);
    if (!name.startsWith('trap-')) assert.equal(expected.status, 0, `${name}: ${expected.stdout}${expected.stderr}`);
    const shown = r => ({ status: r.status, stdout: normal(r.stdout.replace(/\r/g, '')), stderr: normal(r.stderr.replace(/\r/g, '')) });
    assert.deepEqual(shown(got), shown(expected), name);
    return expected.stdout.split('\n').length - 1;
}
let lines = 0;
let checked = 0;
let pureLinked = 0;
const all = (source, name, links, normal, toolchain) => { lines += same_both_ways(source, name, links, normal, toolchain); checked++; };
all(path.join(fixtures, 'alloc-stress.kon'), 'alloc-stress');
all(path.join(fixtures, 'alloc-grow.kon'), 'alloc-grow');
{
    const exe = path.join(work, 'alloc-faults.exe');
    buildBy(kKon, path.join(fixtures, 'alloc-faults.kon'), exe, ['--kon-opt'], pure);
    const [total, faults, middle] = output(exe).trim().split('\n').map(Number);
    assert.equal(total, 40000000);
    // One list needs about 4,000 pages. When each growth took new ones, forty lists needed 93,000.
    assert.ok(faults < 12000, `growing forty lists took ${faults} pages from the system`);
    // Blocks of 16 to 128 KiB are kept; given back to Windows each time, these lists needed 32,000 pages, now 96.
    assert.ok(middle < 2000, `six lists of 64 KB, five hundred times, took ${middle} pages from the system`);
}
{
    // Without the bound in `seal` this program never ends, and Windows cannot end it either.
    const exe = path.join(work, 'alloc-twice.exe');
    buildBy(kKon, path.join(fixtures, 'alloc-twice.kon'), exe, ['--kon-opt'], pure);
    assert.equal(output(exe).trim(), 'ends');
}
const cases = path.join(work, 'text-cases.kon');
fs.writeFileSync(cases, require('./fixtures/pure/text_cases.js')());
all(cases, 'text-cases');
// Float text: print of f32 and f64 and std/sys's shortest text, ties included (the UCRT rounds them to even only with
// the options mingw passes).
all(path.join(fixtures, 'float-print.kon'), 'float-print');
for (const file of ['v2/compiler/tests/fixtures/i3/parallel-for.kon', 'v2/compiler/tests/fixtures/i3/parallel-shared.kon',
    'v2/lib/process_test.kon', 'v2/lib/args_test.kon', 'v2/lib/path_test.kon', 'v2/lib/game_save_test.kon']) {
    all(path.join(root, file), path.basename(file, '.kon'));
}
// memory.c, sync.c and play.c through their own calls; the language's arenas and locks.
for (const file of ['memory-check', 'sync-check']) all(path.join(fixtures, file + '.kon'), file);
// play-check reads a row as a 32-byte value, as std/play_host.kon does, through an extern that returns a struct: Kon's
// Win64 adapter (abi_v2.kon), no C one.
all(path.join(fixtures, 'play-check.kon'), 'play-check');
for (const file of ['native-arena', 'native-alloc-list', 'apex3/cache-arena', 'apex3/generic-alloc-list',
    'i3/locks', 'i3/lock-stress']) all(path.join(root, 'v2/compiler/tests/fixtures', file + '.kon'), path.basename(file));
// A thread that locks what it holds stops with the reason.
for (const file of ['trap-mutex-twice', 'trap-rwlock-write-after-read']) {
    all(path.join(root, 'v2/ownership/tests/attack2', file + '.kon'), file);
}
// Channels and task scopes. steal_test says how many jobs were stolen, which differs from run to run.
for (const file of ['scoped-runtime/nested-join', 'scoped-runtime/owned-scope', 'scoped-runtime/scope-channels',
    'scoped-runtime/scoped-pair', 'scoped-runtime/typed-channel-aggregate', 'scoped-runtime/typed-channel-close',
    'scoped-runtime/typed-channel-unit', 'scoped-runtime/typed-channel', 'i3/select']) {
    all(path.join(root, 'v2/compiler/tests/fixtures', file + '.kon'), path.basename(file));
}
for (const file of ['cancel_scope_test', 'cancel_test', 'supervisor_test', 'steal_test']) {
    all(path.join(root, 'v2/lib', file + '.kon'), file, undefined, text => text.replace(/\d+ jobs were stolen/, 'N jobs were stolen'));
}
// The net bridge: its own calls, and std/net's checks. std/net.kon passes a ViewSlice to kon_net_send_bytes, through
// Kon's Win64 adapter: no clang on the Kon side.
all(path.join(fixtures, 'net-check.kon'), 'net-check', [[path.join(root, 'v2/lib/net.c'), '-lws2_32'], [runtime.net, '-lws2_32']]);
if (true) {
    const c = path.join(work, 'net-test-c.exe'), k = path.join(work, 'net-test-kon.exe');
    buildBy(cKon, path.join(root, 'v2/lib/net_test.kon'), c, ['--kon-opt', '--link', path.join(root, 'v2/lib/net.c'), '-lws2_32']);
    buildBy(kKon, path.join(root, 'v2/lib/net_test.kon'), k, ['--kon-opt', '--link', runtime.net, '-lws2_32'], pure);
    const a = plain(c), b = plain(k);
    assert.equal(a.status, 0, a.stdout + a.stderr);
    assert.deepEqual([b.status, b.stdout], [a.status, a.stdout], 'net_test');
    checked++;
}

// The profiler: --profile builds (clang compiles them), traced and aggregated. A trace's times and thread numbers
// differ from run to run; with one thread everything else is the same bytes. With several, which thread ran what
// differs too, so each function's calls and allocations are compared.
for (const file of ['profiled', 'profiled-parallel']) {
    for (const flags of [[], ['--release']]) {
        const seen = [];
        for (const [side, compiler] of [['c', cKon], ['kon', kKon]]) {
            const exe = path.join(work, `${file}${flags.length}-${side}.exe`);
            const trace = path.join(work, `${file}${flags.length}-${side}.json`);
            const rows = path.join(work, `${file}${flags.length}-${side}-rows.json`);
            buildBy(compiler, path.join(root, 'v2/compiler/tests/fixtures/i6', file + '.kon'), exe, ['--profile=' + trace, ...flags]);
            const quiet = { KON_PROFILE_OUT: '', KON_PROFILE_MODE: '' };
            assert.equal(plain(exe, quiet).status, 0);
            assert.equal(plain(exe, { KON_PROFILE_OUT: rows, KON_PROFILE_MODE: 'aggregate' }).status, 0);
            const text = fs.readFileSync(trace, 'utf8');
            const events = JSON.parse(text).traceEvents;
            const counted = {};
            for (const e of events) counted[e.name + e.ph] = (counted[e.name + e.ph] || 0) + 1;
            const functions = JSON.parse(fs.readFileSync(rows, 'utf8')).functions;
            assert.ok(functions.every(r => r.inclusive_ns >= r.self_ns));
            seen.push({
                bytes: file === 'profiled' ? text.replace(/"tid":\d+,"ts":\d+\.\d{3}/g, 'T') : null,
                counted: Object.entries(counted).sort(),
                rows: functions.map(r => [r.name, r.calls, r.allocs, r.bytes]).sort((a, b) => a[0] < b[0] ? -1 : 1),
            });
        }
        assert.deepEqual(seen[1], seen[0], `--profile ${file} ${flags}`);
        checked++;
    }
}

// trace_failure.kon against trace_failure.c: --trace-failure builds take <bin>/runtime/trace_failure.o on the Kon side
// and the C file on the other. Each program is built at one path with each runtime, so the recorded program path and
// folder match.
{
    const place = path.join(work, 'trace');
    fs.mkdirSync(path.join(place, 'tests'), { recursive: true });
    const exe = path.join(place, 'program.exe');
    const failing = path.join(place, 'tests/trace_test.kon');
    fs.copyFileSync(path.join(root, 'v2/compiler/tests/fixtures/h4/trace_test.kon'), failing);
    const passing = path.join(place, 'tests/pass.kon');
    fs.writeFileSync(passing, fs.readFileSync(failing, 'utf8').replace('step(100)', 'step(99)'));
    const game = path.join(fixtures, 'trace-game.kon');
    const golden = path.join(work, 'trace-golden.ktr');
    const quiet = { ...process.env, KON_CC: clang };
    for (const name of ['KON_FAILURE_TRACE', 'KON_REPLAY', 'KON_REPLAY_OUT', 'KON_REPLAY_STOP', 'KON_TRACE_LIMIT', 'KON_REPLAY_OUTPUT']) delete quiet[name];
    const launched = (program, args, extra) => {
        const r = spawnSync(program, args, { cwd: place, env: { ...quiet, ...extra }, encoding: 'latin1', timeout: 300000, windowsHide: true, maxBuffer: 64 << 20 });
        assert.ifError(r.error);
        return r;
    };
    // A replay's dump with the addresses of its D_AT records zeroed: where locals are moves with the stack.
    const dump = file => {
        if (!fs.existsSync(file)) return null;
        const b = fs.readFileSync(file);
        let at = 0;
        const number = () => { let value = 0n, shift = 0n; for (;;) { const x = b[at++]; value |= BigInt(x & 127) << shift; shift += 7n; if (x < 128) return value; } };
        const text = () => { const n = Number(number()); at += n; };
        const shapes = { 1: () => { at++; text(); }, 2: () => { at += 9; }, 3: text, 4: () => { at++; number(); number(); }, 5: () => {},
            6: () => { number(); text(); text(); }, 7: () => { at++; number(); text(); }, 8: number,
            9: () => { text(); number(); at++; number(); number(); }, 10: () => { text(); at += 16; }, 11: () => { b.fill(0, at, at + 8); at += 8; } };
        while (at < b.length) { const tag = b[at++]; assert.ok(shapes[tag], `record ${tag} in ${file}`); shapes[tag](); }
        assert.equal(at, b.length, `a cut record in ${file}`);
        return b.toString('hex');
    };
    const written = () => {
        const seen = {};
        for (const name of fs.readdirSync(place).sort()) if (/\.(json|ktr)$/.test(name)) seen[name] = fs.readFileSync(path.join(place, name)).toString('hex');
        return seen;
    };
    const report = path.join(place, 'report.json');
    const ran = extra => { const r = launched(exe, [], extra); return { status: r.status, stdout: r.stdout, stderr: r.stderr, files: written() }; };
    const replayed = stop => {
        const out = path.join(place, 'replay.out');
        const r = launched(exe, [], { KON_REPLAY: golden, KON_REPLAY_OUT: out, ...(stop === undefined ? {} : { KON_REPLAY_STOP: stop }) });
        return { status: r.status, stdout: r.stdout, stderr: r.stderr, dump: dump(out) };
    };
    const shown = args => {
        const r = launched(cKon, ['replay', golden, '--exe', exe, ...args], {});
        assert.equal(r.status, 0, `kon replay ${args.join(' ')}:\n${r.stdout}${r.stderr}`);
        return r.stdout;
    };
    const both = (name, source, flags, scenario) => {
        const results = [];
        for (const side of ['c', 'kon']) {
            for (const file of fs.readdirSync(place)) if (file !== 'tests') fs.rmSync(path.join(place, file), { recursive: true, force: true });
            const made = spawnSync(side === 'c' ? cKon : kKon, ['build', source, '-o', exe, '--trace-failure', ...flags],
                { cwd: root, env: quiet, encoding: 'utf8', timeout: 300000, windowsHide: true });
            assert.equal(made.status, 0, `${name} (${side}):\n${made.stdout}${made.stderr}`);
            results.push(scenario());
        }
        assert.deepEqual(results[1], results[0], `trace runtime: ${name}`);
        checked++;
        return results[0];
    };
    for (const flags of [[], ['--release']]) {
        both(`a failure ${flags}`, failing, flags, () => ran({ KON_FAILURE_TRACE: report }));
        both(`state that differs ${flags}`, path.join(root, 'v2/compiler/tests/fixtures/h4/diverge.kon'), flags, () => ran({ KON_FAILURE_TRACE: report }));
        assert.deepEqual(both(`a success ${flags}`, passing, flags, () => ran({ KON_FAILURE_TRACE: report })).files, {});
        both(`a trap ${flags}`, path.join(root, 'v2/compiler/tests/fixtures/j2/bounds.kon'), flags, () => ran({ KON_FAILURE_TRACE: report }));
        both(`the default report ${flags}`, failing, flags, () => ran({}));
    }
    const recorded = both('a recording', game, [], () => ran({ KON_FAILURE_TRACE: report }));
    assert.ok(recorded.files['report.ktr'] && recorded.status !== 0);
    fs.writeFileSync(golden, Buffer.from(recorded.files['report.ktr'], 'hex'));
    both('a recording cut short', game, ['--release'], () => ran({ KON_FAILURE_TRACE: report, KON_TRACE_LIMIT: '300' }));
    // Replays of the C runtime's recording: after a tick, before an event, at the failure, and past the end.
    const replays = both('replays', game, [], () => ({
        raw: ['5', '13:3', '!20', '19', '20:4', undefined, '99'].map(replayed),
        shown: [['--inspect'], ['--step', '0', '--inspect', '--json'], ['--step', '13', '--json'], ['--step', '13:2', '--inspect'],
            ['--step', '20:9', '--json'], ['--back', '1', '--inspect']].map(shown),
        printed: launched(exe, [], { KON_REPLAY: golden, KON_REPLAY_OUT: path.join(place, 'p.out'), KON_REPLAY_OUTPUT: '1', KON_REPLAY_STOP: '3' }).stdout,
    }));
    assert.ok(replays.raw.every(r => r.status === 0 && r.dump && r.dump.length > 1000));
    fs.writeFileSync(path.join(place, 'tests/other.ktr'), 'KTR1' + '0'.repeat(40));
    both('a trace of another program', game, [], () => {
        const r = launched(exe, [], { KON_REPLAY: path.join(place, 'tests/other.ktr'), KON_REPLAY_OUT: path.join(place, 'x.out') });
        return { status: r.status, stderr: r.stderr };
    });
}
// hot_alloc.kon against hot_alloc.c: the H3 host (fixtures/h3/host.c) loads a game library built --hot-reload, reloads
// code A and B in turn 100 times and a library of another layout, and counts the blocks the libraries took from it.
{
    const fixture = fs.readFileSync(path.join(root, 'v2/compiler/tests/fixtures/h3/game.kon'), 'utf8').replace(/\r\n/g, '\n')
        .replaceAll('"../../../../lib/', '"../../v2/lib/');
    const host = path.join(work, 'h3-host.exe');
    const made = run(clang, ['-g', path.join(root, 'v2/compiler/tests/fixtures/h3/host.c'), '-o', host]);
    assert.equal(made.status, 0, made.stderr);
    // As hot_reload.js: code A and B, both keeping a tweak's override, and a third layout that must be refused.
    const bias = [['func gain()', '@tweak(-1, 1)\nconst bias: i64 = -1\nfunc gain()'], ['gain(): i64 { return ', 'gain(): i64 { return bias + ']];
    const second = [['return 1 }', 'return 1000 }'], ['"one"', '"two"'], ...bias];
    const other = [['    score: i64\n', '    score: i64\n    extra: i64\n'], ['score: 0,', 'score: 0, extra: 0,']];
    for (const flags of [[], ['--fast-dev'], ['--release']]) {
        const outputs = [];
        for (const [side, compiler] of [['c', cKon], ['kon', kKon]]) {
            const library = (name, edits) => {
                let text = fixture;
                for (const [before, after] of edits) {
                    assert.ok(text.includes(before), before);
                    text = text.replace(before, after);
                }
                const file = path.join(work, `hot-${side}-${name}.kon`);
                fs.writeFileSync(file, text);
                const library = path.join(work, `hot-${side}-${name}${flags.join('')}.dll`);
                buildBy(compiler, file, library, ['--hot-reload', ...flags]);
                return library;
            };
            const a = library('a', bias), b = library('b', second), changed = library('other', other);
            const result = started(host, [path.join(work, `hot-${side}-live${flags.join('')}.dll`), a, b, changed, '100'],
                { cwd: root, encoding: 'utf8', timeout: 300000, windowsHide: true });
            assert.ifError(result.error);
            assert.equal(result.status, 0, `hot reload ${side} ${flags}: ${result.stdout}${result.stderr}`);
            outputs.push(result.stdout.replace(/\r/g, ''));
        }
        assert.ok(outputs[0].split('\n').length > 5);
        assert.equal(outputs[1], outputs[0], `hot reload ${flags}`);
        checked++;
    }
}

fs.rmSync(work, { recursive: true, force: true });
// path_test.kon leaves its folder in the repository's root.
fs.rmSync(path.join(root, 'path_test_dir'), { recursive: true, force: true });
console.log(`pure runtime: storage in three backends, a library object made and linked with no clang in the toolchain; ` +
    `kon-runtime.a written by Kon from ${MEMBERS.length} Kon objects; ${checked} programs and builds behave as with the C runtime ` +
    `(${lines} lines of output compared), with the profiler, failure traces and replays, and hot reload; ` +
    `${pureLinked} of the Kon side's builds linked with Kon's start and C library and system DLLs only`);
