'use strict';

// KonRender-NG M1: the typed-IR SPIR-V backend's resources (docs/v3/roadmap/RENDER_NG.md).
//  1. The M1 proof shaders (v2/engine/render_ng/m1) build: a vertex shader, a fragment shader with four colour
//     targets, resources placed by @binding in two sets and a push-constant block, and a compute shader with a
//     UVec3 index, storage images of five formats, atomics, a uniform block and push constants. Each module is
//     checked structurally here (spirv-val is not installed): ids defined once and below the bound, no duplicate
//     type declarations, decorations on defined ids, and the descriptor sets, bindings, locations, storage classes
//     and instructions the sources ask for.
//  2. m1_gpu.kon runs both on a Vulkan device and compares every output bit for bit with the same Kon functions on
//     the CPU. Without a device it reports a skip.
//  3. Shapes this slice does not lower are refused with K2-SPIRV-010 (or the attribute check) at their place.
// usage: node v2/compiler/tests/spirv_ng.js KON CLANG
// spec: 26.48/vertex-fragment-function-a-drawing-shader, 26.48/binding-param-set-number-shader-where-a
// spec: 26.48/push-constant-param-shader-passes-a-struct
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/spirv_ng.js KON CLANG');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
const env = { ...process.env, KON_CC: clang };
const out = path.join(root, 'target/render_ng');
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/spirv-ng-'));

function run(bin, args, status = 0) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 300000, windowsHide: true });
    assert.ifError(r.error);
    const output = (r.stdout || '') + (r.stderr || '');
    if (status !== null) assert.equal(r.status, status, `${path.basename(bin)} ${args.join(' ')}:\n${output}`);
    return { output, status: r.status };
}

// ---------- a structural reader of SPIR-V ----------
function parse(file) {
    const bytes = fs.readFileSync(file);
    assert.equal(bytes.readUInt32LE(0), 0x07230203, 'magic');
    assert.equal(bytes.readUInt32LE(4), 0x00010300, 'SPIR-V 1.3');
    const bound = bytes.readUInt32LE(12);
    const ops = [];
    for (let at = 20; at < bytes.length;) {
        const head = bytes.readUInt32LE(at);
        const count = head >>> 16;
        assert.ok(count > 0 && at + count * 4 <= bytes.length, `instruction at byte ${at} overruns the module`);
        const words = [];
        for (let i = 1; i < count; i++) words.push(bytes.readUInt32LE(at + i * 4));
        ops.push({ op: head & 0xffff, words });
        at += count * 4;
    }
    return { bound, ops };
}
// Opcodes whose first operand is the result id (types, variables, constants, labels, functions).
const RESULT_FIRST = new Set([19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 32, 33, 248, 11]);
// Opcodes with (result type, result id).
function resultOf(o) {
    if (RESULT_FIRST.has(o.op)) return o.words[0];
    if ([41, 42, 43, 44, 45, 59, 54, 55, 57, 61, 65, 12, 80, 81, 95, 98, 100, 103, 104, 106, 88, 116, 234, 239, 245].includes(o.op)) return o.words[1];
    if (o.op >= 109 && o.op <= 200) return o.words[1];
    return null;
}
function check(file) {
    const m = parse(file);
    const defined = new Set();
    const typeKeys = new Set();
    for (const o of m.ops) {
        const id = resultOf(o);
        if (id !== null) {
            assert.ok(id > 0 && id < m.bound, `${path.basename(file)}: id ${id} outside bound ${m.bound}`);
            assert.ok(!defined.has(id), `${path.basename(file)}: id ${id} defined twice (op ${o.op})`);
            defined.add(id);
        }
        // Non-aggregate types must be unique.
        if ([19, 20, 21, 22, 23, 24, 25, 27, 32].includes(o.op)) {
            const key = o.op + ':' + o.words.slice(1).join(',');
            assert.ok(!typeKeys.has(key), `${path.basename(file)}: type declared twice (op ${o.op} ${o.words.slice(1)})`);
            typeKeys.add(key);
        }
    }
    for (const o of m.ops) {
        if (o.op === 71 || o.op === 72) assert.ok(defined.has(o.words[0]), `${path.basename(file)}: decoration on undefined id ${o.words[0]}`);
    }
    return m;
}
// The (set, binding) of every variable, and its storage class.
function resources(m) {
    const sets = new Map();
    const bindings = new Map();
    const classes = new Map();
    for (const o of m.ops) {
        if (o.op === 71 && o.words[1] === 34) sets.set(o.words[0], o.words[2]);
        if (o.op === 71 && o.words[1] === 33) bindings.set(o.words[0], o.words[2]);
        if (o.op === 59) classes.set(o.words[1], o.words[2]);
    }
    const out = [];
    for (const [id, binding] of bindings) out.push({ set: sets.get(id), binding, storage: classes.get(id) });
    return out.sort((a, b) => a.set - b.set || a.binding - b.binding);
}
const has = (m, op) => m.ops.some(o => o.op === op);

