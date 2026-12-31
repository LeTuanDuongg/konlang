'use strict';
// node v2/engine/render_ng/phase1_test.js KON CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const out = path.join(root, 'target/render_ng');
const [compiler, cc] = process.argv.slice(2);
assert.ok(compiler && cc, 'usage: node v2/engine/render_ng/phase1_test.js KON CLANG');
const kon = path.resolve(compiler);
const env = { ...process.env, KON_CC: path.resolve(cc), VK_INSTANCE_LAYERS: 'VK_LAYER_KHRONOS_validation' };
fs.mkdirSync(path.join(out, 'shots'), { recursive: true });

function run(bin, args) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 900000, maxBuffer: 64 << 20 });
    assert.ifError(r.error);
    const output = r.stdout + r.stderr;
    assert.equal(r.status, 0, `${bin} exited ${r.status}\n${output}`);
    assert.doesNotMatch(output, /VUID-|Validation Error|ERROR \/ SPEC|VK_ERROR_LAYER_NOT_PRESENT/i);
    return output.trim();
}

console.log(run(process.execPath, [path.join(__dirname, 'build_shaders.js'), kon]));
for (const name of ['ddgi_trace', 'ddgi_update', 'ddgi_sample', 'mesh_cull', 'hiz']) {
    run(env.SPIRV_VAL || 'spirv-val', ['--target-env', 'vulkan1.2', path.join(out, name + '_comp.spv')]);
}
console.log('spirv-val Vulkan 1.2: 5 modules PASS');
for (const name of ['ddgi', 'rt_water', 'meshlets']) {
    const exe = path.join(out, name + '_test' + (process.platform === 'win32' ? '.exe' : ''));
    run(kon, ['build', path.join(__dirname, name + '_test.kon'), '--release', '-o', exe, '--link', 'v2/gpu/vulkan-1.def', 'v2/lib/sys.c']);
    const output = run(exe, []);
    assert.ok(output.includes(name === 'ddgi' ? 'DDGI PASS' : name + ' PASS'), output);
    console.log(output);
}
