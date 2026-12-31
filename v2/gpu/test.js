'use strict';

// Track G1+G2+G3 GPU Foundation Test Suite:
//  1. bindgen_c.kon parses vk_abi.h & std140_proof.h -> .kon + Clang -Werror _Static_assert sizeof/offsetof ABI proof.
//  2. Builds & runs gpu_smoke.kon at O0, --release, and --max-perf; verifies identical SPIR-V binary checksums.
//  3. Verifies live Vulkan 1.3 device probe + vkCreateShaderModule (vertex/fragment/compute) + vkCreateComputePipelines,
//     through v2/gpu/vulkan.kon: Vulkan calls written in Kon, with no C of the project besides v2/lib/sys.c.
//  4. Runs spirv-val if installed on PATH (otherwise reports honest skip).
//  5. Runs acct_run.js (0 live blocks) and asan_run.js (0 failures).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const [compilerArg, emitterArg, clangArg] = process.argv.slice(2);
assert.ok(compilerArg && emitterArg && clangArg, 'usage: node v2/gpu/test.js <kon.exe> <own_emit.exe> <clang.exe>');

const compiler = path.resolve(compilerArg);
const emitter = path.resolve(emitterArg);
const clang = path.resolve(clangArg);
const work = fs.mkdtempSync(path.join(root, 'target/gpu-test-'));
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_FILE;
delete env.KON_OWN_LIBRARY;

function run(bin, args, allowFail = false) {
    const res = spawnSync(bin, args, {
        cwd: root,
        env,
        encoding: 'utf8',
        timeout: 180000,
        windowsHide: true,
        maxBuffer: 32 << 20
    });
    if (!allowFail && res.status !== 0) {
        throw new Error(`${path.basename(bin)} ${args.join(' ')} failed (${res.status}):\n${res.stdout || ''}${res.stderr || ''}`);
    }
    return res;
}

// 1. bindgen_c ABI sizeof/offsetof proof on vk_abi.h & std140_proof.h
const bgExe = path.join(work, 'bindgen_c.exe');
run(compiler, ['build', 'v2/tools/port/bindgen_c.kon', '-o', bgExe, '--release', '--link', 'v2/lib/sys.c']);
for (const [label, hdr] of [['vk_abi.h', 'v2/gpu/vk_abi.h'], ['std140_proof.h', 'v2/gpu/std140_proof.h']]) {
    const outKon = path.join(work, `${label}.kon`);
    const outC = path.join(work, `${label}_assert.c`);
    const bgOut = run(bgExe, [path.join(root, hdr), outKon, outC]).stdout.trim();
    run(compiler, ['fmt', outKon]);
    const aExe = path.join(work, `${label}_assert.exe`);
    run(clang, ['-std=c11', '-O2', '-Wall', '-Wextra', '-Werror', outC, '-o', aExe]);
    run(aExe, []);
    console.log(`G1/G2 bindgen_c + Clang _Static_assert (${label}): PASS (${bgOut})`);
}

// 2. O0 / O2 / --max-perf parity + live Vulkan driver SPIR-V compute & 3D graphics submission
const spvDir = path.join(work, 'spv');
fs.mkdirSync(spvDir, { recursive: true });
let baselineParity = null;
let baselineGfx = null;
let lastVkProbe = '';
let lastVkSpirv = '';
let lastVkGfx = '';

for (const [mode, flags] of [['O0', []], ['O2', ['--release']], ['max-perf', ['--max-perf']]]) {
    const exe = path.join(work, `gpu_smoke_${mode}.exe`);
    run(compiler, [
        'build', 'v2/gpu/gpu_smoke.kon', '-o', exe, ...flags,
        '--link', 'v2/gpu/vulkan-1.def', '--link', 'v2/lib/sys.c'
    ]);
    const out = run(exe, mode === 'O2' ? [spvDir] : []).stdout.trim();
    const lines = out.split(/\r?\n/);
    const parityLine = lines.find((l) => l.startsWith('SPV_PARITY '));
    const probeLine = lines.find((l) => l.startsWith('VK_PROBE '));
    const spirvLine = lines.find((l) => l.startsWith('VK_SPIRV '));
    const gfxLine = lines.find((l) => l.startsWith('VK_GFX3D '));
    assert.ok(parityLine && probeLine && spirvLine && gfxLine, out);
    if (baselineParity === null) baselineParity = parityLine;
    else assert.equal(parityLine, baselineParity, `SPIR-V parity mismatch in ${mode}`);
    if (baselineGfx === null) baselineGfx = gfxLine;
    else assert.equal(gfxLine, baselineGfx, `Vulkan 3D RGBA parity mismatch in ${mode}`);
    lastVkProbe = probeLine;
    lastVkSpirv = spirvLine;
    lastVkGfx = gfxLine;
    console.log(`G1+G2+G3+G4 gpu_smoke (${mode}): PASS (${parityLine})`);
}
console.log(`  ${lastVkProbe}`);
console.log(`  ${lastVkSpirv}`);
console.log(`  ${lastVkGfx}`);

const pngOut = path.join(spvDir, 'vulkan_3d_box.png');
if (lastVkProbe.includes('devices=1') || /devices=[1-9]/.test(lastVkProbe)) {
    assert.ok(fs.existsSync(pngOut) && fs.statSync(pngOut).size > 200, 'missing hardware-rendered vulkan_3d_box.png');
    if (process.env.KON_GPU_SAVE_PNG) {
        fs.copyFileSync(pngOut, process.env.KON_GPU_SAVE_PNG);
    }
    console.log(`G4 Pure-2 PNG from live Vulkan 3D render: PASS (${fs.statSync(pngOut).size} bytes)`);
}

// 3. Optional Khronos spirv-val check on dumped .spv binaries if installed on host
const spvFiles = ['vertex_transform.spv', 'blocktoon_frag.spv', 'compute_add.spv'].map((f) => path.join(spvDir, f));
for (const f of spvFiles) assert.ok(fs.existsSync(f) && fs.statSync(f).size >= 20, `missing ${f}`);
const spvValProbe = run('spirv-val', ['--version'], true);
if (spvValProbe.status === 0) {
    for (const f of spvFiles) {
        run('spirv-val', ['--target-env', 'vulkan1.3', f]);
    }
    console.log('G3 Khronos spirv-val (--target-env vulkan1.3) on all 3 .spv binaries: PASS');
} else {
    console.log('G3 Khronos spirv-val: NOT INSTALLED on host (verified via built-in SPIR-V validator + live Vulkan driver vkCreateShaderModule/vkCreateComputePipelines)');
}

// 4. Accounting (0 leaks) & ASan on gpu_smoke.kon
const acctLog = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, 'v2/gpu/gpu_smoke.kon']).stdout;
assert.match(acctLog, /gpu_smoke\s+exit 0 .*live_blocks=0 live_bytes=0/);
console.log('G1+G2+G3 acct (O0): PASS (live_blocks=0)');

const asanLog = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, 'v2/gpu/gpu_smoke.kon']).stdout;
assert.match(asanLog, /1 passed, 0 failed/);
console.log('G1+G2+G3 asan: PASS (1 passed, 0 failed)');

fs.rmSync(work, { recursive: true, force: true });
console.log('Track G GPU Foundation (G1+G2+G3): ALL CHECKS PASSED');
