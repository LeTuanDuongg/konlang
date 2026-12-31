'use strict';
// The part of a package that has no sources in it (docs/guide/CLOSED_PACKAGE.md): the standard library as one file, the
// compiler and kon graph bound to it, and the C parts of the runtime as objects.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const lib = path.join(root, 'v2/lib');

// K3 promotes modules explicitly. Drafts stay out, and `jwt`; `crypto` calls itself experimental, but https (fetch, tls13) stands on it.
const standard = [
    'aosoa', 'args', 'binary', 'deque', 'fixed', 'future', 'grid', 'hash', 'heap', 'hot_image', 'hot_reload', 'hw',
    'interfaces', 'iter', 'json', 'live_guard', 'map', 'math', 'net', 'httpd', 'rooms', 'hpack', 'h2', 'chacha', 'field25519', 'scalar25519', 'edwards25519', 'crypto', 'sha512', 'ed25519', 'x25519', 'aes', 'p256', 'p384', 'x509', 'tls13', 'safe', 'quic', 'qpack', 'h3', 'path', 'pool',
    'pcg', 'process', 'profiler', 'shell', 'random', 'repeat', 'replay', 'result', 'select', 'simd', 'snapshot',
    'refs', 'snapshot_wav', 'soa', 'sort', 'sync', 'sys', 'text', 'units', 'vec',
    'ai', 'archive', 'bc', 'bc7', 'breaks', 'breaks_tables', 'steps', 'cbor', 'codec', 'compress', 'crc', 'date', 'deflate', 'delaunay', 'ecs', 'elementary', 'fbx', 'fbx_tree', 'gamepad', 'http', 'image', 'math3d', 'mca', 'mesh', 'mesh_order', 'mesh_simplify', 'nbt',
    'noise', 'number', 'number_tables', 'physics2d', 'play', 'play_host', 'qr', 'regex_lite', 'roguelike', 'soft3d', 'tangents', 'toml', 'play_ui', 'play_tools', 'msgpack', 'protobuf', 'xml', 'yaml', 'markdown', 'markdown_tables', 'tweak', 'tween', 'ui_layout', 'unicode', 'unicode_tables', 'utf', 'voxel', 'ws', 'xoshiro', 'zone', 'zone_tables',
    'ui_widgets', 'input_map', 'game_save', 'i18n', 'netcode', 'port_wire', 'port_cover', 'web', 'sandbox', 'guest', 'wasm_code', 'wasm_machine',
    'freeze', 'table', 'ring', 'cancel', 'skin', 'blend', 'navmesh', 'crowd', 'rollback', 'anim_graph', 'cloth', 'physics3d', 'fracture', 'breaking', 'dents', 'paper', 'ground', 'font',
    'atomic_tx', 'saved', 'kept',
    'outside', 'actor', 'message_chart', 'supervisor',
    'array', 'bytes', 'cown', 'crew', 'crew_explore', 'earcut', 'explore', 'flat', 'format', 'gltf', 'index', 'iso', 'jpeg', 'multi', 'pbr', 'peg',
    'reactor', 'region', 'save_bytes', 'steal', 'xxhash', 'input', 'ways', 'parallel', 'bigint', 'fft', 'zstd',
    'keeper', 'together', 'odds', 'sum', 'disk', 'store', 'db', 'hexgrid', 'timer', 'ktx2', 'picture', 'dual', 'matrix', 'ode', 'fit', 'stats', 'zstd_pack',
    'output', 'files', 'clock', 'secret', 'numbers', 'merge', 'near', 'again', 'folder', 'trust', 'fetch', 'futures', 'quantity', 'settings', 'roots', 'curves',
];

