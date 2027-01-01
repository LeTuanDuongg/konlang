// Checks a packed kon.exe the way a new user meets it: copied alone into an empty folder, with no compiler on PATH,
// no KON_CC, and spaces and Vietnamese letters in every path. usage: node v2/dist/test.js <kon.exe>
// spec: 26.48/bench-function-kon-bench-measures-it
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { modules } = require('./library/closed.js');

const packed = path.resolve(process.argv[2]);
const sys = path.resolve(__dirname, '../lib/sys.c');
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'kon dist tệp '));
const home = path.join(top, 'máy mới');
const project = path.join(top, 'dự án');
fs.mkdirSync(home);
fs.mkdirSync(path.join(project, 'con'), { recursive: true });
fs.mkdirSync(path.join(home, 'asan'), { recursive: true });
const kon = path.join(home, 'kon.exe');
fs.copyFileSync(packed, kon);
fs.copyFileSync(path.resolve(__dirname, '../lib/sys.kon'), path.join(project, 'sys.kon'));

const windows = process.env.SystemRoot;
const env = { SystemRoot: windows, PATH: path.join(windows, 'System32'), LOCALAPPDATA: path.join(top, 'dữ liệu'), TEMP: top, TMP: top };
fs.mkdirSync(env.LOCALAPPDATA);
const toolchains = path.join(env.LOCALAPPDATA, 'Kon/toolchain');

function write(name, text) {
    fs.writeFileSync(path.join(project, name), text);
}

function kon_(...args) {
    return spawnSync(kon, args, { cwd: project, env, encoding: 'utf8', timeout: 300000 });
}

let checks = 0;
// What KON_BUILD_TIMINGS=1 says of a build that started clang or ld.lld.
const tools = /clang_compile|ld\.lld links this/;
function check(name, test) {
    test();
    checks++;
    console.log('ok', name);
}

// Not 7: the compiler exits 7 when linking fails, and a sample with that code would hide it.
write('hello.kon', 'func main(): i32 {\n    print("xin chào")\n    return 77\n}\n');
write('bad.kon', 'func main(): i32 {\n    return nothing\n}\n');
write('args.kon', `import "sys.kon" as sys
func main(): i32 {
    if sys.argumentCount() != 4 { return 10 }
    var value: List<u8> = list[]
    var wanted: List<u8> = list[]
    if !sys.argument(1, edit value) { return 11 }
    sys.addText(edit wanted, "a b")
    if value.length != wanted.length { return 12 }
    if !sys.argument(2, edit value) { return 13 }
    if value.length != 5 { return 14 }
    if !sys.argument(3, edit value) { return 15 }
    if value.length != 4 { return 16 }
    return 0
}
`);
write('bridge.c', '#include <stdio.h>\n#include <windows.h>\nint kon_bridge_value(void) { char t[8]; snprintf(t, 8, "%d", 41); return atoi(t) + (GetCurrentProcessId() > 0); }\n');
write('bridge.kon', 'extern "C" func kon_bridge_value(): i32\nfunc main(): i32 {\n    unsafe {\n        return kon_bridge_value()\n    }\n}\n');
write('con/pass_test.kon', 'func main(): i32 {\n    return 0\n}\n');
fs.writeFileSync(path.join(home, 'asan', 'pass_test.kon'), 'func main(): i32 {\n    var values: List<u64> = list[1, 2, 3]\n    values.add(4)\n    return (values.length - 4) as i32\n}\n');
write('con/fail_test.kon', 'func main(): i32 {\n    return 3\n}\n');
fs.mkdirSync(path.join(project, 'target'));
write('target/ignored_test.kon', 'func main(): i32 {\n    return 9\n}\n');
write('con/uses_std.kon', 'import "std/sys.kon" as sys\nimport "std/map.kon" as map\nfunc main(): i32 {\n    return sys.argumentCount() + 50\n}\n');
write('saves.kon', 'import "std/json.kon" as json\nfunc main(): i32 {\n    var doc = json.document()\n    let root = doc.newObject()\n    doc.setRoot(root)\n    let level = doc.newNumber(70.0)\n    if !doc.set(root, "level", level) { return 1 }\n    if !doc.save("save.json") { return 2 }\n    let back = json.load("save.json")\n    return back.intOr(back.get(back.root(), "level"), 0) as i32\n}\n');
write('talks.kon', 'import "std/net.kon" as net\nimport "std/text.kon" as text\nfunc main(): i32 {\n    let opened = net.listen("127.0.0.1", 0)\n    match take opened {\n        some(found) => {\n            var listener = take found\n            let address = listener.localAddress()\n            match take address {\n                some(place) => {\n                    let attempt = net.connect("127.0.0.1", place.port)\n                    match take attempt {\n                        some(client) => {\n                            var stream = take client\n                            let incoming = listener.accept()\n                            match take incoming {\n                                some(other) => {\n                                    var peer = take other\n                                    let line = text.of("qua mạng")\n                                    if !stream.writeLine(line) { return 3 }\n                                    let got = peer.readLine()\n                                    match take got {\n                                        some(value) => { print(value) }\n                                        none => { return 4 }\n                                    }\n                                }\n                                none => { return 5 }\n                            }\n                        }\n                        none => { return 6 }\n                    }\n                }\n                none => { return 7 }\n            }\n        }\n        none => { return 8 }\n    }\n    return 0\n}\n');
write('window.kon', `import "std/gfx.kon" as gfx
import "std/audio.kon" as audio
import "std/kit.kon" as kit
import "std/pcm.kon" as pcm
func main(): i32 {
    let clip = pcm.pcmNew(8000 as u32, 2 as u16, 4)
    if clip.frameCount() != 4 { return 1 }
    return audio.square()
}
`);
write('tls.kon', 'import "std/tls.kon" as tls\nfunc main(): i32 {\n    let invalid: List<u8> = list[]\n    let opened = tls.listen(0x7f000001, 0, invalid.slice(0, 0))\n    if opened.isErr() && (take opened).unwrapError() == 10022 { return 0 }\n    return 1\n}\n');
write('shadow.kon', 'import "std/random.kon" as mine\nfunc main(): i32 {\n    return mine.mark()\n}\n');
fs.mkdirSync(path.join(project, 'std'));
write('std/random.kon', 'pub func mark(): i32 {\n    return 61\n}\n');

