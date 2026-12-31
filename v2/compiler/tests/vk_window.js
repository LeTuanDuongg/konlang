'use strict';

// Track G: a Windows window presenting Vulkan frames through calls written in Kon (v2/gpu/vk_window.kon).
// Builds the example shaders and v2/gpu/examples/window_triangle.kon, opens a 640x480 window for 60 frames of a
// turning triangle, and checks that all 60 were presented without a Vulkan error. Windows only; without a
// Vulkan device or loader it reports a skip.
// usage: node v2/compiler/tests/vk_window.js KON CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

if (process.platform !== 'win32') {
    console.log('window: skipped, Windows only');
    process.exit(0);
}
const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/vk_window.js KON CLANG');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
const env = { ...process.env, KON_CC: clang };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/vk-window-'));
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
const lib = path.join(work, 'libvulkan-1.a');
run(path.join(path.dirname(clang), 'llvm-dlltool' + path.extname(clang)), ['-m', 'i386:x86-64', '-d', path.join(root, 'v2/gpu/vulkan-1.def'), '-l', lib]);
const exe = path.join(work, 'window_triangle.exe');
run(kon, ['build', path.join(examples, 'window_triangle.kon'), '-o', exe, '--link', path.join(root, 'v2/lib/sys.c'), lib, '-luser32']);
const ran = spawnSync(exe, [vert, frag, '60'], { cwd: root, env, encoding: 'utf8', timeout: 120000 });
const output = (ran.stdout || '') + (ran.stderr || '');
// 0xC0000135: the Vulkan loader is not installed; 31-33: no instance, surface or presenting device.
if (ran.status === 0xC0000135 || ran.status === -1073741515 || /window failed 3[123]/.test(output)) {
    console.log('window: skipped, no Vulkan device that can present');
} else {
    assert.equal(ran.status, 0, output);
    const device = (output.match(/VK_DEVICE (.*)/) || [])[1];
    const shown = output.match(/presented (\d+) images (\d+) status 0/);
    assert.ok(shown && shown[1] === '60', output);
    console.log(`window on ${device} through Vulkan calls written in Kon: 60 frames presented from ${shown[2]} swapchain images: PASS`);
}
fs.rmSync(work, { recursive: true, force: true });
