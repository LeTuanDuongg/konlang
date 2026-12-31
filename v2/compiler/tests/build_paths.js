'use strict';
// node v2/compiler/tests/build_paths.js KON CLANG
// A program holds nothing of the machine that built it (docs/v3/research/PURE_KON_RUNTIME.md §13). Trap reports name a
// source relative to the project (the folder of kon.toml, or the root source's own), std's as std/NAME.kon, a file
// outside the project with ../; the file is there from the project's folder. The same tree in two folders builds to
// the same bytes, with -g too, whose PDB still has the absolute paths. A cached unit does not keep another project's
// path. A @panic_handler is given the same short path.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/build-paths-'));
const cache = path.join(work, 'cache');
fs.mkdirSync(cache);

const at = 'pub func at(xs: view List<i32>, i: u64): i32 { return xs[i] }\n';
const main = which => `import "deep/in.kon" as inside
import "deps/box" as box
import "../../lib/out.kon" as outside

func main(): i32 {
    let xs: List<i32> = list[1, 2]
    let which: u64 = ${which}
    if which == 0 { print(inside.at(view xs, 5)) }
    if which == 1 { print(box.at(view xs, 5)) }
    if which == 2 { print(outside.at(view xs, 5)) }
    return 0
}
`;
const files = {
    'proj/kon.toml': '[package]\nname = "p"\nversion = "0.1.0"\n',
    'proj/src/deep/in.kon': at,
    'proj/build/deps/box/box.kon': at,
    'lib/out.kon': at,
    // No kon.toml above it: the script's own folder is the root.
    'script/one.kon': 'import "part/two.kon" as two\nimport "std/map.kon" as map\nfunc main(): i32 {\n    let xs: List<i32> = list[1]\n    print(two.at(view xs, 3))\n    return 0\n}\n',
    'script/part/two.kon': at,
};
for (const which of [0, 1, 2]) files[`proj/src/m${which}.kon`] = main(which);
const windows = process.platform === 'win32';
const trees = ['first', windows ? 'another place/and deeper/đây' : 'another/and deeper'].map(name => {
    const folder = path.join(work, name);
    for (const [file, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
        fs.writeFileSync(path.join(folder, file), text);
    }
    return folder;
});
const env = { ...process.env, KON_CC: clang, LOCALAPPDATA: cache, KON_CACHE_DIR: cache };
const start = (program, args, cwd, more = {}) => {
    const r = spawnSync(program, args, { cwd, env: { ...env, ...more }, encoding: 'utf8', timeout: 300000, windowsHide: true });
    assert.ifError(r.error);
    return r;
};
const exe = windows ? '.exe' : '';
function build(folder, source, name, flags, more) {
    const out = path.join(folder, name + exe);
    const made = start(kon, ['build', source, '-o', out, ...flags], folder, more);
    assert.equal(made.status, 0, `${source} ${flags.join(' ')}\n${made.stdout}${made.stderr}`);
    return out;
}
const trap = program => {
    const r = start(program, [], work);
    assert.notEqual(r.status, 0, program);
    return r.stderr.replace(/\r/g, '').trim().split('\n');
};
// The names of the folders above the trees, in either spelling and in any case.
const own = path.basename(work).toLowerCase();
const holds = file => { const b = fs.readFileSync(file).toString('latin1').toLowerCase(); return b.includes(own) || /[a-z]:[\\/]+users[\\/]/.test(b); };

const expected = [
    ['proj/src/m0.kon', 'src/deep/in.kon', 'src/m0.kon', 8, 'proj'],
    ['proj/src/m1.kon', 'build/deps/box/box.kon', 'src/m1.kon', 9, 'proj'],
    ['proj/src/m2.kon', '../lib/out.kon', 'src/m2.kon', 10, 'proj'],
    ['script/one.kon', 'part/two.kon', 'one.kon', 5, 'script'],
];
const modes = windows ? [['--kon-opt'], ['--fast-dev'], ['--kon-opt', '-g'], []] : [[]];
let built = 0;
for (const flags of modes) {
    // The default build is clang's: its PDB path and link are its own.
    const konpiler = flags.length > 0;
    for (const [source, callee, caller, line, base] of expected) {
        const pair = trees.map((folder, i) => build(folder, path.join(folder, source), `out${flags.join('')}`, flags));
        for (const program of pair) {
            const lines = trap(program);
            assert.match(lines.splice(1, 1)[0], /^  (`xs\[i\]`: )?index \d+, length \d+(; ask first: `if i < xs\.length`)?$/, `${source} ${flags}`);
            assert.deepEqual(lines, [`trap: index out of bounds at ${callee}:1`, `  at at ${callee}:1`, `  main at ${caller}:${line}`], `${source} ${flags}`);
        }
        for (const folder of trees) for (const file of [callee, caller]) assert.ok(fs.existsSync(path.join(folder, base, file)), `${file} opens from ${base}`);
        if (konpiler) {
            assert.equal(holds(pair[0]), false, `${source} ${flags.join(' ')} holds a path of this machine`);
            assert.ok(fs.readFileSync(pair[0]).equals(fs.readFileSync(pair[1])), `${source} ${flags.join(' ')}: two folders, two programs`);
        }
        if (flags.includes('-g')) assert.ok(holds(pair[0] + '.pdb') || holds(pair[0].replace(/\.exe$/, '.pdb')), 'the PDB has the absolute paths');
        built += 2;
    }
}

// A file of the toolchain's std, in a trap of its own.
{
    const file = path.join(trees[0], 'script/std_trap.kon');
    fs.writeFileSync(file, 'import "std/simd.kon" as simd\nfunc main(): i32 {\n    let a: List<f32> = list[1.0, 2.0]\n    let b: List<f32> = list[1.0]\n    var total: f32 = 0.0\n    total += simd.dot(view a, view b)\n    print(total)\n    return 0\n}\n');
    const shown = spawnSync(kon, ['check', file], { encoding: 'utf8', env });
    if (shown.status === 0) {
        const lines = trap(build(trees[0], file, 'std_trap', modes[0]));
        assert.ok(lines.some(l => / at std\/simd\.kon:\d+$/.test(l)), lines.join('\n'));
    } else assert.fail(shown.stdout + shown.stderr);
}

// With no source changed, a kon.toml that goes away changes every path, also in what a build kept from the last one.
if (windows) {
    const folder = trees[0];
    const source = path.join(folder, 'proj/src/u.kon');
    // Texts are kept from 256 functions on.
    const numbers = Array.from({ length: 300 }, (_, i) => i);
    const many = numbers.map(i => `func f${i}(x: u64): u64 { return x + ${i} }\n`).join('');
    const calls = numbers.map(i => `    sum += f${i}(1)\n`).join('');
    fs.writeFileSync(source, 'import "deep/in.kon" as inside\n' + many + 'func main(): i32 {\n    var sum: u64 = 0\n' + calls + '    let xs: List<i32> = list[1]\n    print(inside.at(view xs, 5) + sum as i32)\n    return 0\n}\n');
    // Both ways a --large-program build keeps work: units (KON_UNITS=1), and else each function's text.
    const ways = [['unit', { KON_UNITS: '1' }], ['texts', { KON_UNITS: '0', KON_EMIT_CACHE: '1' }]];
    const first = name => trap(build(folder, source, name, ['--large-program'], ways.find(way => way[0] === name)[1]))[0];
    for (const [name] of ways) assert.equal(first(name), 'trap: index out of bounds at src/deep/in.kon:1');
    fs.renameSync(path.join(folder, 'proj/kon.toml'), path.join(folder, 'proj/kon.toml.off'));
    for (const [name] of ways) assert.equal(first(name), 'trap: index out of bounds at deep/in.kon:1', `${name}: a kept path`);
}

// A @panic_handler is given the short path: its length is the exit status.
{
    const file = path.join(trees[1], 'proj/src/panic.kon');
    fs.writeFileSync(file, 'extern "C" func exit(code: i32)\n\n@panic_handler\nfunc on_panic(code: u64, file: view str, line: u64) {\n    let n = file.byteLength\n    unsafe { exit(n as i32) }\n}\n\nfunc main(): i32 {\n    let xs: List<i32> = list[1]\n    var i: u64 = 4\n    return xs[i]\n}\n');
    const program = build(trees[1], file, 'panic', ['--release']);
    assert.equal(start(program, [], work).status, 'src/panic.kon'.length);
    assert.equal(holds(program), false);
}
fs.rmSync(work, { recursive: true, force: true });
console.log(`build paths: ${built} programs name their sources from the project's folder; ${windows ? '--kon-opt, --fast-dev and -g programs are the same bytes from two folders and hold no path of this machine; ' : ''}std, cached units and @panic_handler too`);
