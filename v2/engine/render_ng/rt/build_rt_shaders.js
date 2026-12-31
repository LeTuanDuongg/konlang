'use strict';
// Builds the KonRender-AAA ray-query shaders (v2/engine/render_ng/rt/*_comp.kon, *_vert.kon, *_frag.kon) to
// target/render_ng/<name>.spv with `kon build --target spirv`. usage: node v2/engine/render_ng/rt/build_rt_shaders.js KON
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../../..');
const kon = path.resolve(process.argv[2] || '');
if (!process.argv[2]) throw new Error('usage: node v2/engine/render_ng/rt/build_rt_shaders.js KON');
const out = path.join(root, 'target/render_ng');
fs.mkdirSync(out, { recursive: true });
const sources = fs.readdirSync(__dirname).filter(n => /_(comp|vert|frag)\.kon$/.test(n)).map(n => path.join(__dirname, n));
const built = [];
for (const source of sources) {
    const target = path.join(out, path.basename(source, '.kon') + '.spv');
    const r = spawnSync(kon, ['build', source, '--target', 'spirv', '-o', target], { cwd: root, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`${path.basename(source)}:\n${r.stdout}${r.stderr}`);
    const validation = spawnSync(process.env.SPIRV_VAL || 'spirv-val', ['--target-env', 'vulkan1.2', target], { encoding: 'utf8', windowsHide: true });
    if ((process.env.SPIRV_VAL || validation.error?.code !== 'ENOENT') && validation.status !== 0)
        throw new Error(`${path.basename(source)}: ${validation.error || validation.stdout + validation.stderr}`);
    built.push(target);
}
module.exports = built;
if (require.main === module) console.log(`built ${built.length} ray-query shaders into target/render_ng`);
