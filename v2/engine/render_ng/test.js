'use strict';
// KonRender-NG M2 - M5 (docs/v3/roadmap/RENDER_NG.md): render graph, deferred PBR, cascaded shadows, the screen-space
// and filmic post stack (SSAO, SSR, TAA, bloom, auto-exposure, ACES, HUD), GPU-driven meshlets and particles, and
// voxel global illumination, all Kon.
//  1. No custom C and no GLSL/HLSL under v2/gpu or v2/engine/render_ng.
//  2. Every shader builds from Kon and passes the structural SPIR-V check (spirv_check.kon).
//  3. graph_test.kon: transient aliasing, barriers, persistent images, a recorded frame.
//  4. m2_demo.kon: 1280x720, 96 lights; per-pass GPU and CPU frame times; determinism; culling for every tile and
//     lighting for 4096 pixels against the same Kon code on the CPU.
//  5. m3_demo.kon: each post effect off in turn (each changes the frame), golden hashes for this device, the HUD;
//     m4_demo.kon: 590k meshlet triangles culled on the GPU and 131,072 particles, with CPU references;
//     m5_demo.kon: voxel GI in a Cornell box: colour bleeding, a moving emissive block and sun, a CPU voxel update;
//     m2_window.kon: 120 frames presented in a window.
//  6. acct_run: zero live blocks, and the same allocation count for 30 and 150 frames (nothing allocated per frame);
//     asan_run on the demo and the graph test.
// usage: node v2/engine/render_ng/test.js KON OWN_EMIT CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, emitArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && emitArg && clangArg, 'usage: node v2/engine/render_ng/test.js KON OWN_EMIT CLANG');
const kon = path.resolve(konArg);
const emitter = path.resolve(emitArg);
const clang = path.resolve(clangArg);
const env = { ...process.env, KON_CC: clang };
const out = path.join(root, 'target/render_ng');
const exe = name => path.join(out, name + (process.platform === 'win32' ? '.exe' : ''));
function run(bin, args, opts = {}) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 600000, windowsHide: true, maxBuffer: 64 << 20, ...opts });
    assert.ifError(r.error);
    return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
}
function ok(bin, args, opts) {
    const r = run(bin, args, opts);
    assert.equal(r.status, 0, `${path.basename(bin)} ${args.join(' ')}:\n${r.output}`);
    return r.output;
}

// 1. Pure Kon.
const offenders = [];
for (const dir of ['v2/gpu', 'v2/engine/render_ng']) {
    const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
        const full = path.join(d, e.name);
        if (e.isDirectory()) walk(full);
        else if (/\.(c|h|glsl|hlsl|vert|frag|comp)$/.test(e.name)) offenders.push(path.relative(root, full));
    });
    walk(path.join(root, dir));
}
const allowed = ['v2/gpu/std140_proof.h', 'v2/gpu/vk_abi.h'].map(p => path.normalize(p));
const real = offenders.filter(f => !allowed.includes(path.normalize(f)));
assert.deepEqual(real, [], 'custom C or GLSL/HLSL under v2/gpu or v2/engine/render_ng');
console.log(`pure Kon: no .c/.glsl/.hlsl sources in v2/gpu or v2/engine/render_ng (2 C ABI proof headers checked by Clang only): PASS`);

// 2. Shaders.
const built = require('./build_shaders.js');
ok(kon, ['build', path.join(root, 'v2/gpu/examples/check_spirv.kon'), '-o', exe('check_spirv'), '--link', path.join(root, 'v2/lib/sys.c')]);
const checked = ok(exe('check_spirv'), built);
assert.equal((checked.match(/: ok SPIR-V 1\.3/g) || []).length, built.length, checked);
console.log(`shaders: ${built.length} Kon shaders built and structurally checked: PASS (Khronos spirv-val ${spawnSync('spirv-val', ['--version']).error ? 'not installed, not run' : 'present'})`);

