'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.argv.length, 5, 'usage: headless_test.js COMPILER CLANG OWN_EMIT');
const [kon, clang, emitter] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const scratch = fs.mkdtempSync(path.join(root, 'target/voxel-headless-'));
const executable = path.join(scratch, process.platform === 'win32' ? 'voxel.exe' : 'voxel');
const source = 'v2/godot/voxel/headless.kon';
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_LIBRARY;

function run(program, args) {
    const result = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 120_000, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout.trim();
}

try {
    for (const release of [false, true]) {
        run(kon, ['build', source, '-o', executable, ...(release ? ['--release'] : [])]);
        assert.equal(run(executable, []), '963849');
        const accounting = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang,
            ...(release ? [] : ['--debug']), source]);
        const counts = /exit 0 allocs=(\d+) frees=(\d+) live_blocks=0 live_bytes=0/.exec(accounting);
        assert.ok(counts, accounting);
        assert.equal(counts[1], counts[2], accounting);
        const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang,
            ...(release ? ['--release'] : []), source]);
        assert.match(asan, /PASS headless exit=0/);
        console.log(`${release ? 'O2' : 'O0'}: four shapes, 192 chunks, checksum 963849, ASan and zero live blocks`);
    }
} finally {
    if (fs.existsSync(executable)) fs.unlinkSync(executable);
    fs.rmSync(executable + '.pdb', { force: true });
    fs.rmdirSync(scratch);
}
