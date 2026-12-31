'use strict';

// Track G4: the Kon-only toon voxel demo (v2/engine/pure_kon_3d/README.md).
//  1. The directory holds Kon, this test, the shader build script, a README and the PNG: no C, GLSL or HLSL.
//  2. The five shaders lower from the typed IR; shaders_spirv.kon is what the compiler makes now; every module
//     passes the structural SPIR-V check (v2/gpu/spirv_check.kon). spirv-val runs too when it is installed.
//  3. make_atlas.kon remakes assets/atlas.png byte for byte.
//  4. demo.kon at O0 and --release: terrain, ray-cast frame (RGBA32F) and outlined frame (RGBA8) on the GPU equal
//     the same Kon functions run on the CPU, bit for bit; the frame is saved as a PNG.
//  5. The window path presents 30 frames in a hidden window.
//  6. acct_run.js reports no live blocks; asan_run.js passes.
// Without a Vulkan device steps 4-6 report a skip.
// usage: node v2/engine/pure_kon_3d/test.js KON OWN_EMIT CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, emitterArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && emitterArg && clangArg, 'usage: node v2/engine/pure_kon_3d/test.js KON OWN_EMIT CLANG');
const kon = path.resolve(konArg);
const emitter = path.resolve(emitterArg);
const clang = path.resolve(clangArg);
const exe = process.platform === 'win32' ? '.exe' : '';
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/pure-kon-3d-'));
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_FILE;
delete env.KON_OWN_LIBRARY;

function run(bin, args, status = 0) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 300000, windowsHide: true, maxBuffer: 32 << 20 });
    assert.ifError(r.error);
    const output = (r.stdout || '') + (r.stderr || '');
    assert.equal(r.status, status, `${path.basename(bin)} ${args.join(' ')}:\n${output}`);
    return output;
}

// 1.
const dir = path.join(root, 'v2/engine/pure_kon_3d');
const files = fs.readdirSync(dir, { recursive: true }).map((f) => f.split(path.sep).join('/'));
const foreign = files.filter((f) => /\.(c|h|cc|cpp|glsl|hlsl|vert|frag|comp|spv)$/i.test(f));
assert.deepEqual(foreign, [], 'no C, GLSL, HLSL or prebuilt SPIR-V in pure_kon_3d');
const kinds = new Set(files.filter((f) => !fs.statSync(path.join(dir, f)).isDirectory() && f !== '.gitattributes').map((f) => path.extname(f)));
assert.deepEqual([...kinds].sort(), ['.js', '.kon', '.md', '.png'], `unexpected files: ${[...kinds]}`);
console.log(`pure_kon_3d sources: ${files.filter((f) => f.endsWith('.kon')).length} .kon files, no C/GLSL/HLSL: PASS`);

// 2.
console.log(run(process.execPath, ['v2/engine/pure_kon_3d/build_shaders.js', kon, '--check']).trim() + ': PASS');
const shaders = ['terrain', 'outline', 'voxel_vert', 'voxel_frag', 'present_frag'];
const modules = shaders.map((name) => {
    const out = path.join(work, name + '.spv');
    run(kon, ['build', `v2/engine/pure_kon_3d/${name}.kon`, '--target', 'spirv', '-o', out]);
    return out;
});
const checker = path.join(work, 'check_spirv' + exe);
run(kon, ['build', 'v2/gpu/examples/check_spirv.kon', '-o', checker, '--link', 'v2/lib/sys.c']);
const checked = run(checker, modules);
assert.equal((checked.match(/: ok SPIR-V 1\.3 /g) || []).length, modules.length, checked);
console.log(`demo shaders: ${modules.length} SPIR-V 1.3 modules pass the structural check: PASS`);
const val = spawnSync('spirv-val', ['--version'], { encoding: 'utf8' });
if (!val.error && val.status === 0) {
    for (const m of modules) run('spirv-val', ['--target-env', 'vulkan1.1', m]);
    console.log('demo shaders: Khronos spirv-val --target-env vulkan1.1: PASS');
} else {
    console.log('demo shaders: Khronos spirv-val is not installed here; not run');
}

// 3.
const maker = path.join(work, 'make_atlas' + exe);
const atlas = path.join(work, 'atlas.png');
run(kon, ['build', 'v2/engine/pure_kon_3d/make_atlas.kon', '-o', maker, '--link', 'v2/lib/sys.c']);
run(maker, [atlas]);
assert.ok(fs.readFileSync(atlas).equals(fs.readFileSync(path.join(dir, 'assets/atlas.png'))), 'assets/atlas.png differs from make_atlas.kon');
console.log('assets/atlas.png is what make_atlas.kon writes through std image.kon: PASS');

// 4.
const link = ['--link', 'v2/gpu/vulkan-1.def', '-luser32', 'v2/lib/sys.c'];
let device = null;
let skipped = false;
for (const [mode, flags] of [['O0', []], ['release', ['--release']]]) {
    const program = path.join(work, `demo_${mode}${exe}`);
    run(kon, ['build', 'v2/engine/pure_kon_3d/demo.kon', '-o', program, ...flags, ...link]);
    const png = path.join(work, `frame_${mode}.png`);
    const r = spawnSync(program, ['--png', png], { cwd: root, encoding: 'utf8', timeout: 300000, windowsHide: true });
    const out = (r.stdout || '') + (r.stderr || '');
    if (out.includes('VK_SKIPPED') || r.status === 0xC0000135 || r.status === -1073741515) {
        console.log(`demo (${mode}): skipped, no Vulkan device`);
        skipped = true;
        continue;
    }
    assert.equal(r.status, 0, out);
    assert.match(out, /PURE_KON_3D PASS: terrain=576\/576 frame=19200\/19200 outline=19200\/19200 land=\d+ sky=\d+ ink=\d+/, out);
    device = (out.match(/VK_DEVICE (.*)/) || [])[1];
    const bytes = fs.readFileSync(png);
    assert.equal(bytes.readUInt32BE(16), 160);
    assert.equal(bytes.readUInt32BE(20), 120);
    console.log(`demo (${mode}) on ${device}: ${out.match(/PURE_KON_3D PASS: (.*)/)[1]}: PASS`);
}

if (!skipped) {
    // 5.
    const program = path.join(work, `demo_release${exe}`);
    const shown = run(program, ['--window', '30', '--hidden']);
    assert.match(shown, /PURE_KON_3D WINDOW presented=30 swapImages=[2-8]/, shown);
    console.log(`demo window: ${shown.match(/presented=\d+ swapImages=\d+/)[0]}: PASS`);
    // 6.
    const acct = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, 'v2/engine/pure_kon_3d/demo.kon']);
    assert.match(acct, /demo\s+exit 0 .*live_blocks=0 live_bytes=0/, acct);
    console.log('demo acct_run: live_blocks=0 live_bytes=0: PASS');
    const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, 'v2/engine/pure_kon_3d/demo.kon']);
    assert.match(asan, /1 passed, 0 failed/, asan);
    console.log('demo asan_run: 1 passed, 0 failed: PASS');
}
fs.rmSync(work, { recursive: true, force: true });
console.log('Track G4 Kon-only toon voxel demo: ALL CHECKS PASSED');
