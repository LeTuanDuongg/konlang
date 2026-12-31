'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const compiler = path.resolve(process.argv[2]);
const work = fs.mkdtempSync(path.join(root, 'target/aggregate-abi-'));
const output = path.join(work, 'test' + (process.platform === 'win32' ? '.exe' : ''));
const build = (fixture, extra = [], destination = output, env = process.env) => spawnSync(compiler,
    ['build', path.join(__dirname, 'fixtures', fixture), '-o', destination, ...extra],
    { cwd: root, env, encoding: 'utf8', timeout: 120000 });
// On Windows the adapters for aggregates are LLVM IR (abi_v2.kon), so Kon's own backend takes them too: --kon-opt
// builds them with no C adapter, and links with no llvm-mingw file when kon-crt.a is beside the compiler.
const modes = process.platform === 'win32' ? [[], ['--release'], ['--kon-opt']] : [[], ['--release']];
for (const mode of modes) {
    const result = build('native-aggregate-abi.kon', [...mode, '--link', path.join(__dirname, 'aggregate_abi.c')]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(spawnSync(output, [], { timeout: 10000 }).status, 0);
    const slices = build('ffi-slice/native-slices.kon', [...mode, '--link', path.join(__dirname, 'ffi_slice.c')]);
    assert.equal(slices.status, 0, slices.stdout + slices.stderr);
    assert.equal(spawnSync(output, [], { timeout: 10000 }).status, 0);
    // One C function behind externs in two modules: declared once (abi_v2.kon's Win64 adapter).
    const twice = build('ffi-slice/twice/main.kon', [...mode, '--link', path.join(__dirname, 'ffi_twice.c')]);
    assert.equal(twice.status, 0, twice.stdout + twice.stderr);
    assert.equal(spawnSync(output, [], { timeout: 10000 }).status, 0);

    const negatives = [
        ['reject-owning-element', 3, 'K2-FFI-001', '1:32'],
        ['reject-return-slice', 3, 'K2-FFI-001', '1:27'],
        ['reject-outside-unsafe', 3, 'K2-UNSAFE-001', '5:12'],
        ['reject-overlapping-slice', 4, 'K2-BORROW-001', '6:17'],
    ];
    for (const [name, status, code, location] of negatives) {
        const rejectedPath = path.join(work, 'rejected');
        const rejected = build(`ffi-slice/${name}.kon`, mode, rejectedPath);
        assert.equal(rejected.status, status, rejected.stdout + rejected.stderr);
        assert.ok(rejected.stdout.split(/\r?\n/).some(line => line.startsWith(`${code}:`) &&
            line.endsWith(`${name}.kon:${location}`)), rejected.stdout);
        assert.equal(fs.existsSync(rejectedPath), false);
    }
}
const rejected = build('reject-aggregate-abi-owned.kon');
assert.equal(rejected.status, 3, rejected.stdout + rejected.stderr);
assert.match(rejected.stdout, /K2-FFI-001/);
console.log('aggregate ABI: native C imports/exports debug/release and owning rejection passed');
console.log(`slice ABI: nested Copy struct, imported constants, read/write/empty slices and 4 pinned diagnostics passed at O0/O2${modes.length > 2 ? ' and --kon-opt' : ''}`);

if (process.env.NDK_CLANG) {
    const env = { ...process.env, KON_CC: path.resolve(process.env.NDK_CLANG) };
    for (const [target, machine] of [['android-aarch64', 183], ['android-x86_64', 62]]) {
        for (const [optimization, flags] of [['O0', []], ['O2', ['--release']]]) {
            const binary = path.join(work, `${target}-${optimization}`);
            const result = build('ffi-slice/native-slices.kon', [...flags, '--target', target,
                '--link', path.join(__dirname, 'ffi_slice.c')], binary, env);
            assert.equal(result.status, 0, result.stdout + result.stderr);
            const elf = fs.readFileSync(binary);
            assert.equal(elf.subarray(0, 4).toString('hex'), '7f454c46');
            assert.equal(elf[4], 2);
            assert.equal(elf.readUInt16LE(18), machine);
        }
        console.log(`slice ABI: ${target} linked as ELF64 at O0/O2`);
    }
}
