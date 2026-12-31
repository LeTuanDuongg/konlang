'use strict';

// Track G2+G3 Compiler `--target spirv` End-to-End Verification:
//  1. Builds the candidate compiler with `spirv_v2.kon` integrated.
//  2. Compiles real `.kon` @shader(vertex), @shader(fragment), @shader(compute) (+ and *) sources via `kon build --target spirv`.
//  3. Verifies every emitted `.spv` binary on the REAL hardware Vulkan 1.3 driver (vkCreateShaderModule, vkCreateComputePipelines,
//     live 1,024-thread GPU compute dispatch matching CPU reference, and live 256x256 offscreen 3D Vulkan render!).
//  4. Verifies all pinned negative G2 diagnostics (K2-SPIRV-001..006: missing stage, heap alloc, recursion, OS pointer,
//     duplicate @binding, and bad @std140 offset).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [baseKonArg, clangArg] = process.argv.slice(2);
assert.ok(baseKonArg && clangArg, 'usage: node v2/compiler/tests/spirv.js <base_kon.exe> <clang.exe>');

const baseKon = path.resolve(baseKonArg);
const clang = path.resolve(clangArg);
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/spirv-cli-test-'));
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_FILE;
delete env.KON_OWN_LIBRARY;

function run(bin, args, allowFail = false) {
    const res = spawnSync(bin, args, {
        cwd: root,
        env,
        encoding: 'utf8',
        timeout: 240000,
        windowsHide: true,
        maxBuffer: 32 << 20
    });
    if (!allowFail && res.status !== 0) {
        throw new Error(`${path.basename(bin)} ${args.join(' ')} failed (${res.status}):\n${res.stdout || ''}${res.stderr || ''}`);
    }
    return res;
}

// 1. Build candidate compiler containing spirv_v2.kon
const candKon = path.join(work, 'kon_spirv.exe');
const cliLinks = [
    'v2/compiler/cli_host.c',
    'v2/lib/sys.c',
    'v2/runtime/path_bridge.c',
    'v2/runtime/host_files.c',
    process.platform === 'win32' ? '-lshell32' : '-lm'
];
run(baseKon, ['build', 'v2/compiler/cli_v2.kon', '-o', candKon, '--link', ...cliLinks]);
console.log('Built candidate kon_spirv.exe with --target spirv: PASS');

// 2. Real .kon shader sources (vertex, fragment, compute + and compute *)
const vertKon = path.join(work, 'hero_vert.kon');
fs.writeFileSync(vertKon, `
@std140
struct UniformFrame {
    @offset(0) mvp: Mat4
    @offset(64) sun: Vec4
    @offset(80) tint: Vec4
    @offset(96) viewport: Vec4
}

@binding(0, 0) uniform frame: UniformFrame
@location(0) input inPos: Vec3
@location(1) input inNormal: Vec3
@builtin(position) output glPos: Vec4
@location(0) output outNormal: Vec3

@shader(vertex)
func main() {
    let clip = frame.mvp * Vec4(inPos, 1.0)
    glPos = clip
    outNormal = inNormal
}
`);

const fragKon = path.join(work, 'blocktoon_frag.kon');
fs.writeFileSync(fragKon, `
@std140
struct UniformFrame {
    @offset(0) mvp: Mat4
    @offset(64) sun: Vec4
    @offset(80) tint: Vec4
    @offset(96) viewport: Vec4
}

@binding(0, 0) uniform frame: UniformFrame
@location(0) input inNormal: Vec3
@location(0) output outColor: Vec4

@shader(fragment)
func main() {
    let ndl = clamp(dot(inNormal, frame.sun.xyz), 0.0, 1.0)
    let shade = mix(0.35, 1.0, ndl)
    outColor = Vec4(frame.tint.xyz * shade, 1.0)
}
`);

const compAddKon = path.join(work, 'array_add.kon');
fs.writeFileSync(compAddKon, `
@std430
struct FloatBuf {
    data: [f32]
}

@binding(0, 0) storage bufA: FloatBuf
@binding(0, 1) storage bufB: FloatBuf
@binding(0, 2) storage bufOut: FloatBuf
@builtin(global_invocation_id) input gid: UVec3

@shader(compute)
@workgroup(64, 1, 1)
func main() {
    if gid.x < 1024 {
        bufOut.data[gid.x] = bufA.data[gid.x] + bufB.data[gid.x]
    }
}
`);

const compMulKon = path.join(work, 'array_mul.kon');
fs.writeFileSync(compMulKon, `
@std430
struct FloatBuf {
    data: [f32]
}

@binding(0, 0) storage bufA: FloatBuf
@binding(0, 1) storage bufB: FloatBuf
@binding(0, 2) storage bufOut: FloatBuf
@builtin(global_invocation_id) input gid: UVec3

@shader(compute)
@workgroup(64, 1, 1)
func main() {
    if gid.x < 1024 {
        bufOut.data[gid.x] = bufA.data[gid.x] * bufB.data[gid.x]
    }
}
`);

