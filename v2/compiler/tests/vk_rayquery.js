'use strict';

// KonRender-AAA M1: hardware ray queries from Kon (docs/v3/roadmap/RENDER_NG.md).
//  1. rays_comp.kon (a compute shader with an AccelStruct parameter and a RayQuery local) lowers to SPIR-V 1.4 with
//     SPV_KHR_ray_query and Capability RayQueryKHR, every global variable in its entry point; a shader without ray
//     queries stays SPIR-V 1.3. Both pass spirv_check.kon.
//  2. rayquery_test.kon at O0 and --release: a BLAS from a mesh.kon mesh, a TLAS of three instances, 4096 rays traced
//     by the hardware and by the same Kon function on the CPU (Moller-Trumbore); then a TLAS rebuild per frame.
//     Without hardware ray queries it reports a skip.
//  3. acct_run: zero live blocks and the same allocations for 40 and 160 animated frames; asan_run passes.
//  4. Misuse is refused with K2-SPIRV-010: a ray query in a vertex shader, a RayQuery not taken from a local.
// usage: node v2/compiler/tests/vk_rayquery.js KON OWN_EMIT CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, emitArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && emitArg && clangArg, 'usage: node v2/compiler/tests/vk_rayquery.js KON OWN_EMIT CLANG');
const kon = path.resolve(konArg);
const emitter = path.resolve(emitArg);
const clang = path.resolve(clangArg);
const env = { ...process.env, KON_CC: clang };
const out = path.join(root, 'target/render_ng');
fs.mkdirSync(out, { recursive: true });
const exe = name => path.join(out, name + (process.platform === 'win32' ? '.exe' : ''));
function run(bin, args, status = 0) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 600000, windowsHide: true, maxBuffer: 64 << 20 });
    assert.ifError(r.error);
    const output = (r.stdout || '') + (r.stderr || '');
    if (status !== null) assert.equal(r.status, status, `${path.basename(bin)} ${args.join(' ')}:\n${output}`);
    return { output, status: r.status };
}

// 1. The modules.
const spv = path.join(out, 'rays_comp.spv');
run(kon, ['build', path.join(root, 'v2/engine/render_ng/rt/rays_comp.kon'), '--target', 'spirv', '-o', spv]);
const old = path.join(out, 'm1_comp_check.spv');
run(kon, ['build', path.join(root, 'v2/engine/render_ng/m1/m1_comp.kon'), '--target', 'spirv', '-o', old]);
const bytes = fs.readFileSync(spv);
assert.equal(bytes.readUInt32LE(4), 0x00010400, 'a ray-query module is SPIR-V 1.4');
assert.equal(fs.readFileSync(old).readUInt32LE(4), 0x00010300, 'a module without ray queries stays SPIR-V 1.3');
const ops = [];
for (let at = 20; at < bytes.length;) {
    const head = bytes.readUInt32LE(at);
    ops.push({ op: head & 0xffff, at, count: head >>> 16 });
    at += (head >>> 16) * 4;
}
assert.ok(ops.some(o => o.op === 17 && bytes.readUInt32LE(o.at + 4) === 4472), 'Capability RayQueryKHR');
assert.ok(bytes.includes(Buffer.from('SPV_KHR_ray_query')), 'OpExtension SPV_KHR_ray_query');
for (const op of [4472, 5341, 4473, 4477, 4479, 6018, 6019, 6023, 6024]) assert.ok(ops.some(o => o.op === op), `instruction ${op}`);
const entry = ops.find(o => o.op === 15);
assert.ok(entry.count >= 9, 'the entry point lists its globals (index, TLAS, two buffers)');
run(kon, ['build', path.join(root, 'v2/gpu/examples/check_spirv.kon'), '-o', exe('check_spirv'), '--link', path.join(root, 'v2/lib/sys.c')]);
const checked = run(exe('check_spirv'), [spv, old]).output;
assert.match(checked, /rays_comp\.spv: ok SPIR-V 1\.4/, checked);
assert.match(checked, /m1_comp_check\.spv: ok SPIR-V 1\.3/, checked);
console.log('ray query shader: SPIR-V 1.4, SPV_KHR_ray_query, Capability RayQueryKHR, globals in the interface, structural check; older modules stay 1.3: PASS');

