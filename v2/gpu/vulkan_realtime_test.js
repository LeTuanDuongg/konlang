'use strict';

// Verifies Track G4 Realtime Win32 Vulkan 1.3 Swapchain + Pure-Kon SPIR-V 3D Voxel Arena. The renderer is Kon
// (v2/gpu/vk_engine.kon over vk_window.kon, vk_render.kon and vk_compute.kon) and so are its shaders
// (v2/gpu/shaders, embedded through engine_spirv.kon); the program links the Vulkan loader through
// v2/gpu/vulkan-1.def, user32 and winmm, and no C of the project besides v2/lib/sys.c.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const [compilerArg, emitterArg, clangArg] = process.argv.slice(2);
assert.ok(compilerArg && emitterArg && clangArg, 'usage: node v2/gpu/vulkan_realtime_test.js <kon.exe> <own_emit.exe> <clang.exe>');

const compiler = path.resolve(compilerArg);
const emitter = path.resolve(emitterArg);
const clang = path.resolve(clangArg);
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/vk-rt-test-'));
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_FILE;
delete env.KON_OWN_LIBRARY;

function run(bin, args) {
    const res = spawnSync(bin, args, {
        cwd: root,
        env,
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

// 1. The engine's shaders are Kon (v2/gpu/shaders), lowered from the typed IR; engine_spirv.kon must be what this
//    compiler makes from them now.
const fresh = run(process.execPath, ['v2/gpu/shaders/build_engine_spirv.js', compiler, '--check']).trim();
console.log(`G4 engine shaders from Kon: PASS (${fresh})`);

// 2. O0 and O2 builds presenting 12 live Vulkan 1.3 Swapchain frames on hardware GPU!
for (const [mode, flags] of [['O0', []], ['O2', ['--release']]]) {
    const exe = path.join(work, `vk_rt_${mode}.exe`);
    run(compiler, [
        'build', 'v2/gpu/vulkan_realtime.kon', '-o', exe, ...flags,
        '--link', 'v2/gpu/vulkan-1.def', '-luser32', '-lwinmm', 'v2/lib/sys.c'
    ]);
    const out = run(exe, ['--frames', '12']).trim();
    assert.match(out, /VULKAN_REALTIME PASS: presented=12 swapImages=[2-8] verts=\d+ hudVerts=[1-9]\d* heroY=\d+/, out);
    console.log(`G4 Vulkan 1.3 Swapchain Realtime (${mode}): PASS (${out})`);
}

// 3. Accounting (0 live blocks) & ASan on vulkan_realtime.kon
const acctLog = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, 'v2/gpu/vulkan_realtime.kon']);
assert.match(acctLog, /vulkan_realtime\s+exit 0 .*live_blocks=0 live_bytes=0/);
console.log('G4 vulkan_realtime acct (live swapchain): PASS (live_blocks=0)');

const asanLog = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, 'v2/gpu/vulkan_realtime.kon']);
assert.match(asanLog, /1 passed, 0 failed/);
console.log('G4 vulkan_realtime asan (live swapchain): PASS (1 passed, 0 failed)');

fs.rmSync(work, { recursive: true, force: true });
console.log('Track G4 Vulkan 1.3 Realtime Win32 Swapchain: ALL CHECKS PASSED');