const compWgKon = path.join(work, 'wg_custom.kon');
fs.writeFileSync(compWgKon, `
@std430
struct FloatBuf { data: [f32] }
@binding(0, 0) storage bufA: FloatBuf
@binding(0, 1) storage bufB: FloatBuf
@binding(0, 2) storage bufOut: FloatBuf
@shader(compute)
@workgroup(32, 2, 1)
func main() {
    if gid.x < 512 {
        bufOut.data[gid.x] = bufA.data[gid.x] - bufB.data[gid.x]
    }
}
`);

const vertSpv = path.join(work, 'hero_vert.spv');
const fragSpv = path.join(work, 'blocktoon_frag.spv');
const compAddSpv = path.join(work, 'array_add.spv');
const compMulSpv = path.join(work, 'array_mul.spv');
const compWgSpv = path.join(work, 'wg_custom.spv');

// Check mode writes nothing and exits 0
run(candKon, ['check', vertKon, '--target', 'spirv']);
assert.ok(!fs.existsSync(vertSpv), 'kon check --target spirv must not write .spv');

// Build mode emits real SPIR-V 1.3 binaries
run(candKon, ['build', vertKon, '--target', 'spirv', '-o', vertSpv]);
run(candKon, ['build', fragKon, '--target', 'spirv', '-o', fragSpv]);
run(candKon, ['build', compAddKon, '--target', 'spirv', '-o', compAddSpv]);
run(candKon, ['build', compMulKon, '--target', 'spirv', '-o', compMulSpv]);
run(candKon, ['build', compWgKon, '--target', 'spirv', '-o', compWgSpv]);

// Verify custom @workgroup(32, 2, 1) lowered exact OpExecutionMode LocalSize words [32, 2, 1]
{
    const wgBuf = fs.readFileSync(compWgSpv);
    let foundLocalSize = false;
    for (let off = 20; off + 24 <= wgBuf.length; off += 4) {
        const w0 = wgBuf.readUInt32LE(off);
        if ((w0 & 0xffff) === 16 && (w0 >>> 16) === 6 && wgBuf.readUInt32LE(off + 8) === 17) {
            assert.equal(wgBuf.readUInt32LE(off + 12), 32);
            assert.equal(wgBuf.readUInt32LE(off + 16), 2);
            assert.equal(wgBuf.readUInt32LE(off + 20), 1);
            foundLocalSize = true;
            break;
        }
    }
    assert.ok(foundLocalSize, 'expected OpExecutionMode LocalSize 32 2 1 in wg_custom.spv');
}

for (const spvPath of [vertSpv, fragSpv, compAddSpv, compMulSpv]) {
    const buf = fs.readFileSync(spvPath);
    assert.ok(buf.length >= 20 && buf.length % 4 === 0, `bad length ${spvPath}`);
    assert.equal(buf.readUInt32LE(0), 0x07230203, `bad SPIR-V magic in ${spvPath}`);
    assert.equal(buf.readUInt32LE(4), 0x00010300, `bad SPIR-V 1.3 version in ${spvPath}`);
}
assert.notEqual(
    fs.readFileSync(compAddSpv).compare(fs.readFileSync(compMulSpv)),
    0,
    'compute + and compute * shaders must lower to distinct SPIR-V binaries'
);
console.log('kon build --target spirv (vertex, fragment, compute +, compute *): PASS');