check('help needs no toolchain', () => {
    const done = kon_('help');
    assert.strictEqual(done.status, 0);
    assert.ok(done.stdout.includes('kon run'));
    assert.ok(!fs.existsSync(toolchains) || fs.readdirSync(toolchains).length === 0);
});

function both() {
    return new Promise(resolve => {
        let left = 2;
        const codes = [];
        for (let i = 0; i < 2; i++) {
            const child = spawn(kon, ['run', 'hello.kon'], { cwd: project, env, stdio: 'ignore' });
            child.on('exit', code => {
                codes.push(code);
                if (--left === 0) resolve(codes);
            });
        }
    });
}

(async () => {
    const started = Date.now();
    const codes = await both();
    console.log(`first run took ${((Date.now() - started) / 1000).toFixed(1)} s`);
    assert.deepStrictEqual(codes, [77, 77]);
    assert.strictEqual(fs.readdirSync(toolchains).length, 1);

    check('package and editor share a release version', () => {
        const installed = path.join(toolchains, fs.readdirSync(toolchains)[0]);
        const info = JSON.parse(fs.readFileSync(path.join(installed, 'release.json'), 'utf8'));
        const { name, version } = require('../../editors/vscode/package.json');
        assert.deepStrictEqual(info, { name, version });
    });

    check('run prints and passes on the exit code', () => {
        const again = Date.now();
        const done = kon_('run', 'hello.kon');
        console.log(`later run took ${Date.now() - again} ms`);
        assert.strictEqual(done.status, 77);
        assert.strictEqual(done.stdout.trim(), 'xin chào');
        assert.strictEqual(done.stderr, '');
    });

    check('run and test start no clang; an option such as -g brings it back', () => {
        const timed = (...args) => spawnSync(kon, args, { cwd: project, env: { ...env, KON_BUILD_TIMINGS: '1' }, encoding: 'utf8', timeout: 300000 });
        const quick = timed('run', 'hello.kon');
        assert.match(quick.stdout, /K2-FAST-DEV: (\d+) of \1 functions native/);
        assert.doesNotMatch(quick.stdout, tools);
        assert.equal(quick.status, 77);
        const usual = timed('run', 'hello.kon', '-g');
        assert.match(usual.stdout, tools);
        assert.doesNotMatch(usual.stdout, /K2-FAST-DEV/);
        assert.equal(usual.status, 77);
    });
    check('run leaves nothing behind', () => {
        assert.strictEqual(fs.readdirSync(path.join(env.LOCALAPPDATA, 'Kon/run')).length, 0);
        assert.ok(!fs.existsSync(path.join(project, 'hello.exe')));
    });

    check('arguments reach the program intact', () => {
        const done = kon_('run', 'args.kon', '--link', sys, '--', 'a b', 'q"u"o', 'tệ');
        assert.strictEqual(done.status, 0, done.stdout + done.stderr);
    });

    check('a compile error is shown and fails', () => {
        const done = kon_('run', 'bad.kon');
        assert.ok(done.status !== 0);
        assert.ok(done.stdout.includes('K2-') || done.stderr.includes('K2-'), done.stdout + done.stderr);
    });

    check('C bridges compile with the bundled headers', () => {
        const done = kon_('run', 'bridge.kon', '--link', 'bridge.c', '-lgdi32');
        assert.strictEqual(done.status, 42, done.stdout + done.stderr);
    });

    check('std imports need no copied files and no --link', () => {
        const done = kon_('run', 'con/uses_std.kon', '--', 'x');
        assert.strictEqual(done.status, 52, done.stdout + done.stderr);
    });

    check('packaged hot game and live host work without --link', () => {
        write('velocity.kon', `@tweak(-2.0, 10.0)
const speed: f64 = 1.0
pub struct World { distance: f64 }
pub func init(): World { return World { distance: 0.0 } }
pub func step(state: edit World, dt: f64) { state.distance += speed * dt }
pub func render(state: view World) { print("{state.distance}") }
`);
        write('player.kon', `import "std/hot_reload.kon" as hot
import "std/tweak.kon" as tweak
func main(): i32 {
    if hot.start("velocity.dll").isErr() { return 1 }
    hot.step(1.0)
    hot.render()
    if tweak.setNumber("speed", 7.0).isErr() { return 2 }
    hot.step(1.0)
    hot.render()
    hot.close()
    return 0
}
`);
        const built = kon_('build', 'velocity.kon', '--hot-reload', '-o', 'velocity.dll');
        assert.strictEqual(built.status, 0, built.stdout + built.stderr);
        const played = kon_('run', 'player.kon');
        assert.strictEqual(played.status, 0, played.stdout + played.stderr);
        assert.deepStrictEqual(played.stdout.trim().split(/\r?\n/), ['1', '8']);
    });

    // Only what is Kon's own is copied, so there is no clang, ld.lld, header, startup object or import library to find.
    check('--fast-dev and --kon-opt programs need no file of clang or llvm-mingw', () => {
        const installed = path.join(toolchains, fs.readdirSync(toolchains)[0]);
        const bare = path.join(top, 'chỉ có Kon');
        for (const name of ['kon.exe', 'kon-crt.a', 'kon-race.a', 'kon-runtime.a', 'runtime/hot_alloc.o', 'runtime/trace_failure.o', 'runtime/asan.o']) {
            fs.mkdirSync(path.dirname(path.join(bare, 'bin', name)), { recursive: true });
            fs.copyFileSync(path.join(installed, 'bin', name), path.join(bare, 'bin', name));
        }
        fs.cpSync(path.join(installed, 'std'), path.join(bare, 'std'), { recursive: true });
        const none = path.join(bare, 'no-clang.exe');
        const { read, SYSTEM } = require('../compiler/tests/pe_imports.js');
        const made = (source, output, ...flags) => {
            const done = spawnSync(path.join(bare, 'bin/kon.exe'), ['build', source, '-o', output, ...flags],
                { cwd: project, env: { ...env, KON_CC: none, KON_BUILD_TIMINGS: '1' }, encoding: 'utf8', timeout: 300000 });
            assert.strictEqual(done.status, 0, `${source} ${flags.join(' ')}\n${done.stdout}${done.stderr}`);
            assert.doesNotMatch(done.stdout, /K2-TOOL|clang_compile|ld\.lld/, source);
            const file = path.join(project, output);
            for (const { dll } of read(file).imports) assert.ok(SYSTEM.has(dll.toLowerCase()), `${source} imports from ${dll}`);
            const image = fs.readFileSync(file).toString('latin1').toLowerCase();
            assert.ok(!image.includes('kon dist') && !/[a-z]:[\\/]+users[\\/]/.test(image), `${source} holds a path of this machine`);
            return file;
        };
        for (const mode of ['--fast-dev', '--kon-opt']) {
            for (const [source, code, ...flags] of [['hello.kon', 77], ['con/uses_std.kon', 51], ['saves.kon', 70], ['talks.kon', null],
                ['window.kon', null], ['tls.kon', null], ['hello.kon', 77, '--trace-failure']]) {
                const ran = spawnSync(made(source, 'bare.exe', mode, ...flags), [], { cwd: project, env, encoding: 'utf8', timeout: 60000 });
                const usual = code === null ? kon_('run', source, '-g').status : code;
                assert.strictEqual(ran.status, usual, `${source} ${mode}\n${ran.stdout}${ran.stderr}`);
            }
            made('velocity.kon', 'velocity.dll', mode, '--hot-reload');
            const played = spawnSync(made('player.kon', 'bare.exe', mode), [], { cwd: project, env, encoding: 'utf8', timeout: 60000 });
            assert.deepStrictEqual(played.stdout.trim().split(/\r?\n/), ['1', '8'], played.stderr);
        }
        fs.rmSync(path.join(project, 'bare.exe'));
        fs.rmSync(path.join(project, 'velocity.dll'));
    });

    // Run the packaged examples outside std/ so every import must resolve
    // through the public name, including the separate PCM and gfx modules. The package holds no sources, so the examples
    // are read from the repository, under the names the package gives the modules.
    const std = path.join(top, 'std sources');
    fs.mkdirSync(std);
    modules(std);
    for (const name of ['ai', 'archive', 'codec', 'compress', 'ecs', 'http', 'image', 'math3d', 'mca',
        'mesh', 'nbt', 'noise', 'pcm', 'physics2d', 'regex_lite', 'roguelike', 'soft3d', 'toml',
        'tween', 'ui_layout', 'voxel', 'ws', 'ui_widgets', 'input_map', 'game_save', 'i18n', 'netcode']) {
        check('run packaged std/' + name + '.kon example', () => {
            const source = fs.readFileSync(path.join(std, name + '.kon'), 'utf8');
            const example = /^\/\/\/ ```kon\r?\n([\s\S]*?)^\/\/\/ ```/m.exec(source);
            assert.ok(example, 'missing example for ' + name);
            const program = example[1].replace(/^\/\/\/ ?/gm, '').replace(/^import "(?!std\/)/gm, 'import "std/');
            assert.ok(program.includes('import "std/' + name + '.kon"'), name);
            const file = 'con/example_' + name + '.kon';
            write(file, program);
            const done = kon_('run', file);
            assert.strictEqual(done.status, 0, name + '\n' + done.stdout + done.stderr);
        });
    }

    check('bench times every *_bench.kon, built --release, and counts allocations', () => {
        fs.mkdirSync(path.join(project, 'benches'));
        write('benches/lists_bench.kon', 'func main(): i32 {\n    var total: u64 = 0\n    for i in 0..100 {\n        var values: List<u64> = list[]\n        values.add(i as u64)\n        total += values.length\n    }\n    if total != 100 { return 1 }\n    return 0\n}\n');
        write('benches/fails_bench.kon', 'func main(): i32 {\n    return 4\n}\n');
        const text = kon_('bench', 'benches', '--iterations', '3', '--warmup', '1');
        assert.strictEqual(text.status, 1, 'a failing benchmark fails the run\n' + text.stdout + text.stderr);
        assert.match(text.stdout, /benches\/lists_bench\.kon: 3 runs, mean \d+ us, p50 \d+ us, p95 \d+ us, p99 \d+ us/);
        assert.match(text.stdout, /FAIL  benches\/fails_bench\.kon/);
        fs.rmSync(path.join(project, 'benches/fails_bench.kon'));
        const json = kon_('bench', 'benches', '--iterations', '4', '--allocs', '--json');
        assert.strictEqual(json.status, 0, json.stdout + json.stderr);
        const report = JSON.parse(json.stdout);
        assert.strictEqual(report.length, 1);
        assert.strictEqual(report[0].name, 'benches/lists_bench.kon');
        assert.strictEqual(report[0].runs, 4);
        assert.ok(report[0].p50_us > 0 && report[0].p50_us <= report[0].p95_us && report[0].p95_us <= report[0].p99_us);
        assert.strictEqual(report[0].allocs, 100);
        assert.strictEqual(report[0].frees, 100);
        assert.strictEqual(kon_('bench', 'benches', '--iterations', '0').status, 2);
        const older = kon_('bench', 'benches', '--runs', '2');
        assert.strictEqual(older.status, 0, older.stdout + older.stderr);
        assert.match(older.stdout, /lists_bench\.kon: 2 runs/, '--runs still names the number of runs');
        // --save writes a baseline; --compare fails on a slowdown past the threshold or on more allocations.
        const saved = kon_('bench', 'benches', '--iterations', '3', '--allocs', '--save', 'baseline.json');
        assert.strictEqual(saved.status, 0, saved.stdout + saved.stderr);
        const baselineFile = path.join(project, 'baseline.json');
        const baseline = JSON.parse(fs.readFileSync(baselineFile, 'utf8'));
        assert.strictEqual(baseline[0].name, 'benches/lists_bench.kon');
        const same = kon_('bench', 'benches', '--iterations', '3', '--allocs', '--compare', 'baseline.json', '--threshold', '100000');
        assert.strictEqual(same.status, 0, same.stdout + same.stderr);
        fs.writeFileSync(baselineFile, JSON.stringify([{ ...baseline[0], p50_us: 1, allocs: 99 }]));
        const worse = kon_('bench', 'benches', '--iterations', '3', '--allocs', '--compare', 'baseline.json');
        assert.strictEqual(worse.status, 1, worse.stdout + worse.stderr);
        assert.match(worse.stdout, /SLOWER  benches\/lists_bench\.kon: p50 1 us before/);
        assert.match(worse.stdout, /MORE ALLOCATIONS  benches\/lists_bench\.kon: 99 before, 100 now/);
        fs.writeFileSync(baselineFile, '[]');
        assert.match(kon_('bench', 'benches', '--iterations', '1', '--compare', 'baseline.json').stdout, /new: not in the --compare file/);
        fs.writeFileSync(baselineFile, 'not json');
        assert.strictEqual(kon_('bench', 'benches', '--compare', 'baseline.json').status, 2);
        assert.strictEqual(kon_('bench', 'benches', '--compare', 'missing.json').status, 2);
        // kon fuzz: the same runner as kon test --fuzz-runs, with its own flags.
        write('fuzzed.kon', 'fuzz func small(a: u64, b: u64): bool {\n    return a + b == b + a\n}\n');
        const fuzzed = kon_('fuzz', '--seed', '9', '--runs', '50', 'fuzzed.kon');
        assert.strictEqual(fuzzed.status, 0, fuzzed.stdout + fuzzed.stderr);
        assert.match(fuzzed.stdout, /FUZZ_PASS target=small runs=50 seed=9/);
        fs.mkdirSync(path.join(project, 'nobench'));
        assert.strictEqual(kon_('bench', 'nobench', '--json').stdout.trim(), '[]');
    });

    check('bench also times every `pub func` marked @bench, through a main it makes and removes', () => {
        fs.mkdirSync(path.join(project, 'marked'));
        write('marked/sums.kon', 'pub func sum_to(n: u64): u64 {\n    var total: u64 = 0\n    for i in 0..n { total += i }\n    return total\n}\n\n@bench\npub func adds() {\n    var total: u64 = 0\n    for i in 0..1000 { total += sum_to(i as u64) }\n    if total == 7 { print("never") }\n}\n\n@bench\nfunc hidden() {\n}\n');
        const marked = kon_('bench', 'marked', '--iterations', '3', '--warmup', '1');
        assert.strictEqual(marked.status, 1, 'a @bench that is not pub fails the run\n' + marked.stdout + marked.stderr);
        assert.match(marked.stdout, /marked\/sums\.kon::adds: 3 runs, mean \d+ us, p50 \d+ us/);
        assert.match(marked.stdout, /FAIL  .*sums\.kon: @bench hidden must be `pub func hidden\(\)` with no parameters/);
        write('marked/sums.kon', fs.readFileSync(path.join(project, 'marked/sums.kon'), 'utf8').replace('@bench\nfunc hidden() {\n}\n', ''));
        const json = kon_('bench', 'marked', '--iterations', '2', '--json');
        assert.strictEqual(json.status, 0, json.stdout + json.stderr);
        const report = JSON.parse(json.stdout);
        assert.strictEqual(report.length, 1);
        assert.strictEqual(report[0].name, 'marked/sums.kon::adds');
        assert.deepStrictEqual(fs.readdirSync(path.join(project, 'marked')), ['sums.kon'], 'the made main is removed');
    });

    check('bindgen writes extern "C" bindings that build against the C library', () => {
        write('sdk.h', '#include <stdint.h>\ntypedef struct {\n    float x;\n    float y;\n    int32_t id;\n} Point;\nenum { SDK_A = 1, SDK_B = 4 };\nint32_t sdk_sum(int32_t a, int32_t b);\nvoid sdk_reset(void);\n');
        write('sdk.c', '#include "sdk.h"\nint32_t sdk_sum(int32_t a, int32_t b) { return a + b; }\nvoid sdk_reset(void) {}\n');
        const made = kon_('bindgen', 'sdk.h', '-o', 'sdk.kon', '--layout', 'sdk_layout.c');
        assert.strictEqual(made.status, 0, made.stdout + made.stderr);
        assert.match(made.stdout, /1 structs, 2 constants, 2 functions/);
        const bindings = fs.readFileSync(path.join(project, 'sdk.kon'), 'utf8');
        assert.match(bindings, /^pub extern "C" func sdk_sum\(a: i32, b: i32\): i32$/m);
        assert.match(bindings, /pub const SDK_B: i32 = 4/);
        assert.match(fs.readFileSync(path.join(project, 'sdk_layout.c'), 'utf8'), /_Static_assert\(offsetof\(Point, id\) == 8/);
        write('uses_sdk.kon', 'import "sdk.kon" as sdk\nfunc main(): i32 {\n    let p = sdk.Point { x: 1.0, y: 2.0, id: sdk.SDK_B }\n    unsafe {\n        sdk.sdk_reset()\n        return sdk.sdk_sum(p.id, 40)\n    }\n}\n');
        const ran = kon_('run', 'uses_sdk.kon', '--link', 'sdk.c');
        assert.strictEqual(ran.status, 44, ran.stdout + ran.stderr);
        assert.strictEqual(kon_('bindgen', 'missing.h', '-o', 'x.kon').status, 1);
        assert.strictEqual(kon_('bindgen', 'sdk.h').status, 2);
        // Through clang -E -dD: types come from the includes, numeric #defines are constants, and what cannot be
        // mapped exactly is named at the end instead of guessed.
        write('lib.h', '#include <stdint.h>\n#include <stddef.h>\n#define LIB_VERSION 3\n#define LIB_MASK 0xFF00u\n#define LIB_NAME "lib"\n' +
            'typedef struct { uint32_t id; double weight; } Item;\ntypedef struct Pair { Item first; Item second; } Pair;\n' +
            'typedef enum { MODE_A, MODE_B = 4, MODE_C } Mode;\ntypedef union { int32_t i; float f; } Bits;\n' +
            'unsigned long long lib_count(const Item *items, size_t n);\nMode lib_mode(Pair pair, Mode fallback);\n' +
            'int lib_printf(const char *format, ...);\nint64_t lib_sum(int64_t a, unsigned short b, long d);\n');
        write('lib.c', '#include "lib.h"\nunsigned long long lib_count(const Item *items, size_t n) { (void)items; return n * 2; }\n' +
            'Mode lib_mode(Pair pair, Mode fallback) { return pair.second.id == 7 ? MODE_C : fallback; }\n' +
            'int64_t lib_sum(int64_t a, unsigned short b, long d) { return a + b + d; }\n');
        const full = kon_('bindgen', 'lib.h', '-o', 'lib.kon', '--layout', 'lib_layout.c');
        assert.strictEqual(full.status, 0, full.stdout + full.stderr);
        assert.match(full.stdout, /2 structs, 5 constants, 3 functions, 3 skipped/, full.stdout);
        const libKon = fs.readFileSync(path.join(project, 'lib.kon'), 'utf8');
        assert.match(libKon, /^pub extern "C" func lib_mode\(pair: Pair, fallback: i32\): i32$/m);
        assert.match(libKon, /pub const LIB_MASK: i32 = 65280/);
        assert.match(libKon, /\/\/   Bits: a union/);
        assert.match(libKon, /\/\/   lib_printf: takes a variable number of arguments/);
        assert.match(libKon, /\/\/   LIB_NAME: a macro that is not a number/);
        assert.doesNotMatch(libKon, /uint32_t|int64_t/, 'every type is mapped, none guessed');
        write('uses_lib.kon', 'import "lib.kon" as lib\nfunc main(): i32 {\n    let a = lib.Item { id: 1, weight: 0.5 }\n    let b = lib.Item { id: 7, weight: 1.5 }\n' +
            '    unsafe {\n        let m = lib.lib_mode(lib.Pair { first: a, second: b }, lib.MODE_A)\n        let s = lib.lib_sum(30, 4 as u16, 6)\n' +
            '        return (s as i32) + m + lib.LIB_VERSION\n    }\n}\n');
        const linked = kon_('run', 'uses_lib.kon', '--link', 'lib.c');
        assert.strictEqual(linked.status, 48, linked.stdout + linked.stderr);
        const raw = kon_('bindgen', 'lib.h', '-o', 'lib_raw.kon', '--raw');
        assert.strictEqual(raw.status, 0, raw.stdout + raw.stderr);
    });

    check('std/tls resolves the bundled Schannel bridge', () => {
        const done = kon_('run', 'tls.kon');
        assert.strictEqual(done.status, 0, done.stdout + done.stderr);
    });

    check('json saves and loads from std', () => {
        const done = kon_('run', 'saves.kon');
        assert.strictEqual(done.status, 70, done.stdout + done.stderr);
    });

    check('networking works from std with no flags', () => {
        const done = kon_('run', 'talks.kon');
        assert.strictEqual(done.status, 0, done.stdout + done.stderr);
        assert.strictEqual(done.stdout.trim(), 'qua mạng');
    });

    check('graphics, audio and kit build alongside PCM from std', () => {
        const done = kon_('build', 'window.kon', '--release');
        assert.strictEqual(done.status, 0, done.stdout + done.stderr);
        assert.strictEqual(spawnSync(path.join(project, 'window.exe'), { env, cwd: project }).status, 0);
    });

    check('a game with an open sound device ends well', () => {
        const made = kon_('new', 'loud', '--game2d');
        assert.strictEqual(made.status, 0, made.stdout + made.stderr);
        const file = path.join(project, 'loud', 'src', 'game.kon');
        let words = fs.readFileSync(file, 'utf8').replace(/\r/g, '');
        for (const [old, now] of [['import "std/play.kon" as play\n', 'import "std/play.kon" as play\nimport "std/audio.kon" as audio\n'],
            ['    rows: List<play.Entity>\n}', '    rows: List<play.Entity>\n    mixer: audio.Mixer\n}'],
            ['rows: take rows }', 'rows: take rows, mixer: audio.mixer() }'],
            ['    let input = play.input()\n', '    let input = play.input()\n    game.mixer.pump()\n']]) {
            assert.ok(words.includes(old), old);
            words = words.replace(old, now);
        }
        fs.writeFileSync(file, words);
        // Its thread runs code of the game's library, which the host lets go at the end.
        for (let i = 0; i < 4; i++) {
            const done = spawnSync(kon, ['play', 'loud', '--headless', '--ticks', '60'], { cwd: project, env: { ...env, KON_GFX_MUTE: '1' }, encoding: 'utf8' });
            assert.strictEqual(done.status, 0, done.stdout + done.stderr);
        }
    });

    check('a file beside the source comes before the toolchain', () => {
        const done = kon_('run', 'shadow.kon');
        assert.strictEqual(done.status, 61, done.stdout + done.stderr);
    });

    check('a program that opens no window needs no extra DLLs of ours', () => {
        const done = kon_('build', 'hello.kon', '-o', 'plain.exe');
        assert.strictEqual(done.status, 0, done.stdout + done.stderr);
        const plain = fs.readFileSync(path.join(project, 'plain.exe'));
        assert.ok(!plain.includes('GDI32') && !plain.includes('WS2_32'), 'hello links gdi32 or ws2_32');
    });

    check('check reports errors and leaves nothing', () => {
        assert.strictEqual(kon_('check', 'hello.kon').status, 0);
        write('library.kon', 'pub func answer(): i32 { return 42 }\n');
        const library = kon_('check', 'library.kon');
        assert.strictEqual(library.status, 0, library.stdout + library.stderr);
        assert.ok(!fs.existsSync(path.join(project, 'library.exe')));
        assert.ok(!fs.existsSync(path.join(project, 'hello.exe')));
        const done = kon_('check', 'bad.kon');
        assert.ok(done.status !== 0);
        assert.ok(/K2-\S+ .* at .*bad\.kon:2:\d+/.test(done.stdout + done.stderr), done.stdout + done.stderr);
        assert.strictEqual(fs.readdirSync(path.join(env.LOCALAPPDATA, 'Kon/run')).length, 0);
    });

    check('offline explain is bundled and keeps JSON clean', () => {
        const listing = kon_('explain', '--list', '--format', 'json');
        assert.strictEqual(listing.status, 0, listing.stdout + listing.stderr);
        assert.strictEqual(listing.stderr, '');
        const codes = require('../diagnostics/catalog.json').entries.map(entry => entry.code).sort();
        assert.deepStrictEqual(JSON.parse(listing.stdout).map(entry => entry.code).sort(), codes);
        const invalid = kon_('explain', 'not-a-code');
        assert.strictEqual(invalid.status, 2);
        assert.strictEqual(invalid.stdout, '');
        assert.match(invalid.stderr, /Available codes:/);
    });

    check('offline LSP serves unsaved diagnostics through the installed CLI', () => {
        const uri = require('url').pathToFileURL(path.join(project, 'unsaved.kon')).href;
        const requests = [
            {jsonrpc:'2.0',id:'offline',method:'initialize',params:{capabilities:{}}},
            {jsonrpc:'2.0',method:'textDocument/didOpen',params:{textDocument:{uri,version:1,text:'func main():i32 { return 0; }\n'}}},
            {jsonrpc:'2.0',id:2,method:'shutdown'},
            {jsonrpc:'2.0',method:'exit'},
        ];
        const input = Buffer.concat(requests.map(request => {
            const bytes = Buffer.from(JSON.stringify(request));
            return Buffer.concat([Buffer.from(`Content-Length: ${bytes.length}\r\n\r\n`), bytes]);
        }));
        const result = spawnSync(kon, ['lsp'], {cwd:project,env,input,timeout:30000,windowsHide:true});
        assert.ifError(result.error);
        assert.strictEqual(result.status, 0, result.stdout.toString() + result.stderr.toString());
        assert.strictEqual(result.stderr.length, 0);
        let bytes = result.stdout;
        const messages = [];
        while (bytes.length) {
            const end = bytes.indexOf('\r\n\r\n');
            assert.ok(end >= 0);
            const header = /^Content-Length: (\d+)$/.exec(bytes.subarray(0,end).toString());
            assert.ok(header);
            const length = Number(header[1]);
            assert.ok(bytes.length >= end+4+length);
            messages.push(JSON.parse(bytes.subarray(end+4,end+4+length).toString()));
            bytes = bytes.subarray(end+4+length);
        }
        assert.strictEqual(messages.length, 3);
        assert.strictEqual(messages[0].id, 'offline');
        assert.strictEqual(messages[1].params.uri, uri);
        assert.strictEqual(messages[1].params.diagnostics[0].code, 'K2-SYN-001');
        assert.ok(!fs.existsSync(path.join(project, 'unsaved.kon')));
    });

    check('fmt tidies a file, and --check and --stdout write nothing', () => {
        fs.writeFileSync(path.join(project, 'messy.kon'), 'func main():i32{\r\nlet x=1+2\r\nreturn x\r\n}');
        const wanted = 'func main(): i32 {\n    let x = 1 + 2\n    return x\n}\n';
        const shown = kon_('fmt', '--stdout', 'messy.kon');
        assert.strictEqual(shown.status, 0, shown.stdout);
        assert.strictEqual(shown.stdout, wanted);
        assert.notStrictEqual(fs.readFileSync(path.join(project, 'messy.kon'), 'utf8'), wanted);
        assert.strictEqual(kon_('fmt', '--check', 'messy.kon').status, 1);
        assert.notStrictEqual(fs.readFileSync(path.join(project, 'messy.kon'), 'utf8'), wanted);
        assert.strictEqual(kon_('fmt', 'messy.kon').status, 0);
        assert.strictEqual(fs.readFileSync(path.join(project, 'messy.kon'), 'utf8'), wanted);
        assert.strictEqual(kon_('fmt', '--check', 'messy.kon').status, 0);
        assert.strictEqual(kon_('fmt', '--check', 'target').status, 0);
        fs.writeFileSync(path.join(project, 'old.kon'), 'fn main()->i32 { let mut x:i32=1;return x; }\n');
        const old = kon_('fmt', 'old.kon');
        assert.strictEqual(old.status, 2);
        assert.ok(old.stdout.includes('does not parse'), old.stdout);
        assert.strictEqual(fs.readFileSync(path.join(project, 'old.kon'), 'utf8'), 'fn main()->i32 { let mut x:i32=1;return x; }\n');
        fs.rmSync(path.join(project, 'old.kon'));
        fs.rmSync(path.join(project, 'messy.kon'));
    });

    check('license says the terms and where the full texts are', () => {
        const done = kon_('license');
        assert.strictEqual(done.status, 0);
        assert.ok(done.stderr.includes('MIT or Apache 2.0') && done.stderr.includes('DXXNGLE'), done.stderr);
        const folder = /in (.*licenses)/.exec(done.stderr)[1].trim();
        for (const name of ['LICENSE-MIT', 'LICENSE-APACHE', 'LICENSE-PROGRAMS.md', 'THIRD_PARTY_NOTICES.md', 'LLVM-LICENSE.txt', 'mingw-w64.txt', 'mingw-w64-runtime.txt', 'winpthreads.txt', 'Unicode-LICENSE.txt']) {
            assert.ok(fs.statSync(path.join(folder, name)).size > 0, name);
        }
        assert.ok(fs.readFileSync(path.join(folder, 'LICENSE-MIT'), 'utf8').includes('Copyright (c) 2026 DXXNGLE'));
    });

    check('--release works', () => {
        assert.strictEqual(kon_('run', 'hello.kon', '--release').status, 77);
    });

    check('--max-perf and a PGO round trip work with the bundled toolchain', () => {
        assert.strictEqual(kon_('run', 'hello.kon', '--max-perf').status, 77);
        const raw = path.join(project, 'hello.profraw');
        assert.strictEqual(kon_('build', 'hello.kon', '-o', 'hello-gen.exe', '--release', '--pgo-gen').status, 0);
        // LLVM's profile runtime cannot open an absolute path outside the ANSI code
        // page, so name the profile relative to the program's working folder.
        const ran = spawnSync(path.join(project, 'hello-gen.exe'), { cwd: project, env: { ...env, LLVM_PROFILE_FILE: 'hello.profraw' }, encoding: 'utf8' });
        assert.strictEqual(ran.status, 77);
        assert.ok(fs.statSync(raw).size > 0);
        const used = kon_('build', 'hello.kon', '-o', 'hello-pgo.exe', '--release', '--pgo-use=' + raw);
        assert.strictEqual(used.status, 0, used.stdout + used.stderr);
        assert.strictEqual(spawnSync(path.join(project, 'hello-pgo.exe'), { env, encoding: 'utf8' }).status, 77);
        for (const name of ['hello-gen.exe', 'hello-pgo.exe', 'hello.profraw']) fs.rmSync(path.join(project, name));
    });

    check('test finds, runs and reports, skipping target', () => {
        const done = kon_('test');
        assert.strictEqual(done.status, 1, done.stdout + done.stderr);
        assert.ok(done.stderr.includes('2 tests, 1 failed'), done.stderr);
        assert.ok(/FAIL .*fail_test\.kon \(exit 3\)/.test(done.stderr), done.stderr);
        assert.ok(!done.stderr.includes('ignored_test'), done.stderr);
    });

    check('test --sanitize=address builds with ASan and runs clean', () => {
        const done = kon_('test', path.join(home, 'asan'), '--sanitize=address');
        assert.strictEqual(done.status, 0, done.stdout + done.stderr);
        assert.ok(done.stderr.includes('1 test'), done.stderr);
    });

    check('test takes a folder and a missing folder fails', () => {
        assert.strictEqual(kon_('test', 'không có').status, 1);
    });

    check('both words of overflow reach what run, build, check, test, bench and fuzz make', () => {
        const add = 'func add(a: u8, b: u8): u8 {\n    return a + b\n}\n', main = `${add}func main(): i32 {\n    let x = add(250, 10)\n    print(x)\n    return 0\n}\n`;
        for (const folder of ['số', 'số/bench', 'số/fuzz']) fs.mkdirSync(path.join(project, folder));
        for (const name of ['số/adds_test.kon', 'số/bench/adds_bench.kon']) write(name, main);
        write('số/last.kon', 'const LAST: u8 = 250 + 10\nfunc main() { print(LAST) }\n');
        write('số/fuzz/far.kon', '@fuzz\nfunc far(a: i64): bool {\n    let next = a * 9223372036854775807\n    return next != 3 || a != 0\n}\n');
        const on = '--check-overflow', off = '--no-check-overflow';
        const commands = [['run', 'số/adds_test.kon'], ['run', 'số/adds_test.kon', '--fast-dev'], ['run', 'số/adds_test.kon', '--kon-opt'], ['test', 'số'], ['test', 'số', '--fast-dev'],
            ['bench', 'số/bench', '--iterations', '1'], ['check', 'số/last.kon'], ['build', 'số/last.kon', '-o', 'số/last.exe'], ['fuzz', '--runs', '50', 'số/fuzz/far.kon']];
        for (const command of commands) {
            const good = kon_(...command, off), bad = kon_(...command, on), said = bad.stdout + bad.stderr;
            assert.strictEqual(good.status, 0, `${command}: ${good.stdout}${good.stderr}`);
            assert.notStrictEqual(bad.status, 0, `${command}: ${said}`);
            assert.match(said, /integer overflow at|K2-CONST-001|FAIL/, String(command));
        }
        assert.strictEqual(kon_('run', 'số/adds_test.kon', on, off).status, 2);
        fs.rmSync(path.join(project, 'số'), { recursive: true });
    });

    check('kon run never ends without a word', () => {
        const says = (words, status, ...parts) => {
            const done = kon_(...words), said = done.stdout + done.stderr;
            assert.strictEqual(done.status, status, `${words}: ${said}`);
            for (const part of parts) assert.ok(said.includes(part), `${words}: ${part} is missing in ${said}`);
        };
        says(['run'], 2, '`kon run` needs the file');
        says(['check'], 2, '`kon check` needs the file');
        says(['run', 'nicht da.kon'], 3, 'nicht da.kon');
        says(['run', 'bad.kon'], 3, 'bad.kon');
        says(['run', 'hello.kon', '--no-such-option'], 2, '--no-such-option');
        // A release build stops at a fault without a word, so kon run says it; a debug build has said where itself.
        write('stops.kon', 'func main(): i32 {\n    let xs: List<i32> = list[1, 2]\n    var n: u64 = 0\n    while n < 9 { n += 1 }\n    return xs[n]\n}\n');
        const fault = 0xC000001D;
        says(['run', 'stops.kon', '--release'], fault, 'stopped by a fault (code 0xC000001D)', 'without --release');
        const told = kon_('run', 'stops.kon');
        assert.strictEqual(told.status, fault);
        assert.match(told.stdout + told.stderr, /index out of bounds at .*stops\.kon:5/);
        assert.doesNotMatch(told.stdout + told.stderr, /stopped by a fault/);
    });

    check('a wrong command names the guide, once, and what it could mean', () => {
        const done = kon_('frobnicate');
        assert.strictEqual(done.status, 2);
        assert.strictEqual(done.stdout.split('kon has no command `frobnicate`').length, 2);
        assert.ok(done.stdout.includes('kon guide'));
        assert.ok(kon_('biuld').stdout.includes('did you mean `kon build`?'));
    });

    check('kon alone, kon help and kon guide begin with where to begin', () => {
        for (const words of [[], ['help'], ['--help']]) {
            const done = kon_(...words);
            assert.strictEqual(done.status, 0);
            assert.ok(done.stdout.split('\n').slice(0, 4).join('\n').includes('kon guide'));
        }
        assert.ok(kon_('help', 'build').stdout.startsWith('kon build'));
        const guide = kon_('guide');
        assert.strictEqual(guide.status, 0);
        assert.ok(guide.stdout.startsWith('# Kon on one page'));
        // The functions of a module come from the library in the package, with no body and so no source.
        const module = kon_('guide', 'std/json');
        assert.ok(/func parse\(source: view String\): Document\r?\n/.test(module.stdout));
        assert.ok(!/func parse\([^\n]*\{/.test(module.stdout));
    });

    check('a new project tells an AI where to read', () => {
        assert.strictEqual(kon_('new', 'told').status, 0);
        assert.ok(fs.readFileSync(path.join(project, 'told', 'AGENTS.md'), 'utf8').includes('`kon guide`'));
    });

    check('a built program runs with the toolchain gone', () => {
        assert.strictEqual(kon_('build', 'hello.kon').status, 0);
        const program = path.join(project, 'hello.exe');
        fs.rmSync(path.join(env.LOCALAPPDATA, 'Kon'), { recursive: true });
        const done = spawnSync(program, { env: { SystemRoot: windows }, encoding: 'utf8' });
        assert.strictEqual(done.status, 77);
    });

    check('a damaged file is refused, not installed', () => {
        const data = fs.readFileSync(kon);
        data[data.length - 1000] ^= 0xff;
        const damaged = path.join(home, 'hỏng.exe');
        fs.writeFileSync(damaged, data);
        const done = spawnSync(damaged, ['run', 'hello.kon'], { cwd: project, env, encoding: 'utf8', timeout: 300000 });
        assert.strictEqual(done.status, 1);
        assert.ok(done.stderr.includes('could not unpack'), done.stderr);
        const left = fs.existsSync(toolchains) ? fs.readdirSync(toolchains) : [];
        assert.strictEqual(left.length, 0, left.join());
    });

    check('a long home folder written with forward slashes works', () => {
        // Long enough that the deepest header passes 260 characters; the folder itself stays under Windows' limit.
        const deep = path.join(top, 'thư mục rất dài '.repeat(9).slice(0, Math.max(8, 150 - top.length)).trim()).split(path.sep).join('/');
        fs.mkdirSync(deep, { recursive: true });
        const done = spawnSync(kon, ['run', 'bridge.kon', '--link', 'bridge.c', '-lgdi32'],
            { cwd: project, env: { ...env, LOCALAPPDATA: deep }, encoding: 'utf8', timeout: 300000 });
        assert.strictEqual(done.status, 42, done.stdout + done.stderr);
    });

    fs.rmSync(top, { recursive: true, force: true });
    console.log(`passed ${checks} checks`);
})().catch(error => {
    console.error(error);
    console.error('kept for inspection:', top);
    process.exit(1);
});
