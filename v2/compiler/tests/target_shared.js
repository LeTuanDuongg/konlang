'use strict';
// Usage: node target_shared.js KON HOST_CLANG [NDK_CLANG]
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '../..', '..');
const compiler = path.resolve(process.argv[2] || path.join(root, 'target/kon.exe'));
const cc = path.resolve(process.argv[3] || process.env.KON_CC);
const ndk = process.argv[4] && path.resolve(process.argv[4]);
const source = path.join(__dirname, 'fixtures/shared-export.kon');
const loaderSource = path.join(__dirname, 'fixtures/shared-loader.c');
const work = fs.mkdtempSync(path.join(root, 'target/shared-targets-'));
function run(program, args, env = {}) {
    const result = spawnSync(program, args, { cwd: root, encoding: 'utf8', timeout: 60000, env: { ...process.env, ...env } });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout;
}
const loader = path.join(work, 'loader.exe');
run(cc, [loaderSource, '-o', loader]);
const rounds = path.join(work, 'rounds.exe');
if (process.platform === 'win32') run(cc, [path.join(__dirname, 'fixtures/shared-rounds.c'), '-o', rounds]);
for (const release of [false, true]) {
    const output = path.join(work, 'export.dll');
    // Options after --link must still be parsed as compiler options.
    run(compiler, ['build', source, '-o', output, '--link', '-lm', '--shared', '--target', 'windows-x86_64', ...(release ? ['--release'] : [])], { KON_CC: cc });
    const exports = run(path.join(path.dirname(cc), 'llvm-readobj.exe'), ['--coff-exports', output]);
    assert.match(exports, /Name: konAnswer/);
    run(loader, [output]);
}
// A thread that allocated in the library may end after the library has gone, 200 times, in every kind of build.
if (process.platform === 'win32') for (const mode of [[], ['--release'], ['--kon-opt'], ['--fast-dev']]) {
    const output = path.join(work, 'rounds' + (mode[0] || '') + '.dll');
    run(compiler, ['build', source, '-o', output, '--shared', ...mode], { KON_CC: cc });
    run(rounds, [output]);
}
console.log('PASS Windows x86_64: exported DLL loaded and called, debug/release; loaded and unloaded 200 times beside a second thread');
const bad = spawnSync(compiler, ['build', source, '--target', 'ios-arm64'], { cwd: root, encoding: 'utf8' });
assert.equal(bad.status, 2);
assert.match(bad.stdout + bad.stderr, /K2-TARGET: unsupported target/);
console.log('PASS invalid target rejected');
// The Clang of Android NDK 28 is LLVM 19, which stops at words that came later: `trunc nuw` once kept every program with
// `mulHigh` from Android and the web. Kon's own text has none of them.
const ir = path.join(work, 'ndk-text.ll'), hashed = path.join(work, 'ndk-text.exe'), text = path.join(__dirname, 'fixtures/ndk-text.kon');
run(compiler, ['build', text, '-o', hashed, '--release'], { KON_CC: cc, KON_SAVE_IR: ir });
run(hashed, []);
const written = fs.readFileSync(ir, 'utf8');
assert.ok(written.includes('mul nuw i128') && written.includes('@llvm.x86.sha256rnds2'), 'the program has both texts');
assert.deepEqual(written.match(/^.*(\btrunc (nuw|nsw)\b|\bgetelementptr .*\b(nuw|nusw)\b|\bicmp samesign\b).*$/gm), null);
console.log('PASS what Kon writes for LLVM can be read by LLVM 19');
if (ndk) {
    const serial = process.env.ANDROID_SERIAL;
    const adb = process.env.ADB || (process.platform === 'win32'
        ? path.join(process.env.LOCALAPPDATA, 'Android/Sdk/platform-tools/adb.exe') : 'adb');
    for (const [target, machine, triple] of [['android-x86_64', 62, 'x86_64-linux-android28'], ['android-aarch64', 183, 'aarch64-linux-android28']]) {
        const output = path.join(work, target + '.so');
        run(compiler, ['build', source, '-o', output, '--shared', '--target', target, '--release'], { KON_CC: ndk });
        run(compiler, ['build', text, '-o', path.join(work, target + '-text'), '--target', target, '--release'], { KON_CC: ndk });
        const elf = fs.readFileSync(output);
        assert.equal(elf.subarray(0, 4).toString('hex'), '7f454c46');
        assert.equal(elf.readUInt16LE(18), machine);
        assert.match(run(path.join(path.dirname(ndk), 'llvm-nm.exe'), ['-D', output]), / T konAnswer/);
        const loader = path.join(work, target + '-loader');
        run(ndk, ['--target=' + triple, loaderSource, '-ldl', '-o', loader]);
        if (serial) {
            const remote = `/data/local/tmp/kon-shared-${process.pid}-${target}`;
            try {
                run(adb, ['-s', serial, 'push', output, remote + '.so']);
                run(adb, ['-s', serial, 'push', loader, remote]);
                run(adb, ['-s', serial, 'shell', 'chmod', '700', remote]);
                run(adb, ['-s', serial, 'shell', remote, remote + '.so']);
            } finally {
                run(adb, ['-s', serial, 'shell', 'rm', '-f', remote, remote + '.so']);
            }
            console.log(`PASS ${target}: shared ELF loaded and exported function called on ${serial}`);
        } else console.log('PASS ' + target + ': shared ELF and loader built; SKIP execution: ANDROID_SERIAL not supplied');
    }
} else console.log('SKIP Android builds: NDK_CLANG not supplied');
console.log('Artifacts: ' + work);
