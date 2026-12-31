'use strict';

// Compiles Kon shaders with `kon build --target spirv` and writes their SPIR-V into one Kon module of functions
// returning the bytes, so a program carries its shaders without reading files (build_engine_spirv.js,
// v2/engine/pure_kon_3d/build_shaders.js). With check set it writes nothing and fails when the module differs
// from what the compiler produces now.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');

// shaders: [Kon function name, source path from the repository root]; target: the module's path from the root;
// intro: comment lines for the module's head.
function embed({ kon, shaders, target, intro, check }) {
    fs.mkdirSync(path.join(root, 'target'), { recursive: true });
    const work = fs.mkdtempSync(path.join(root, 'target/embed-spirv-'));
    let text = intro.map((line) => `// ${line}`.trimEnd()).join('\n') + `

func bytes_of(words: view List<u32>): List<u8> {
    var out: List<u8> = list[]
    for i in 0..words.length {
        let w = words[i]
        out.add((w & 255) as u8)
        out.add(((w >> 8) & 255) as u8)
        out.add(((w >> 16) & 255) as u8)
        out.add(((w >> 24) & 255) as u8)
    }
    return take out
}
`;
    for (const [name, source] of shaders) {
        const output = path.join(work, name + '.spv');
        const r = spawnSync(kon, ['build', source, '--target', 'spirv', '-o', output],
            { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120000 });
        assert.equal(r.status, 0, `${source}: ${r.stdout}${r.stderr}`);
        const bytes = fs.readFileSync(output);
        assert.equal(bytes.length % 4, 0, `${source}: not whole words`);
        assert.equal(bytes.readUInt32LE(0), 0x07230203, `${source}: SPIR-V magic`);
        const words = [];
        for (let at = 0; at < bytes.length; at += 4) words.push('0x' + bytes.readUInt32LE(at).toString(16).padStart(8, '0'));
        const lines = [];
        for (let i = 0; i < words.length; i += 10) lines.push('        ' + words.slice(i, i + 10).join(', '));
        text += `
// From ${source}: ${words.length} words.
pub func ${name}(): List<u8> {
    let words: List<u32> = list[
${lines.join(',\n')}]
    return bytes_of(view words)
}
`;
    }
    fs.rmSync(work, { recursive: true, force: true });
    const file = path.join(root, target);
    if (check) {
        const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : '';
        assert.equal(current, text, `${target} is stale: rebuild it from its shaders`);
        return `${target} matches the compiler's output for ${shaders.length} shaders`;
    }
    fs.writeFileSync(file, text);
    return `wrote ${target} (${shaders.length} shaders)`;
}

module.exports = { embed };
