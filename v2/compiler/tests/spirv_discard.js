'use strict';
// Queued spec 6, compiler half: s.discard() lowers to OpKill in a fragment shader and is refused elsewhere, and a
// shader with two uniform blocks of one struct type decorates that type once. Khronos spirv-val checks the modules
// when it is found (SPIRV_VAL, or the Android NDK's); the structural checks below run either way.
// usage: node v2/compiler/tests/spirv_discard.js KON CLANG
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/spirv_discard.js KON CLANG');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg) };
const here = path.join(__dirname, 'spirv_discard');
const work = fs.mkdtempSync(path.join(root, 'target/spirv-discard-'));

function run(bin, args) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 300000, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
}
function words(file) {
    const bytes = fs.readFileSync(file);
    const ops = [];
    for (let at = 20; at < bytes.length;) {
        const head = bytes.readUInt32LE(at);
        const count = head >>> 16;
        assert.ok(count > 0, 'zero-length instruction');
        const operands = [];
        for (let i = 1; i < count; i++) operands.push(bytes.readUInt32LE(at + i * 4));
        ops.push({ op: head & 0xffff, operands });
        at += count * 4;
    }
    return ops;
}
const sdk = path.join(process.env.LOCALAPPDATA || '', 'Android/Sdk/ndk');
const ndk = fs.existsSync(sdk) ? fs.readdirSync(sdk).map(v => path.join(sdk, v, 'shader-tools/windows-x86_64/spirv-val.exe')) : [];
const spirvVal = [process.env.SPIRV_VAL, ...ndk].find(p => p && fs.existsSync(p));
function validate(file) {
    if (!spirvVal) return false;
    const r = run(spirvVal, ['--target-env', 'vulkan1.2', file]);
    assert.equal(r.status, 0, `spirv-val ${file}:\n${r.output}`);
    return true;
}
let checks = 0;
const build = name => {
    const out = path.join(work, name + '.spv');
    return { r: run(kon, ['build', path.join(here, name + '.kon'), '--target', 'spirv', '-o', out]), out };
};

// Two pbr.Camera blocks: each (struct, member) has one Offset, and the struct one Block.
let { r, out } = build('two_cameras_frag');
assert.equal(r.status, 0, r.output);
let ops = words(out);
const offsets = new Set();
for (const o of ops.filter(o => o.op === 72 && o.operands[2] === 35)) {
    const key = o.operands[0] + ':' + o.operands[1];
    assert.ok(!offsets.has(key), `member ${key} has Offset twice`);
    offsets.add(key);
}
const blocks = ops.filter(o => o.op === 71 && o.operands[1] === 2).map(o => o.operands[0]);
assert.equal(new Set(blocks).size, blocks.length, 'a struct decorated Block twice');
assert.equal(ops.filter(o => o.op === 59 && o.operands[2] === 2).length, 2, 'two Uniform variables');
const validated = validate(out);
checks++;

// spec: 10.2/s-discard-in-a-fragment-shader-or
// s.discard() in a fragment shader and in a function it calls: OpKill, valid SPIR-V.
({ r, out } = build('cutout_frag'));
assert.equal(r.status, 0, r.output);
ops = words(out);
assert.equal(ops.filter(o => o.op === 252).length, 2, 'one OpKill in the entry and one in the helper');
validate(out);
checks++;

// In a vertex shader it is refused, at the call.
({ r } = build('discard_vert'));
assert.notEqual(r.status, 0, r.output);
assert.match(r.output, /s\.discard\(\) drops a pixel, so only a fragment shader may call it/);
assert.match(r.output, /discard_vert\.kon:13:5/);
checks++;

fs.rmSync(work, { recursive: true, force: true });
console.log(`spirv discard and uniform blocks: ${checks} checks passed; spirv-val ${validated ? 'ran' : 'not found, not run'}`);
