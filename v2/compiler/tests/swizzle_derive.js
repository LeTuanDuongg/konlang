'use strict';
// derive(Swizzle) (extra roadmap X4.11, spec 26.44): two- and three-letter methods on vector structs.
//   node v2/compiler/tests/swizzle_derive.js KON CLANG
//  1. Every method of a two-, three- and four-field vector returns the fields its name says, from another module, and
//     prints the same at O0, --fast-dev, --kon-opt and --release.
//  2. std/math3d.kon with the derive added to its three vectors: the same, with its other methods still there.
//  3. Refused derives and calls, each with its code, place and reason.
//  4. `kon fmt` keeps the clause.
// spec: 26.44/a-vector-struct-has-two-to-four
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
assert.ok(clang, 'usage: swizzle_derive.js KON CLANG');
const root = path.resolve(__dirname, '../../..');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/swizzle-derive-'));
const run = (file, args) => new Promise((done, fail) => {
    const child = spawn(file, args, { cwd: work, env: { ...process.env, KON_CC: clang }, windowsHide: true });
    let output = '';
    const timer = setTimeout(() => child.kill(), 300000);
    child.stdout.on('data', d => { output += d; });
    child.stderr.on('data', d => { output += d; });
    child.on('error', fail);
    child.on('close', status => { clearTimeout(timer); done({ status, output: output.replaceAll('\r\n', '\n') }); });
});
const write = (name, text) => { fs.writeFileSync(path.join(work, name), text); return name; };

const words = (letters, count) => count === 0 ? [''] : words(letters, count - 1).flatMap(w => [...letters].map(l => w + l));
const VECTORS = `pub struct V2 derive(Copy, Swizzle) {
    x: f32
    y: f32
}
pub struct V3 derive(Copy, Swizzle) {
    pub x: f32
    y: f32
    z: f32
    pub func flipped(view self): V3 { return self.zyx() }
}
pub struct V4 derive(Swizzle, Copy) {
    x: f32
    y: f32
    z: f32
    w: f32
}
// Another family in the same file, with its own letters and type.
struct Uv derive(Copy, Swizzle) { u: i32
    v: i32 }
struct Uvw derive(Copy, Swizzle) { u: i32
    v: i32
    w: i32 }
pub func texture(): i32 {
    let t = Uvw { u: 1, v: 2, w: 3 }
    let s = t.wu()
    return s.u * 10 + s.v
}
`;
// Prints every swizzle of a value whose fields are 1, 2, 3, 4, and the names JavaScript expects.
function program(module, types, number) {
    const lines = [`import "${module}" as m`, 'func main(): i32 {'];
    const want = [];
    types.forEach(([type, letters], t) => {
        const fields = [...letters].map((l, i) => `${l}: ${number(i + 1)}`).join(', ');
        lines.push(`    let v${t} = m.${type} { ${fields} }`);
        for (const count of [2, 3]) for (const name of words(letters, count)) {
            const r = `r${want.length}`;
            const shown = [...'xyz'.slice(0, count)].map(f => `${r}.${f}`);
            lines.push(`    let ${r} = v${t}.${name}()`, `    if ${shown.map((s, i) => `${s} != ${number(letters.indexOf(name[i]) + 1)}`).join(' || ')} { print("wrong ${type}.${name}") }`,
                `    print("${name} ${shown.map(s => `{${s}}`).join(' ')}")`);
            want.push(name);
        }
    });
    lines.push('    return 0', '}', '');
    return { text: lines.join('\n'), count: want.length };
}