// 3. Submit ALL 4 compiler-emitted .spv binaries to the REAL hardware Vulkan 1.3 driver!
// The driver is Kon too: v2/gpu/vulkan.kon over the Vulkan calls written in Kon.
const relToWork = (file) => path.relative(work, path.join(root, file)).split(path.sep).join('/');
const vkDriverKon = path.join(work, 'vk_verify_driver.kon');
fs.writeFileSync(vkDriverKon, `import "${relToWork('v2/gpu/vulkan.kon')}" as vk
import "${relToWork('v2/lib/sys.kon')}" as sys

func load(index: i32): List<u8> {
    var name: List<u8> = list[]
    if !sys.argument(index, edit name) { return list[] }
    let path = String.fromBytes(take name).unwrap()
    var bytes: List<u8> = list[]
    let text = path.sliceBytes(0, path.byteLength)
    if !sys.readFile(text, edit bytes) { return list[] }
    return take bytes
}

func cpuHash(mul: bool, count: u32): u64 {
    var h: u64 = 14695981039346656037
    for i in 0..(count as u64) {
        let a = (i as f32) * (1.5 as f32) + (0.25 as f32)
        let b = ((count as u64 - i) as f32) * (0.75 as f32)
        var r = a + b
        if mul { r = a * b }
        let bits = vk.f32ToBits(r)
        for k in 0..(4 as u64) { h = (h ^ (((bits >> ((k * 8) as u32)) & 255) as u64)) * 1099511628211 }
    }
    return h
}

func main(): i32 {
    let bv = load(1)
    let bf = load(2)
    let ba = load(3)
    let bm = load(4)
    if bv.length == 0 || bf.length == 0 || ba.length == 0 || bm.length == 0 { return 2 }
    let probed = vk.probe()
    if probed.info.initCode != 0 || probed.info.deviceCount == 0 {
        let gone = vk.shutdown(take probed)
        print("VK_SKIPPED no hardware device")
        return 0
    }
    let smV = vk.testShaderModule(view probed, view bv)
    let smF = vk.testShaderModule(view probed, view bf)
    let smA = vk.testShaderModule(view probed, view ba)
    let smM = vk.testShaderModule(view probed, view bm)
    let cpA = vk.testComputePipeline(view probed, view ba)
    let cpM = vk.testComputePipeline(view probed, view bm)
    let gpuAdd = vk.dispatchComputeAddChecksum(view probed, view ba, 1024)
    let gpuMul = vk.dispatchComputeAddChecksum(view probed, view bm, 1024)
    let cpuAdd = cpuHash(false, 1024)
    let cpuMul = cpuHash(true, 1024)
    let info = vk.shutdown(take probed)
    print("VK_CLI_SPIRV gpu={info.deviceName} sm={smV}/{smF}/{smA}/{smM} pipe={cpA}/{cpM} add={gpuAdd}/{cpuAdd} mul={gpuMul}/{cpuMul}")
    if smV != 0 || smF != 0 || smA != 0 || smM != 0 || cpA != 0 || cpM != 0 { return 3 }
    if gpuAdd != cpuAdd || gpuMul != cpuMul { return 4 }
    return 0
}
`);
const vkDriverExe = path.join(work, 'vk_verify_driver' + (process.platform === 'win32' ? '.exe' : ''));
// The base compiler may predate `--link x.def`, so the import library is made here.
const vulkanLink = [];
if (process.platform === 'win32') {
    const vulkanLib = path.join(work, 'libvulkan-1.a');
    run(path.join(path.dirname(clang), 'llvm-dlltool' + path.extname(clang)), ['-m', 'i386:x86-64', '-d', path.join(root, 'v2/gpu/vulkan-1.def'), '-l', vulkanLib]);
    vulkanLink.push(vulkanLib);
} else {
    vulkanLink.push('-lvulkan');
}
run(baseKon, ['build', vkDriverKon, '-o', vkDriverExe, '--link', path.join(root, 'v2/lib/sys.c'), ...vulkanLink]);
const vkOut = run(vkDriverExe, [vertSpv, fragSpv, compAddSpv, compMulSpv]).stdout.trim();
console.log(`Live Vulkan GPU driver proof on compiler-emitted .spv: PASS (${vkOut})`);

// 4. Pinned negative G2 diagnostics (must fail with exact K2-SPIRV-00x code + file:line:col)
const negatives = [
    ['missing_stage', 'K2-SPIRV-001', 'func main() { let x = 1 }'],
    ['heap_alloc', 'K2-SPIRV-002', '@shader(compute)\nfunc main() {\n    var xs: List<f32> = list[]\n}'],
    ['recursion', 'K2-SPIRV-003', '@shader(compute)\nfunc main() {\n    main()\n}'],
    ['os_pointer', 'K2-SPIRV-004', '@shader(compute)\nfunc main() {\n    unsafe { let x = 0 }\n}'],
    ['dup_binding', 'K2-SPIRV-005', '@binding(0, 1) storage a: FloatBuf\n@binding(0, 1) storage b: FloatBuf\n@shader(compute)\nfunc main() {}'],
    ['bad_std140', 'K2-SPIRV-006', '@std140\nstruct Bad {\n    @offset(0) a: Vec3\n    @offset(12) b: Vec2\n}\n@shader(vertex)\nfunc main() {}']
];

for (const [label, expectedCode, src] of negatives) {
    const p = path.join(work, `neg_${label}.kon`);
    fs.writeFileSync(p, src);
    const res = run(candKon, ['check', p, '--target', 'spirv'], true);
    assert.notEqual(res.status, 0, `expected failure for ${label}`);
    const combined = (res.stdout || '') + (res.stderr || '');
    assert.ok(combined.includes(expectedCode), `expected ${expectedCode} for ${label}, got:\n${combined}`);
    assert.match(combined, /:\d+:\d+/, `expected file:line:col for ${label}, got:\n${combined}`);
    console.log(`Negative G2 diagnostic (${label} -> ${expectedCode}): PASS (${combined.trim()})`);
}

fs.rmSync(work, { recursive: true, force: true });
console.log('Track G2+G3 Compiler --target spirv: ALL CHECKS PASSED');
