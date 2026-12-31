'use strict';
// What the compiler trusts as its own library is the library, not a file with its name (own_library_v2.kon,
// gpu_library_v2.kon). The region and transaction programs are v2/ownership/tests/attack5/library-*.kon.
//  1. A byte-for-byte copy of std/region.kon imported by path is the library: a region works with it, and a handle that
//     leaves is refused. With one byte changed it is an ordinary file, and a region does not open with it.
//  2. A program's own gpu/tile.kon and gpu/shader.kon reach nothing of the GPU library; exact copies do.
//  3. `--trust-report` counts an `unsafe` in a program's own folder `std` or `v2/lib` as the program's.
//  4. The SHA-256 of v2/gpu/tile.kon and v2/gpu/shader.kon are the pinned ones.
// spec: 26.39/the-library, 26.58/a-tile-program-is-a-function-func
// usage: node v2/compiler/tests/library_trust.js KON CLANG
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/library_trust.js KON CLANG');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg) };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/library-trust-'));
const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true });
    fs.writeFileSync(path.join(work, name), text);
    return path.join(work, name);
};
function run(args) {
    const r = spawnSync(kon, args, { cwd: work, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, text: (r.stdout + r.stderr).replace(/\r\n/g, '\n') };
}
const refused = (args, words) => {
    const r = run(args);
    assert.notEqual(r.status, 0, `accepted: ${args.join(' ')}`);
    assert.ok(r.text.includes(words), `expected "${words}": ${r.text}`);
};
const accepted = args => { const r = run(args); assert.equal(r.status, 0, r.text); };

// 1.
const region = fs.readFileSync(path.join(root, 'v2/lib/region.kon'), 'utf8');
const hw = fs.readFileSync(path.join(root, 'v2/lib/hw.kon'), 'utf8');
for (const folder of ['same', 'same/std', 'same/v2/lib']) { write(folder + '/region.kon', region); write(folder + '/hw.kon', hw); }
for (const folder of ['other', 'other/std', 'other/v2/lib']) { write(folder + '/region.kon', region + '\n'); write(folder + '/hw.kon', hw); }
const inside = from => `import "${from}/region.kon" as region
struct Node { value: u64 }
func main(): i32 {
    region r: Node {
        let h = r.add(Node { value: 7 })
        if r[h].value != 7 { return 1 }
    }
    return 0
}
`;
const leaves = from => `import "${from}/region.kon" as region
struct Node { value: u64 }
func main(): i32 {
    var kept: List<region.Handle<Node>> = list[]
    region r: Node { kept.add(r.add(Node { value: 7 })) }
    return 0
}
`;
for (const from of ['same', 'same/std', 'same/v2/lib']) {
    accepted(['check', write('inside.kon', inside(from))]);
    refused(['check', write('leaves.kon', leaves(from))], 'K2-REGION-001: a value of a region is stored');
}
for (const from of ['other', 'other/std', 'other/v2/lib']) {
    refused(['check', write('inside.kon', inside(from))], 'a region needs `import "std/region.kon"`');
}
console.log('library trust: 3 exact copies of std/region.kon are the library, 3 changed ones are not: PASS');

// 2.
const sha = name => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'v2', name))).digest('hex');
const pins = fs.readFileSync(path.join(root, 'v2/compiler/gpu_library_v2.kon'), 'utf8');
for (const name of ['gpu/tile.kon', 'gpu/shader.kon']) {
    assert.ok(pins.includes(`"${sha(name)}"`), `v2/${name} changed: write its SHA-256 into v2/compiler/gpu_library_v2.kon: ${sha(name)}`);
}
const tile = fs.readFileSync(path.join(root, 'v2/gpu/tile.kon'), 'utf8');
const shader = fs.readFileSync(path.join(root, 'v2/gpu/shader.kon'), 'utf8');
write('exact/gpu/tile.kon', tile);
write('exact/gpu/shader.kon', shader);
// The same file with a way to any place of the workgroup's memory, which nothing checks on the GPU.
write('fake/gpu/tile.kon', tile + '\npub func anywhere(at: u32): f32 { return get(0, at) }\n');
write('fake/gpu/shader.kon', shader + '\n');
const tiled = (from, body) => `import "${from}/gpu/tile.kon" as tile
@autotune(4, 8)
func main<const N: u64>(t: tile.Program<N>, a: ViewSlice<f32>, out: EditSlice<f32>) {
    var to = take out
    let shape = tile.Shape { rows: 8, columns: 8 }
    ${body}
}
`;
const store = 't.store(t.load(a, shape, 0, 0), edit to, shape, 0, 0)';
const shaded = from => `import "${from}/gpu/shader.kon" as s
@compute(64, 1, 1)
func main(gid: u32, a: ViewSlice<f32>, out: EditSlice<f32>) {
    var to = take out
    to[gid] = s.min(a[gid], a[0])
}
`;
const spirv = file => ['build', file, '--target', 'spirv', '-o', path.join(work, 'out.spv')];
accepted(spirv(write('tile_exact.kon', tiled('exact', store))));
accepted(spirv(write('shader_exact.kon', shaded('exact'))));
for (const [name, text] of [['tile_store', tiled('fake', store)], ['shader_fake', shaded('fake')],
    ['tile_anywhere', tiled('fake', 't.store(t.filled(tile.anywhere(9999999)), edit to, shape, 0, 0)')]]) {
    refused(spirv(write(name + '.kon', text)), 'is not the one this compiler knows');
}
console.log('library trust: exact copies of the GPU library work, 3 programs with a changed one are refused, and the pins hold: PASS');

// 3.
const unsafeText = 'pub func value(): u64 {\n    var x: u64 = 5\n    unsafe { x = x + 1 }\n    return x\n}\n';
write('own/std/peek.kon', unsafeText);
write('own/v2/lib/poke.kon', unsafeText);
write('own/std/text.kon', unsafeText);
const reported = run(['build', write('report.kon', `import "own/std/peek.kon" as peek
import "own/v2/lib/poke.kon" as poke
import "own/std/text.kon" as text
import "std/region.kon" as region
func main(): i32 { return (peek.value() + poke.value() + text.value() - 18) as i32 }
`), '-o', path.join(work, 'report.exe'), '--trust-report']);
assert.equal(reported.status, 0, reported.text);
const own = /\nunsafe blocks: (\d+)[^]*?\n\n/.exec(reported.text);
assert.ok(own, reported.text);
assert.equal(own[1], '3', own[0]);
for (const name of ['std/peek.kon:3', 'v2/lib/poke.kon:3', 'std/text.kon:3']) assert.ok(own[0].includes(name + ' unsafe'), own[0]);
assert.match(reported.text.slice(reported.text.indexOf('std (trusted base)')), /region\.kon:\d+ unsafe/);
console.log("library trust: --trust-report counts 3 unsafe blocks in a program's own std and v2/lib as its own: PASS");
fs.rmSync(work, { recursive: true, force: true });
