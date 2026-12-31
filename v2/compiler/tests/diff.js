'use strict';

// X5.2 `@diff` (spec 26.57, docs/v3/language/DIFF.md): the gradient of a function, by reverse mode while compiling.
//  1. fixtures/diff/cases.kon: every gradient at 200 random points (seed 10500) against central differences with a step
//     of 1e-5, and the gradient's `value` bit for bit the function's, at O0, --release, --kon-opt and --fast-dev, which print the
//     same gradients. A point where the difference itself depends on its step (a kink) is left out and counted.
//  2. The check notices a gradient that is wrong by a thousandth.
//  3. The slope is used: gradient descent brings the six-joint arm to its target and the ball to the basket.
//  4. A `@pure` and `@noalloc` function may take a gradient: it allocates nothing.
//  5. What has no gradient is refused with K2-ATTR-004 at its place.
// usage: node v2/compiler/tests/diff.js KON CLANG
// spec: 26.57/fields, 26.57/what-is-allowed, 26.57/slopes, 26.57/effects, 26.57/refused
// spec: 26.48/diff-function-name-grad-gives-its-result
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn: start } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/diff.js KON CLANG');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg) };
for (const name of ['KON_OWN_FILE', 'KON_OWN_LIBRARY', 'KON_UNITS']) delete env[name];
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/diff-'));
const slash = file => file.replaceAll('\\', '/');
const cases = slash(path.relative(work, path.join(__dirname, 'fixtures/diff/cases.kon')));
const exe = process.platform === 'win32' ? '.exe' : '';
const spawn = (program, args, more = {}) => new Promise((resolve, reject) => {
    const p = start(program, args, { cwd: root, env: { ...env, ...more }, timeout: 600000, windowsHide: true });
    const r = { stdout: '', stderr: '' };
    for (const pipe of ['stdout', 'stderr']) p[pipe].setEncoding('utf8').on('data', part => { r[pipe] += part; });
    p.on('error', reject).on('close', status => resolve({ status, ...r }));
});
// `job` for every item, three at once (or KON_TEST_LANES), the results in order.
const LANES = Number(process.env.KON_TEST_LANES || 3);
async function each(items, job) {
    const out = [];
    let next = 0;
    const lane = async () => { while (next < items.length) { const i = next++; out[i] = await job(items[i]); } };
    await Promise.all(Array.from({ length: LANES }, lane));
    return out;
}
const MODES = [['O0', []], ['release', ['--release']], ['kon-opt', ['--kon-opt']], ['fast-dev', ['--fast-dev']]];

