'use strict';

// X5.4 `@multi` (spec 26.59, docs/v3/language/MULTI.md): one loop with a scalar, an 8-lane and a GPU body.
//  1. The compiler proves the bodies of the six functions of fixtures/multi/cases.kon equal. A driver runs every body
//     on the same random inputs of nine sizes (seed 10540): the same integers, floats the same on the CPU and within
//     1e-4 on the GPU; left alone, a Choice tries all bodies and settles. Without a Vulkan device the GPU body reports a skip.
//  2. A device that gives a wrong number, or breaks, is found out: the call still gives the right result.
//  3. Planted wrong SIMD bodies are refused by z3 (K2-MULTI-001), right ones written another way are accepted, and
//     without z3 those are refused.
//  4. What has no rule is refused at its place.
//  5. With `--check-overflow` the loop stops where a number does not fit and the lanes and the GPU wrap: whole numbers that
//     may not fit are refused by z3 unless `@wraps` says that they are meant to wrap, those that always fit are not.
// With `--bench` it prints the times of calls of mixed sizes, each body alone against the choice.
// usage: node v2/compiler/tests/multi.js KON CLANG Z3 [--bench]
// spec: 26.59/multi-stands-before-func-name-out-edit, 26.59/declared, 26.59/bodies, 26.59/proof, 26.59/choice
// spec: 26.59/refused, 26.48/multi-multi-0-0001-loop-over-lists
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, z3Arg, mode] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/multi.js KON CLANG Z3 [--bench]');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
const env = { ...process.env, KON_CC: clang, KON_Z3: path.resolve(z3Arg) };
for (const name of ['KON_OWN_FILE', 'KON_OWN_LIBRARY', 'KON_UNITS']) delete env[name];
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/multi-'));
const exe = name => path.join(work, name + (process.platform === 'win32' ? '.exe' : ''));
const fixture = name => path.join(__dirname, 'fixtures/multi', name + '.kon');

function start(bin, args, more = {}) {
    return new Promise((done, failed) => {
        const child = spawn(bin, args, { cwd: root, env: { ...env, ...more }, windowsHide: true, timeout: 600000 });
        let output = '';
        child.stdout.on('data', data => { output += data; });
        child.stderr.on('data', data => { output += data; });
        child.on('error', failed);
        child.on('close', status => done({ status, output: output.replaceAll('\r', '') }));
    });
}
async function run(bin, args, status = 0) {
    const r = await start(bin, args);
    assert.equal(r.status, status, `${path.basename(bin)} ${args.join(' ')}: exit ${r.status}\n${r.output}`);
    return r.output;
}
// Three at a time (or KON_TEST_LANES): other work shares the machine.
async function each(items, task) {
    const queue = [...items];
    await Promise.all(Array.from({ length: Number(process.env.KON_TEST_LANES || 3) }, async () => { while (queue.length) await task(queue.shift()); }));
}

