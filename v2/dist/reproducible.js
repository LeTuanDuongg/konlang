'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), {spawnSync} = require('node:child_process');
assert.equal(process.argv.length, 4, 'usage: reproducible.js COMPILER_DIR LLVM_MINGW');
const compiler = path.resolve(process.argv[2]), llvm = path.resolve(process.argv[3]);
const work = fs.mkdtempSync(path.resolve(__dirname, '../../target/reproducible-package-'));
const seed = path.join(work, 'compiler');
fs.mkdirSync(path.join(seed, 'runtime'), {recursive:true});
// Deliberately omit the retired V1 reader adapter from the build inputs.
for (const name of ['kon.exe','kon-runtime.a','kon-crt.a','kon-race.a','kon-linux.a','runtime/host.o','runtime/hot_reload.o','runtime/tweak.o','runtime/play_host.o','runtime/hot_alloc.o','runtime/trace_failure.o','runtime/counts.o','runtime/asan.o','kon-anything.exe','kon-web.exe','kon-sandbox.exe','kon-debug.exe','libclang_rt.asan_dynamic-x86_64.dll']) {
    fs.copyFileSync(path.join(compiler, name), path.join(seed, name));
}
fs.cpSync(path.join(compiler, 'std'), path.join(seed, 'std'), {recursive:true});
const hashes = [];
for (let i = 0; i < 2; i++) {
    const output = path.join(work, `kon-${i}.exe`);
    const built = spawnSync(process.execPath, [path.join(__dirname, 'build.js'), seed, llvm, output],
        {encoding:'utf8',timeout:300000,windowsHide:true,maxBuffer:1<<20});
    assert.ifError(built.error);
    assert.equal(built.status, 0, built.stdout + built.stderr);
    hashes.push(crypto.createHash('sha256').update(fs.readFileSync(output)).digest('hex'));
}
assert.equal(hashes[0], hashes[1], 'identical compiler/toolchain inputs produced different package bytes');
console.log(`Reproducible package: ${hashes[0]}`);
console.log(`Package without retired reader adapter: ${path.join(work, 'kon-0.exe')}`);
