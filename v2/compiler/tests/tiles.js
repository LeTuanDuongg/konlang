'use strict';

// X5.3: GPU tile programs and `@autotune` (spec 26.58, docs/v3/language/GPU_TILES.md).
//  1. `kon build` writes one module for each tile size; v2/gpu/spirv_check.kon and Khronos spirv-val accept them.
//  2. On a Vulkan device the matrix product and turn.kon (transposed, mapped, total, a branch on a sum) give the CPU's bits
//     for random matrices of six shapes (seed 10520) in every size the device can run, and so does the usual shader.
//  3. tune() names the size with the least time, refuses a shader whose result differs, and one that fits no device.
//     Without a device 2 and 3 report a skip.
//  4. What could make the threads of a tile part ways, or two groups race, is refused at its place.
// With `--bench` it only prints the times of the product against the usual shader (256, 512 and 1024 numbers a side).
// usage: node v2/compiler/tests/tiles.js KON CLANG [--bench]
// spec: 26.58/autotune-sizes, 26.58/meaning, 26.58/one-way-for-all, 26.58/vk-tune
// spec: 26.58/mistakes-in-the-attribute-or-the-signature, 26.48/autotune-4-8-16-gpu-tile-program
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, mode] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/tiles.js KON CLANG [--bench]');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/tiles-'));
const env = { ...process.env, KON_CC: clang };
const exe = name => path.join(work, name + (process.platform === 'win32' ? '.exe' : ''));
const fixture = name => path.join(__dirname, 'fixtures/tiles', name + '.kon');
const lib = path.relative(work, path.join(root, 'v2/gpu/tile.kon')).split(path.sep).join('/');

function start(bin, args) {
    return new Promise((done, failed) => {
        const child = spawn(bin, args, { cwd: root, env, windowsHide: true, timeout: 240000 });
        let output = '';
        child.stdout.on('data', data => { output += data; });
        child.stderr.on('data', data => { output += data; });
        child.on('error', failed);
        child.on('close', status => done({ status, output: output.replaceAll('\r', '') }));
    });
}
async function run(bin, args, status = 0) {
    const r = await start(bin, args);
    assert.equal(r.status, status, `${path.basename(bin)} ${args.join(' ')}:\n${r.output}`);
    return r.output;
}
// Three at a time (or KON_TEST_LANES): each is a short build, and other work shares the machine.
async function each(items, task) {
    const queue = [...items];
    await Promise.all(Array.from({ length: Number(process.env.KON_TEST_LANES || 3) }, async () => { while (queue.length) await task(queue.shift()); }));
}

const program = (body, more = '', head = '@autotune(4, 8)\nfunc main<const N: u64>(t: tile.Program<N>, a: ViewSlice<f32>, out: EditSlice<f32>)') => `import "${lib}" as tile
${more}
${head} {
    var to = take out
    let shape = tile.Shape { rows: 8, columns: 8 }
    let own = t.load(a, shape, 0, 0)
    ${body}
}
`;
const plainHead = '@compute(64, 1, 1)\nfunc main(gid: u32, a: ViewSlice<f32>, out: EditSlice<f32>)';
// name, text, what the message says, the line it points at
const REFUSED = [
    ['reads_output', program('t.store(t.filled(to[0]), edit to, shape, 0, 0)'), 'writes with `t.store`', 8],
    ['writes_itself', program('to[t.group() as u64] = t.total(own)'), 'writes with `t.store`', 8],
    ['stops_alone', program('t.store(own.mapped(cut), edit to, shape, 0, 0)',
        'func cut(x: f32): f32 {\n    let table: [f32; 2] = [1.0 as f32, 2.0 as f32]\n    return table[x as u32]\n}'), 'may not stop', 2],
    ['stops_deeper', program('t.store(own.mapped(outer), edit to, shape, 0, 0)',
        'func inner(x: f32): f32 { return (10 / (x as i32)) as f32 }\nfunc outer(x: f32): f32 { return inner(x) + x }'), 'may not stop', 3],
    ['captures', program('let g = a[0]\n    t.store(own.mapped(capture(g) func(x: f32): f32 => x + g), edit to, shape, 0, 0)'), 'expected `Func<f32, f32>`', 9],
    ['number_of_a_tile', program('to[0] = own.mine'), '', 8],
    ['ordinary_shader', `import "${lib}" as tile\n${plainHead} {\n    let t = tile.program<4>(gid)\n    var to = take out\n    t.store(t.dot(t.filled(a[0]), t.filled(a[1])), edit to, tile.Shape { rows: 8, columns: 8 }, 0, 0)\n}\n`,
        'tiles are for the function `@autotune` stands before', 0],
    ['two_shaders', program('t.store(own, edit to, shape, 0, 0)') + plainHead.replace('main', 'other') + ' { return }\n', 'has no other shader', 0],
    ['two_programs', program('t.store(own, edit to, shape, 0, 0)') + program('t.store(own, edit to, shape, 0, 0)').split('\n').slice(2).join('\n').replace('main', 'other'),
        'has no other shader', 0],
    ['size_3', program('return', '', '@autotune(3)\nfunc main<const N: u64>(t: tile.Program<N>, a: ViewSlice<f32>, out: EditSlice<f32>)'), 'powers of two from 2 to 32', 3],
    ['size_64', program('return', '', '@autotune(8, 64)\nfunc main<const N: u64>(t: tile.Program<N>, a: ViewSlice<f32>, out: EditSlice<f32>)'), 'powers of two from 2 to 32', 3],
    ['order', program('return', '', '@autotune(8, 4)\nfunc main<const N: u64>(t: tile.Program<N>, a: ViewSlice<f32>, out: EditSlice<f32>)'), 'from small to large', 3],
    ['no_sizes', program('return', '', '@autotune\nfunc main<const N: u64>(t: tile.Program<N>, a: ViewSlice<f32>, out: EditSlice<f32>)'), 'powers of two', 3],
    ['not_generic', '@autotune(4)\nfunc main(gid: u32, out: EditSlice<f32>) { return }\n', 'stands before a tile program', 1],
    ['no_program', '@autotune(4)\nfunc main<const N: u64>(gid: u32, out: EditSlice<f32>) { return }\n', 'first parameter is the tile program', 1],
    ['a_number', program('return', '', '@autotune(4)\nfunc main<const N: u64>(t: tile.Program<N>, a: ViewSlice<f32>, k: f32, out: EditSlice<f32>)'), 'takes buffers', 3],
    ['on_struct', '@autotune(4)\nstruct P implements Copy {\n    x: f32\n}\n', 'stands before a tile program', 1],
];