const v3 = i => `m.vec3(v[${i}], v[${i + 1}], v[${i + 2}])`;
const xyz = p => [`g.${p}.x`, `g.${p}.y`, `g.${p}.z`];
// name, how many numbers, the arguments made of them, the gradient's numbers in the same order, their range.
const CASES = [
    ['arithmetic', 2, 'v[0], v[1]', ['g.x', 'g.y'], -3, 3],
    ['reused', 1, 'v[0]', ['g.x'], -1.5, 1.5],
    ['standard', 2, 'v[0], v[1]', ['g.x', 'g.y'], -3, 3],
    ['chosen', 2, 'v[0], v[1]', ['g.x', 'g.y'], -3, 3],
    ['powers', 2, 'v[0], v[1]', ['g.x', 'g.y'], 0.2, 3],
    ['rounded', 1, 'v[0]', ['g.x'], -3, 3],
    ['through_whole', 1, 'v[0], 3, round % 2 == 0', ['g.x'], -3, 3],
    ['early', 2, 'v[0], v[1]', ['g.x', 'g.y'], -2, 2],
    ['rewritten', 2, 'v[0], v[1]', ['g.x', 'g.y'], -2, 2],
    ['logical', 2, 'v[0], v[1]', ['g.x', 'g.y'], -3, 3],
    ['looped', 2, 'v[0], v[1]', ['g.x', 'g.y'], -1, 1],
    ['nested_loops', 2, 'v[0], v[1]', ['g.x', 'g.y'], -1.2, 1.2],
    ['leaves_early', 2, 'v[0], v[1], (round % 23) as u32', ['g.x', 'g.y'], 0, 2],
    ['inner_return', 2, 'v[0], v[1]', ['g.x', 'g.y'], -1, 3],
    ['whiles', 2, 'v[0], v[1]', ['g.x', 'g.y'], -2, 3],
    ['table', 1, 'v[0]', ['g.x'], -2, 2],
    ['springs', 10, `${v3(0)}, ${v3(3)}, ${v3(6)}, v[9]`, [...xyz('a'), ...xyz('b'), ...xyz('c'), 'g.rest'], -2, 2],
    ['edited', 7, `${v3(0)}, ${v3(3)}, v[6]`, [...xyz('a'), ...xyz('b'), 'g.by'], -2, 2],
    ['body', 8, `c.Body { at: ${v3(0)}, speed: ${v3(3)}, mass: v[6], steps: 3 }, v[7]`,
        ['g.b.at.x', 'g.b.at.y', 'g.b.at.z', 'g.b.speed.x', 'g.b.speed.y', 'g.b.speed.z', 'g.b.mass', 'g.dt'], -2, 2],
    ['rotation', 7, `${v3(0)}, v[3], ${v3(4)}`, [...xyz('axis'), 'g.angle', ...xyz('v')], -2, 2],
    ['matrices', 7, `v[0], ${v3(1)}, ${v3(4)}`, ['g.angle', ...xyz('shift'), ...xyz('p')], -2, 2],
    ['arrays', 7, '[v[0], v[1], v[2], v[3], v[4], v[5]], v[6]', [0, 1, 2, 3, 4, 5].map(i => `g.xs[${i}]`).concat('g.k'), -1.5, 1.5],
    ['grid', 7, '[[v[0], v[1], v[2]], [v[3], v[4], v[5]]], v[6]', [0, 1, 2, 3, 4, 5].map(i => `g.rows[${i / 3 | 0}][${i % 3}]`).concat('g.x'), -2, 2],
    ['reach', 10, `c.Chain { angles: [v[0], v[1], v[2], v[3], v[4], v[5]], length: v[6] }, ${v3(7)}`,
        [...[0, 1, 2, 3, 4, 5].map(i => `g.c.angles[${i}]`), 'g.c.length', ...xyz('target')], -1.5, 1.5],
    ['throw', 7, `${v3(0)}, 0.02 + (v[3] + 6.0) * 0.005, ${v3(4)}`, [...xyz('speed'), 'g.drag * 0.005', ...xyz('basket')], -6, 6],
    ['other_library', 1, 'v[0]', ['g.x'], -2, 2],
    ['promised', 2, 'v[0], v[1] + 3.0', ['g.x', 'g.k'], -2, 2],
];
const POINTS = 200;

function program(wrong) {
    const parts = CASES.map(([name, n, args, flat, low, high]) => `
func value_${name}(v: view [f64; ${n}], round: i64): f64 { return c.${name}(${args}) }
func check_${name}(seed: edit u64) {
    var left_out = 0
    var worst = 0.0
    var folded: u64 = 0
    for round in 0..${POINTS} {
        var v: [f64; ${n}] = [0.0; ${n}]
        for i in 0..${n} { v[i] = ${low.toFixed(1)} + random(edit seed) * ${(high - low).toFixed(1)} }
        let g = c.${name}Grad(${args})
        let slopes: [f64; ${n}] = [${flat.join(', ')}]
        let own = value_${name}(view v, round)
        if own.bits() != g.value.bits() {
            print("${name}: the gradient's value differs from the function's at round {round}")
        }
        for i in 0..${n} {
            let slope = slopes[i]
            folded = (folded ^ slope.bits()) % 1000000007 * 31
            let kept = v[i]
            let near = 0.00001
            v[i] = kept + near
            let up = value_${name}(view v, round)
            v[i] = kept - near
            let down = value_${name}(view v, round)
            v[i] = kept + near * 0.5
            let up_half = value_${name}(view v, round)
            v[i] = kept - near * 0.5
            let down_half = value_${name}(view v, round)
            v[i] = kept
            let wide = (up - down) / (near * 2.0)
            let narrow = (up_half - down_half) / near
            let one_side = (up - own) / near - (own - down) / near
            let size = 1.0 + m.absF(slope) + m.absF(own)
            if m.absF(wide - narrow) > size * 0.000002 || m.absF(one_side) > size * 0.02 {
                left_out += 1
                continue
            }
            let off = m.absF(slope * ${wrong ? '1.001' : '1.0'} - wide) / size
            if off > worst { worst = off }
        }
    }
    print("${name} {left_out} {worst} {folded}")
}`);
    return `import "std/math3d.kon" as m
import "${cases}" as c

func random(seed: edit u64): f64 {
    var x = seed
    x = x ^ (x >> 12)
    x = x ^ ((x & 0x7FFFFFFFFF) << 25)
    x = x ^ (x >> 27)
    seed = x
    return ((x >> 11) as f64) / 9007199254740992.0
}
${parts.join('\n')}

func main(): i32 {
    var seed: u64 = 10500 * 2654435761 + 88172645463325252
${CASES.map(([name]) => `    check_${name}(edit seed)`).join('\n')}
    // f32: the slope of x*x*y + x/2 is exact at these points.
    let s = c.singleGrad(1.5 as f32, 2.0)
    if s.x != 6.5 as f32 || s.y != 2.25 || s.value != 5.25 as f32 { print("single {s.x} {s.y} {s.value}") }
    return 0
}
`;
}

