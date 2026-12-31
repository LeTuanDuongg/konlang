'use strict';
// Omni-5 Kernel-3: freestanding ELF/UEFI targets, --no-runtime core profile, --linker-script, @global_allocator.
// usage: node v2/compiler/tests/kernel3_freestanding.js COMPILER CLANG
// spec: 26.48/global-allocator-struct-gives-heap-memory-to
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

assert.equal(process.argv.length, 4, 'usage: node v2/compiler/tests/kernel3_freestanding.js COMPILER CLANG');
const [kon, clang] = process.argv.slice(2).map(v => path.resolve(v));
const root = path.resolve(__dirname, '../../..');
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/kernel3');
const suffix = process.platform === 'win32' ? '.exe' : '';
const tools = path.dirname(fs.realpathSync(clang));
const work = fs.mkdtempSync(path.join(root, 'target/kernel3-'));
const env = { ...process.env, KON_CC: clang };

function run(program, args) {
    return spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 120_000, windowsHide: true, maxBuffer: 64 << 20 });
}

// 1. x86_64-none-elf Multiboot2 kernel with --no-runtime and --linker-script.
const x86Elf = path.join(work, 'kernel_x86.elf');
let res = run(kon, [
    'build', path.join(fixtures, 'kernel_x86.kon'),
    '--target', 'x86_64-none-elf', '--no-runtime',
    '--linker-script', path.join(fixtures, 'kernel_x86.ld'),
    '--release', '-o', x86Elf,
]);
assert.equal(res.status, 0, 'x86_64-none-elf build failed:\n' + res.stdout + res.stderr);

// Verify ELF64 x86-64 headers, sections, zero undefined/hosted symbols.
res = run(path.join(tools, 'llvm-readelf' + suffix), ['-h', '-S', '-s', x86Elf]);
assert.equal(res.status, 0, res.stderr);
assert.match(res.stdout, /Class:\s+ELF64/, 'x86 ELF64');
assert.match(res.stdout, /Machine:\s+Advanced Micro Devices X86-64/, 'x86-64 machine');
assert.match(res.stdout, /Entry point address:\s+0x1000/i, 'entry in .text.boot at 0x100000+');
assert.match(res.stdout, /\.text\.boot/, '.text.boot section');
assert.match(res.stdout, /\.rodata/, '.rodata section');
assert.doesNotMatch(res.stdout, /\b(msvcrt|ucrtbase|kernel32|libc\.so|fflush|kon_v2_alloc|__chkstk)\b/i, 'no hosted imports');
res = run(path.join(tools, 'llvm-nm' + suffix), ['-u', x86Elf]);
assert.equal(res.status, 0, res.stderr);
assert.equal(res.stdout.trim(), '', 'x86 kernel has zero unresolved symbols: ' + res.stdout);

// Verify exact 24-byte Multiboot2 header inside first 32 KiB at 8-byte alignment.
const x86Bytes = fs.readFileSync(x86Elf);
const mb2Magic = Buffer.from([
    0xd6, 0x50, 0x52, 0xe8, // magic 0xe85250d6
    0x00, 0x00, 0x00, 0x00, // arch = 0 (i386/x86)
    0x18, 0x00, 0x00, 0x00, // header_length = 24
    0x12, 0xaf, 0xad, 0x17, // checksum = -(0xe85250d6 + 24) mod 2^32 = 0x17adaf12
    0x00, 0x00, 0x00, 0x00, // end tag type=0, flags=0
    0x08, 0x00, 0x00, 0x00, // end tag size=8
]);
const mb2Off = x86Bytes.indexOf(mb2Magic);
assert.ok(mb2Off >= 0 && mb2Off < 32768 && (mb2Off % 8) === 0, `Multiboot2 header missing or misaligned (offset=${mb2Off})`);
assert.ok(x86Bytes.includes(Buffer.from('KON KERNEL OK\n')), 'COM1 banner present in .rodata');

// 2. aarch64-none-elf freestanding kernel.
const armElf = path.join(work, 'kernel_arm64.elf');
res = run(kon, [
    'build', path.join(fixtures, 'kernel_arm64.kon'),
    '--target', 'aarch64-none-elf', '--no-runtime',
    '--linker-script', path.join(fixtures, 'kernel_arm64.ld'),
    '--release', '-o', armElf,
]);
assert.equal(res.status, 0, 'aarch64-none-elf build failed:\n' + res.stdout + res.stderr);
res = run(path.join(tools, 'llvm-readelf' + suffix), ['-h', '-S', armElf]);
assert.equal(res.status, 0, res.stderr);
assert.match(res.stdout, /Class:\s+ELF64/, 'arm64 ELF64');
assert.match(res.stdout, /Machine:\s+AArch64/, 'AArch64 machine');
assert.match(res.stdout, /\.text\.boot/, 'arm64 .text.boot');
res = run(path.join(tools, 'llvm-nm' + suffix), ['-u', armElf]);
assert.equal(res.status, 0, res.stderr);
assert.equal(res.stdout.trim(), '', 'arm64 kernel has zero unresolved symbols');
res = run(path.join(tools, 'llvm-objdump' + suffix), ['-d', armElf]);
assert.equal(res.status, 0, res.stderr);
assert.match(res.stdout, /\bwfi\b/, 'AArch64 wfi instruction emitted');

