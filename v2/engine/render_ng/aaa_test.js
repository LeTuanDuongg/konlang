'use strict';
// KonRender-AAA regression check (docs/v3/roadmap/RENDER_NG.md, "KonRender-AAA").
//  1. Pure Kon: no custom C and no GLSL/HLSL under v2/gpu or v2/engine/render_ng (two C ABI proof headers excepted).
//  2. The ray-query shaders in rt/ build from Kon: ray-query modules are SPIR-V 1.4 with SPV_KHR_ray_query, the rest
//     stay SPIR-V 1.3; all pass the structural check (spirv_check.kon).
//  3. M2 (rt_m2_demo.kon): hybrid deferred + ray-query lighting on the RT device: raster vs ray-query timings, the
//     toggle, and the CPU reference of the three ray-query passes over the GPU's G-buffer.
//  4. M3 (rt_m3_demo.kon): SVGF and the temporal upscaler at 67 %: timings, the measured variance reduction, F2,
//     the CPU reference of the SVGF passes, the upscaler against native resolution.
//  5. M4 (rt_m4_demo.kon): LOD chains on TaskScope workers, screen-size LOD with per-level BLASes, texture streaming
//     under a 4 MiB/frame budget and a fixed VRAM cap while flying; slots read back equal the CPU's mip levels.
//  6. M5 (aaa_showcase.kon): the playable window, scripted for 300 frames: fly, toss, break, place, every F-key
//     toggle (F2 and F3 must change the frame), a tweak-file change and a shader rebuilt by the Kon compiler and
//     swapped in while running, a screenshot that decodes at full size.
//  7. acct_run: zero live blocks and the same allocation count for 10 and 40 timed frames (nothing per frame), for
//     M2, M3 and M4, and for 240 and 400 showcase frames; asan_run passes on all four.
// Prints a skip (and passes) on a machine without hardware ray queries.
// usage: node v2/engine/render_ng/aaa_test.js KON OWN_EMIT CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, emitArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && emitArg && clangArg, 'usage: node v2/engine/render_ng/aaa_test.js KON OWN_EMIT CLANG');
const kon = path.resolve(konArg);
const emitter = path.resolve(emitArg);
const clang = path.resolve(clangArg);
// ASan and allocation runs also spawn the compiler for the scripted reload.
const env = { ...process.env, KON_CC: clang, KON: kon };
const out = path.join(root, 'target/render_ng');
fs.mkdirSync(out, { recursive: true });
const exe = name => path.join(out, name + (process.platform === 'win32' ? '.exe' : ''));
function run(bin, args, opts = {}) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 900000, windowsHide: true, maxBuffer: 64 << 20, ...opts });
    assert.ifError(r.error);
    return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
}
function ok(bin, args, opts) {
    const r = run(bin, args, opts);
    assert.equal(r.status, 0, `${path.basename(bin)} ${args.join(' ')}:\n${r.output}`);
    return r.output;
}
const indent = text => text.trim().split(/\r?\n/).map(l => '  ' + l).join('\n');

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
assert.deepEqual(offenders.filter(f => !allowed.includes(path.normalize(f))), [], 'custom C or GLSL/HLSL under v2/gpu or v2/engine/render_ng');
console.log('pure Kon: no .c/.glsl/.hlsl sources in v2/gpu or v2/engine/render_ng: PASS');

// 2. Shaders: the raster set (the hybrid renderer uses it too) and the ray-query set.
require('./build_shaders.js');
const rtShaders = (() => {
    const r = run(process.execPath, [path.join(__dirname, 'rt/build_rt_shaders.js'), kon]);
    assert.equal(r.status, 0, r.output);
    return fs.readdirSync(path.join(__dirname, 'rt')).filter(n => /_(comp|vert|frag)\.kon$/.test(n)).map(n => path.join(out, n.replace(/\.kon$/, '.spv')));
})();
ok(kon, ['build', path.join(root, 'v2/gpu/examples/check_spirv.kon'), '-o', exe('check_spirv'), '--link', path.join(root, 'v2/lib/sys.c')]);
const checked = ok(exe('check_spirv'), rtShaders);
for (const spv of rtShaders) {
    const bytes = fs.readFileSync(spv);
    const traced = bytes.includes(Buffer.from('SPV_KHR_ray_query'));
    const version = traced ? '1.4' : '1.3';
    assert.equal(bytes.readUInt32LE(4), traced ? 0x00010400 : 0x00010300, `${path.basename(spv)} version`);
    assert.match(checked, new RegExp(`${path.basename(spv).replace('.', '\\.')}: ok SPIR-V ${version.replace('.', '\\.')}`), checked);
}
console.log(`ray-query shaders: ${rtShaders.length} built from Kon (ray-query modules SPIR-V 1.4, the G-buffer shader 1.3), structurally checked: PASS`);