// The modules as a package names them, flat, so import "std/sys.kon" works from anywhere.
function modules(folder) {
    fs.mkdirSync(folder, { recursive: true });
    const put = (name, text) => fs.writeFileSync(path.join(folder, name + '.kon'), text.replaceAll('\r\n', '\n'));
    const read = file => fs.readFileSync(path.join(root, 'v2', file), 'utf8');
    for (const name of standard) put(name, read('lib/' + name + '.kon'));
    // Keep std/audio.kon for the existing gfx bridge. The PCM module and its example have a name of their own under std/.
    put('pcm', read('lib/audio.kon').replaceAll('/// import "audio.kon"', '/// import "pcm.kon"'));
    for (const name of ['playback', 'spatial_audio', 'proc_assets', 'flac', 'sound']) put(name, read('lib/' + name + '.kon').replaceAll('import "audio.kon"', 'import "pcm.kon"'));
    for (const name of ['gfx', 'audio', 'kit', 'pad']) put(name, read('gfx/' + name + '.kon').replaceAll('"../lib/', '"'));
    put('tls', read('tls/tls.kon'));
    return fs.readdirSync(folder).map(name => name.slice(0, -4)).sort();
}

function run(program, args, env = {}, cwd = root) {
    const done = spawnSync(program, args, { cwd, encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 64 << 20, windowsHide: true });
    assert.ifError(done.error);
    assert.equal(done.status, 0, `${path.basename(program)} ${args.join(' ')}\n${done.stdout}${done.stderr}`);
    return done.stdout;
}

// Packs the modules in `sources` into one file and returns its digest. `compiler` is the folder self_host.js built.
function pack(compiler, work, sources, library) {
    const packer = path.join(work, 'pack-library.exe');
    if (!fs.existsSync(packer)) {
        run(path.join(compiler, 'kon.exe'), ['build', 'v2/dist/library/pack.kon', '-o', packer, '--kon-opt', '--link', path.join(compiler, 'runtime/host.o')]);
    }
    const said = run(packer, [sources, library, path.join(root, 'v2/compiler')]).trim().split(/\r?\n/);
    const digest = /^digest ([0-9a-f]{64})$/.exec(said.at(-1));
    assert.ok(digest, said.join('\n'));
    return digest[1];
}

// The sources of the compiler that are others in a package: [file, text]. `digest` is the library's.
function replaced(digest) {
    const changed = (name, from, to) => {
        const file = path.join(root, 'v2/compiler', name);
        const text = fs.readFileSync(file, 'utf8');
        assert.equal(text.split(from).length, 2, `${file}: ${from}`);
        return [file, text.replace(from, to)];
    };
    return [
        // The digest is in the program itself: a library of another version, or one somebody changed, does not open.
        changed('library_digest_v2.kon', 'return ""', `return "${digest}"`),
        // Where the repository has the library's sources (is_std): a packed compiler knows its modules without a path.
        changed('source_graph_v2.kon', '"/v2/lib/"', '"/std/"'),
        // KonEngine is not in a package, nor are the names of its files.
        [path.join(root, 'v2/compiler/engine_build_v2.kon'), fs.readFileSync(path.join(__dirname, 'engine_none.kon'), 'utf8')],
    ];
}

// Packs the library and builds the programs that read it.
function make(compiler, work) {
    const kon = path.join(compiler, 'kon.exe');
    const host = path.join(compiler, 'runtime/host.o');
    const sources = path.join(work, 'std');
    const names = modules(sources);
    const library = path.join(work, 'std.konlib');
    const digest = pack(compiler, work, sources, library);
    const overlay = replaced(digest).map(([file, text]) => {
        const copy = path.join(work, path.basename(file));
        fs.writeFileSync(copy, text);
        return file + '|' + copy;
    }).join('*');
    const built = (source, name) => {
        const output = path.join(work, name);
        // --no-debug-traps: no table of the private files a trap could be in.
        run(kon, ['build', source, '-o', output, '--kon-opt', '--no-debug-traps', '--link', host], { KON_SOURCE_OVERLAY: overlay });
        return output;
    };
    return { names, library, digest, kon: built('v2/compiler/cli_v2.kon', 'kon-bound.exe'), graph: built('v2/tools/graph/graph.kon', 'graph-bound.exe') };
}

// Compiles C files to objects that say nothing of where they were compiled: each from its own folder, by its bare name.
function object(clang, source, output, flags = []) {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    // COFF incremental-linker compatibility embeds wall-clock time in each object.
    const windows = flags.some(flag => flag.startsWith('--target=')) ? [] : ['-mno-incremental-linker-compatible'];
    run(clang, ['-O2', '-g0', ...windows, ...flags, '-c', path.basename(source), '-o', output], {}, path.dirname(source));
    return output;
}