// Builds in every mode and returns what each prints.
async function runs(name, text, modes = MODES) {
    const file = path.join(work, name + '.kon');
    fs.writeFileSync(file, text);
    return each(modes, async ([mode, flags]) => {
        const out = path.join(work, `${name}-${mode}${exe}`);
        const built = await spawn(kon, ['build', file, ...flags, '-o', out]);
        assert.equal(built.status, 0, `${name} ${mode}: build\n${built.stdout}${built.stderr}`);
        const ran = await spawn(out, []);
        assert.equal(ran.status, 0, `${name} ${mode}: exit ${ran.status}\n${ran.stdout}${ran.stderr}`);
        return ran.stdout.replaceAll('\r', '');
    });
}

// 1. Against central differences.
async function points() {
    const printed = await runs('points', program(false));
    let worst = 0;
    let left = 0;
    let numbers = 0;
    for (const [i, text] of printed.entries()) {
        const lines = text.trim().split('\n');
        assert.equal(lines.length, CASES.length, text);
        for (const [k, line] of lines.entries()) {
            const [name, out, off] = line.split(' ');
            const all = CASES[k][1] * POINTS;
            assert.equal(name, CASES[k][0], line);
            assert.ok(Number(off) < 5e-6, `${MODES[i][0]}: ${line}`);
            assert.ok(Number(out) <= all * 0.03, `${MODES[i][0]}: too many points left out: ${line}`);
            if (i === 0) {
                worst = Math.max(worst, Number(off));
                left += Number(out);
                numbers += all;
            }
        }
        assert.equal(text, printed[0], `${MODES[i][0]} gives other gradients than O0`);
    }
    console.log(`@diff: ${CASES.length + 1} functions, ${numbers} slopes at random points within ${worst.toExponential(1)} of central differences ` +
        `(${left} at kinks left out), the same bits in ${MODES.length} build modes: PASS`);
}

// 2. The check itself.
async function planted() {
    const [scaled] = await runs('wrong', program(true), [MODES[2]]);
    const seen = scaled.trim().split('\n').filter(line => Number(line.split(' ')[2]) >= 5e-6).length;
    assert.equal(seen, CASES.length, `a slope wrong by a thousandth passes in some case:\n${scaled}`);
    console.log(`@diff: slopes wrong by a thousandth are caught in all ${seen} functions: PASS`);
}

// 3 and 4. Descent, and contracts on the caller.
async function descends() {
    const descent = await runs('descent', `import "std/math3d.kon" as m
import "${cases}" as c

@pure
@noalloc
func solve_arm(): f64 {
    var arm = c.Chain { angles: [0.3; 6], length: 1.0 }
    let target = m.vec3(2.0, 3.0, 0.0)
    for round in 0..400 {
        let g = c.reachGrad(arm, target)
        for i in 0..6 { arm.angles[i] -= g.c.angles[i] * 0.004 }
    }
    return c.reach(arm, target)
}

func solve_throw(): f64 {
    var speed = m.vec3(1.0, 12.0, 1.0)
    let basket = m.vec3(6.0, 3.05, 4.0)
    for round in 0..300 {
        let g = c.throwGrad(speed, 0.01, basket)
        speed = speed.sub(g.speed.scale(0.05))
    }
    return m.sqrtF(c.throw(speed, 0.01, basket))
}

func main(): i32 {
    let arm = solve_arm()
    let ball = solve_throw()
    if arm > 0.000001 || ball > 0.001 {
        print("arm {arm} ball {ball}")
        return 1
    }
    return 0
}
`);
    assert.equal(descent.length, MODES.length);
    console.log('@diff: descent brings a six-joint arm to its target and a thrown ball to the basket, within 1 mm; a @pure and @noalloc function takes a gradient: PASS');
}

