'use strict';

// Verifies v2/lib/pbr.kon: O0 / --release / --max-perf output parity, zero live blocks, ASan, and the GPU check:
// the Kon shaders v2/gpu/examples/pbr_vert.kon and pbr_frag.kon lowered to SPIR-V and drawn on a real Vulkan
// device must match pbr_frame.kon on the CPU (within 1 of 255) and pbr.kon in f64 (within 2). No device: skipped.
//     node v2/lib/pbr_test.js <kon.exe> <own_emit.exe> <clang.exe>
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const [compilerArg, emitterArg, clangArg] = process.argv.slice(2);
assert.ok(compilerArg && emitterArg && clangArg, 'usage: node v2/lib/pbr_test.js <kon.exe> <own_emit.exe> <clang.exe>');
const compiler = path.resolve(compilerArg);
const emitter = path.resolve(emitterArg);
const clang = path.resolve(clangArg);
const work = fs.mkdtempSync(path.join(root, 'target/pbr-test-'));
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_FILE;
delete env.KON_OWN_LIBRARY;

function run(bin, args, allowFail = false) {
    const res = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true, maxBuffer: 32 << 20 });
    if (!allowFail && res.status !== 0) {
        throw new Error(`${path.basename(bin)} ${args.join(' ')} failed (${res.status}):\n${res.stdout || ''}${res.stderr || ''}`);
    }
    return res;
}

let baseline = null;
for (const [mode, flags] of [['O0', []], ['O2', ['--release']], ['max-perf', ['--max-perf']]]) {
    const exe = path.join(work, `pbr_${mode}.exe`);
    run(compiler, ['build', 'v2/lib/pbr_test.kon', '-o', exe, ...flags]);
    const out = run(exe, []).stdout.trim();
    assert.match(out, /^pbr PASS:/m, out);
    if (baseline === null) baseline = out;
    else assert.equal(out, baseline, `pbr parity mismatch in ${mode}`);
    console.log(`pbr (${mode}): ${out}`);
}
const acct = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, 'v2/lib/pbr_test.kon']).stdout;
assert.match(acct, /pbr_test\s+exit 0 .*live_blocks=0 live_bytes=0/, acct);
console.log('pbr acct: PASS (live_blocks=0)');
const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, 'v2/lib/pbr_test.kon']).stdout;
assert.match(asan, /1 passed, 0 failed/, asan);
console.log('pbr asan: PASS');

// GPU: the same shading as Kon shaders on a Vulkan device.
const examples = path.join(root, 'v2/gpu/examples');
const vert = path.join(work, 'pbr_vert.spv');
const frag = path.join(work, 'pbr_frag.spv');
run(compiler, ['build', path.join(examples, 'pbr_vert.kon'), '--target', 'spirv', '-o', vert]);
run(compiler, ['build', path.join(examples, 'pbr_frag.kon'), '--target', 'spirv', '-o', frag]);
const vulkanLink = [];
if (process.platform === 'win32') {
    const tool = path.join(path.dirname(clang), 'llvm-dlltool' + path.extname(clang));
    const lib = path.join(work, 'libvulkan-1.a');
    run(tool, ['-m', 'i386:x86-64', '-d', path.join(root, 'v2/gpu/vulkan-1.def'), '-l', lib]);
    vulkanLink.push('--link', lib);
} else {
    vulkanLink.push('--link', '-lvulkan');
}
const driver = path.join(work, 'render_pbr' + (process.platform === 'win32' ? '.exe' : ''));
run(compiler, ['build', path.join(examples, 'render_pbr.kon'), '-o', driver, '--link', path.join(root, 'v2/lib/sys.c'), ...vulkanLink]);
const ran = run(driver, [vert, frag], true);
const gpu = (ran.stdout || '') + (ran.stderr || '');
if (gpu.includes('VK_SKIPPED') || ran.status === 0xC0000135 || ran.status === -1073741515) {
    console.log('pbr gpu: SKIPPED (no Vulkan device or loader)');
} else {
    assert.equal(ran.status, 0, gpu);
    console.log(gpu.trim());
}
fs.rmSync(work, { recursive: true, force: true });
console.log('Pure-Kon PBR and post-processing: ALL CHECKS PASSED');