// 3. M2 on the device.
const link = ['--link', path.join(root, 'v2/gpu/vulkan-1.def'), path.join(root, 'v2/lib/sys.c')];
ok(kon, ['build', path.join(__dirname, 'rt_m2_demo.kon'), '-o', exe('rt_m2_demo'), ...link]);
const framesFile = path.join(out, 'aaa_m2_frames.txt');
fs.rmSync(framesFile, { force: true });
const m2 = run(exe('rt_m2_demo'), []);
if (m2.output.includes('RT_SKIPPED')) {
    console.log(`device checks: skipped (${(m2.output.match(/RT_SKIPPED (.*)/) || [])[1]})`);
    process.exit(0);
}
assert.equal(m2.status, 0, m2.output);
assert.match(m2.output, /AAA M2 CHECK: PASS/, m2.output);
console.log('M2 hybrid ray-query lighting:\n' + indent(m2.output));

// 4. M3 on the device.
ok(kon, ['build', path.join(__dirname, 'rt_m3_demo.kon'), '-o', exe('rt_m3_demo'), ...link]);
const m3Frames = path.join(out, 'aaa_m3_frames.txt');
fs.rmSync(m3Frames, { force: true });
const m3 = run(exe('rt_m3_demo'), []);
assert.equal(m3.status, 0, m3.output);
assert.match(m3.output, /AAA M3 CHECK: PASS/, m3.output);
console.log('M3 SVGF + temporal upscaler:\n' + indent(m3.output));

// 5. M4 on the device.
const taskLinks = ['v2/runtime/scoped_thread.c', 'v2/runtime/scoped_channel.c', 'v2/runtime/task_scope.c'].map(f => path.join(root, f));
ok(kon, ['build', path.join(__dirname, 'rt_m4_demo.kon'), '-o', exe('rt_m4_demo'), ...link, ...taskLinks]);
const m4Frames = path.join(out, 'aaa_m4_frames.txt');
fs.rmSync(m4Frames, { force: true });
const m4 = run(exe('rt_m4_demo'), []);
assert.equal(m4.status, 0, m4.output);
assert.match(m4.output, /AAA M4 CHECK: PASS/, m4.output);
console.log('M4 LOD + texture streaming:\n' + indent(m4.output));

// 6. M5: the showcase, scripted.
ok(kon, ['build', path.join(__dirname, 'aaa_showcase.kon'), '-o', exe('aaa_showcase'), ...link, '-luser32']);
const m5Frames = path.join(out, 'aaa_m5_frames.txt');
const shots = path.join(out, 'shots');
fs.writeFileSync(m5Frames, '300');
fs.rmSync(path.join(shots, 'shot_00.png'), { force: true });
const m5 = run(exe('aaa_showcase'), []);
if (m5.output.includes('RT_SKIPPED')) console.log('showcase: skipped (' + (m5.output.match(/RT_SKIPPED (.*)/) || [])[1] + ')');
else {
    assert.equal(m5.status, 0, m5.output);
    assert.match(m5.output, /AAA M5 CHECK: PASS/, m5.output);
    console.log('M5 showcase (scripted):\n' + indent(m5.output));
}