const imports = 'import "std/simd.kon" as simd\nimport "std/multi.kon" as multi\n';
const two = 'out: edit List<u32>, a: view List<u32>, b: view List<u32>';
const average = (body, name = 'averageSimd', types = 'a: simd.U32x8, b: simd.U32x8') => `${imports}@multi
func average(${two}) {
    for i in 0..out.length { out[i] = (a[i] & b[i]) + ((a[i] ^ b[i]) >> 1) }
}
func ${name}(${types}): simd.U32x8 { return ${body} }
`;
// Hand-written bodies: the text, and whether it is right. z3 has to tell.
const SIMD = [
    ['same_form', 'a.and(b) + a.xor(b).shr(1)', true],
    ['other_form', 'a.and(b) + (a.or(b) - a.and(b)).shr(1)', true],
    ['round_up', 'a.or(b) - a.xor(b).shr(1)', false],
    ['overflows', '(a + b).shr(1)', false],
    ['wrong_count', 'a.and(b) + a.xor(b).shr(2)', false],
    ['one_lane', 'a.and(b) + a.xor(b.shuffle<0, 1, 2, 3, 4, 5, 7, 6>()).shr(1)', false],
];
const floats = body => `${imports}@multi
func least(out: edit List<f32>, a: view List<f32>, b: view List<f32>) {
    for i in 0..out.length {
        var x = a[i]
        if b[i] < x { x = b[i] }
        out[i] = x
    }
}
func leastSimd(a: simd.F32x8, b: simd.F32x8): simd.F32x8 { return ${body} }
`;
const FLOATS = [
    ['least', 'b.min(a)', true],
    // Differs for two zeros and for a NaN only.
    ['least_turned', 'a.min(b)', false],
];
const loop = (body, head = 'out: edit List<f32>, a: view List<f32>, k: f32', mark = '@multi') => `${imports}${mark}\nfunc f(${head}) {\n    ${body}\n}\n`;
const over = body => loop(`for i in 0..out.length {\n        ${body}\n    }`);
// name, text, what the message says, code, line
const REFUSED = [
    ['reads_out', over('out[i] = out[i] + a[i]'), '`out[i]` not at all', 'K2-ATTR-001', 0],
    ['neighbour', over('out[i] = a[i + 1]'), 'only as `a[i]`', 'K2-ATTR-001', 0],
    ['uses_index', over('out[i] = a[i] + i as f32'), 'uses its index only', 'K2-ATTR-001', 0],
    ['leaves', over('if a[i] > k { break }\n        out[i] = a[i]'), 'no `return`, `break` or `continue`', 'K2-ATTR-001', 0],
    ['not_last', over('out[i] = a[i]\n        let x = a[i]'), 'last thing of the loop', 'K2-ATTR-001', 0],
    ['two_loops', loop('for i in 0..out.length { out[i] = a[i] }\n    for i in 0..out.length { out[i] = a[i] }'), 'is one loop', 'K2-ATTR-001', 0],
    ['half', loop('for i in 0..a.length { out[i] = a[i] }'), 'is one loop', 'K2-ATTR-001', 0],
    ['no_import', '@multi\nfunc f(out: edit List<f32>, a: view List<f32>) {\n    for i in 0..out.length { out[i] = a[i] }\n}\n', 'needs `import', 'K2-ATTR-001', 1],
    ['doubles', loop('for i in 0..out.length { out[i] = a[i] }', 'out: edit List<f64>, a: view List<f64>'), 'of f32, i32 or u32', 'K2-ATTR-001', 0],
    ['a_view', loop('for i in 0..out.length { out[i] = a[i] }', 'out: view List<f32>, a: view List<f32>'), 'first the list it fills', 'K2-ATTR-001', 0],
    ['tolerance', loop('for i in 0..out.length { out[i] = a[i] }', undefined, '@multi("small")'), 'one tolerance', 'K2-ATTR-001', 3],
    ['on_struct', `${imports}@multi\nstruct P implements Copy {\n    x: f32\n}\n`, 'stands before a function that fills a list', 'K2-ATTR-001', 3],
    ['no_lanes', loop('for i in 0..out.length { out[i] = a[i] / b[i] }', 'out: edit List<i32>, a: view List<i32>, b: view List<i32>'), 'eight lanes have no form of this operator', 'K2-ATTR-001', 0],
    ['shape', average('a.and(b)', 'averageSimd', 'a: simd.U32x8, b: u32'), 'does not', 'K2', 0],
];
// Whole numbers in a build that checks for overflow: name, the loop's element, its type, whether every number fits.
const whole = (body, type) => loop(`for i in 0..out.length {\n        ${body}\n    }`, `out: edit List<${type}>, a: view List<${type}>, b: view List<${type}>, k: ${type}`);
const FITS = [
    ['sum', 'out[i] = a[i] + b[i]', 'u32', false],
    ['sum_signed', 'out[i] = a[i] + b[i]', 'i32', false],
    ['product', 'out[i] = a[i] * 3', 'i32', false],
    ['minus', 'out[i] = -a[i]', 'i32', false],
    ['steps', 'var x = a[i]\n        for round in 0..3 { x += 5 }\n        out[i] = x', 'u32', false],
    ['one_side', 'var x = a[i]\n        if x >= k { x = x - k } else { x = x - 1 }\n        out[i] = x', 'u32', false],
    ['wrong_way', 'var x = a[i]\n        if x < k { x = x - k }\n        out[i] = x', 'u32', false],
    ['average', 'out[i] = (a[i] & b[i]) + ((a[i] ^ b[i]) >> 1)', 'u32', true],
    ['halves', 'out[i] = (a[i] & 65535) * (b[i] & 65535)', 'u32', true],
    ['too_wide', 'out[i] = (a[i] & 65535) * (b[i] & 65535)', 'i32', false],
    ['guarded', 'var x = a[i]\n        if x >= k { x = x - k }\n        out[i] = x', 'u32', true],
    ['both_asked', 'var x = a[i]\n        if x > -1000 && x < 1000 && x * x < 5000 { x = x * 1000 - 7 }\n        out[i] = x', 'i32', true],
    ['asked_late', 'var x = a[i]\n        if x * x < 5000 && x > -1000 && x < 1000 { x = 1 }\n        out[i] = x', 'i32', false],
    ['no_sums', 'out[i] = (a[i] ^ b[i]) & k | 1', 'u32', true],
];