async function main() {
    const checker = exe('check_spirv');
    let vulkan = '-lvulkan';
    if (process.platform === 'win32') {
        vulkan = path.join(work, 'libvulkan-1.a');
        await run(path.join(path.dirname(clang), 'llvm-dlltool' + path.extname(clang)),
            ['-m', 'i386:x86-64', '-d', path.join(root, 'v2/gpu/vulkan-1.def'), '-l', vulkan]);
    }
    const sys = path.join(root, 'v2/lib/sys.c');
    const files = [2, 4, 8, 16, 32].map(n => path.join(work, `multiply.${n}.spv`))
        .concat([4, 8, 16].map(n => path.join(work, `turn.${n}.spv`)), path.join(work, 'plain.spv'));
    await each([
        ['build', fixture('driver'), '--release', '-o', exe('driver'), '--link', sys, '--link', vulkan],
        ['build', path.join(root, 'v2/gpu/examples/check_spirv.kon'), '-o', checker, '--link', sys],
        ...['multiply', 'turn', 'plain'].map(name => ['build', fixture(name), '--target', 'spirv', '-o', path.join(work, name + '.spv')]),
    ], args => run(kon, args));
    if (mode === '--bench') {
        console.log((await run(exe('driver'), ['bench', ...files])).trim());
        return;
    }

    // 1. One valid module for each size.
    assert.deepEqual(fs.readdirSync(work).filter(f => f.endsWith('.spv')).sort(), files.map(f => path.basename(f)).sort());
    const checked = await run(checker, files);
    assert.equal((checked.match(/: ok SPIR-V 1\.3 /g) || []).length, files.length, checked);
    const sdk = path.join(process.env.LOCALAPPDATA || '', 'Android/Sdk/ndk');
    const ndk = fs.existsSync(sdk) ? fs.readdirSync(sdk).map(v => path.join(sdk, v, 'shader-tools/windows-x86_64/spirv-val.exe')) : [];
    const spirvVal = [process.env.SPIRV_VAL, ...ndk].filter(Boolean).find(f => fs.existsSync(f));
    if (spirvVal) for (const file of files) await run(spirvVal, ['--target-env', 'vulkan1.1', file]);
    console.log(`Tile programs: ${files.length} modules, one for each size, are valid SPIR-V 1.3 (Khronos spirv-val: ${spirvVal ? 'yes' : 'not found, not run'}): PASS`);

    // 2 and 3.
    const said = await run(exe('driver'), ['check', ...files]);
    if (said.includes('VK_SKIPPED')) console.log('GPU check: no Vulkan device, SKIPPED');
    else {
        assert.ok(said.includes('GOOD') && !said.includes('DIFFERENT'), said);
        const ran = Number(/RAN (\d+)/.exec(said)[1]);
        assert.ok(ran >= 12, said);
        const tuned = /TUNED (\d+)/.exec(said)[1];
        console.log(`GPU check on ${/VK_DEVICE (.*)/.exec(said)[1]}: ${ran} products and turned matrices have the CPU's bits; tune() chose ${tuned} for 96 numbers a side: PASS`);
        console.log('GPU check: tune() refuses a shader with another result, and a size the device cannot run: PASS');
    }

    // 4. Refusals; nothing is written.
    await each(REFUSED, async ([name, text, words, line]) => {
        const file = path.join(work, name + '.kon');
        fs.writeFileSync(file, text);
        const r = await start(kon, ['build', file, '--target', 'spirv', '-o', path.join(work, name + '.out.spv')]);
        assert.notEqual(r.status, 0, `${name}: accepted`);
        assert.ok(r.output.includes(words), `${name}: expected "${words}"\n${r.output}`);
        if (line) assert.ok(r.output.includes(`.kon:${line}:`), `${name}: expected line ${line}\n${r.output}`);
        assert.ok(!fs.readdirSync(work).some(f => f.startsWith(name + '.out')), `${name}: a module was written`);
    });
    console.log(`Tile programs: ${REFUSED.length} refusals pinned: PASS`);
}
main().then(() => fs.rmSync(work, { recursive: true, force: true })).catch(error => {
    console.error(error);
    process.exit(1);
});
