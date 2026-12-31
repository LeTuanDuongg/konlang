'use strict';

// X5.1: shader modules and generics (docs/v3/language/SHADER_MODULES.md).
//  1. Every `pub func` of fixtures/spirv_modules/cases.kon becomes a compute shader that calls it: generic functions and
//     structs, interface bounds, const generics, `view` and `edit` arguments, one helper on several buffers, enums and
//     `match`, functions passed as arguments, `for`, fixed arrays, the gradient of a `@diff` function. Each module passes v2/gpu/spirv_check.kon.
//  2. On a Vulkan device each runs over 1,024 random elements, and the same functions run on the CPU: the results are the
//     same bits. Where the CPU would stop, the element stays 0. Without a device this step reports a skip.
//  3. A shader may import another shader's file.
//  4. What is not lowered is refused at its place, and no module is written.
//  5. spirv_check.kon refuses modules with a planted fault in a call, a store, a value or a pointer.
// usage: node v2/compiler/tests/spirv_modules.js KON CLANG
// spec: 26.56/entry-point, 26.56/generics, 26.56/borrows, 26.56/what-is-not-a-value, 26.56/enums, 26.56/traps
// spec: 26.56/everything-else-is-k2-spirv-010-at
// spec: 26.56/until-this-change-the-receiver-of-a
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/spirv_modules.js KON CLANG');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/spirv-modules-'));
const env = { ...process.env, KON_CC: clang };
const exe = name => path.join(work, name + (process.platform === 'win32' ? '.exe' : ''));
const rel = file => path.relative(work, path.join(root, file)).split(path.sep).join('/');

function start(bin, args) {
    return new Promise((done, failed) => {
        const child = spawn(bin, args, { cwd: root, env, windowsHide: true, timeout: 240000 });
        let output = '';
        child.stdout.on('data', data => { output += data; });
        child.stderr.on('data', data => { output += data; });
        child.on('error', failed);
        child.on('close', status => done({ status, output }));
    });
}
async function run(bin, args, status = 0) {
    const r = await start(bin, args);
    assert.equal(r.status, status, `${path.basename(bin)} ${args.join(' ')}:\n${r.output}`);
    return r.output;
}
// Three at a time: each is a short build, and other work shares the machine.
async function each(items, task) {
    const queue = [...items];
    await Promise.all([0, 1, 2].slice(0, Number(process.env.KON_TEST_LANES || 3)).map(async () => { while (queue.length) await task(queue.shift()); }));
}
function write(name, text) {
    const file = path.join(work, name);
    fs.writeFileSync(file, text);
    return file;
}

