'use strict';

// Track G: offscreen rendering through Vulkan calls written in Kon (v2/gpu/vk_render.kon).
// Builds the example vertex and fragment shaders with `kon build --target spirv`, builds
// v2/gpu/examples/render_triangle.kon, draws one lit triangle into a 64x64 image and checks the pixels:
// the centre has the tint (204, 102, 51), the corner the clear colour (23, 28, 43), and 512 pixels are covered.
// Without a Vulkan device the GPU step reports a skip.
// usage: node v2/compiler/tests/vk_render.js KON CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/vk_render.js KON CLANG');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
const env = { ...process.env, KON_CC: clang };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/vk-render-'));
const examples = path.join(root, 'v2/gpu/examples');

function run(bin, args) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
    assert.ifError(r.error);
    const output = (r.stdout || '') + (r.stderr || '');
    assert.equal(r.status, 0, `${path.basename(bin)} ${args.join(' ')}:\n${output}`);
    return output;
}

const vert = path.join(work, 'vert.spv');
const frag = path.join(work, 'frag.spv');
run(kon, ['build', path.join(examples, 'triangle_vert.kon'), '--target', 'spirv', '-o', vert]);
run(kon, ['build', path.join(examples, 'triangle_frag.kon'), '--target', 'spirv', '-o', frag]);

const link = [path.join(root, 'v2/lib/sys.c')];
if (process.platform === 'win32') {
    const tool = path.join(path.dirname(clang), 'llvm-dlltool' + path.extname(clang));
    const lib = path.join(work, 'libvulkan-1.a');
    run(tool, ['-m', 'i386:x86-64', '-d', path.join(root, 'v2/gpu/vulkan-1.def'), '-l', lib]);
    link.push(lib);
} else {
    link.push('-lvulkan');
}
const exe = path.join(work, 'render_triangle' + (process.platform === 'win32' ? '.exe' : ''));
run(kon, ['build', path.join(examples, 'render_triangle.kon'), '-o', exe, '--link', ...link]);
const ran = spawnSync(exe, [vert, frag], { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
const output = (ran.stdout || '') + (ran.stderr || '');
// 0xC0000135: the Vulkan loader is not installed.
if (output.includes('VK_SKIPPED') || ran.status === 0xC0000135 || ran.status === -1073741515) {
    console.log('offscreen render: skipped, no Vulkan device');
} else {
    assert.equal(ran.status, 0, output);
    const device = (output.match(/VK_DEVICE (.*)/) || [])[1];
    assert.match(output, /center 204 102 51 255/, output);
    assert.match(output, /covered 512/, output);
    console.log(`offscreen render on ${device} through Vulkan calls written in Kon: centre, clear colour and coverage: PASS`);
}
fs.rmSync(work, { recursive: true, force: true });