// 5. Sizes: the gradient of a function with `const N` is, bit for bit, that of the same function written for one size.
async function sizes() {
    const body = (head, n, m) => `
@diff
func ${head}(a: Net<${n}, ${m}>, x: [f32; ${n}], want: f32): f32 {
    var out: [f32; ${m}] = [0.0; ${m}]
    for r in 0..${m} {
        var s = a.bias[r]
        for i in 0..${n} { s += a.w[r][i] * x[i] }
        if s < 0.0 { s = s * 0.1 }
        out[r] = s
    }
    let d = total(out) - want
    return d * d
}
`;
    const program = `struct Net<const N: u64, const M: u64> implements Copy {
    w: [[f32; N]; M]
    bias: [f32; M]
}
func total<const K: u64>(xs: [f32; K]): f32 {
    var s: f32 = 0.0
    for i in 0..K { s += xs[i] }
    return s
}
${body('loss<const N: u64, const M: u64>', 'N', 'M')}
${body('plain', '3', '2')}
// A size that no parameter has, and one whose number is a word of the program.
@diff
func power<const TIMES: u64>(x: f64): f64 {
    var y = 1.0
    for i in 0..TIMES { y = y * x }
    return y
}
const FIVE: u64 = 5

func main(): i32 {
    let net = Net<3, 2> { w: [[0.5, -1.25, 0.3], [-2.0, 0.7, 0.1]], bias: [0.2, -0.4] }
    let x: [f32; 3] = [1.0, 0.6, -0.3]
    let a = lossGrad(net, x, 0.75)
    let b = plainGrad(net, x, 0.75)
    if a.value != b.value || a.want != b.want { return 1 }
    for i in 0..3 {
        if a.x[i] != b.x[i] || b.x[i] == 0.0 { return 2 }
        for r in 0..2 { if a.a.w[r][i] != b.a.w[r][i] || b.a.w[r][i] == 0.0 { return 3 } }
    }
    for r in 0..2 { if a.a.bias[r] != b.a.bias[r] { return 4 } }
    let one = lossGrad(Net<1, 1> { w: [[2.0]], bias: [1.0] }, [3.0], 0.0)
    if one.value != 49.0 || one.a.w[0][0] != 42.0 || one.a.bias[0] != 14.0 || one.x[0] != 28.0 || one.want != -14.0 { return 5 }
    if powerGrad<FIVE>(2.0).x != 80.0 || powerGrad<3>(2.0).x != 12.0 || powerGrad<1>(2.0).x != 1.0 { return 6 }
    return 0
}
`;
    await runs('sizes', program);
    console.log(`@diff: a function with sizes has a gradient for each size, the same bits as one written for that size, in ${MODES.length} builds: PASS`);
}