// 2. On the device.
const link = ['--link', path.join(root, 'v2/gpu/vulkan-1.def'), path.join(root, 'v2/lib/sys.c')];
const source = path.join(root, 'v2/engine/render_ng/rt/rayquery_test.kon');
for (const [name, flags] of [['rayquery_test', []], ['rayquery_test_release', ['--release']]]) {
    run(kon, ['build', source, '-o', exe(name), ...flags, ...link]);
    const r = run(exe(name), [], null);
    if (r.output.includes('RT_SKIPPED')) {
        console.log(`${name}: skipped (${(r.output.match(/RT_SKIPPED (.*)/) || [])[1]})`);
        process.exit(0);
    }
    assert.equal(r.status, 0, r.output);
    assert.match(r.output, /RAY QUERY CHECK: PASS/, r.output);
    const device = (r.output.match(/VK_DEVICE (.*)/) || [])[1];
    console.log(`${name} on ${device}: ${(r.output.match(/rays 4096: .*/) || [''])[0]}`);
    console.log(`  ${(r.output.match(/animated: .*/) || [''])[0]}`);
}

// 3. Accounting and ASan.
const tools = path.join(root, 'benchmarks/v3/core/tools');
const framesFile = path.join(out, 'rt_frames.txt');
const allocs = [];
for (const frames of [40, 160]) {
    fs.writeFileSync(framesFile, String(frames));
    const a = run(process.execPath, [path.join(tools, 'acct_run.js'), emitter, clang, 'v2/engine/render_ng/rt/rayquery_test.kon']).output;
    const m = /allocs=(\d+) frees=(\d+) live_blocks=(\d+)/.exec(a);
    assert.ok(m, a);
    assert.equal(m[3], '0', a);
    allocs.push(Number(m[1]));
}
assert.equal(allocs[0], allocs[1], `allocations differ between 40 and 160 frames: ${allocs}`);
fs.writeFileSync(framesFile, '10');
const asan = run(process.execPath, [path.join(tools, 'asan_run.js'), emitter, clang, 'v2/engine/render_ng/rt/rayquery_test.kon']).output;
fs.rmSync(framesFile, { force: true });
assert.match(asan, /1 passed, 0 failed/, asan);
console.log(`acct_run: live_blocks=0, ${allocs[0]} allocations for 40 and for 160 frames of TLAS rebuilds (none per frame); asan_run: passed: PASS`);

// 4. Refusals.
const work = fs.mkdtempSync(path.join(root, 'target/rayquery-'));
function refuse(name, text, pattern) {
    const file = path.join(work, name + '.kon');
    fs.writeFileSync(file, text.replace(/SHADER/g, '../../v2/gpu/shader.kon'));
    const r = run(kon, ['build', file, '--target', 'spirv', '-o', path.join(work, name + '.spv')], null);
    assert.notEqual(r.status, 0, `${name} must be refused:\n${r.output}`);
    assert.match(r.output, pattern, `${name}:\n${r.output}`);
}
refuse('vertex_ray', `import "SHADER" as s
struct In implements Copy {
    p: s.Vec2
}
struct Out implements Copy {
    position: s.Vec4
}
@vertex
func main(input: In, tlas: s.AccelStruct): Out {
    var q = s.rayQuery()
    return Out { position: s.vec4(0.0 as f32, 0.0 as f32, 0.0 as f32, 1.0 as f32) }
}
`, /K2-SPIRV-010: ray queries run in compute and fragment shaders/);
refuse('ray_as_value', `import "SHADER" as s
func trace(q: s.RayQuery): u32 { return 0 }
@compute(64, 1, 1)
func main(gid: u32, tlas: s.AccelStruct, out: EditSlice<u32>) {
    var o = take out
    var q = s.rayQuery()
    o[0] = s.rayCommittedType(edit q) + trace(q)
}
`, /K2-SPIRV-010/);
fs.rmSync(work, { recursive: true, force: true });
console.log('ray query refusals pinned (a vertex shader, a RayQuery passed as a value): PASS');
console.log('KonRender-AAA M1: ALL CHECKS PASSED');