const casesFile = 'v2/compiler/tests/fixtures/spirv_modules/cases.kon';
const cases = [...fs.readFileSync(path.join(root, casesFile), 'utf8').matchAll(/^pub func (\w+)\(i: u64/gm)].map(m => m[1]);
const COUNT = 1024;
const SEED = 10500;

const shaderText = name => `import "${rel(casesFile)}" as c
@compute(64, 1, 1)
func main(gid: u32, a: ViewSlice<f32>, b: ViewSlice<f32>, out: EditSlice<f32>) {
    var o = take out
    let i = gid as u64
    if i < o.length { o[i] = c.${name}(i, a, b) }
}
`;
// The CPU traps where \`outside\` indexes past its array, so the driver does not call it there.
const driverText = () => `import "${rel(casesFile)}" as c
import "${rel('v2/gpu/vk_compute.kon')}" as vk
import "${rel('v2/lib/sys.kon')}" as sys

@wraps
func random(state: edit u64): f32 {
    state = state * 6364136223846793005 + 1442695040888963407
    return (((state >> 40) % 4096) as i32 - 2048) as f32 * (0.125 as f32)
}
func bits(x: f32): u32 {
    var one: List<f32> = list[x]
    var out: u32 = 0
    unsafe { out = *(one.data() as *u32) }
    return out
}
func same(name: str, got: view List<f32>, want: view List<f32>): bool {
    for i in 0..want.length {
        if bits(got[i]) != bits(want[i]) {
            print("DIFFERENT {name} at {i}: GPU {got[i]} CPU {want[i]}")
            return false
        }
    }
    print("SAME {name} {want.length}")
    return true
}
func main(): i32 {
    let opened = vk.open()
    if opened.isErr() {
        print("VK_SKIPPED")
        return 0
    }
    let gpu = (take opened).unwrap()
    print("VK_DEVICE {gpu.name}")
    var state: u64 = ${SEED}
    var a: List<f32> = list[]
    var b: List<f32> = list[]
    for i in 0..(${COUNT} as u64) {
        a.add(random(edit state))
        b.add(random(edit state))
    }
    let count = a.length
    var inputs: List<List<f32>> = list[]
    inputs.add(a.clone())
    inputs.add(b.clone())
    var good = true
${cases.map((name, at) => `    if true {
        var file: List<u8> = list[]
        var spirv: List<u8> = list[]
        if !sys.argument(${at + 1}, edit file) || !sys.readFileAt(view file, edit spirv) { return 2 }
        var want: List<f32> = list[]
        for i in 0..count { ${name === 'outside'
        ? `if i % 5 == 4 { want.add(0.0 as f32) } else { want.add(c.${name}(i, a.slice(0, count), b.slice(0, count))) }`
        : `want.add(c.${name}(i, a.slice(0, count), b.slice(0, count)))`} }
        let ran = vk.run(view gpu, view spirv, view inputs, count, ((count + 63) / 64) as u32)
        if ran.isErr() {
            print("FAILED ${name}")
            good = false
        } else {
            let got = (take ran).unwrap()
            if !same("${name}", view got, view want) { good = false }
        }
    }
`).join('')}
    vk.close(take gpu)
    if !good { return 1 }
    return 0
}
`;

const lib = 'v2/compiler/tests/fixtures/spirv_modules/blocks.kon';
const body = (line, more = '') => `import "${rel(lib)}" as k
${more}
@compute(64, 1, 1)
func main(gid: u32, a: ViewSlice<f32>, b: ViewSlice<f32>, out: EditSlice<f32>) {
    var o = take out
    let i = gid as u64
    if i < o.length {
        ${line}
    }
}
`;
// name, text, what the message says, and the line it points at
const refusals = [
    ['captures', body('let g = b[i]\n        let f = capture(g) func(x: f32): f32 => x + g\n        o[i] = f(a[i])'), /captures nothing/, 9],
    ['chosen', body('var f = half\n        if a[i] > b[i] { f = double }\n        o[i] = f(a[i])',
        'func half(x: f32): f32 { return x * (0.5 as f32) }\nfunc double(x: f32): f32 { return x + x }'), /name while compiling/, 9],
    ['recursive', body('o[i] = down(a[i], half)',
        'func half(x: f32): f32 { return x * (0.5 as f32) }\nfunc down(x: f32, f: Func<f32, f32>): f32 {\n    if x < (1.0 as f32) { return x }\n    return down(f(x), f)\n}'),
    /recursively/, 5],
    ['list', body('let xs: List<f32> = list[a[i]]\n        o[i] = xs[0]'), /are values in a shader/, 8],
    ['narrow', body('let n = k.pick<u8>(true, 1, 2)\n        o[i] = n as f32'), /8- and 16-bit/, 8],
    ['text', body('let t = "abc"\n        o[i] = t.byteLength as f32'), /are values in a shader/, 8],
    ['generic_entry', '@compute(64, 1, 1)\nfunc main<T>(gid: u32, out: EditSlice<T>) where T: Copy { return }\n', /K2-ATTR-001/, 1],
];

// ---------- a SPIR-V module as instructions, to plant faults in ----------
function parse(file) {
    const bytes = fs.readFileSync(file);
    const words = [];
    for (let at = 0; at < bytes.length; at += 4) words.push(bytes.readUInt32LE(at));
    const ops = [];
    for (let at = 5; at < words.length;) {
        const count = words[at] >>> 16;
        ops.push({ op: words[at] & 0xffff, words: words.slice(at + 1, at + count) });
        at += count;
    }
    return { header: words.slice(0, 5), ops };
}
function save(name, m) {
    const words = [...m.header, ...m.ops.flatMap(o => [((o.words.length + 1) << 16 | o.op) >>> 0, ...o.words])];
    const bytes = Buffer.alloc(words.length * 4);
    words.forEach((w, i) => bytes.writeUInt32LE(w, i * 4));
    return write(name + '.spv', bytes);
}
const planted = [
    ['call_short', 'genericStructs', 'problem 23', m => { m.ops.find(o => o.op === 57 && o.words.length > 4).words.pop(); }],
    ['store_type', 'calmCalls', 'problem 20', m => {
        // A store of a parameter or loaded value stores a constant of another type instead.
        const typed = new Map(m.ops.filter(o => [55, 61, 129].includes(o.op)).map(o => [o.words[1], o.words[0]]));
        const store = m.ops.find(o => o.op === 62 && typed.has(o.words[1]));
        store.words[1] = m.ops.find(o => o.op === 43 && o.words[0] !== typed.get(store.words[1])).words[1];
    }],
    ['foreign_value', 'genericFunctions', 'problem 22', m => {
        // A function returns a value that a function before it loaded, of the right type.
        const loads = [];
        let result = 0;
        let before = [];
        for (const o of m.ops) {
            if (o.op === 54) {
                result = o.words[0];
                before = [...loads];
            }
            if (o.op === 61) loads.push(o.words);
            const foreign = o.op === 254 && before.find(words => words[0] === result);
            if (foreign) { o.words[0] = foreign[1]; return; }
        }
        assert.fail('no return to plant a value in');
    }],
    ['part_passed', 'editArguments', 'problem 21', m => {
        // An access chain handed to a function: SPIR-V passes whole variables only.
        const chains = m.ops.filter(o => o.op === 65);
        const variables = new Map(m.ops.filter(o => o.op === 59).map(o => [o.words[1], o.words[0]]));
        for (const [at, call] of m.ops.entries()) {
            if (call.op !== 57) continue;
            const slot = call.words.findIndex((w, i) => i > 2 && variables.has(w));
            const chain = slot > 0 && m.ops.slice(0, at).find(o => chains.includes(o) && o.words[0] === variables.get(call.words[slot]));
            if (chain) { call.words[slot] = chain.words[1]; return; }
        }
        assert.fail('no call to plant a pointer in');
    }],
];

async function main() {
    const checker = exe('check_spirv');
    const vulkan = [];
    if (process.platform === 'win32') {
        const library = path.join(work, 'libvulkan-1.a');
        await run(path.join(path.dirname(clang), 'llvm-dlltool' + path.extname(clang)),
            ['-m', 'i386:x86-64', '-d', path.join(root, 'v2/gpu/vulkan-1.def'), '-l', library]);
        vulkan.push(library);
    } else vulkan.push('-lvulkan');

    // 1 and 2.
    const spv = name => path.join(work, name + '.spv');
    const other = write('other.kon', `import "${path.basename(write('shared.kon', shaderText('ranges').replace('func main', 'pub func half(x: f32): f32 { return x * (0.5 as f32) }\n@compute(64, 1, 1)\nfunc main').replace('@compute(64, 1, 1)\npub', 'pub')))}" as t
@compute(64, 1, 1)
func main(gid: u32, a: ViewSlice<f32>, out: EditSlice<f32>) {
    var o = take out
    let i = gid as u64
    if i < o.length { o[i] = t.half(a[i]) }
}
`);
    const builds = [
        ...cases.map(name => ['build', write(name + '.kon', shaderText(name)), '--target', 'spirv', '-o', spv(name)]),
        ['build', path.join(root, 'v2/gpu/examples/check_spirv.kon'), '-o', checker, '--link', path.join(root, 'v2/lib/sys.c')],
        ['build', write('driver.kon', driverText()), '-o', exe('driver'), '--link', path.join(root, 'v2/lib/sys.c'), ...vulkan],
        ['build', other, '--target', 'spirv', '-o', spv('other')],
    ];
    await each(builds.reverse(), args => run(kon, args));
    const checked = await run(checker, [...cases, 'other'].map(spv));
    assert.equal((checked.match(/: ok SPIR-V 1\.3 /g) || []).length, cases.length + 1, checked);
    // Khronos spirv-val too, when it is found (SPIRV_VAL, or the Android NDK's).
    const sdk = path.join(process.env.LOCALAPPDATA || '', 'Android/Sdk/ndk');
    const ndk = fs.existsSync(sdk) ? fs.readdirSync(sdk).map(v => path.join(sdk, v, 'shader-tools/windows-x86_64/spirv-val.exe')) : [];
    const spirvVal = [process.env.SPIRV_VAL, ...ndk].find(p => p && fs.existsSync(p));
    if (spirvVal) await each([...cases, 'other'], name => run(spirvVal, ['--target-env', 'vulkan1.1', spv(name)]));
    console.log(`Khronos spirv-val: ${spirvVal ? 'accepts them all' : 'not found, not run'}`);
    console.log(`Shader modules: ${cases.length} shaders over a generic library, and one that imports another shader's file, are valid SPIR-V 1.3: PASS`);

    const ran = await start(exe('driver'), cases.map(spv));
    if (ran.output.includes('VK_SKIPPED') || ran.status === 0xC0000135 || ran.status === -1073741515) {
        console.log('GPU check: skipped, no Vulkan device');
    } else {
        assert.equal(ran.status, 0, ran.output);
        for (const name of cases) assert.ok(ran.output.includes(`SAME ${name} ${COUNT}`), `${name}:\n${ran.output}`);
        console.log(`GPU check on ${/VK_DEVICE (.*)/.exec(ran.output)[1]}: ${cases.length} cases, ${COUNT} random elements each, the same bits as the CPU: PASS`);
    }

    // 4.
    await each(refusals, async ([name, text, says, line]) => {
        const output = await run(kon, ['build', write(name + '.kon', text), '--target', 'spirv', '-o', spv(name)], 3);
        assert.match(output, says, `${name}: ${output}`);
        if (line) assert.ok(output.includes(`${name}.kon:${line}:`), `${name} at line ${line}: ${output}`);
        assert.ok(!fs.existsSync(spv(name)), `${name} must not write a module`);
    });
    console.log(`Shader modules: ${refusals.length} refusals pinned (${refusals.map(r => r[0]).join(', ')}): PASS`);

    // 5.
    for (const [name, from, expected, plant] of planted) {
        const m = parse(spv(from));
        plant(m);
        const output = await run(checker, [save('planted_' + name, m)], 1);
        assert.ok(output.includes(expected), `${name}: ${output}`);
    }
    console.log(`SPIR-V type check: ${planted.length} planted faults refused (${planted.map(p => p[0]).join(', ')}): PASS`);
    fs.rmSync(work, { recursive: true, force: true });
}
main().catch(error => {
    console.error(error);
    process.exit(1);
});
