'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.ok([4, 5, 6].includes(process.argv.length),
    'usage: perf2_lto.js COMPILER CLANG [OWN_EMIT [NDK_CLANG]]');
const [compiler, clang, emitterArg, ndkArg] = process.argv.slice(2).map(p => p && path.resolve(p));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/perf2-lto-'));
const suffix = process.platform === 'win32' ? '.exe' : '';
const nm = path.join(path.dirname(clang), 'llvm-nm' + suffix);
const hostLib = process.platform === 'win32' ? '-lshell32' : '-lm';

function run(program, args, overrides = {}, cwd = root) {
    const env = { ...process.env, KON_CC: clang, ...overrides };
    delete env.KON_OWN_LIBRARY;
    const result = spawnSync(program, args, { cwd, env, encoding: 'utf8', timeout: 120_000, windowsHide: true, maxBuffer: 64 << 20 });
    assert.ifError(result.error);
    return result;
}

function must(program, args, overrides = {}, cwd = root) {
    const r = run(program, args, overrides, cwd);
    assert.equal(r.status, 0, `${program} ${args.join(' ')} failed (${r.status}):\n${r.stdout}\n${r.stderr}`);
    return r;
}

try {
    // 1. CLI contract: --lto requires --release and is rejected by check.
    const rejectedLtoOnly = run(compiler, ['build', 'benchmarks/v3/boxes.kon', '-o', path.join(work, 'bad' + suffix), '--lto']);
    assert.equal(rejectedLtoOnly.status, 2, rejectedLtoOnly.stdout + rejectedLtoOnly.stderr);
    const rejectedCheck = run(compiler, ['check', 'benchmarks/v3/boxes.kon', '--lto']);
    assert.equal(rejectedCheck.status, 2, rejectedCheck.stdout + rejectedCheck.stderr);

    // 2. Output & exit parity across O0, --release, --release --lto.
    const parityCases = [
        { name: 'boxes', source: 'benchmarks/v3/boxes.kon', links: [], stdout: '325376' },
        { name: 'burst', source: 'benchmarks/v3/burst.kon', links: ['benchmarks/v3/memory.c', '-lpsapi'], checkLines: 8 },
        { name: 'aggregate-abi', source: 'v2/compiler/tests/fixtures/native-aggregate-abi.kon',
            links: ['v2/compiler/tests/aggregate_abi.c'] },
        { name: 'ffi-slices', source: 'v2/compiler/tests/fixtures/ffi-slice/native-slices.kon',
            links: ['v2/compiler/tests/ffi_slice.c'] },
        { name: 'scope-channels', source: 'v2/compiler/tests/fixtures/scoped-runtime/scope-channels.kon',
            links: [], stdout: '42' },
        { name: 'voxel-headless', source: 'v2/godot/voxel/headless.kon', links: [], stdout: '963849' },
    ];
    for (const test of parityCases) {
        const baseline = [];
        for (const [label, flags] of [['O0', []], ['O2', ['--release']], ['LTO', ['--release', '--lto']]]) {
            const exe = path.join(work, `${test.name}-${label}${suffix}`);
            const linkArgs = test.links.length ? ['--link', ...test.links] : [];
            must(compiler, ['build', test.source, '-o', exe, ...flags, ...linkArgs]);
            const got = must(exe, []);
            const out = got.stdout.trim();
            if (test.stdout !== undefined) assert.equal(out, test.stdout, `${test.name}/${label}`);
            if (test.checkLines !== undefined) {
                const lines = out.split(/\r?\n/);
                assert.equal(lines.length, test.checkLines, `${test.name}/${label}`);
                baseline.push(lines.at(-1));
            } else {
                baseline.push(out);
            }
            fs.unlinkSync(exe);
        }
        assert.equal(baseline[0], baseline[1], `${test.name} O0 vs O2 mismatch`);
        assert.equal(baseline[1], baseline[2], `${test.name} O2 vs LTO mismatch`);
    }

    // 3. Windows --shared --release --lto preserves exported extern "C" symbols.
    const dll = path.join(work, 'abi_lto.dll');
    must(compiler, ['build', 'v2/compiler/tests/fixtures/native-aggregate-abi.kon', '-o', dll,
        '--shared', '--release', '--lto', '--link', 'v2/compiler/tests/aggregate_abi.c']);
    if (fs.existsSync(nm)) {
        const exportsOut = must(nm, ['-g', '--defined-only', dll]).stdout;
        assert.match(exportsOut, /\becho\b/, exportsOut);
        assert.match(exportsOut, /\bread\b/, exportsOut);
    }

    // 4. ASan + zero-leak accounting parity under ThinLTO.
    if (emitterArg) {
        const asanWork = path.join(work, 'asan');
        fs.mkdirSync(asanWork, { recursive: true });
        if (process.platform === 'win32') {
            for (const f of ['libclang_rt.asan_dynamic-x86_64.dll', 'libc++.dll', 'libunwind.dll']) {
                fs.copyFileSync(path.join(path.dirname(clang), f), path.join(asanWork, f));
            }
        }
        const checkSources = [
            'benchmarks/v3/boxes.kon',
            'v2/compiler/tests/fixtures/ffi-slice/native-slices.kon',
            'v2/compiler/tests/fixtures/scoped-runtime/scope-channels.kon',
            'v2/godot/voxel/headless.kon',
        ];
        for (const rel of checkSources) {
            const name = path.basename(rel, '.kon');
            const src = path.join(root, rel);
            const links = Array.from(fs.readFileSync(src, 'utf8').matchAll(/^\/\/ link: (.+)$/gm), m => path.join(root, m[1].trim()));
            const adapter = path.join(asanWork, name + '.abi.c');
            fs.rmSync(adapter, { force: true });
            const emitted = must(emitterArg, [], { KON_OWN_FILE: src, KON_OWN_ADAPTER: adapter });
            if (fs.existsSync(adapter)) links.push(adapter);
            const ll = path.join(asanWork, name + '.ll');
            fs.writeFileSync(ll, emitted.stdout.replace(/^(define [^\r\n]+) \{$/gm, '$1 sanitize_address {'));
            const asanExe = path.join(asanWork, name + '-asan' + suffix);
            must(clang, ['-O2', '-flto=thin', '-fuse-ld=lld', '-fsanitize=address', '-Wno-override-module', ll, ...links,
                ...['io.c', 'text.c', 'alloc.c', 'memory.c'].map(f => path.join(root, 'v2/runtime', f)),
                hostLib, '-o', asanExe], { ASAN_OPTIONS: 'detect_leaks=0:halt_on_error=1' });
            const runAsan = must(asanExe, [], { ASAN_OPTIONS: 'detect_leaks=0:halt_on_error=1' });
            assert.doesNotMatch(runAsan.stderr, /AddressSanitizer|DEADLYSIGNAL/);

            const llPlain = path.join(asanWork, name + '-plain.ll');
            fs.writeFileSync(llPlain, emitted.stdout);
            const acctExe = path.join(asanWork, name + '-acct' + suffix);
            must(clang, ['-O2', '-flto=thin', '-fuse-ld=lld', '-Wno-override-module', llPlain, ...links,
                ...['io.c', 'text.c'].map(f => path.join(root, 'v2/runtime', f)),
                path.join(root, 'benchmarks/v3/core/tools/acct.c'), hostLib, '-o', acctExe]);
            const runAcct = must(acctExe, []);
            const m = /ACCT allocs=(\d+) frees=(\d+) live_blocks=(\d+) live_bytes=(\d+)/.exec(runAcct.stderr || '');
            assert.ok(m, runAcct.stderr);
            assert.equal(m[3], '0', `${name} live_blocks: ${runAcct.stderr}`);
            assert.equal(m[4], '0', `${name} live_bytes: ${runAcct.stderr}`);
            assert.equal(m[1], m[2], `${name} alloc/free mismatch: ${runAcct.stderr}`);
        }
    }

    // 5. Android arm64-v8a (--release --lto) and Godot kon_godot_init shared linkage.
    if (ndkArg) {
        for (const [name, src, links] of [
            ['ffi-slices', 'v2/compiler/tests/fixtures/ffi-slice/native-slices.kon', ['v2/compiler/tests/ffi_slice.c']],
            ['scope-channels', 'v2/compiler/tests/fixtures/scoped-runtime/scope-channels.kon', []],
        ]) {
            const elfOut = path.join(work, `${name}-arm64`);
            const extra = links.length ? ['--link', ...links] : [];
            must(compiler, ['build', src, '-o', elfOut, '--target', 'android-aarch64', '--release', '--lto', ...extra],
                { KON_CC: ndkArg });
            const elf = fs.readFileSync(elfOut);
            assert.equal(elf.subarray(0, 4).toString('hex'), '7f454c46', name);
            assert.equal(elf.readUInt16LE(18), 183, name);
        }

        const godot = process.env.GODOT || path.join(root, 'target/godot-portable/4.7.2/Godot_v4.7.2-stable_win64_console.exe');
        if (fs.existsSync(godot)) {
            const headerDir = path.join(work, 'godot-hdr');
            fs.mkdirSync(headerDir, { recursive: true });
            must(godot, ['--headless', '--dump-gdextension-interface'], {}, headerDir);
            const bridge = path.join(root, 'v2/godot/kon_godot.c');
            const sysC = path.join(root, 'v2/lib/sys.c');
            const wrapper = path.join(headerDir, 'kon_cc.exe');
            must(clang, ['-O1', path.join(root, 'v2/android/kon_cc.c'), '-o', wrapper]);
            const winObj = path.join(headerDir, 'kon_godot.o');
            must(clang, ['-O2', '-flto=thin', '-c', bridge, `-I${headerDir}`, '-o', winObj]);
            const streamDll = path.join(work, 'stream-lto.dll');
            must(compiler, ['build', path.join(root, 'v2/godot/voxel/stream.kon'), '-o', streamDll,
                '--release', '--lto', '--link', winObj, sysC], {
                KON_CC: wrapper, KON_WRAP_CLANG: clang, KON_WRAP_TRIPLE: '', KON_WRAP_LINK: '-shared|-static',
            }, path.join(root, 'v2/godot/voxel'));
            if (fs.existsSync(nm)) {
                const winSyms = must(nm, ['-g', '--defined-only', streamDll]).stdout;
                assert.match(winSyms, /\bkon_godot_init\b/, winSyms);
            }

            const armObj = path.join(headerDir, 'kon_godot-arm64.o');
            const armStack = path.join(headerDir, 'kon_fiber-arm64.o');
            const triple = 'aarch64-unknown-linux-android28';
            must(ndkArg, [`--target=${triple}`, '-fPIC', '-O2', '-flto=thin', '-c', bridge, `-I${headerDir}`, '-o', armObj]);
            must(ndkArg, [`--target=${triple}`, '-fPIC', '-c', path.join(root, 'v2/godot/kon_fiber_arm64.S'), '-o', armStack]);
            const armSo = path.join(work, 'libstream-lto.android.arm64.so');
            const exportsMap = path.join(root, 'v2/godot/exports.android.map');
            must(compiler, ['build', path.join(root, 'v2/godot/voxel/stream.kon'), '-o', armSo,
                '--target', 'android-aarch64', '--release', '--lto', '--link', armObj, armStack, sysC], {
                KON_CC: wrapper, KON_WRAP_CLANG: ndkArg, KON_WRAP_TRIPLE: triple,
                KON_WRAP_LINK: `-shared|-Wl,-z,defs|-Wl,--version-script=${exportsMap}`,
            }, path.join(root, 'v2/godot/voxel'));
            const elf = fs.readFileSync(armSo);
            assert.equal(elf.subarray(0, 4).toString('hex'), '7f454c46');
            assert.equal(elf.readUInt16LE(16), 3);
            assert.equal(elf.readUInt16LE(18), 183);
            if (fs.existsSync(nm)) {
                const armSyms = must(nm, ['-D', '--defined-only', armSo]).stdout;
                assert.match(armSyms, /\bkon_godot_init\b/, armSyms);
            }
        }
    }

    console.log(`Perf-2 ThinLTO: parity (O0/O2/LTO), shared exports, accounting, ASan${ndkArg ? ', Android arm64 and Godot kon_godot_init' : ''} passed`);
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}