// 7. Accounting and ASan.
const tools = path.join(root, 'benchmarks/v3/core/tools');
const allocs = [];
for (const frames of [10, 40]) {
    fs.writeFileSync(framesFile, String(frames));
    const a = ok(process.execPath, [path.join(tools, 'acct_run.js'), emitter, clang, 'v2/engine/render_ng/rt_m2_demo.kon'], { env: { ...env, KON_FRAMES_ONLY: '1' } });
    const m = /allocs=(\d+) frees=(\d+) live_blocks=(\d+)/.exec(a);
    assert.ok(m, a);
    assert.equal(m[3], '0', a);
    allocs.push(Number(m[1]));
}
assert.equal(allocs[0], allocs[1], `M2 allocations differ between 10 and 40 frames per path: ${allocs}`);
console.log(`acct_run rt_m2_demo: live_blocks=0; ${allocs[0]} allocations for 10 and for 40 timed frames per path (none per frame): PASS`);
const m3allocs = [];
for (const frames of [10, 40]) {
    fs.writeFileSync(m3Frames, String(frames));
    const a = ok(process.execPath, [path.join(tools, 'acct_run.js'), emitter, clang, 'v2/engine/render_ng/rt_m3_demo.kon'], { env: { ...env, KON_FRAMES_ONLY: '1' } });
    const m = /allocs=(\d+) frees=(\d+) live_blocks=(\d+)/.exec(a);
    assert.ok(m, a);
    assert.equal(m[3], '0', a);
    m3allocs.push(Number(m[1]));
}
assert.equal(m3allocs[0], m3allocs[1], `M3 allocations differ between 10 and 40 frames: ${m3allocs}`);
console.log(`acct_run rt_m3_demo: live_blocks=0; ${m3allocs[0]} allocations for 10 and for 40 timed frames (none per frame): PASS`);
const m4allocs = [];
for (const frames of [10, 40]) {
    fs.writeFileSync(m4Frames, String(frames));
    const a = ok(process.execPath, [path.join(tools, 'acct_run.js'), emitter, clang, 'v2/engine/render_ng/rt_m4_demo.kon'], { env: { ...env, KON_FRAMES_ONLY: '1' } });
    const m = /allocs=(\d+) frees=(\d+) live_blocks=(\d+)/.exec(a);
    assert.ok(m, a);
    assert.equal(m[3], '0', a);
    m4allocs.push(Number(m[1]));
}
assert.equal(m4allocs[0], m4allocs[1], `M4 allocations differ between 10 and 40 frames: ${m4allocs}`);
console.log(`acct_run rt_m4_demo: live_blocks=0; ${m4allocs[0]} allocations for 10 and for 40 flying frames (none per frame, streaming included): PASS`);
const m5allocs = [];
for (const frames of [240, 400]) {
    fs.writeFileSync(m5Frames, String(frames));
    // Without its picture, whose blocks depend on what it shows: what is counted are the frames.
    const a = ok(process.execPath, [path.join(tools, 'acct_run.js'), emitter, clang, 'v2/engine/render_ng/aaa_showcase.kon'], { env: { ...env, KON_FRAMES_ONLY: '1' } });
    const m = /allocs=(\d+) frees=(\d+) live_blocks=(\d+)/.exec(a);
    assert.ok(m, a);
    assert.equal(m[3], '0', a);
    m5allocs.push(Number(m[1]));
}
assert.equal(m5allocs[0], m5allocs[1], `showcase allocations differ between 240 and 400 frames: ${m5allocs}`);
console.log(`acct_run aaa_showcase: live_blocks=0; ${m5allocs[0]} allocations for 240 and for 400 scripted frames (none per frame: input, physics, live-reload checks, present): PASS`);
fs.writeFileSync(framesFile, '5');
fs.writeFileSync(m3Frames, '5');
fs.writeFileSync(m4Frames, '5');
fs.writeFileSync(m5Frames, '240');
fs.rmSync(path.join(shots, 'shot_00.png'), { force: true });
const asan = ok(process.execPath, [path.join(tools, 'asan_run.js'), emitter, clang, 'v2/engine/render_ng/rt_m2_demo.kon', 'v2/engine/render_ng/rt_m3_demo.kon',
    'v2/engine/render_ng/rt_m4_demo.kon', 'v2/engine/render_ng/aaa_showcase.kon']);
fs.rmSync(framesFile, { force: true });
fs.rmSync(m3Frames, { force: true });
fs.rmSync(m4Frames, { force: true });
fs.rmSync(m5Frames, { force: true });
assert.match(asan, /4 passed, 0 failed/, asan);
console.log('asan_run rt_m2_demo + rt_m3_demo + rt_m4_demo + aaa_showcase: 4 passed, 0 failed: PASS');
console.log('KonRender-AAA: ALL CHECKS PASSED');