// The runtime's C parts for the targets that still have it in C: [name in the package, file]. WebAssembly needs a Clang
// that makes it, which the one in llvm-mingw does not; Linux, Android and WASI need their system's headers, so a package has them only when it is made with
// KON_LINUX_SYSROOT, ANDROID_NDK_HOME and KON_WASI_SYSROOT set. The compiler says which target it came without (add_part in cli_v2.kon).
function targets(clang, work) {
    const runtime = path.join(root, 'v2/runtime');
    const out = [];
    const left = [];
    const ndk = process.env.ANDROID_NDK_HOME && path.join(process.env.ANDROID_NDK_HOME, 'toolchains/llvm/prebuilt/windows-x86_64');
    const add = (target, parts, flags, compiler = clang) => {
        for (const [name, source] of parts) {
            out.push([`bin/runtime/${target}/${name}.o`, object(compiler, source, path.join(work, 'runtime', target, name + '.o'), flags)]);
        }
    };
    const parts = (...names) => names.map(name => [name, path.join(runtime, name + '.c')]);
    const wasm = process.env.KON_WASM_CC || (ndk && path.join(ndk, 'bin/clang.exe'));
    if (wasm) {
        add('wasm32-web', [['kon_web', path.join(runtime, 'web/kon_web.c')], ...parts('text', 'memory')],
            ['--target=wasm32-unknown-unknown', '-isystem' + path.join(runtime, 'web'), '-mbulk-memory', '-fno-builtin', '-Wno-string-plus-int'], wasm);
    } else left.push('wasm32-web (KON_WASM_CC, a Clang that makes WebAssembly, or ANDROID_NDK_HOME)');
    const native = [...parts('io', 'text', 'alloc', 'memory', 'sync', 'scoped_thread', 'scoped_channel', 'task_scope', 'profile', 'trace_failure'),
        ['std_sys', path.join(lib, 'sys.c')]];
    if (process.env.KON_LINUX_SYSROOT) {
        add('linux-x86_64', native, ['--target=x86_64-unknown-linux-gnu', '--sysroot=' + process.env.KON_LINUX_SYSROOT, '-fPIC', '-pthread']);
    } else left.push('linux-x86_64 (KON_LINUX_SYSROOT)');
    if (ndk) {
        const sysroot = path.join(ndk, 'sysroot');
        for (const cpu of ['aarch64', 'x86_64']) {
            add('android-' + cpu, native, [`--target=${cpu}-unknown-linux-android28`, '--sysroot=' + sysroot, '-fPIC']);
        }
    } else left.push('android (ANDROID_NDK_HOME)');
    if (wasm && process.env.KON_WASI_SYSROOT) {
        add('wasm32-wasi', parts('io', 'text', 'alloc', 'memory'),
            ['--target=wasm32-wasi', '--sysroot=' + process.env.KON_WASI_SYSROOT, '-DKON_V2_ALLOC_PASSTHROUGH=1'], wasm);
    } else left.push('wasm32-wasi (KON_WASI_SYSROOT)');
    return { files: out, left };
}

