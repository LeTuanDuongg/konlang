'use strict';
// A function in a compute shader and on the CPU, over 1,000 pairs of numbers: gpu(tools, 'func value(a: f32, b: f32): f32 {...}').
// The module passes v2/gpu/examples/check_spirv.kon. Without a Vulkan device only that is checked.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({ run, kon, root, work, env }, text) => {
    const rel = file => path.relative(work, path.join(root, file)).split(path.sep).join('/');
    const write = (name, code) => { const file = path.join(work, name); fs.writeFileSync(file, code); return file; };
    const need = async (bin, args) => { const got = await run(bin, args); assert.equal(got.status, 0, `${path.basename(bin)} ${args.join(' ')}\n${got.output}`); return got.output; };
    const module = path.join(work, 'gpu.spv'), exe = path.join(work, 'gpu.exe'), checker = path.join(work, 'gpu-check.exe');
    await need(kon, ['build', write('gpu.kon', `${text}
@compute(64, 1, 1)
func main(gid: u32, a: ViewSlice<f32>, b: ViewSlice<f32>, out: EditSlice<f32>) {
    var o = take out
    let i = gid as u64
    if i < o.length { o[i] = value(a[i], b[i]) }
}
`), '--target', 'spirv', '-o', module]);
    await need(kon, ['build', path.join(root, 'v2/gpu/examples/check_spirv.kon'), '-o', checker, '--fast-dev', '--link', path.join(root, 'v2/lib/sys.c')]);
    assert.match(await need(checker, [module]), /: ok SPIR-V 1\.3 /);
    const driver = write('gpu-driver.kon', `import "${rel('v2/gpu/vk_compute.kon')}" as vk
import "${rel('v2/lib/sys.kon')}" as sys
${text}
func module(): List<u8> {
    var name: List<u8> = list[]
    if !sys.argument(1, edit name) { return list[] }
    let path = String.fromBytes(take name).unwrap()
    var bytes: List<u8> = list[]
    let words = path.sliceBytes(0, path.byteLength)
    if !sys.readFile(words, edit bytes) { return list[] }
    return take bytes
}
func main(): i32 {
    let code = module()
    var a: List<f32> = list[]
    var b: List<f32> = list[]
    for i in 0..1000 {
        a.add((i % 40) as f32 * (0.5 as f32) - (4.0 as f32))
        b.add((i / 40) as f32 - (3.0 as f32))
    }
    let opened = vk.open()
    if opened.isErr() {
        print("no device")
        return 0
    }
    let gpu = (take opened).unwrap()
    var inputs: List<List<f32>> = list[]
    inputs.add(take a)
    inputs.add(take b)
    let ran = vk.run(view gpu, view code, view inputs, 1000, 16)
    vk.close(take gpu)
    if ran.isErr() { return 3 }
    let out = (take ran).unwrap()
    var same: u64 = 0
    var sum: f32 = 0.0
    for i in 0..out.length {
        let want = value(inputs[0][i], inputs[1][i])
        if out[i] == want { same += 1 }
        sum += want
    }
    print("same {same} of 1000")
    if sum == 0.0 { return 4 }
    return 0
}
`);
    const link = process.platform === 'win32' ? path.join(work, 'libvulkan-1.a') : '-lvulkan';
    if (process.platform === 'win32') await need(path.join(path.dirname(env.KON_CC), 'llvm-dlltool.exe'), ['-m', 'i386:x86-64', '-d', path.join(root, 'v2/gpu/vulkan-1.def'), '-l', link]);
    await need(kon, ['build', driver, '-o', exe, '--link', path.join(root, 'v2/lib/sys.c'), link]);
    const ran = await run(exe, [module]);
    // 0xC0000135: the Vulkan loader is not installed.
    if (ran.status === 0xC0000135 || ran.status === -1073741515 || /no device/.test(ran.output)) return console.log('GPU: skipped, no Vulkan device');
    assert.equal(ran.status, 0, ran.output);
    assert.match(ran.output, /same 1000 of 1000/);
};
