'use strict';
// KonRender fidelity regression check: environment maps, extended materials, AgX / depth of field / lens, fog, the path
// tracer, and extras.kon.
//  1. Every shader builds from Kon; Khronos spirv-val (when found) accepts every module.
//  2. env_test.kon and extras_test.kon on the CPU.
//  3. fidelity_demo.kon on the ray-tracing device: each feature's picture, CPU references, timings.
//  4. rtx_arena.kon, scripted: 300 frames, the last third path traced; and as it was before (ARENA_PLAIN).
//  5. The Khronos validation layer (when found) over 3 and 4: no message.
//  6. acct_run: zero live blocks, and the same allocation count for 10 and 40 frames of every mode; asan_run.
// spirv-val and the validation layer are looked for in SPIRV_VAL and VK_LAYER_PATH, then in an installed Android SDK (the
// NDK ships the first, the emulator the second); what was not found is reported as not run.
// usage: node v2/engine/render_ng/fidelity_test.js KON OWN_EMIT CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, emitArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && emitArg && clangArg, 'usage: node v2/engine/render_ng/fidelity_test.js KON OWN_EMIT CLANG');
const [kon, emitter, clang] = [konArg, emitArg, clangArg].map(p => path.resolve(p));
const env = { ...process.env, KON: kon, KON_CC: clang };
const out = path.join(root, 'target/render_ng');
fs.mkdirSync(path.join(out, 'shots'), { recursive: true });
const exe = name => path.join(out, name + (process.platform === 'win32' ? '.exe' : ''));
function run(bin, args, extra = {}) {
    const r = spawnSync(bin, args, { cwd: root, env: { ...env, ...extra }, encoding: 'utf8', timeout: 900000, windowsHide: true, maxBuffer: 64 << 20 });
    assert.ifError(r.error);
    return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
}
function ok(bin, args, extra) {
    const r = run(bin, args, extra);
    assert.equal(r.status, 0, `${path.basename(bin)} ${args.join(' ')}:\n${r.output}`);
    return r.output;
}
const indent = text => text.trim().split(/\r?\n/).map(l => '  ' + l).join('\n');

