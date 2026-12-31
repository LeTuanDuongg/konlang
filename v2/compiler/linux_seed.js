'use strict';

// Build a Linux V2 seed from a trusted Windows V2 compiler with Linux target support.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

assert.equal(process.argv.length, 6, 'usage: node v2/compiler/linux_seed.js WINDOWS_KON CLANG SYSROOT NEW_OUTPUT_DIR');
assert.equal(process.platform, 'win32', 'this bootstrap route starts with a Windows V2 compiler');
const [seed, clang, sysroot, out] = process.argv.slice(2).map(value => path.resolve(value));
const llvm = path.dirname(clang);
const root = path.resolve(__dirname, '../..');
const env = { ...process.env, KON_CC: clang, KON_LINUX_SYSROOT: sysroot };
delete env.KON_OWN_LIBRARY;

function run(program, args) {
    const result = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 180_000, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${program}:\n${result.stdout}${result.stderr}`);
    return result.stdout;
}

function digest(file) {
    return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

const standard = run('git', ['ls-files', '-z', '--', 'v2/lib/*.kon']).split('\0')
    .filter(file => file && !file.endsWith('_test.kon'));
fs.accessSync(seed, fs.constants.R_OK);
fs.accessSync(clang, fs.constants.R_OK);
assert.ok(fs.statSync(sysroot).isDirectory(), 'SYSROOT must be a GNU/Linux x86-64 sysroot directory');
fs.mkdirSync(out);
for (const directory of ['runtime', 'unicode/generated', 'std']) {
    fs.mkdirSync(path.join(out, directory), { recursive: true });
}
for (const name of ['io.c', 'text.c', 'text.h', 'alloc.c', 'memory.c', 'memory.h',
    'scoped_thread.c', 'scoped_channel.c', 'task_scope.c', 'task_scope.h']) {
    fs.copyFileSync(path.join(root, 'v2/runtime', name), path.join(out, 'runtime', name));
}
fs.copyFileSync(path.join(root, 'v2/lib/sys.c'), path.join(out, 'runtime', 'std_sys.c'));
fs.copyFileSync(path.join(root, 'v2/unicode/generated/unicode_tables.h'),
    path.join(out, 'unicode/generated/unicode_tables.h'));
for (const file of standard) fs.copyFileSync(path.join(root, file), path.join(out, 'std', path.basename(file)));

const sources = ['io', 'text', 'alloc', 'memory', 'scoped_thread', 'scoped_channel', 'task_scope'];
const objects = sources.map(name => [`v2/runtime/${name}.c`, name === 'io' || name === 'text' ? `${name}.o` : `v2-${name}.o`]);
objects.push(['v2/lib/sys.c', 'std_sys.o']);
const target = '--target=x86_64-unknown-linux-gnu';
for (const [file, object] of objects) {
    run(clang, [target, `--sysroot=${sysroot}`, '-O2', '-fPIC', '-pthread', '-c', file, '-o', path.join(out, object)]);
}
const archive = path.join(out, 'kon-runtime.a');
run(path.join(llvm, 'llvm-ar.exe'), ['rcsD', archive, ...objects.map(([, name]) => path.join(out, name))]);
for (const [, name] of objects) fs.unlinkSync(path.join(out, name));

const binary = path.join(out, 'kon-seed');
run(seed, ['build', 'v2/compiler/cli_v2.kon', '--large-program', '--target', 'linux-x86_64', '--release', '-o', binary,
    '--link', 'v2/compiler/cli_host.c', 'v2/runtime/path_bridge.c', 'v2/runtime/host_files.c']);
const headers = run(path.join(llvm, 'llvm-readelf.exe'), ['-h', '-l', binary]);
assert.match(headers, /Class:\s+ELF64/);
assert.match(headers, /Machine:.*X86-64/);
assert.match(headers, /program interpreter: \/lib64\/ld-linux-x86-64\.so\.2/);
for (const file of [seed, binary, archive]) {
    console.log(`${digest(file)}  ${file}`);
}
