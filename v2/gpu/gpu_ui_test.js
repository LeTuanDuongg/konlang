'use strict';
// The GPU widget renderer against the software one: node v2/gpu/gpu_ui_test.js <kon.exe> <clang.exe>
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/gpu/gpu_ui_test.js <kon.exe> <clang.exe>');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
const env = { ...process.env, KON_CC: clang };
env.PATH = path.dirname(clang) + path.delimiter + env.PATH;
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/gpu-ui-'));

function run(bin, args) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
    assert.ifError(r.error);
    assert.equal(r.status, 0, `${path.basename(bin)} ${args.join(' ')}:\n${r.stdout || ''}${r.stderr || ''}`);
}

const spv = ['ui_vert', 'ui_frag'].map((name) => {
    const out = path.join(work, name + '.spv');
    run(kon, ['build', path.join(root, 'v2/gpu/shaders', name + '.kon'), '--target', 'spirv', '-o', out]);
    return out;
});
const link = [path.join(root, 'v2/lib/sys.c')];
if (process.platform === 'win32') {
    const lib = path.join(work, 'libvulkan-1.a');
    const tool = path.join(path.dirname(clang), 'llvm-dlltool.exe');
    run(tool, ['-m', 'i386:x86-64', '-d', path.join(root, 'v2/gpu/vulkan-1.def'), '-l', lib]);
    link.push(lib);
} else {
    link.push('-lvulkan');
}
const exe = path.join(work, 'gpu_ui_test' + (process.platform === 'win32' ? '.exe' : ''));
run(kon, ['build', path.join(root, 'v2/gpu/gpu_ui_test.kon'), '-o', exe, '--link', ...link]);
const ran = spawnSync(exe, spv, { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
const output = (ran.stdout || '') + (ran.stderr || '');
// 0xC0000135: the Vulkan loader is not installed.
if (output.includes('VK_SKIPPED') || ran.status === 3221225781 || ran.status === -1073741515) {
    console.log('gpu ui renderer: skipped, no Vulkan device');
} else {
    assert.equal(ran.status, 0, output);
    console.log(`gpu ui renderer matches the software renderer: PASS (${output.trim().replace(/\r?\n/g, ', ')})`);
}
fs.rmSync(work, { recursive: true, force: true });
