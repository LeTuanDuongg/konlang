'use strict';
// node v2/engine/render_ng/pro_test.js KON OWN_EMIT CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const out = path.join(root, 'target/render_ng');
const [compiler, emit, cc] = process.argv.slice(2);
assert.ok(compiler && emit && cc, 'usage: node v2/engine/render_ng/pro_test.js KON OWN_EMIT CLANG');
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

const sdk = env.ANDROID_HOME || path.join(env.LOCALAPPDATA || '', 'Android/Sdk');
const ndk = path.join(sdk, 'ndk');
const validators = fs.existsSync(ndk) ? fs.readdirSync(ndk).sort().reverse().map(v =>
    path.join(ndk, v, 'shader-tools/windows-x86_64/spirv-val.exe')) : [];
env.SPIRV_VAL ||= validators.find(p => fs.existsSync(p)) || 'spirv-val';
env.VK_LAYER_PATH ||= path.join(sdk, 'emulator/lib64/vulkan/layers');
const manifest = path.join(env.VK_LAYER_PATH, 'VkLayer_khronos_validation.json');
assert.equal(JSON.parse(fs.readFileSync(manifest, 'utf8')).layer.name, env.VK_INSTANCE_LAYERS);

console.log(run(process.execPath, [path.join(__dirname, 'build_shaders.js'), kon]));
const modules = ['m1_vert.spv', 'm1_frag.spv', 'm1_comp.spv'];
for (const dir of ['shaders', 'rt']) {
    for (const name of fs.readdirSync(path.join(__dirname, dir))) {
        if (dir === 'rt' ? /_(comp|vert|frag)\.kon$/.test(name) : name.endsWith('.kon')) {
            modules.push(name.replace(/\.kon$/, '.spv'));
        }
    }
}
for (const file of modules) run(env.SPIRV_VAL, ['--target-env', 'vulkan1.2', path.join(out, file)]);
console.log(`spirv-val Vulkan 1.2: ${modules.length} modules PASS`);
const source = path.join(__dirname, 'pro_test.kon');
const exe = path.join(out, 'pro_test.exe');
run(kon, ['build', source, '--release', '-o', exe, '--link', 'v2/gpu/vulkan-1.def', 'v2/lib/sys.c']);
const result = run(exe, []);
console.log(result);
assert.match(result, /PRO PASS/);
const accounting = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', path.resolve(emit), env.KON_CC, path.relative(root, source)]);
console.log(accounting);
assert.match(accounting, /exit 0 .*live_blocks=0 live_bytes=0/);

// Build to a different path from the live window so a running demo does
// not lock the executable. Every view checks luminance range and geometry.
const lake = path.join(out, 'lake_test.exe');
run(kon, ['build', path.join(__dirname, 'pro_demo.kon'), '--release', '-o', lake, '--link', 'v2/gpu/vulkan-1.def', 'v2/lib/sys.c']);
const views = [];
for (let i = 0; i < 3; ++i) {
    const report = run(lake, [String(i + 1)]);
    assert.ok(report.includes(`Lake ${i} 1280x720 GPU mean`), report);
    console.log(report);
    const png = fs.readFileSync(path.join(out, 'shots', `lake_${i}.png`));
    assert.equal(png.readUInt32BE(16), 1280);
    assert.equal(png.readUInt32BE(20), 720);
    assert.ok(views.every(previous => !previous.equals(png)), 'repeated lake camera');
    views.push(png);
}