// 6. Refusals.
const REFUSED = [
    ['heap', '@diff\nfunc f(x: f64): f64 {\n    var xs: List<f64> = list[]\n    xs.add(x)\n    return xs[0]\n}', 'f32, f64, integers, bools', 3],
    ['prints', '@diff\nfunc f(x: f64): f64 {\n    print("hi")\n    return x\n}', 'no input or output', 3],
    ['in_helper', 'func g(x: f64): f64 {\n    print("hi")\n    return x\n}\n@diff\nfunc f(x: f64): f64 { return x * g(x) }', 'no input or output', 6],
    ['foreign', 'extern "C" func erf(x: f64): f64\n@diff\nfunc f(x: f64): f64 {\n    unsafe { return erf(x) }\n}', 'no derivative rule', 4],
    ['random', 'import "std/random.kon" as random\n@diff\nfunc f(x: f64, seed: u64): f64 {\n    var r = random.random(seed)\n    return x * (r.next() as f64)\n}', '', 4],
    ['while_loop', '@diff\nfunc f(x: f64): f64 {\n    var s = x\n    while s < 10.0 { s = s * 2.0 }\n    return s\n}', '`while` may run any number', 4],
    ['unknown_rounds', '@diff\nfunc f(x: f64, n: u32): f64 {\n    var s = x\n    for i in 0..n { s = s * x }\n    return s\n}', 'rounds of a loop must be known', 4],
    ['recursive', 'func g(x: f64, n: u32): f64 {\n    if n == 0 { return x }\n    return g(x * x, n - 1)\n}\n@diff\nfunc f(x: f64): f64 { return g(x, 3) }', 'calls itself', 6],
    ['matches', 'enum Kind derive(Copy) {\n    A\n    B\n}\nfunc g(k: Kind, x: f64): f64 {\n    match k {\n        Kind.A => { return x }\n        Kind.B => { return x * x }\n    }\n}\n@diff\nfunc f(x: f64): f64 { return g(Kind.B, x) }', '', 12],
    ['closure', '@diff\nfunc f(x: f64): f64 {\n    let g = func(y: f64): f64 => y * y\n    return g(x)\n}', '', 3],
    ['math_by_path', `import "${path.relative(work, path.join(root, 'v2/lib/math3d.kon')).replace(/\\/g, '/')}" as m\n@diff\nfunc f(x: f64): f64 { return m.expF(x) }`, 'only where its file is imported as `std/math3d.kon`', 3],
    ['remainder', '@diff\nfunc f(x: f64): f64 { return x % 2.0 }', 'no derivative rule', 2],
    ['twice', '@diff\nfunc g(x: f64): f64 { return x * x }\n@diff\nfunc f(x: f64): f64 { return gGrad(x).x }', 'gradient of a gradient', 4],
    ['too_long', '@diff\nfunc f(x: f64): f64 {\n    var s = x\n    for i in 0..60000 { s = s * x + s * s * 0.1 }\n    return s\n}', '256 KB', 4],
    ['whole_result', '@diff\nfunc f(x: f64): u32 { return x as u32 }', 'returns one f32 or f64', 2],
    ['no_numbers', '@diff\nfunc f(n: u32): f64 { return n as f64 }', 'no parameter to differentiate by', 1],
    ['named_value', '@diff\nfunc f(value: f64): f64 { return value }', "`value` is the function's own result", 2],
    ['borrowed', 'struct P implements Copy {\n    x: f64\n}\n@diff\nfunc f(p: view P): f64 { return p.x }', 'a parameter is a value', 5],
    ['generic', '@diff\nfunc f<T>(x: f64): f64 { return x }', 'and no type parameters', 2],
    ['sized_prints', '@diff\nfunc f<const N: u64>(x: [f64; N]): f64 {\n    print("hi")\n    return x[0]\n}\nfunc g(): f64 { return fGrad([1.0]).value }', 'no input or output', 3],
    ['on_struct', '@diff\nstruct P implements Copy {\n    x: f64\n}', null, 1],
    ['arguments', '@diff(2)\nfunc f(x: f64): f64 { return x }', null, 1],
    ['on_method', 'struct P implements Copy {\n    x: f64\n    @diff\n    func f(view self, y: f64): f64 { return self.x * y }\n}', null, 3],
];
async function refusals() {
    await each(REFUSED, async ([name, text, words, line]) => {
        const file = path.join(work, `refuse_${name}.kon`);
        fs.writeFileSync(file, `${text}\nfunc main(): i32 { return 0 }\n`);
        const r = await spawn(kon, ['check', file]);
        const said = r.stdout + r.stderr;
        const code = words === null ? 'K2-ATTR-001' : 'K2-ATTR-004';
        assert.notEqual(r.status, 0, `${name}: accepted`);
        assert.ok(said.includes(code) && said.includes(words || ''), `${name}: expected ${code} "${words}"\n${said}`);
        assert.ok(said.includes(`.kon:${line}:`), `${name}: expected line ${line}\n${said}`);
    });
    // A unit build does not lower every body a gradient needs.
    const file = path.join(work, 'descent.kon');
    const units = await spawn(kon, ['build', file, '--large-program', '-o', path.join(work, 'units' + exe)], { KON_UNITS: '1' });
    assert.notEqual(units.status, 0, 'KON_UNITS=1 accepted');
    assert.ok((units.stdout + units.stderr).includes('K2-ATTR-004') && (units.stdout + units.stderr).includes('KON_UNITS=1'), units.stdout + units.stderr);
    console.log(`@diff: ${REFUSED.length + 1} refusals pinned by code, words and line: PASS`);
}

(async () => {
    await points();
    await planted();
    await descends();
    await sizes();
    await refusals();
    fs.rmSync(work, { recursive: true, force: true });
})().catch(error => {
    console.error(error);
    process.exit(1);
});
