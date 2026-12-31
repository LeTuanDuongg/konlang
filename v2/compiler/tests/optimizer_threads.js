'use strict';
// The --kon-opt optimizer on several threads (v2/compiler/optimizer_v2.kon, X1.15 in docs/v3/roadmap/BUILD_SPEED.md).
//  1. The image has the same bytes with 1, 2, 3 and 16 threads (KON_OPT_THREADS), and with 16 each time it is made; so has
//     the image of a build with debug information, and of one that uses run counts.
//  2. The compiler itself, which has the rings of calls and the long chains the small programs lack: 1 and 16 threads.
//  3. A build that checks each graph, or writes the graphs down, runs on one thread whatever is asked, and says the same.
//  4. A worker that stops (KON_OPT_STOP, one in each of the three parts) stops the build with its message and leaves no image.
//     Its trace names the part's worker function, so the three parts did run on workers.
// usage: node v2/compiler/tests/optimizer_threads.js KON CLANG [RANDOM_PROGRAMS [FIRST_SEED [--no-compiler]]]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const gen = require('../../fuzz/gen.js');
const floats = require('./fixtures/fast-dev/float_gen.js');

assert.equal(process.platform, 'win32', '--kon-opt builds run on Windows');
const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, countArg = '12', seedArg = '10554', last = ''] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/optimizer_threads.js KON CLANG [RANDOM_PROGRAMS [FIRST_SEED [--no-compiler]]]');
const kon = path.resolve(konArg);
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/optimizer-threads-'));
const fixtures = 'v2/compiler/tests/fixtures';
const env = { ...process.env, KON_CC: path.resolve(clangArg) };
for (const name of Object.keys(env)) if (/^KON_(OPT|RA)_/.test(name)) delete env[name];

// The image is made under one name each time: a build may write its own name into it.
function build(source, threads, args = [], more = {}) {
    const exe = path.join(work, 'made.exe');
    fs.rmSync(exe, { force: true });
    const r = spawnSync(kon, ['build', source, '-o', exe, '--kon-opt', ...args],
        { cwd: root, env: { ...env, KON_OPT_THREADS: String(threads), ...more }, encoding: 'utf8', windowsHide: true, timeout: 900000, maxBuffer: 1 << 28 });
    assert.ok(!r.error, `${source}: ${r.error}`);
    return { status: r.status, said: r.stdout + r.stderr, image: fs.existsSync(exe) ? fs.readFileSync(exe) : null };
}
function same(name, source, counts, args = [], more = {}) {
    const one = build(source, 1, args, more);
    assert.equal(one.status, 0, `${name}: does not build\n${one.said}`);
    assert.ok(one.image, `${name}: no image`);
    for (const n of counts) {
        const other = build(source, n, args, more);
        assert.equal(other.status, 0, `${name}: does not build on ${n} threads\n${other.said}`);
        assert.ok(other.image && one.image.equals(other.image), `${name}: another image on ${n} threads`);
    }
    return one.image.length;
}

const sys = ['--link', 'v2/lib/sys.c'];
const programs = [['order', `${fixtures}/optimizer/order.kon`], ['loops', `${fixtures}/optimizer/loops.kon`], ['bits', `${fixtures}/optimizer/bits.kon`], ['asks', `${fixtures}/optimizer/asks.kon`],
    ['match', `${fixtures}/native-match.kon`], ['floats', `${fixtures}/fast-dev/floats.kon`], ['values', `${fixtures}/phase2/values.kon`], ['dyn', `${fixtures}/phase3/dyn.kon`],
    ['generators', `${fixtures}/phase3/generators.kon`], ['closures', `${fixtures}/phase3/context-closures.kon`], ['physics3d', 'v2/lib/physics3d_test.kon'],
    ['json', 'v2/lib/json_test.kon'], ['crypto', 'v2/lib/crypto_test.kon', sys], ['deflate', 'v2/lib/compress_test.kon', sys]];
for (const [name, source, args] of programs) same(name, source, [2, 3, 16, 16, 16], args);
console.log(`optimizer_threads: ${programs.length} programs, the same bytes on 1, 2, 3 and 16 threads: PASS`);

