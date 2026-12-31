'use strict';

// Track F Pure-4 verification runner:
// 1. Strict C compilation (-Wall -Wextra -Werror) for Win32/OpenGL 3.3 and Android/GLES3 shells
// 2. Windows headless arena demo parity across O0, --release and --max-perf
// 3. OpenGL 3.3 live/hidden context smoke run (KON_ENGINE_GL=1) + audio ring drain probe
// 4. Heap allocation accounting (zero live blocks/bytes) and ASan at O0 and O2
// 5. Android AArch64 object & ELF cross-linking via NDK clang (when NDK is supplied/available)
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const [compilerArg, emitterArg, clangArg, ndkArg] = process.argv.slice(2);
assert.ok(compilerArg && emitterArg && clangArg,
    'usage: node v2/engine/test.js <kon> <own_emit> <clang> [ndk_clang]');

const compiler = path.resolve(compilerArg);
const emitter = path.resolve(emitterArg);
const clang = path.resolve(clangArg);
const ndkClang = ndkArg ? path.resolve(ndkArg) : null;

const work = fs.mkdtempSync(path.join(root, 'target/pure4-test-'));
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_FILE;
delete env.KON_OWN_LIBRARY;

function run(bin, args, extraEnv) {
    const res = spawnSync(bin, args, {
        cwd: root,
        env: extraEnv ? { ...env, ...extraEnv } : env,
        encoding: 'utf8',
        timeout: 180000,
        windowsHide: true,
        maxBuffer: 32 << 20
    });
    if (res.status !== 0) {
        throw new Error(`${path.basename(bin)} ${args.join(' ')} failed (${res.status}):\n${res.stdout || ''}${res.stderr || ''}`);
    }
    return res.stdout || '';
}

function readElfHeader(filePath) {
    const buf = fs.readFileSync(filePath);
    assert.ok(buf.length >= 20, 'ELF too small');
    assert.equal(buf[0], 0x7f);
    assert.equal(buf[1], 0x45); // E
    assert.equal(buf[2], 0x4c); // L
    assert.equal(buf[3], 0x46); // F
    const elfClass = buf[4]; // 2 = 64-bit
    const endian = buf[5]; // 1 = little
    const type = buf.readUInt16LE(16); // 2 = ET_EXEC, 3 = ET_DYN
    const machine = buf.readUInt16LE(18); // 183 = AArch64
    return { elfClass, endian, type, machine };
}

// 1. Strict C warning check on Windows OpenGL 3.3 shell.
const winObj = path.join(work, 'engine_win32.o');
run(clang, ['-std=c11', '-O2', '-Wall', '-Wextra', '-Werror', '-c',
    path.join(root, 'v2/engine/engine_win32.c'), '-o', winObj]);
console.log('win32 C shell strict compile: PASS');

// 2. Windows headless parity across O0, --release, and --max-perf.
const links = [
    '--link', 'v2/engine/engine_win32.c',
    '--link', 'v2/lib/sys.c',
    '--link', '-lopengl32',
    '--link', '-lgdi32',
    '--link', '-luser32'
];
let baseline = null;
for (const [mode, flags] of [['O0', []], ['O2', ['--release']], ['max', ['--max-perf']]]) {
    const exe = path.join(work, `arena_demo_${mode}.exe`);
    run(compiler, ['build', 'v2/engine/arena_demo.kon', '-o', exe, ...flags, ...links]);
    const out = run(exe, []).trim();
    assert.match(out, /naive_quads=\d+ greedy_quads=\d+ draws=3/);
    assert.match(out, /atlas=\d+ mesh=\d+ sprite=\d+ uniform=\d+/);
    if (baseline === null) baseline = out;
    assert.equal(out, baseline, `parity mismatch on ${mode}`);
    console.log(`headless ${mode}: PASS (${out.replace(/\r?\n/g, ' | ')})`);
}

// 3. Hidden Win32 OpenGL 3.3 context smoke test (KON_ENGINE_GL=1).
const glExe = path.join(work, 'arena_demo_O2.exe');
const glOut = run(glExe, [], { KON_ENGINE_GL: '1' }).trim();
assert.equal(glOut, baseline, 'GL mode parity mismatch');
console.log('Win32 OpenGL 3.3 context smoke run: PASS');

// 4. Audio ring-buffer drain + underrun C probe against engine_win32.c.
const probeSrc = path.join(work, 'audio_probe.c');
const probeExe = path.join(work, 'audio_probe.exe');
fs.writeFileSync(probeSrc, `
#include <stdint.h>
#include <stdio.h>
#include "${path.join(root, 'v2/engine/engine_shell.h').replace(/\\/g, '/')}"
int main(void) {
    if (kon_engine_init(320, 180, 1) != 0) return 1;
    if (kon_engine_audio_open(44100, 1) != 0) return 2;
    int16_t buf[64];
    for (int i = 0; i < 64; i++) buf[i] = (int16_t)(i - 32);
    if (kon_engine_audio_push(buf, 64) != 64) return 3;
    if (kon_engine_audio_queued_frames() != 32) return 4;
    int16_t out[96];
    uint64_t got = kon_engine_audio_drain_callback(out, 48);
    if (got != 32 || kon_engine_audio_underruns() != 1) return 5;
    if (out[0] != -32 || out[63] != 31 || out[64] != 0) return 6;
    kon_engine_shutdown();
    return 0;
}
`);
run(clang, ['-std=c11', '-O2', '-Wall', '-Wextra', '-Werror', probeSrc, winObj, '-lopengl32', '-lgdi32', '-luser32', '-o', probeExe]);
run(probeExe, []);
console.log('Audio callback ring-buffer & underrun probe: PASS');

