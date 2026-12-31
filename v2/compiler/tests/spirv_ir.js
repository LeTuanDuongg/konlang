'use strict';

// Track G: compute shaders written in ordinary Kon, lowered from the typed IR (v2/compiler/spirv_ir_v2.kon).
//  1. `kon build --target spirv` lowers two `@compute` shaders; `kon check --target spirv` writes nothing.
//  2. On a Vulkan device, each shader runs over 1,000 elements and its output must equal the CPU's bit for bit.
//     Without a device this step reports a skip.
//  3. Shapes this slice does not lower are refused with K2-SPIRV-010 at the right place.
//  4. The drawing shaders v2/gpu/examples/lit_vert.kon and lit_frag.kon (structs, Vec3/Vec4/Mat4, calls into
//     shader.kon and into lit_frame.kon) build as Vertex and Fragment modules; render_lit.kon draws with them and
//     compares two lit triangles with the same lighting function run on the CPU. A uniform block std140 does not
//     allow is refused at its field.
//  5. Textures: tex_vert.kon and tex_frag.kon (Texture2D parameters, sample2d, texel, FragCoord) are drawn by
//     render_textured.kon and every RGBA32F pixel must equal the CPU's bit for bit.
//  6. Every module built here passes v2/gpu/spirv_check.kon's structural check (spirv-val is optional); broken
//     modules are rejected.
//     A trap (integer division by zero) inside a called function ends the invocation on the GPU.
//  7. Texture misuse is refused with K2-SPIRV-010 at its place.
// usage: node v2/compiler/tests/spirv_ir.js KON CLANG
// spec: 26.48/compute-x-y-z-function-a-compute
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/spirv_ir.js KON CLANG');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/spirv-ir-'));
const env = { ...process.env, KON_CC: clang };

function run(bin, args, status = 0) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
    assert.ifError(r.error);
    const output = (r.stdout || '') + (r.stderr || '');
    assert.equal(r.status, status, `${path.basename(bin)} ${args.join(' ')}:\n${output}`);
    return output;
}
function shader(name, text) {
    const file = path.join(work, name + '.kon');
    fs.writeFileSync(file, text);
    return file;
}

const add = shader('add', `@compute(64, 1, 1)
func main(gid: u32, a: ViewSlice<f32>, b: ViewSlice<f32>, out: EditSlice<f32>) {
    var o = take out
    let i = gid as u64
    if i < o.length {
        o[i] = a[i] + b[i] * (2.0 as f32)
    }
}
`);
const mix = shader('mix', `@compute(64, 1, 1)
func main(gid: u32, a: ViewSlice<f32>, b: ViewSlice<f32>, out: EditSlice<f32>) {
    var o = take out
    let i = gid as u64
    if i >= o.length { return }
    var acc: f32 = 0.0 as f32
    var k: u32 = 0
    while k < 4 {
        acc = acc + a[i] * (k as f32)
        k = k + 1
    }
    if b[i] > a[i] { acc = acc - b[i] } else { acc = acc + b[i] }
    let q: i32 = (b[i] as i32) / 3
    o[i] = acc + (q as f32)
}
`);

// spec: 10.2/compute-x-y-z-each-1-to
// 1. Build and check.
const addSpv = path.join(work, 'add.spv');
const mixSpv = path.join(work, 'mix.spv');
run(kon, ['check', add, '--target', 'spirv']);
assert.ok(!fs.existsSync(addSpv), 'check must not write a module');
run(kon, ['build', add, '--target', 'spirv', '-o', addSpv]);
run(kon, ['build', mix, '--target', 'spirv', '-o', mixSpv]);
for (const file of [addSpv, mixSpv]) {
    const bytes = fs.readFileSync(file);
    assert.equal(bytes.readUInt32LE(0), 0x07230203, 'SPIR-V magic');
    assert.equal(bytes.readUInt32LE(4), 0x00010300, 'SPIR-V 1.3');
    let localSize = null;
    for (let at = 20; at + 4 <= bytes.length;) {
        const word = bytes.readUInt32LE(at);
        const count = word >>> 16;
        if ((word & 0xffff) === 16 && bytes.readUInt32LE(at + 8) === 17) {
            localSize = [bytes.readUInt32LE(at + 12), bytes.readUInt32LE(at + 16), bytes.readUInt32LE(at + 20)];
        }
        if (count === 0) break;
        at += count * 4;
    }
    assert.deepEqual(localSize, [64, 1, 1], 'OpExecutionMode LocalSize from @compute');
}
console.log('Kon compute shaders: built from the typed IR, SPIR-V 1.3, LocalSize from @compute: PASS');