const refused = [
    ['one-field', 'struct A derive(Copy, Swizzle) { x: f32 }', 'K2-IFACE-001', '1:23', 'two to four fields have one type and names of one letter'],
    ['five-fields', 'struct A derive(Copy, Swizzle) { a: f32\n b: f32\n c: f32\n d: f32\n e: f32 }', 'K2-IFACE-001', '1:23', 'two to four fields'],
    ['two-types', 'struct A derive(Copy, Swizzle) { x: f32\n y: f64 }', 'K2-IFACE-001', '1:23', 'one type'],
    ['long-name', 'struct A derive(Copy, Swizzle) { x: f32\n up: f32 }', 'K2-IFACE-001', '1:23', 'names of one letter'],
    ['generic', 'struct A<T> derive(Swizzle) { x: T\n y: T }', 'K2-IFACE-001', '1:20', 'without type parameters'],
    ['enum', 'enum A derive(Copy, Swizzle) { X\n Y }', 'K2-IFACE-001', '1:21', 'a vector is a struct'],
    ['no-result', 'struct A derive(Copy, Swizzle) { x: f32\n y: f32\n z: f32\n w: f32 }', 'K2-IFACE-001', '1:23', 'declare one'],
    ['two-results', 'struct A derive(Copy, Swizzle) { x: f32\n y: f32 }\nstruct B derive(Copy, Swizzle) { x: f32\n y: f32 }', 'K2-IFACE-001', '1:23', 'two structs here fit'],
    ['own-method', 'struct A derive(Copy, Swizzle) { x: f32\n y: f32\n func yx(view self): f32 { return self.y } }', 'K2-ALIAS-002', '1:23', ''],
    ['no-such-letter', 'struct A derive(Copy, Swizzle) { x: f32\n y: f32 }\nfunc f(a: A): A { return a.xz() }', '', '3:', 'xz'],
    ['four-letters', 'struct A derive(Copy, Swizzle) { x: f32\n y: f32 }\nfunc f(a: A): A { return a.xyxy() }', '', '3:', 'xyxy'],
];

async function main() {
    write('vectors.kon', VECTORS);
    const own = program('vectors.kon', [['V2', 'xy'], ['V3', 'xyz'], ['V4', 'xyzw']], n => `${n}.0`);
    write('own.kon', own.text.replace('    return 0', '    let f = v1.flipped()\n    print("{f.x} {m.texture()}")\n    return 0').replace('{m.texture()}', '{t}')
        .replace('    let f =', '    let t = m.texture()\n    let f ='));
    const math = fs.readFileSync(path.join(root, 'v2/lib/math3d.kon'), 'utf8');
    const derived = math.replace(/^(pub struct Vec[234]) derive\(Copy(, Swizzle)?\)/gm, '$1 derive(Copy, Swizzle)');
    assert.equal(derived.match(/derive\(Copy, Swizzle\)/g).length, 3, 'math3d.kon has three vectors');
    write('math3d.kon', derived);
    const std = program('math3d.kon', [['Vec2', 'xy'], ['Vec3', 'xyz'], ['Vec4', 'xyzw']], n => `${n}.0`);
    write('std.kon', std.text.replace('    return 0', '    let far = v1.zyx().add(v1).length()\n    print("{far}")\n    return 0'));

    const printed = { own: new Map(), std: new Map() };
    const jobs = [];
    for (const name of ['own', 'std']) for (const mode of ['O0', '--fast-dev', '--kon-opt', '--release']) jobs.push(async () => {
        const image = path.join(work, `${name}${mode}.exe`);
        const built = await run(kon, ['build', name + '.kon', '-o', image, ...(mode === 'O0' ? [] : [mode])]);
        assert.equal(built.status, 0, `${name} ${mode}: ${built.output}`);
        const ran = await run(image, []);
        assert.equal(ran.status, 0, ran.output);
        assert.doesNotMatch(ran.output, /wrong/);
        printed[name].set(mode, ran.output);
    });
    for (const [name, text, code, at, why] of refused) jobs.push(async () => {
        const main = /func main/.test(text) ? '' : '\nfunc main(): i32 { return 0 }\n';
        const r = await run(kon, ['check', write(`refused-${name}.kon`, text + main)]);
        assert.notEqual(r.status, 0, `${name} was accepted`);
        assert.ok(r.output.includes(code) && r.output.includes(`refused-${name}.kon:${at}`) && r.output.includes(why), `${name}:\n${r.output}`);
    });
    jobs.push(async () => {
        const r = await run(kon, ['fmt', 'vectors.kon']);
        assert.equal(r.status, 0, r.output);
        assert.equal(fs.readFileSync(path.join(work, 'vectors.kon'), 'utf8').match(/Swizzle/g).length, 5);
    });
    // `fmt` rewrites a file other jobs read, so it goes last; the rest run two at a time.
    const last = jobs.pop();
    let next = 0;
    const worker = async () => { while (next < jobs.length) await jobs[next++](); };
    await Promise.all([worker(), worker()]);
    await last();
    for (const [name, count] of [['own', own.count], ['std', std.count]]) {
        assert.equal(new Set(printed[name].values()).size, 1, `${name} differs between modes`);
        assert.equal(printed[name].get('O0').trim().split('\n').length, count + 1);
    }
    assert.match(printed.own.get('O0'), /\n3 31\n$/);
    fs.rmSync(work, { recursive: true, force: true });
    console.log(`derive(Swizzle): ${own.count} methods and ${std.count} of math3d's in 4 build modes, ${refused.length} refused: PASS`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