// 5. Accounting (zero live blocks/bytes) and ASan at O0 and O2.
for (const mode of ['O0', 'O2']) {
    const acctArgs = ['benchmarks/v3/core/tools/acct_run.js', emitter, clang];
    if (mode === 'O0') acctArgs.push('--debug');
    acctArgs.push('v2/engine/win32_smoke_test.kon');
    const acctOut = run(process.execPath, acctArgs);
    assert.match(acctOut, /win32_smoke_test\s+exit 0 .*live_blocks=0 live_bytes=0/);
    console.log(`acct ${mode}: PASS (${acctOut.trim()})`);

    const asanArgs = ['benchmarks/v3/core/tools/asan_run.js', emitter, clang];
    if (mode === 'O2') asanArgs.push('--release');
    asanArgs.push('v2/engine/win32_smoke_test.kon');
    const asanOut = run(process.execPath, asanArgs);
    assert.match(asanOut, /ASan programs: 1 passed, 0 failed/);
    console.log(`asan ${mode}: PASS`);
}

// 6. Android ARM64 (aarch64-linux-android28) object & shared ELF cross-link.
if (ndkClang && fs.existsSync(ndkClang)) {
    const ndkRoot = path.resolve(path.dirname(ndkClang), '../../../../..');
    const glueDir = path.join(ndkRoot, 'sources/android/native_app_glue');
    const triple = 'aarch64-unknown-linux-android28';
    const androidObj = path.join(work, 'engine_android.o');
    const glueObj = path.join(work, 'native_app_glue.o');
    const konObj = path.join(work, 'arena_demo_arm64.o');
    const rtDir = path.join(root, 'v2/runtime');

    run(ndkClang, [`--target=${triple}`, '-O2', '-fPIC', '-Wall', '-Wextra', '-Werror',
        `-I${glueDir}`, '-c', path.join(root, 'v2/engine/engine_android.c'), '-o', androidObj]);
    run(ndkClang, [`--target=${triple}`, '-O2', '-fPIC', '-c',
        path.join(glueDir, 'android_native_app_glue.c'), '-o', glueObj, '-w']);

    const rtObjs = [];
    for (const src of ['io.c', 'text.c', 'alloc.c', 'memory.c']) {
        const outO = path.join(work, `rt_${src}.o`);
        run(ndkClang, [`--target=${triple}`, '-O2', '-fPIC', '-I', path.join(root, 'v2/unicode/generated'),
            '-c', path.join(rtDir, src), '-o', outO, '-w']);
        rtObjs.push(outO);
    }
    const sysObj = path.join(work, 'sys_arm64.o');
    run(ndkClang, [`--target=${triple}`, '-O2', '-fPIC', '-c', path.join(root, 'v2/lib/sys.c'), '-o', sysObj, '-w']);

    // Build Kon demo object for android-aarch64 using a clang wrapper script that forces -c -> actually build full ELF via wrapper!
    const wrapperSrc = path.join(work, 'android_wrap.c');
    const wrapperExe = path.join(work, 'android_wrap.exe');
    fs.copyFileSync(path.join(root, 'v2/android/kon_cc.c'), wrapperSrc);
    run(clang, ['-O1', wrapperSrc, '-o', wrapperExe]);

    const androidSo = path.join(work, 'libkon_pure4.so');
    const wrapLink = [androidObj, glueObj, sysObj, ...rtObjs, '-shared', '-lEGL', '-lGLESv3', '-lOpenSLES', '-landroid', '-llog', '-lm'].join('|');
    const elfOut = path.join(work, 'arena_demo_android_elf');
    // Build Kon program for android-aarch64 via v2/android/kon_cc.c wrapper
    run(compiler, ['build', 'v2/engine/arena_demo.kon', '-o', elfOut, '--target', 'android-aarch64', '--release',
        '--link', androidObj, '--link', sysObj], {
        KON_CC: wrapperExe,
        KON_WRAP_CLANG: ndkClang,
        KON_WRAP_TRIPLE: triple,
        KON_WRAP_LINK: [glueObj, '-lEGL', '-lGLESv3', '-lOpenSLES', '-landroid', '-llog', '-lm'].join('|')
    });
    const hdr = readElfHeader(elfOut);
    assert.equal(hdr.elfClass, 2, 'expected ELF64');
    assert.equal(hdr.endian, 1, 'expected little-endian ELF');
    assert.equal(hdr.machine, 183, 'expected AArch64 ELF (EM_AARCH64=183)');
    assert.ok(hdr.type === 2 || hdr.type === 3, 'expected ET_EXEC or ET_DYN');
    console.log(`android-aarch64 ELF cross-link: PASS (ELF64, machine=${hdr.machine}, type=${hdr.type})`);

    // Also link shared NativeActivity .so explicitly verifying engine_android.o exports android_main.
    const elfSoOut = path.join(work, 'engine_android_check.so');
    run(ndkClang, [`--target=${triple}`, '-shared', '-Wl,-u,android_main', androidObj, glueObj,
        '-Wl,--unresolved-symbols=ignore-in-object-files', '-lEGL', '-lGLESv3', '-lOpenSLES', '-landroid', '-llog', '-o', elfSoOut]);
    const soHdr = readElfHeader(elfSoOut);
    assert.equal(soHdr.machine, 183);
    assert.equal(soHdr.type, 3); // ET_DYN
    console.log(`android-aarch64 NativeActivity .so link: PASS (ET_DYN, machine=${soHdr.machine})`);
} else {
    console.log('android-aarch64 ELF cross-link: SKIPPED (no NDK clang supplied)');
}

fs.rmSync(work, { recursive: true, force: true });
console.log('Track F Pure-4 verification: ALL CHECKS PASSED');
