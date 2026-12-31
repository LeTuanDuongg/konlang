'use strict';
// Builds every KonRender-NG shader (v2/engine/render_ng/shaders/*.kon and m1/m1_{vert,frag,comp}.kon) to
// target/render_ng/<name>.spv with `kon build --target spirv`; run as a program, also the ray-query ones (rt/). usage: node v2/engine/render_ng/build_shaders.js KON
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const kon = path.resolve(process.argv[2] || '');
if (!process.argv[2]) throw new Error('usage: node v2/engine/render_ng/build_shaders.js KON');
const out = path.join(root, 'target/render_ng');
fs.mkdirSync(out, { recursive: true });
const sources = fs.readdirSync(path.join(__dirname, 'shaders')).filter(n => n.endsWith('.kon')).map(n => path.join(__dirname, 'shaders', n));
for (const n of ['m1_vert', 'm1_frag', 'm1_comp']) sources.push(path.join(__dirname, 'm1', n + '.kon'));
const built = [];
for (const source of sources) {
    const target = path.join(out, path.basename(source, '.kon') + '.spv');
    const r = spawnSync(kon, ['build', source, '--target', 'spirv', '-o', target], { cwd: root, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`${path.basename(source)}:\n${r.stdout}${r.stderr}`);
    built.push(target);
}
module.exports = built;
if (require.main === module) {
    console.log(`built ${built.length} shaders into target/render_ng`);
    console.log(`built ${require('./rt/build_rt_shaders.js').length} ray-query shaders into target/render_ng`);
}