// 3 - 5. On the device.
const link = ['--link', path.join(root, 'v2/gpu/vulkan-1.def'), path.join(root, 'v2/lib/sys.c')];
for (const name of ['graph_test', 'm2_demo', 'm3_demo', 'm4_demo', 'm5_demo', 'm2_window']) ok(kon, ['build', path.join(__dirname, name + '.kon'), '-o', exe(name), ...link]);
const graph = run(exe('graph_test'), []);
if (graph.output.includes('VK_SKIPPED')) {
    console.log('device checks: skipped, no Vulkan device');
    process.exit(0);
}
assert.equal(graph.status, 0, graph.output);
console.log(graph.output.trim());
const demo = run(exe('m2_demo'), []);
assert.equal(demo.status, 0, demo.output);
assert.match(demo.output, /M2 CHECK: PASS/, demo.output);
console.log(demo.output.trim().split(/\r?\n/).map(l => '  ' + l).join('\n'));
const m3 = run(exe('m3_demo'), []);
assert.equal(m3.status, 0, m3.output);
assert.match(m3.output, /M3 CHECK: PASS/, m3.output);
console.log(m3.output.trim().split(/\r?\n/).map(l => '  ' + l).join('\n'));
const m4 = run(exe('m4_demo'), []);
assert.equal(m4.status, 0, m4.output);
assert.match(m4.output, /M4 CHECK: PASS/, m4.output);
console.log(m4.output.trim().split(/\r?\n/).map(l => '  ' + l).join('\n'));
const m5 = run(exe('m5_demo'), []);
assert.equal(m5.status, 0, m5.output);
assert.match(m5.output, /M5 CHECK: PASS/, m5.output);
console.log(m5.output.trim().split(/\r?\n/).map(l => '  ' + l).join('\n'));
const win = run(exe('m2_window'), ['120']);
if (win.output.includes('VK_SKIPPED')) console.log('window: skipped (no presentable surface)');
else {
    assert.equal(win.status, 0, win.output);
    assert.match(win.output, /window: presented=120 /, win.output);
    console.log('window: ' + (win.output.match(/window: .*/) || [''])[0] + ': PASS');
}

// 6. Accounting and ASan.
const tools = path.join(root, 'benchmarks/v3/core/tools');
const framesFile = path.join(out, 'm2_frames.txt');
const allocs = [];
for (const frames of [30, 150]) {
    fs.writeFileSync(framesFile, String(frames));
    const a = ok(process.execPath, [path.join(tools, 'acct_run.js'), emitter, clang, 'v2/engine/render_ng/m2_demo.kon'], { env: { ...env, KON_FRAMES_ONLY: '1' } });
    const m = /allocs=(\d+) frees=(\d+) live_blocks=(\d+)/.exec(a);
    assert.ok(m, a);
    assert.equal(m[3], '0', a);
    allocs.push(Number(m[1]));
}
assert.equal(allocs[0], allocs[1], `allocations differ between 30 and 150 frames: ${allocs}`);
console.log(`acct_run m2_demo: live_blocks=0; ${allocs[0]} allocations for 30 frames and for 150 (none per frame): PASS`);
// The same for the M4 renderer (meshlets and particles).
const m4Frames = path.join(out, 'm4_frames.txt');
const m4allocs = [];
for (const frames of [30, 90]) {
    fs.writeFileSync(m4Frames, String(frames));
    const a = ok(process.execPath, [path.join(tools, 'acct_run.js'), emitter, clang, 'v2/engine/render_ng/m4_demo.kon'], { env: { ...env, KON_FRAMES_ONLY: '1' } });
    const m = /allocs=(\d+) frees=(\d+) live_blocks=(\d+)/.exec(a);
    assert.ok(m, a);
    assert.equal(m[3], '0', a);
    m4allocs.push(Number(m[1]));
}
assert.equal(m4allocs[0], m4allocs[1], `M4 allocations differ between 30 and 90 frames: ${m4allocs}`);
console.log(`acct_run m4_demo: live_blocks=0; ${m4allocs[0]} allocations for 30 and for 90 timed frames (none per frame): PASS`);
fs.writeFileSync(m4Frames, '10');
const m5Frames = path.join(out, 'm5_frames.txt');
const m5allocs = [];
for (const frames of [20, 60]) {
    fs.writeFileSync(m5Frames, String(frames));
    const a = ok(process.execPath, [path.join(tools, 'acct_run.js'), emitter, clang, 'v2/engine/render_ng/m5_demo.kon'], { env: { ...env, KON_FRAMES_ONLY: '1' } });
    const m = /allocs=(\d+) frees=(\d+) live_blocks=(\d+)/.exec(a);
    assert.ok(m, a);
    assert.equal(m[3], '0', a);
    m5allocs.push(Number(m[1]));
}
assert.equal(m5allocs[0], m5allocs[1], `M5 allocations differ between 20 and 60 frames: ${m5allocs}`);
console.log(`acct_run m5_demo: live_blocks=0; ${m5allocs[0]} allocations for 20 and for 60 timed frames (none per frame): PASS`);
fs.writeFileSync(m5Frames, '10');
fs.writeFileSync(framesFile, '20');
const asan = ok(process.execPath, [path.join(tools, 'asan_run.js'), emitter, clang, 'v2/engine/render_ng/m2_demo.kon', 'v2/engine/render_ng/graph_test.kon',
    'v2/engine/render_ng/m4_demo.kon', 'v2/engine/render_ng/m5_demo.kon']);
fs.rmSync(framesFile, { force: true });
fs.rmSync(m4Frames, { force: true });
fs.rmSync(m5Frames, { force: true });
assert.match(asan, /4 passed, 0 failed/, asan);
console.log('asan_run m2_demo + graph_test + m4_demo + m5_demo: 4 passed, 0 failed: PASS');
console.log('KonRender-NG M2 - M5: ALL CHECKS PASSED');