// 3. x86_64-uefi application (BOOTX64.EFI).
const efiPath = path.join(work, 'BOOTX64.EFI');
res = run(kon, [
    'build', path.join(fixtures, 'uefi_app.kon'),
    '--target', 'x86_64-uefi', '--no-runtime',
    '--release', '-o', efiPath,
]);
assert.equal(res.status, 0, 'x86_64-uefi build failed:\n' + res.stdout + res.stderr);
const efiBytes = fs.readFileSync(efiPath);
assert.equal(efiBytes[0], 0x4d, 'MZ signature M');
assert.equal(efiBytes[1], 0x5a, 'MZ signature Z');
const peOff = efiBytes.readUInt32LE(0x3c);
assert.equal(efiBytes.slice(peOff, peOff + 4).toString('ascii'), 'PE\0\0', 'PE signature');
assert.equal(efiBytes.readUInt16LE(peOff + 24), 0x020b, 'PE32+ magic');
assert.equal(efiBytes.readUInt16LE(peOff + 24 + 68), 10, 'IMAGE_SUBSYSTEM_EFI_APPLICATION (10)');
res = run(path.join(tools, 'llvm-readobj' + suffix), ['--file-headers', '--coff-imports', efiPath]);
assert.equal(res.status, 0, res.stderr);
assert.match(res.stdout, /IMAGE_SUBSYSTEM_EFI_APPLICATION/, 'readobj EFI subsystem');
assert.doesNotMatch(res.stdout, /Name:\s+\S+\.dll/i, 'zero DLL imports in BOOTX64.EFI');

// 4. --no-runtime + @global_allocator (freestanding ELF + hosted runtime verification).
const allocElf = path.join(work, 'core_alloc.elf');
res = run(kon, [
    'build', path.join(fixtures, 'core_alloc.kon'),
    '--target', 'x86_64-none-elf', '--no-runtime',
    '--linker-script', path.join(fixtures, 'kernel_x86.ld'),
    '--release', '-o', allocElf,
]);
assert.equal(res.status, 0, 'core_alloc.elf failed:\n' + res.stdout + res.stderr);
res = run(path.join(tools, 'llvm-nm' + suffix), ['-u', allocElf]);
assert.equal(res.status, 0, res.stderr);
assert.equal(res.stdout.trim(), '', 'core_alloc.elf has zero unresolved symbols');

const allocHost = path.join(work, 'core_alloc_host' + suffix);
res = run(kon, ['build', path.join(fixtures, 'core_alloc_host.kon'), '--release', '-o', allocHost]);
assert.equal(res.status, 0, 'core_alloc_host build failed:\n' + res.stdout + res.stderr);
res = run(allocHost, []);
assert.equal(res.status, 0, 'core_alloc_host runtime exit ' + res.status);

// 5. riscv64-none-elf check-time certification (LLVM-MinGW bundles x86+aarch64 backends; full LLVM also links riscv64).
res = run(kon, ['check', path.join(fixtures, 'kernel_riscv.kon'), '--target', 'riscv64-none-elf', '--no-runtime']);
assert.equal(res.status, 0, 'riscv64-none-elf check failed:\n' + res.stdout + res.stderr);

// 6. Negative diagnostics pinned.
const negatives = [
    ['core_no_panic.kon', ['check', path.join(fixtures, 'core_no_panic.kon'), '--no-runtime'], 'K2-CORE-001'],
    ['core_heap_denied.kon check', ['check', path.join(fixtures, 'core_heap_denied.kon'), '--no-runtime'], 'K2-CORE-002'],
    ['core_heap_denied.kon build', ['build', path.join(fixtures, 'core_heap_denied.kon'), '--target', 'x86_64-none-elf', '--no-runtime', '-o', path.join(work, 'denied.elf')], 'K2-CORE-002'],
    ['alloc_dup.kon', ['check', path.join(fixtures, 'alloc_dup.kon')], 'K2-ATTR-001'],
    ['missing linker script', ['build', path.join(fixtures, 'kernel_x86.kon'), '--target', 'x86_64-none-elf', '--no-runtime', '--linker-script', path.join(work, 'missing.ld'), '-o', path.join(work, 'm.elf')], 'K2-TARGET'],
];
for (const [label, args, code] of negatives) {
    res = run(kon, args);
    assert.notEqual(res.status, 0, `${label} should fail`);
    const out = res.stdout + res.stderr;
    assert.ok(out.includes(code), `${label}: expected ${code}, got:\n${out}`);
}

fs.rmSync(work, { recursive: true, force: true });
console.log('Kernel-3 freestanding: x86_64-none-elf (Multiboot2 exact 24B @ ' + mb2Off + ', 0 unresolved), aarch64-none-elf (ELF64 + wfi, 0 unresolved), x86_64-uefi (PE32+ subsystem 10, 0 DLL imports), @global_allocator (ELF + host run), riscv64 check, and 5 negative diagnostics PASS');