// Where the Khronos tools are, or null.
const sdk = process.env.ANDROID_HOME || (process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android/Sdk')) || '';
const first = paths => paths.find(p => p && fs.existsSync(p)) || null;
const ndks = fs.existsSync(path.join(sdk, 'ndk')) ? fs.readdirSync(path.join(sdk, 'ndk')).sort().reverse() : [];
const spirvVal = first([process.env.SPIRV_VAL, ...ndks.map(v => path.join(sdk, 'ndk', v, 'shader-tools/windows-x86_64/spirv-val.exe'))]);
const layers = first([process.env.VK_LAYER_PATH, path.join(sdk, 'emulator/lib64/vulkan/layers')].map(p => p && path.join(p, 'VkLayer_khronos_validation.json')));

// 1. Shaders.
console.log(ok(process.execPath, [path.join(__dirname, 'build_shaders.js'), kon]).trim());
const modules = fs.readdirSync(path.join(__dirname, 'shaders')).concat(fs.readdirSync(path.join(__dirname, 'rt'))).filter(n => /_(comp|vert|frag)\.kon$/.test(n))
    .map(n => path.join(out, n.replace(/\.kon$/, '.spv')));
if (spirvVal) {
    for (const m of modules) ok(spirvVal, ['--target-env', 'vulkan1.2', m]);
    console.log(`spirv-val (${ok(spirvVal, ['--version']).split(/\r?\n/)[0]}): ${modules.length} modules valid: PASS`);
} else console.log('spirv-val: not found, not run');

// 2. On the CPU.
const link = ['--link', path.join(root, 'v2/gpu/vulkan-1.def'), path.join(root, 'v2/lib/sys.c')];
const build = (name, ...more) => ok(kon, ['build', path.join(__dirname, name + '.kon'), '-o', exe(name), '--release', ...link, ...more]);
for (const [name, pass] of [['env_test', 'ENV CHECK: PASS'], ['extras_test', 'EXTRAS CHECK: PASS']]) {
    build(name);
    const o = ok(exe(name), []);
    assert.ok(o.includes(pass), o);
    console.log(`${name}:\n` + indent(o));
}

// 3. On the device.
// (surfaces.kon brings streaming.kon with it, whose workers need the task runtime.)
const tasks = ['scoped_thread.c', 'scoped_channel.c', 'task_scope.c'].map(f => path.join(root, 'v2/runtime', f));
build('fidelity_demo', ...tasks);
build('rtx_arena', ...tasks, '-luser32');
const demoFrames = path.join(out, 'fid_frames.txt');
const arenaFrames = path.join(out, 'rtx_arena_frames.txt');
fs.rmSync(demoFrames, { force: true });
const demo = ok(exe('fidelity_demo'), []);
if (demo.includes('RT_SKIPPED')) {
    console.log(`device checks: skipped (${(demo.match(/RT_SKIPPED (.*)/) || [])[1]})`);
    process.exit(0);
}
assert.match(demo, /FIDELITY CHECK: PASS/, demo);
console.log('fidelity_demo:\n' + indent(demo));

// 4. The arena.
fs.writeFileSync(arenaFrames, '300');
const arena = ok(exe('rtx_arena'), []);
if (!arena.includes('RT_SKIPPED')) assert.match(arena, /path traced[\s\S]*RTX_ARENA_CHECK: PASS/, arena);
console.log('rtx_arena:\n' + indent(arena));
const plain = ok(exe('rtx_arena'), [], { ARENA_PLAIN: '1' });
if (!plain.includes('RT_SKIPPED')) assert.match(plain, /RTX_ARENA_CHECK: PASS/, plain);
console.log('rtx_arena, as it was before (ARENA_PLAIN):\n' + indent(plain));

// 5. The validation layer.
if (layers) {
    const on = { VK_LAYER_PATH: path.dirname(layers), VK_INSTANCE_LAYERS: 'VK_LAYER_KHRONOS_validation' };
    fs.writeFileSync(demoFrames, '4');
    for (const [name, pass] of [['fidelity_demo', /FIDELITY CHECK: PASS/], ['rtx_arena', /RTX_ARENA_CHECK: PASS/]]) {
        const o = ok(exe(name), [], on);
        assert.match(o, pass, o);
        assert.doesNotMatch(o, /VUID-|Validation (Error|Warning)/, o);
    }
    fs.rmSync(demoFrames, { force: true });
    const version = JSON.parse(fs.readFileSync(layers, 'utf8')).layer.api_version;
    console.log(`Khronos validation layer ${version}: fidelity_demo (every mode) and rtx_arena ran without a message: PASS`);
} else console.log('Khronos validation layer: not found, not run');

// 6. Accounting and ASan.
const tools = path.join(root, 'benchmarks/v3/core/tools');
function accounted(rel, file, counts) {
    const allocs = counts.map(frames => {
        fs.writeFileSync(file, String(frames));
        // Without its pictures, whose blocks depend on what they show: what is counted are the frames.
        const a = ok(process.execPath, [path.join(tools, 'acct_run.js'), emitter, clang, rel], { KON_FRAMES_ONLY: '1' });
        const m = /exit 0 .*allocs=(\d+) frees=(\d+) live_blocks=(\d+)/.exec(a);
        assert.ok(m, a);
        assert.equal(m[3], '0', a);
        return Number(m[1]);
    });
    assert.equal(allocs[0], allocs[1], `${rel}: allocations differ between ${counts} frames: ${allocs}`);
    console.log(`acct_run ${path.basename(rel)}: live_blocks=0; ${allocs[0]} allocations for ${counts[0]} and for ${counts[1]} frames (none per frame): PASS`);
}
accounted('v2/engine/render_ng/fidelity_demo.kon', demoFrames, [10, 40]);
// Two lengths with the same events (screenshots included) in them.
accounted('v2/engine/render_ng/rtx_arena.kon', arenaFrames, [330, 420]);
fs.writeFileSync(demoFrames, '4');
fs.writeFileSync(arenaFrames, '300');
const asan = ok(process.execPath, [path.join(tools, 'asan_run.js'), emitter, clang, 'v2/engine/render_ng/env_test.kon', 'v2/engine/render_ng/extras_test.kon',
    'v2/engine/render_ng/fidelity_demo.kon', 'v2/engine/render_ng/rtx_arena.kon']);
fs.rmSync(demoFrames, { force: true });
fs.rmSync(arenaFrames, { force: true });
assert.match(asan, /4 passed, 0 failed/, asan);
console.log('asan_run env_test + extras_test + fidelity_demo + rtx_arena: 4 passed, 0 failed: PASS');
console.log('KonRender fidelity: ALL CHECKS PASSED');