// ---------- 1. build and check ----------
const dir = path.join(root, 'v2/engine/render_ng/m1');
const spv = name => path.join(out, `m1_${name}.spv`);
for (const name of ['vert', 'frag', 'comp']) run(kon, ['build', path.join(dir, `m1_${name}.kon`), '--target', 'spirv', '-o', spv(name)]);
check(spv('vert'));
const frag = check(spv('frag'));
assert.deepEqual(resources(frag).map(r => `${r.set}.${r.binding}:${r.storage}`), ['0.0:2', '0.3:0', '1.0:0', '1.2:0'], 'fragment resources at their @binding');
assert.ok(frag.ops.some(o => o.op === 59 && o.words[2] === 9), 'a PushConstant variable');
const locations = frag.ops.filter(o => o.op === 71 && o.words[1] === 30).map(o => o.words[2]).sort();
assert.deepEqual(locations, [0, 1, 2, 3], 'four colour outputs at locations 0..3');
assert.ok(has(frag, 88) && has(frag, 95) && has(frag, 106), 'sampling (explicit lod), fetches and level queries');
const comp = check(spv('comp'));
assert.deepEqual(resources(comp).map(r => `${r.set}.${r.binding}:${r.storage}`), ['0.0:0', '0.1:0', '0.2:0', '0.3:0', '0.4:0', '0.5:0', '1.0:12', '1.1:2'],
    'compute resources at their @binding');
const formats = comp.ops.filter(o => o.op === 25 && o.words[6] === 2).map(o => o.words[7]).sort((a, b) => a - b);
assert.deepEqual(formats, [1, 2, 3, 4, 33], 'storage images Rgba32f, Rgba16f, R32f, Rgba8, R32ui');
assert.ok(has(comp, 234) && has(comp, 239), 'OpAtomicIAdd and OpAtomicUMax');
assert.ok(has(comp, 98) && has(comp, 99) && has(comp, 116), 'OpImageRead, OpImageWrite, OpQuantizeToF16');
// And through spirv_check.kon (v2/gpu), the structural check the engine's shaders pass.
const checker = path.join(out, 'check_spirv' + (process.platform === 'win32' ? '.exe' : ''));
run(kon, ['build', path.join(root, 'v2/gpu/examples/check_spirv.kon'), '-o', checker, '--link', path.join(root, 'v2/lib/sys.c')]);
const checked = run(checker, ['vert', 'frag', 'comp'].map(spv)).output;
assert.equal((checked.match(/: ok SPIR-V 1\.3/g) || []).length, 3, checked);
console.log('KonRender-NG M1 shaders: built, structurally checked, resources at their @binding, 4 MRT outputs, 5 storage formats, atomics: PASS');

