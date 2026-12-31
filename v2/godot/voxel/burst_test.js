'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.platform, 'win32');
assert.equal(process.argv.length, 5, 'usage: burst_test.js COMPILER CLANG REPORT_JSON');
const [kon, clang, report] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/voxel-burst-'));
const binary = path.join(work, 'burst.exe');
const allocator = path.join(work, 'alloc.o');

function run(program, args) {
    const result = spawnSync(program, args, { cwd: root, encoding: 'utf8', timeout: 60_000,
        env: { ...process.env, KON_CC: clang, TMP: work, TEMP: work }, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout.trim();
}

function readSamples(stdout, prefix) {
    return stdout.split(/\r?\n/).filter(line => line.startsWith(prefix))
        .map(line => JSON.parse(line.slice(prefix.length)));
}

try {
    run(clang, ['-O2', '-DKON_V2_ALLOC_STATS', '-c', 'v2/runtime/alloc.c', '-o', allocator]);
    run(kon, ['build', 'v2/godot/voxel/burst.kon', '--release', '-o', binary, '--link', allocator,
        'v2/godot/voxel/observe_memory.c', 'benchmarks/v3/memory.c', '-lpsapi']);
    const mib = 1024 * 1024;
    const samples = [];
    for (let repetition = 0; repetition < 7; repetition++) {
        const stdout = run(binary, []);
        assert.deepEqual(stdout.split(/\r?\n/).slice(-4), ['667', '2720', '667', '2720']);
        const alloc = readSamples(stdout, 'ALLOC ');
        const processMemory = readSamples(stdout, 'MEM ');
        const order = [0, 1, 2, 3, 4, 5, 6, 7, 8];
        assert.deepEqual(alloc.map(row => row.phase), order);
        assert.deepEqual(processMemory.map(row => row.phase), order);
        for (const phase of [2, 4, 6, 8]) {
            assert.equal(alloc[phase].live_small_block_bytes, 0);
            assert.ok(alloc[phase].retained_small_chunk_bytes <= 2 * mib);
            assert.ok(processMemory[phase].private_bytes - processMemory[0].private_bytes <= 12 * mib);
        }
        for (const phase of [3, 7]) {
            assert.ok(processMemory[phase].private_bytes - processMemory[0].private_bytes >= 20 * mib);
            assert.ok(processMemory[phase + 1].private_bytes < processMemory[phase].private_bytes);
        }
        samples.push({ alloc, processMemory });
    }
    fs.writeFileSync(report, JSON.stringify({ chunkCounts: [32, 128, 32, 128], samples }, null, 2) + '\n');
    console.log('Voxel burst: seven repetitions, zero live small blocks and bounded post-burst private commit');
} finally {
    for (const entry of fs.readdirSync(work)) fs.unlinkSync(path.join(work, entry));
    fs.rmdirSync(work);
}