const features = new Set(Array.isArray(gen.FEATURES) ? gen.FEATURES : Object.keys(gen.FEATURES));
for (let i = 0; i < Number(countArg); i++) {
    const seed = Number(seedArg) + (i >> 1), name = `${i & 1 ? 'float' : 'seed'}-${seed}`, file = path.join(work, name + '.kon');
    fs.writeFileSync(file, i & 1 ? floats(seed) : gen.generate(seed, new Set(), features).kon);
    same(name, file, [2, 16]);
}
console.log(`optimizer_threads: ${countArg} random programs from seed ${seedArg}, the same bytes: PASS`);

// With debug information the lines and variables of each function move with its code.
same('debug', 'v2/lib/json_test.kon', [2, 16], ['-g']);
// With run counts the functions that ran once stand behind the others.
const counting = path.join(work, 'counting.exe'), counts = path.join(work, 'counts.konprof');
const made = spawnSync(kon, ['build', 'v2/lib/json_test.kon', '-o', counting, '--kon-opt', '--pgo-gen'], { cwd: root, env, encoding: 'utf8', windowsHide: true });
assert.equal(made.status, 0, made.stdout + made.stderr);
const ran = spawnSync(counting, [], { cwd: work, env: { ...env, KON_PROFILE_OUT: counts }, encoding: 'utf8', windowsHide: true });
assert.equal(ran.status, 0, ran.stdout + ran.stderr);
assert.ok(fs.existsSync(counts), 'no counts were written');
same('counts', 'v2/lib/json_test.kon', [2, 16], [`--pgo-use=${counts}`]);
console.log('optimizer_threads: the same bytes with debug information and with run counts: PASS');

if (last !== '--no-compiler') {
    const host = path.join(path.dirname(kon), 'runtime/host.o');
    const size = same('compiler', 'v2/compiler/cli_v2.kon', [16], ['--link', host]);
    console.log(`optimizer_threads: the compiler, ${size} bytes, the same on 1 and 16 threads: PASS`);
}

for (const more of [{ KON_OPT_CHECK: '1' }, { KON_OPT_GRAPH: path.join(work, 'graphs.txt') }, { KON_OPT_CALLEES: path.join(work, 'callees.txt') }, { KON_OPT_SKIP: '3-9' }]) {
    const name = Object.keys(more)[0], file = /\.txt$/.test(Object.values(more)[0]) ? Object.values(more)[0] : '';
    const texts = [], said = [], images = [];
    for (const n of [1, 16]) {
        const r = build('v2/lib/json_test.kon', n, [], { ...more, KON_OPT_STOP: '1' });
        assert.equal(r.status, 0, `${name}: ${r.said}`);
        texts.push(file ? fs.readFileSync(file, 'utf8') : '');
        said.push(r.said);
        images.push(r.image);
    }
    assert.ok(!file || texts[0].length > 1000, `${name}: nothing written`);
    assert.equal(texts[0], texts[1], `${name}: another text on 16 threads`);
    assert.equal(said[0], said[1], `${name}: other words on 16 threads`);
    assert.ok(images[0].equals(images[1]), `${name}: another image on 16 threads`);
}
console.log('optimizer_threads: checks, dumps and left-out functions run on one thread: PASS');

for (const [part, worker] of [['1', 'first_turn'], ['2', 'last_turn'], ['3', 'code_turn']]) {
    for (const n of [2, 16]) {
        const r = build('v2/lib/physics3d_test.kon', n, [], { KON_OPT_STOP: part });
        assert.notEqual(r.status, 0, `part ${part} on ${n} threads: the build went on`);
        assert.equal(r.image, null, `part ${part} on ${n} threads: an image was left`);
        assert.match(r.said, /trap: index out of bounds at optimizer_v2\.kon/, `part ${part} on ${n} threads: no message\n${r.said}`);
        assert.ok(r.said.includes(worker), `part ${part} on ${n} threads: ${worker} is not in the trace\n${r.said}`);
    }
    assert.equal(build('v2/lib/physics3d_test.kon', 1, [], { KON_OPT_STOP: part }).status, 0, `part ${part}: one thread has no workers`);
}
console.log('optimizer_threads: a worker that stops ends the build with its message, in each of the three parts: PASS');
fs.rmSync(work, { recursive: true, force: true });