// ---------- 2. on the GPU ----------
const exe = path.join(out, 'm1_gpu' + (process.platform === 'win32' ? '.exe' : ''));
run(kon, ['build', path.join(dir, 'm1_gpu.kon'), '-o', exe, '--link', path.join(root, 'v2/gpu/vulkan-1.def'), path.join(root, 'v2/lib/sys.c')]);
const ran = spawnSync(exe, [], { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
const gpuOut = (ran.stdout || '') + (ran.stderr || '');
if (gpuOut.includes('VK_SKIPPED') || ran.status === 0xC0000135 || ran.status === -1073741515) {
    console.log('M1 GPU check: skipped, no Vulkan device');
} else {
    assert.equal(ran.status, 0, gpuOut);
    const device = (gpuOut.match(/VK_DEVICE (.*)/) || [])[1];
    assert.match(gpuOut, /MRT 4096\/4096 pixels x 4 targets bit-exact/, gpuOut);
    assert.match(gpuOut, /storage images 240\/240 texels x 4 images/, gpuOut);
    assert.match(gpuOut, /all equal to CPU: true/, gpuOut);
    console.log(`M1 GPU check on ${device}: MRT + sampling + push constants (4096 px x 4 targets) and storage images + atomics (240 texels x 4 images, 17 counters) bit-exact vs CPU: PASS`);
}

// ---------- 3. refusals ----------
function refuse(name, text, pattern, line) {
    const file = path.join(work, name + '.kon');
    fs.writeFileSync(file, text.replace(/SHADER/g, '../../v2/gpu/shader.kon'));
    const r = run(kon, ['build', file, '--target', 'spirv', '-o', path.join(work, name + '.spv')], null);
    assert.notEqual(r.status, 0, `${name} must be refused:\n${r.output}`);
    assert.match(r.output, pattern, `${name}:\n${r.output}`);
    if (line) assert.match(r.output, new RegExp(`${name}\\.kon:${line}:`), `${name} at line ${line}:\n${r.output}`);
}
const fragHead = `import "SHADER" as s
struct In implements Copy {
    pos: s.FragCoord
}
struct U implements Copy {
    a: s.Vec4
}
`;
refuse('unknown_binding', fragHead + `@fragment
@binding("nothing", 0, 0)
func main(input: In, u: U): s.Vec4 { return u.a }
`, /K2-SPIRV-010: @binding and @push_constant name a parameter/, 10);
refuse('shared_slot', fragHead + `@fragment
@binding("u", 0, 1)
@binding("t", 0, 1)
func main(input: In, u: U, t: s.TextureF): s.Vec4 { return s.sampleF(t, s.vec2(u.a.x, u.a.y)) }
`, /K2-SPIRV-010: two resources of a shader share one \(set, binding\)/, 11);
refuse('missing_binding', fragHead + `@fragment
@binding("u", 0, 0)
func main(input: In, u: U, t: s.TextureF): s.Vec4 { return s.sampleF(t, s.vec2(u.a.x, u.a.y)) }
`, /K2-SPIRV-010: with @binding on a shader, every resource parameter needs its own/, 10);
refuse('fragment_write', fragHead + `@fragment
func main(input: In, out: EditSlice<u32>): s.Vec4 { return s.vec4(0.0 as f32, 0.0 as f32, 0.0 as f32, 1.0 as f32) }
`, /K2-SPIRV-010: a drawing shader reads storage buffers \(ViewSlice\)/, 9);
refuse('nine_outputs', fragHead + `struct Nine implements Copy {
    a: s.Vec4
    b: s.Vec4
    c: s.Vec4
    d: s.Vec4
    e: s.Vec4
    f: s.Vec4
    g: s.Vec4
    h: s.Vec4
    i: s.Vec4
}
@fragment
func main(input: In, u: U): Nine { return Nine { a: u.a, b: u.a, c: u.a, d: u.a, e: u.a, f: u.a, g: u.a, h: u.a, i: u.a } }
`, /K2-SPIRV-010: a fragment shader returns a Vec4 or a struct of 1 to 8 outputs/, 20);
refuse('store_to_texture', `import "SHADER" as s
@compute(8, 8, 1)
func main(id: s.UVec3, t: s.TextureF) {
    let v = s.texelF(t, 0, 0, 0)
    s.imageStore(t, 0, 0, v)
}
`, /K2-OVERLOAD-002: overload: no function of this name takes these arguments/, 5);
refuse('bad_set', fragHead + `@fragment
@binding("u", 9, 0)
func main(input: In, u: U): s.Vec4 { return u.a }
`, /attribute|K2-ATTR/i);
refuse('two_push', fragHead + `struct P implements Copy {
    x: s.Vec4
}
@fragment
@push_constant("u")
@push_constant("p")
func main(input: In, u: U, p: P): s.Vec4 { return u.a }
`, /attribute|K2-ATTR|one @push_constant/i);
console.log('KonRender-NG M1 refusals pinned (unknown @binding, shared slot, missing @binding, fragment writes, nine outputs, store to a texture, set 9, two push blocks): PASS');
fs.rmSync(work, { recursive: true, force: true });