// THIRD_PARTY_NOTICES.md for a package: what is in it, without what is only in the repository, and with modules named as a
// program imports them. closed_test.js fails when a private path is left.
function notices() {
    const text = fs.readFileSync(path.join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8').replaceAll('\r\n', '\n');
    const cut = (from, to) => {
        const start = text.indexOf(from), end = to ? text.indexOf(to) : text.length;
        assert.ok(start >= 0 && end > start, `THIRD_PARTY_NOTICES.md: ${from}`);
        return text.slice(start, end);
    };
    const ported = cut('### Libraries ported to Kon', '### C libraries Kon is only compared with');
    const first = ported.indexOf('\n\n**');
    return cut('# Third-party notices', '## Elsewhere in this repository') +
        '## Libraries ported to Kon\n\nModules of the standard library were written after these, so their notices apply to them and to programs that contain them.' +
        ported.slice(first).replace(/ \([^()]*`v2\/absorb[^()]*\)/g, '').replace(/`v2\/unicode\/generated\/[^`]*` and with it /g, '').replaceAll('v2/lib/', 'std/').trimEnd() + '\n';
}

// ---- What closed_test.js asks of a finished package and closed_quick.js of the sources ----

// The paths and file names of private sources in `text`, but for the folders a program's own files are judged by: the
// compiler's rules, not the name of a file. kon graph also reads Kon's own repository, where std/ is v2/lib/.
function privatePaths(text, graph = false) {
    const rules = ['v2/gpu/', 'v2/gpu', 'v2/engine/render_ng/', 'v2/engine/render_ng', ...(graph ? ['v2/lib/'] : [])];
    const found = [...text.matchAll(/v[12][\\/][a-z][A-Za-z0-9_./\\-]*|[A-Za-z0-9_]+_v2\.kon/g)].map(m => m[0]);
    return [...new Set(found)].filter(one => !rules.includes(one));
}

function* walk(folder, relative = '') {
    for (const entry of fs.readdirSync(path.join(folder, relative), { withFileTypes: true })) {
        const inner = relative ? relative + '/' + entry.name : entry.name;
        if (entry.isDirectory()) yield* walk(folder, inner); else yield inner;
    }
}

// The programs of the repository that need nothing but the modules `names`: [file, text], with the imports of std written
// as a user writes them. The last one imports every module.
function programs(names) {
    const out = [], known = new Set(names);
    const adopt = (file, text) => {
        if (!/^(?:pub )?func main\(/m.test(text)) return;
        let fits = true;
        const said = text.replace(/import "([^"]+)\.kon"/g, (whole, target) => {
            if (target.startsWith('std/')) return whole;
            const full = path.posix.normalize(path.posix.join(path.posix.dirname(file), target));
            let base = path.posix.basename(full);
            if (full === 'v2/lib/audio') base = 'pcm';
            if (['v2/lib', 'v2/gfx', 'v2/tls'].includes(path.posix.dirname(full)) && known.has(base)) return `import "std/${base}.kon"`;
            fits = false;
            return whole;
        });
        if (fits && said.includes('import "std/')) out.push([file, said]);
    };
    for (const folder of ['v2/lib', 'v2/compiler/tests/fixtures', 'v2/dist/library/tests']) {
        for (const name of walk(path.join(root, folder))) {
            if (!name.endsWith('.kon') || name.startsWith('templates/') || /(^|\/)(reject|bad|trap)[-_]/.test(name) || folder === 'v2/lib' && !name.endsWith('_test.kon')) continue;
            adopt(folder + '/' + name, fs.readFileSync(path.join(root, folder, name), 'utf8').replaceAll('\r\n', '\n'));
        }
    }
    out.push(['every module', names.map((name, i) => `import "std/${name}.kon" as m${i}\n`).join('') + 'func main(): i32 { return 0 }\n']);
    return out;
}

// The `pub` generic items of the modules in `folder` that none of the program texts `used` names.
function unnamed(folder, names, used) {
    // What only the compiler writes: @saved (spec 26.96).
    const written = { saved: ['holds', 'place'] };
    let items = 0;
    const missing = [];
    for (const name of names) {
        const texts = used.filter(text => text.includes(`import "std/${name}.kon"`)).join('\n');
        let type = null;
        for (const line of fs.readFileSync(path.join(folder, name + '.kon'), 'utf8').split('\n')) {
            const head = /^pub (?:opaque )?(?:struct|enum|interface) (\w+)(<[^>]+>)?/.exec(line);
            const item = /^pub func (\w+)</.exec(line) ?? (type?.[2] && /^\s+pub func (\w+)/.exec(line)) ?? (type && /^\s+pub func (\w+)</.exec(line));
            if (head) type = head; else if (line.startsWith('}')) type = null;
            for (const word of [head?.[2] && head[1], item?.[1]]) {
                if (!word) continue;
                items++;
                if (!new RegExp(`\\b${word}\\b`).test(texts) && !(written[name]?.includes(word) && texts.includes('@saved'))) missing.push(`${name}.${word}`);
            }
        }
    }
    return { items, missing };
}

module.exports = { modules, pack, make, object, targets, notices, replaced, privatePaths, walk, programs, unnamed };
