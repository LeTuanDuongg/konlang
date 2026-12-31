'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

assert.ok([5, 7].includes(process.argv.length),
    'usage: simd_android.js COMPILER NDK_CLANG NEW_OUTPUT_DIR [ADB ARM64_DEVICE_SERIAL]');
const [kon, clang, work] = process.argv.slice(2, 5).map(value => path.resolve(value));
const serial = process.argv[6];
const adb = serial ? path.resolve(process.argv[5]) : '';
const root = path.resolve(__dirname, '../../..');
const llvm = path.dirname(clang);
const suffix = process.platform === 'win32' ? '.exe' : '';

function run(program, args, overrides = {}) {
    const result = spawnSync(program, args, { cwd: root, env: { ...process.env, ...overrides },
        encoding: 'utf8', timeout: 120_000, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout.trim();
}

if (serial) assert.equal(run(adb, ['-s', serial, 'shell', 'uname', '-m']), 'aarch64');
fs.mkdirSync(work);
const remote = `/data/local/tmp/kon-simd-${process.pid}`;
if (serial) run(adb, ['-s', serial, 'shell', 'mkdir', remote]);
try {
    for (const mode of ['O0', 'O2']) {
        for (const lowering of ['vector', 'scalar']) {
            const name = `simd-${mode}-${lowering}`;
            const elf = path.join(work, name);
            run(kon, ['build', 'v2/lib/simd_test.kon', '--target', 'android-aarch64', '-o', elf,
                ...(mode === 'O2' ? ['--release'] : []), '--link', 'v2/compiler/tests/simd_bits.c'],
            { KON_CC: clang, KON_SIMD_SCALAR: lowering === 'scalar' ? '1' : '0' });
            assert.match(run(path.join(llvm, 'llvm-readelf' + suffix), ['-h', elf]), /Machine:\s+AArch64/);
            if (mode === 'O0' && lowering === 'vector') {
                const asm = run(path.join(llvm, 'llvm-objdump' + suffix), ['-d', elf]);
                for (const op of ['fadd', 'fsub', 'fmul']) {
                    assert.match(asm, new RegExp(`\\b${op}\\s+v\\d+\\.4s`));
                }
            }
            if (serial) {
                const file = `${remote}/${name}`;
                run(adb, ['-s', serial, 'push', elf, file]);
                run(adb, ['-s', serial, 'shell', 'chmod', '700', file]);
                assert.equal(run(adb, ['-s', serial, 'shell', file]), 'SIMD_OK');
                run(adb, ['-s', serial, 'shell', 'rm', file]);
            }
        }
    }
} finally {
    if (serial) run(adb, ['-s', serial, 'shell', 'rmdir', remote]);
}
console.log(serial ? 'Android ARM64: four ELF checks and four native parity runs passed'
    : 'Android ARM64: four ELF checks and O0 NEON disassembly passed');