// 2. Run on the GPU against the CPU. The driver is Kon too: v2/gpu/vk_compute.kon calls the Vulkan loader itself.
const rel = (file) => path.relative(work, path.join(root, file)).split(path.sep).join('/');
const driver = path.join(work, 'driver.kon');
fs.writeFileSync(driver, `import "${rel('v2/gpu/vk_compute.kon')}" as vk
import "${rel('v2/lib/sys.kon')}" as sys

func file(index: i32): List<u8> {
    var name: List<u8> = list[]
    if !sys.argument(index, edit name) { return list[] }
    let path = String.fromBytes(take name).unwrap()
    var bytes: List<u8> = list[]
    let text = path.sliceBytes(0, path.byteLength)
    if !sys.readFile(text, edit bytes) { return list[] }
    return take bytes
}

func main(): i32 {
    if !vk.layout_ok() {
        print("struct layouts differ from C")
        return 5
    }
    let add = file(1)
    let mix = file(2)
    if add.length == 0 || mix.length == 0 { return 2 }
    let count: u64 = 1000
    var a: List<f32> = list[]
    var b: List<f32> = list[]
    for i in 0..count {
        a.add((i as f32) * (1.5 as f32) + (0.25 as f32))
        b.add(((count - i) as f32) * (0.75 as f32))
    }
    let opened = vk.open()
    if opened.isErr() {
        let code = (take opened).unwrapError()
        print("VK_SKIPPED no device ({code})")
        return 0
    }
    let gpu = (take opened).unwrap()
    print("VK_DEVICE {gpu.name}")
    var inputs: List<List<f32>> = list[]
    inputs.add(take a)
    inputs.add(take b)
    let groups = ((count + 63) / 64) as u32
    let got_add = vk.run(view gpu, view add, view inputs, count, groups)
    let got_mix = vk.run(view gpu, view mix, view inputs, count, groups)
    vk.close(take gpu)
    if got_add.isErr() || got_mix.isErr() {
        print("dispatch failed")
        return 3
    }
    let out_add = (take got_add).unwrap()
    let out_mix = (take got_mix).unwrap()
    var same_add: u64 = 0
    var same_mix: u64 = 0
    for i in 0..count {
        let ai = inputs[0][i]
        let bi = inputs[1][i]
        let want_add = ai + bi * (2.0 as f32)
        if out_add[i] == want_add { same_add += 1 }
        var acc: f32 = 0.0 as f32
        var k: u32 = 0
        while k < 4 {
            acc = acc + ai * (k as f32)
            k = k + 1
        }
        if bi > ai { acc = acc - bi } else { acc = acc + bi }
        let q: i32 = (bi as i32) / 3
        if out_mix[i] == acc + (q as f32) { same_mix += 1 }
    }
    print("add {same_add}/{count} mix {same_mix}/{count}")
    if same_add != count || same_mix != count { return 1 }
    return 0
}
`);
const driverExe = path.join(work, 'driver' + (process.platform === 'win32' ? '.exe' : ''));
const vulkanLink = [];
if (process.platform === 'win32') {
    // An import library for vulkan-1.dll, made from the function list in v2/gpu/vulkan-1.def.
    const tool = path.join(path.dirname(clang), 'llvm-dlltool' + path.extname(clang));
    const lib = path.join(work, 'libvulkan-1.a');
    run(tool, ['-m', 'i386:x86-64', '-d', path.join(root, 'v2/gpu/vulkan-1.def'), '-l', lib]);
    vulkanLink.push(lib);
} else {
    vulkanLink.push('-lvulkan');
}
run(kon, ['build', driver, '-o', driverExe, '--link', path.join(root, 'v2/lib/sys.c'), ...vulkanLink]);
const ran = spawnSync(driverExe, [addSpv, mixSpv], { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
const gpu = (ran.stdout || '') + (ran.stderr || '');
// 0xC0000135: the Vulkan loader is not installed.
if (gpu.includes('VK_SKIPPED') || ran.status === 0xC0000135 || ran.status === -1073741515) {
    console.log('GPU check: skipped, no Vulkan device');
} else {
    assert.equal(ran.status, 0, gpu);
    const device = (gpu.match(/VK_DEVICE (.*)/) || [])[1];
    assert.match(gpu, /add 1000\/1000 mix 1000\/1000/, gpu);
    console.log(`GPU check on ${device}, through Vulkan calls written in Kon: both shaders match the CPU bit for bit over 1,000 elements: PASS`);
}

// spec: 10.2/gpu-shaders-target-spirv
// 3. Refusals: each with its place.
const refusals = [
    ['recursion', `@compute(64, 1, 1)
func main(gid: u32, out: EditSlice<f32>) {
    var o = take out
    let i = gid as u64
    if i < o.length { o[i] = twice(1.0 as f32) }
}
func twice(x: f32): f32 {
    if x > (100.0 as f32) { return x }
    return twice(x * (2.0 as f32))
}
`, '9:12'],
    ['narrow', `@compute(64, 1, 1)
func main(gid: u32, out: EditSlice<u16>) {
    var o = take out
    let i = gid as u64
    if i < o.length { o[i] = 1 }
}
`, '2:21'],
    ['two', `@compute(64, 1, 1)
func main(gid: u32, out: EditSlice<f32>) { return }
@compute(64, 1, 1)
func other(gid: u32, out: EditSlice<f32>) { return }
`, ''],
];
for (const [name, text, at] of refusals) {
    const file = shader(name, text);
    const output = run(kon, ['build', file, '--target', 'spirv', '-o', path.join(work, name + '.spv')], 3);
    assert.ok(output.includes('K2-SPIRV-010'), `${name}: ${output}`);
    if (at) assert.ok(output.includes(`${name}.kon:${at}`), `${name} at ${at}: ${output}`);
    assert.ok(!fs.existsSync(path.join(work, name + '.spv')), `${name} must not write a module`);
}
console.log(`Kon compute shaders: ${refusals.length} refusals pinned (recursion, 16-bit elements, two entry points): PASS`);
// spec: 10.2/vertex-and-fragment-the-first-parameter-is, 10.2/vec2-vec3-vec4-and-mat4-of-v2
// 4. Drawing shaders.
const examples = path.join(root, 'v2/gpu/examples');
const litVert = path.join(work, 'lit_vert.spv');
const litFrag = path.join(work, 'lit_frag.spv');
run(kon, ['build', path.join(examples, 'lit_vert.kon'), '--target', 'spirv', '-o', litVert]);
run(kon, ['build', path.join(examples, 'lit_frag.kon'), '--target', 'spirv', '-o', litFrag]);
function executionModel(file) {
    const bytes = fs.readFileSync(file);
    for (let at = 20; at + 4 <= bytes.length;) {
        const word = bytes.readUInt32LE(at);
        if ((word & 0xffff) === 15) return bytes.readUInt32LE(at + 4);
        if ((word >>> 16) === 0) break;
        at += (word >>> 16) * 4;
    }
    return -1;
}
assert.equal(executionModel(litVert), 0, 'lit_vert is a Vertex module');
assert.equal(executionModel(litFrag), 4, 'lit_frag is a Fragment module');
console.log('Kon drawing shaders: lit_vert.kon and lit_frag.kon built as Vertex and Fragment modules: PASS');
const renderExe = path.join(work, 'render_lit' + (process.platform === 'win32' ? '.exe' : ''));
run(kon, ['build', path.join(examples, 'render_lit.kon'), '-o', renderExe, '--link', path.join(root, 'v2/lib/sys.c'), ...vulkanLink]);
const drawn = spawnSync(renderExe, [litVert, litFrag], { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
const drawnText = (drawn.stdout || '') + (drawn.stderr || '');
if (drawnText.includes('VK_SKIPPED') || drawn.status === 0xC0000135 || drawn.status === -1073741515) {
    console.log('Drawing check: skipped, no Vulkan device');
} else {
    assert.equal(drawn.status, 0, drawnText);
    assert.match(drawnText, /failures 0/, drawnText);
    console.log(`Drawing check: two lit triangles drawn by the Kon shaders match the same lighting on the CPU: PASS (${drawnText.match(/left .*/)[0]}; ${drawnText.match(/right .*/)[0]})`);
}
const badBlock = shader('bad_block', `struct Vec3 implements Copy {
    x: f32
    y: f32
    z: f32
}
struct Vec4 implements Copy {
    x: f32
    y: f32
    z: f32
    w: f32
}
struct Light implements Copy {
    direction: Vec3
    colour: Vec3
}
struct In implements Copy {
    normal: Vec3
}
@fragment
func main(input: In, light: Light): Vec4 {
    return Vec4 { x: light.colour.x, y: light.colour.y, z: light.colour.z, w: 1.0 as f32 }
}
`);
const badOutput = run(kon, ['build', badBlock, '--target', 'spirv', '-o', path.join(work, 'bad_block.spv')], 3);
assert.ok(badOutput.includes('K2-SPIRV-010') && badOutput.includes('std140') && badOutput.includes('bad_block.kon:14:5'), badOutput);
console.log('Kon drawing shaders: a uniform block std140 does not allow is refused at its field: PASS');

// 5. Textures. tex_vert.kon and tex_frag.kon read two Texture2D parameters (bindings 1 and 2 after the uniform
//    block), the fragment shader through tex_paint.kon's paint(), which takes the textures as parameters, uses
//    FragCoord, shifts and compound assignment. render_textured.kon draws them into an RGBA32F target and compares
//    every pixel's floats, bit for bit, with paint() run on the CPU over the same texel bytes.
const texVert = path.join(work, 'tex_vert.spv');
const texFrag = path.join(work, 'tex_frag.spv');
run(kon, ['build', path.join(examples, 'tex_vert.kon'), '--target', 'spirv', '-o', texVert]);
run(kon, ['build', path.join(examples, 'tex_frag.kon'), '--target', 'spirv', '-o', texFrag]);
function opcodes(file) {
    const bytes = fs.readFileSync(file);
    const seen = new Set();
    for (let at = 20; at + 4 <= bytes.length;) {
        const word = bytes.readUInt32LE(at);
        seen.add(word & 0xffff);
        if ((word >>> 16) === 0) break;
        at += (word >>> 16) * 4;
    }
    return seen;
}
const fragOps = opcodes(texFrag);
for (const [code, name] of [[27, 'OpTypeSampledImage'], [88, 'OpImageSampleExplicitLod'], [95, 'OpImageFetch'], [103, 'OpImageQuerySizeLod'], [196, 'OpShiftLeftLogical']]) {
    assert.ok(fragOps.has(code), `tex_frag.spv lacks ${name}`);
}
assert.ok(opcodes(texVert).has(95), 'tex_vert.spv reads a texel');
const texExe = path.join(work, 'render_textured' + (process.platform === 'win32' ? '.exe' : ''));
run(kon, ['build', path.join(examples, 'render_textured.kon'), '-o', texExe, '--link', path.join(root, 'v2/lib/sys.c'), ...vulkanLink]);
const textured = spawnSync(texExe, [texVert, texFrag], { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
const texturedText = (textured.stdout || '') + (textured.stderr || '');
if (texturedText.includes('VK_SKIPPED') || textured.status === 0xC0000135 || textured.status === -1073741515) {
    console.log('Texture check: skipped, no Vulkan device');
} else {
    assert.equal(textured.status, 0, texturedText);
    assert.match(texturedText, /pixels 4096 bit-exact 4096 different 0/, texturedText);
    const device = (texturedText.match(/VK_DEVICE (.*)/) || [])[1];
    console.log(`Texture check on ${device}: sample2d, texel, FragCoord, a texture in the vertex stage: 4096/4096 RGBA32F pixels equal the CPU's bit for bit: PASS`);
}

// 6. Every module built here passes the structural check (v2/gpu/spirv_check.kon), and broken ones do not.
const checker = path.join(work, 'check_spirv' + (process.platform === 'win32' ? '.exe' : ''));
run(kon, ['build', path.join(examples, 'check_spirv.kon'), '-o', checker, '--link', path.join(root, 'v2/lib/sys.c')]);
const built = [addSpv, mixSpv, litVert, litFrag, texVert, texFrag];
const checked = run(checker, built);
assert.equal((checked.match(/: ok SPIR-V 1\.3 /g) || []).length, built.length, checked);
const good = fs.readFileSync(texFrag);
const broken = [
    ['magic', Buffer.concat([Buffer.from([0, 0, 0, 0]), good.subarray(4)]), 'problem 2'],
    ['truncated', good.subarray(0, good.length - 4), 'problem 18'],
    ['overrun', (() => { const b = Buffer.from(good); b.writeUInt16LE(0xffff, 22); return b; })(), 'problem 5'],
    ['bound', (() => { const b = Buffer.from(good); b.writeUInt32LE(2, 12); return b; })(), 'problem 7']
];
for (const [name, bytes, expect] of broken) {
    const file = path.join(work, `broken_${name}.spv`);
    fs.writeFileSync(file, bytes);
    const out = run(checker, [file], 1);
    assert.ok(out.includes(expect), `${name}: ${out}`);
}
console.log(`SPIR-V structural check: ${built.length} lowered modules pass; a wrong magic, a function cut off, an instruction running past the end and a too-small id bound are rejected: PASS`);

// 6b. A trap inside a called function (integer division by zero) ends the invocation, as the entry's own traps
//     do: the helper returns a null value with OpReturnValue (OpReturn there would be invalid SPIR-V, which an
//     Intel driver crashed on) and every call checks the Private trap flag.
const trap = shader('trap', `@compute(64, 1, 1)
func main(gid: u32, a: ViewSlice<f32>, b: ViewSlice<f32>, out: EditSlice<f32>) {
    var o = take out
    let i = gid as u64
    if i < o.length { o[i] = ratio(a[i] as i32, (b[i] as i32) % 7) + (1.0 as f32) }
}
func ratio(x: i32, y: i32): f32 { return (x / y) as f32 }
`);
const trapSpv = path.join(work, 'trap.spv');
run(kon, ['build', trap, '--target', 'spirv', '-o', trapSpv]);
assert.match(run(checker, [trapSpv]), /: ok SPIR-V 1\.3 /);
const trapDriver = path.join(work, 'trap_driver.kon');
fs.writeFileSync(trapDriver, `import "${rel('v2/gpu/vk_compute.kon')}" as vk
import "${rel('v2/lib/sys.kon')}" as sys

func main(): i32 {
    var name: List<u8> = list[]
    if !sys.argument(1, edit name) { return 2 }
    var spirv: List<u8> = list[]
    if !sys.readFileAt(view name, edit spirv) { return 2 }
    let count: u64 = 1000
    var a: List<f32> = list[]
    var b: List<f32> = list[]
    for i in 0..count {
        a.add((i as f32) * (1.5 as f32) + (0.25 as f32))
        b.add(((count - i) as f32) * (0.75 as f32))
    }
    let opened = vk.open()
    if opened.isErr() {
        print("VK_SKIPPED")
        return 0
    }
    let gpu = (take opened).unwrap()
    var inputs: List<List<f32>> = list[]
    inputs.add(a.clone())
    inputs.add(b.clone())
    let ran = vk.run(view gpu, view spirv, view inputs, count, ((count + 63) / 64) as u32)
    vk.close(take gpu)
    if ran.isErr() { return 3 }
    let out = (take ran).unwrap()
    var trapped: u64 = 0
    var same: u64 = 0
    for i in 0..count {
        let y = (b[i] as i32) % 7
        if y == 0 {
            if out[i] == (0.0 as f32) { trapped += 1 }
        } else if out[i] == (((a[i] as i32) / y) as f32) + (1.0 as f32) { same += 1 }
    }
    print("trapped {trapped} same {same}")
    return 0
}
`);
const trapExe = path.join(work, 'trap_driver' + (process.platform === 'win32' ? '.exe' : ''));
run(kon, ['build', trapDriver, '-o', trapExe, '--link', path.join(root, 'v2/lib/sys.c'), ...vulkanLink]);
const trapRun = spawnSync(trapExe, [trapSpv], { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
const trapText = (trapRun.stdout || '') + (trapRun.stderr || '');
if (trapText.includes('VK_SKIPPED') || trapRun.status === 0xC0000135 || trapRun.status === -1073741515) {
    console.log('Trap check: skipped, no Vulkan device');
} else {
    assert.equal(trapRun.status, 0, trapText);
    const [, trappedCount, sameCount] = trapText.match(/trapped (\d+) same (\d+)/).map(Number);
    assert.ok(trappedCount > 0 && trappedCount + sameCount === 1000, trapText);
    console.log(`Trap in a called function: valid SPIR-V; ${trappedCount} invocations dividing by zero ended, the other ${sameCount} match the CPU: PASS`);
}

// 7. Texture refusals, each at its place.
const shaderLib = rel('v2/gpu/shader.kon');
const texRefusals = [
    ['tex_local', 'let t = atlas', '7:'],
    ['tex_field', 'let w = atlas.width', '7:'],
    ['tex_made', 'let c2 = s.sample2d(pick(atlas), input.uv)', '7:'],
];
for (const [name, line, at] of texRefusals) {
    const file = shader(name, `import "${shaderLib}" as s
struct In implements Copy {
    uv: s.Vec2
}
@fragment
func main(input: In, atlas: s.Texture2D, other: s.Texture2D): s.Vec4 {
    ${line}
    return s.sample2d(atlas, input.uv)
}
func pick(t: s.Texture2D): s.Texture2D { return t }
func look(t: s.Texture2D): s.Vec4 { return s.texel(t, 0, 0) }
`);
    const output = run(kon, ['build', file, '--target', 'spirv', '-o', path.join(work, name + '.spv')], 3);
    assert.ok(output.includes('K2-SPIRV-010'), `${name}: ${output}`);
    assert.ok(output.includes(`${name}.kon:${at}`), `${name} at ${at}: ${output}`);
}
// One helper given two textures is lowered once for each (X5.1; it used to be refused).
const twoTextures = shader('tex_two', `import "${shaderLib}" as s
struct In implements Copy {
    uv: s.Vec2
}
@fragment
func main(input: In, atlas: s.Texture2D, other: s.Texture2D): s.Vec4 { return s.add4(look(atlas), look(other)) }
func look(t: s.Texture2D): s.Vec4 { return s.texel(t, 0, 0) }
`);
const twoSpv = path.join(work, 'tex_two.spv');
run(kon, ['build', twoTextures, '--target', 'spirv', '-o', twoSpv]);
assert.match(run(checker, [twoSpv]), /: ok SPIR-V 1\.3 bound \d+ instructions \d+ functions 3/);
const placeRefusals = [
    // KonRender-NG M1 lets compute shaders read textures; a buffer of booleans stays refused.
    ['bool_compute', `import "${shaderLib}" as s
@compute(64, 1, 1)
func main(gid: u32, flags: ViewSlice<bool>, out: EditSlice<f32>) { return }
`, '3:21', 'storage buffers'],
    ['coord_vertex', `import "${shaderLib}" as s
struct In implements Copy {
    at: s.FragCoord
}
struct Out implements Copy {
    position: s.Vec4
}
@vertex
func main(input: In): Out { return Out { position: s.vec4(0.0 as f32, 0.0 as f32, 0.0 as f32, 1.0 as f32) } }
`, '3:5', 'FragCoord'],
    ['tex_block', `import "${shaderLib}" as s
struct Block implements Copy {
    tint: s.Vec4
    atlas: s.Texture2D
}
struct In implements Copy {
    uv: s.Vec2
}
@fragment
func main(input: In, block: Block): s.Vec4 { return block.tint }
`, '', 'Texture2D'],
];
for (const [name, text, at, word] of placeRefusals) {
    const file = shader(name, text);
    const output = run(kon, ['build', file, '--target', 'spirv', '-o', path.join(work, name + '.spv')], 3);
    assert.ok(output.includes('K2-SPIRV-010') && output.includes(word), `${name}: ${output}`);
    if (at) assert.ok(output.includes(`${name}.kon:${at}`), `${name} at ${at}: ${output}`);
    assert.ok(!fs.existsSync(path.join(work, name + '.spv')), `${name} must not write a module`);
}
console.log(`Kon texture shaders: ${texRefusals.length + placeRefusals.length} refusals pinned (a texture copied, its fields, a texture made by a call, a buffer of booleans in a compute shader, FragCoord in a vertex shader, a texture inside a uniform block): PASS`);
fs.rmSync(work, { recursive: true, force: true });