async function main() {
    let vulkan = '-lvulkan';
    if (process.platform === 'win32') {
        vulkan = path.join(work, 'libvulkan-1.a');
        await run(path.join(path.dirname(clang), 'llvm-dlltool' + path.extname(clang)),
            ['-m', 'i386:x86-64', '-d', path.join(root, 'v2/gpu/vulkan-1.def'), '-l', vulkan]);
    }
    const links = ['--link', path.join(root, 'v2/lib/sys.c'), '--link', vulkan];
    const build = (name, flags) => run(kon, ['build', fixture(name), ...flags, '-o', exe(name + flags.join('')), ...links]);
    if (mode === '--bench') {
        for (const flags of [['--release'], ['--kon-opt']]) {
            await build('driver', flags);
            console.log(flags[0] + '\n' + (await run(exe('driver' + flags[0]), ['bench'])).trim());
        }
        return;
    }

    // 1 and 2.
    const modes = [['--release'], ['--kon-opt'], ['--fast-dev'], ['--kon-opt', '--check-overflow']];
    await each(modes, async flags => {
        await build('driver', flags);
        await build('liar', flags);
    });
    for (const flags of modes) {
        const said = await run(exe('driver' + flags.join('')), ['check']);
        assert.ok(said.includes('GOOD') && !said.includes('DIFFERENT'), said);
        const device = /DEVICE (.*)/.exec(said)[1];
        const sizes = Number(/on the GPU (\d+)/.exec(said)[1]);
        assert.ok(device === 'none' || sizes === 8, said);
        await run(exe('liar' + flags.join('')), []);
        console.log(`@multi ${flags.join(' ')}: 6 functions, 9 sizes, the same results from every body; GPU ${device === 'none' ? 'none, SKIPPED' : device}; settled on ${/SETTLED (\d)/.exec(said)[1]}: PASS`);
    }
    console.log('@multi: a device with one wrong number, and one that breaks, are left after one run and the results stay right: PASS');

    // 3.
    await each([...SIMD.map(([name, body, right]) => [name, average(body), right]), ...FLOATS.map(([name, body, right]) => [name, floats(body), right])], async ([name, text, right]) => {
        const file = path.join(work, name + '.kon');
        fs.writeFileSync(file, text + 'func main(): i32 { return 0 }\n');
        const r = await start(kon, ['check', file, '--no-check-overflow']);
        if (right) assert.equal(r.status, 0, `${name}: a right body refused\n${r.output}`);
        else assert.ok(r.status !== 0 && r.output.includes('K2-MULTI-001') && r.output.includes('gives another result than the loop') && r.output.includes('.kon:'), `${name}: a wrong body\n${r.output}`);
        // Without z3 only a body of the same form is accepted.
        const alone = await start(kon, ['check', file, '--no-check-overflow'], { KON_Z3: path.join(work, 'nowhere.exe') });
        const plain = name === 'same_form' || name === 'least';
        assert.equal(alone.status === 0, plain, `${name} without z3\n${alone.output}`);
        if (!plain) assert.ok(alone.output.includes('z3 was not found'), alone.output);
    });
    console.log(`@multi: ${[...SIMD, ...FLOATS].filter(c => !c[2]).length} planted wrong SIMD bodies refused by z3, ${[...SIMD, ...FLOATS].filter(c => c[2]).length} right ones accepted; without z3 only those of the loop's own form: PASS`);

    // 4.
    await each(REFUSED, async ([name, text, words, code, line]) => {
        const file = path.join(work, 'refuse_' + name + '.kon');
        fs.writeFileSync(file, text + 'func main(): i32 { return 0 }\n');
        const r = await start(kon, ['check', file]);
        assert.notEqual(r.status, 0, `${name}: accepted`);
        assert.ok(r.output.includes(code) && (words === 'does not' || r.output.includes(words)), `${name}: expected ${code} "${words}"\n${r.output}`);
        if (line) assert.ok(r.output.includes(`.kon:${line}:`), `${name}: expected line ${line}\n${r.output}`);
    });
    const units = await start(kon, ['build', fixture('liar'), '--large-program', '-o', exe('units'), ...links], { KON_UNITS: '1' });
    assert.ok(units.status !== 0 && units.output.includes('K2-MULTI-001') && units.output.includes('KON_UNITS=1'), units.output);
    console.log(`@multi: ${REFUSED.length + 1} refusals pinned: PASS`);

    // 5.
    await each(FITS, async ([name, body, type, fits]) => {
        const at = mark => {
            const file = path.join(work, `fits_${name}${mark ? '_marked' : ''}.kon`);
            fs.writeFileSync(file, whole(body, type).replace('@multi', mark + '@multi') + 'func main(): i32 { return 0 }\n');
            return file;
        };
        const checked = await start(kon, ['check', at(''), '--check-overflow']);
        if (fits) assert.equal(checked.status, 0, `${name}: every number fits\n${checked.output}`);
        else assert.ok(checked.status !== 0 && ['K2-MULTI-001', 'does not fit for some input', '`@wraps` before the function'].every(w => checked.output.includes(w)), `${name}: a number may not fit\n${checked.output}`);
        const meant = await start(kon, ['check', at('@wraps\n'), '--check-overflow']);
        assert.equal(meant.status, 0, `${name} with @wraps\n${meant.output}`);
        const wraps = await start(kon, ['check', at(''), '--no-check-overflow']);
        assert.equal(wraps.status, 0, `${name} in a build that does not check\n${wraps.output}`);
        if (name !== 'average') return;
        const alone = await start(kon, ['check', at(''), '--check-overflow'], { KON_Z3: path.join(work, 'nowhere.exe') });
        assert.ok(alone.status !== 0 && alone.output.includes('z3, which has to show') && alone.output.includes('@wraps'), alone.output);
    });
    console.log(`@multi --check-overflow: ${FITS.filter(c => !c[3]).length} loops with a number that may not fit refused unless they say @wraps, ${FITS.filter(c => c[3]).length} whose numbers always fit accepted: PASS`);
}
main().then(() => fs.rmSync(work, { recursive: true, force: true })).catch(error => {
    console.error(error);
    process.exit(1);
});
