'use strict';

// Verifies v2/lib/physics3d.kon and v2/lib/cloth.kon across O0 / --release / --max-perf / --kon-opt parity, acct (0 leaks),
// and asan (cloth at O0 and O2).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const [compilerArg, emitterArg, clangArg] = process.argv.slice(2);
assert.ok(compilerArg && emitterArg && clangArg, 'usage: node v2/lib/physics3d_test.js <kon.exe> <own_emit.exe> <clang.exe>');

const compiler = path.resolve(compilerArg);
const emitter = path.resolve(emitterArg);
const clang = path.resolve(clangArg);
const work = fs.mkdtempSync(path.join(root, 'target/phys3d-test-'));
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_FILE;
delete env.KON_OWN_LIBRARY;

function run(bin, args, extra = {}) {
    const res = spawnSync(bin, args, {
        cwd: root,
        env: { ...env, ...extra },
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

const modes = [['O0', []], ['O2', ['--release']], ['max-perf', ['--max-perf']], ['kon-opt', ['--kon-opt']]];
for (const [name, pass] of [['physics3d', /^physics3d PASS:/m], ['cloth', /^cloth: /m]]) {
    let baseline = null;
    for (const [mode, flags] of modes) {
        const exe = path.join(work, `${name}_${mode}.exe`);
        run(compiler, ['build', `v2/lib/${name}_test.kon`, '-o', exe, ...flags]);
        const out = run(exe, []).trim();
        assert.match(out, pass, out);
        if (baseline === null) baseline = out;
        else assert.equal(out, baseline, `${name} parity mismatch in ${mode}`);
        console.log(`${name} (${mode}): PASS (${out})`);
    }

    const acctLog = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, `v2/lib/${name}_test.kon`]);
    assert.match(acctLog, new RegExp(`${name}_test\\s+exit 0 .*live_blocks=0 live_bytes=0`));
    console.log(`${name} acct: PASS (live_blocks=0)`);

    for (const level of name === 'cloth' ? [[], ['--release']] : [[]]) {
        const asanLog = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, ...level, `v2/lib/${name}_test.kon`]);
        assert.match(asanLog, /1 passed, 0 failed/);
        console.log(`${name} asan ${level.length ? 'O2' : 'O0'}: PASS (1 passed, 0 failed)`);
    }
}

// Steady state: the benchmark world allocates the same at 300 and 1,500 steps, so a step allocates nothing.
const allocs = [300, 1500].map(steps => {
    const log = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, 'v2/lib/physics3d_bench.kon'],
        { KON_PHYS3D_STEPS: String(steps) });
    const m = /physics3d_bench\s+exit 0 allocs=(\d+) frees=(\d+) live_blocks=0 live_bytes=0/.exec(log);
    assert.ok(m, log);
    return Number(m[1]);
});
assert.equal(allocs[0], allocs[1], `allocations grew with steps: ${allocs.join(' vs ')}`);
console.log(`physics3d steady state: PASS (allocs=${allocs[0]} at 300 and 1500 steps, 0 per step)`);

const benchExe = path.join(work, 'physics3d_bench.exe');
run(compiler, ['build', 'v2/lib/physics3d_bench.kon', '-o', benchExe, '--release']);
console.log(run(benchExe, [], { KON_PHYS3D_STEPS: '600' }).trim());

fs.rmSync(work, { recursive: true, force: true });
console.log('Pure-Kon 3D physics (queries, controller, rigid bodies, joints, cloth): ALL CHECKS PASSED');
