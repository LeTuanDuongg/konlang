'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

assert.equal(process.argv.length, 4, 'usage: node v2/compiler/tests/linux_target.js COMPILER CLANG');
const [kon, clang] = process.argv.slice(2).map(value => path.resolve(value));
const native = process.platform === 'linux' && process.arch === 'x64';
assert.ok(native || (process.platform === 'win32' && process.env.KON_LINUX_SYSROOT),
    'requires Linux x86-64 or a Windows Clang and KON_LINUX_SYSROOT');
const suffix = process.platform === 'win32' ? '.exe' : '';
const readelf = path.join(path.dirname(fs.realpathSync(clang)), 'llvm-readelf' + suffix);
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/linux-target-'));
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_LIBRARY;

function run(program, args) {
    const result = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 120_000, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${program}:\n${result.stdout}${result.stderr}`);
    return result.stdout;
}

const library = path.join(work, 'library.kon');
fs.writeFileSync(library, 'export func kon_linux_value(): i32 { return 42 }\n');
const scoped = 'v2/compiler/tests/fixtures/scoped-runtime/scope-channels.kon';
const ffi = 'v2/compiler/tests/fixtures/ffi-slice/native-slices.kon';
const target = ['--target', 'linux-x86_64'];
for (const mode of ['O0', 'O2']) {
    const flags = mode === 'O2' ? ['--release', ...target] : target;
    const channel = path.join(work, `channels-${mode}`);
    const slices = path.join(work, `slices-${mode}`);
    const shared = path.join(work, `libexample-${mode}.so`);
    run(kon, ['build', scoped, '-o', channel, ...flags]);
    run(kon, ['build', ffi, '-o', slices, ...flags, '--link', 'v2/compiler/tests/ffi_slice.c']);
    run(kon, ['build', library, '-o', shared, ...flags, '--shared']);
    for (const executable of [channel, slices]) {
        const header = run(readelf, ['-h', '-l', '-d', executable]);
        assert.match(header, /Class:\s+ELF64/);
        assert.match(header, /Machine:.*X86-64/);
        assert.match(header, /program interpreter: \/lib64\/ld-linux-x86-64\.so\.2/);
        assert.match(header, /NEEDED.*\[libc\.so\.6\]/);
    }
    const header = run(readelf, ['-h', '-l', '--dyn-syms', shared]);
    assert.match(header, /Machine:.*X86-64/);
    assert.match(header, /Type:\s+DYN/);
    assert.match(header, /\bGLOBAL\b.*\bkon_linux_value\b/);
    assert.doesNotMatch(header, /program interpreter/);
    if (native) {
        assert.equal(run(channel, []).trim(), '42');
        run(slices, []);
    }
}
console.log('Linux target: scoped channels, C slice ABI and shared exports passed ELF checks at O0/O2');
if (native) console.log('Linux target: scoped channels and C slice ABI ran at O0/O2');
