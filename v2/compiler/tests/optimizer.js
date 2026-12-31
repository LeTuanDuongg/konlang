'use strict';
// --kon-opt: Kon's own optimizer (v2/compiler/{optimizer,ssa,ssa_read,ssa_lanes,opt,regalloc}_v2.kon) does what clang does.
//  1. Programs behave as their --release builds, and nearly every function goes through the optimizer. The graph is
//     checked after every pass (KON_OPT_CHECK=1).
//  2. The same with each pass left out, and with every other function left to the --fast-dev backend, both ways round, so
//     that each kind of value crosses between the two (KON_OPT_HALF).
//  3. Random programs, against clang without and with optimization. Where those two part, as they may over the sign of a
//     NaN, the first one counts.
//  4. The image: functions in order, each with unwind information that says how to undo its prologue.
//  5. The same source gives the same bytes.
//  6. Planted faults in how frames share their bytes are noticed by the programs of 1.
// usage: node v2/compiler/tests/optimizer.js KON CLANG [RANDOM_PROGRAMS [FIRST_SEED]]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const gen = require('../../fuzz/gen.js');
const floats = require('./fixtures/fast-dev/float_gen.js');

assert.equal(process.platform, 'win32', '--kon-opt builds run on Windows');
const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, countArg = '60', seedArg = '20000'] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/optimizer.js KON CLANG [RANDOM_PROGRAMS [FIRST_SEED]]');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_BUILD_TIMINGS: '1' };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/optimizer-'));
const fixtures = 'v2/compiler/tests/fixtures';

function run(program, args, more = {}) {
    // A program that writes a file (json_test.kon) must not meet another build of itself, which runs at the same time.
    const cwd = program === kon || program === env.KON_CC ? work : program + '.files';
    fs.mkdirSync(cwd, { recursive: true });
    return new Promise((resolve, reject) => {
        const child = spawn(program, args, { cwd, env: { ...env, ...more }, windowsHide: true });
        let out = '', err = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { err += d; });
        const timer = setTimeout(() => child.kill(), 120000);
        child.on('error', reject);
        child.on('close', (status, signal) => { clearTimeout(timer); resolve({ status: signal ?? status, out, err }); });
        child.stdin.end();
    });
}
async function pool(items, each) {
    let next = 0;
    await Promise.all(Array.from({ length: 6 }, async () => { while (next < items.length) await each(items[next++]); }));
}
async function build(source, name, flags, extra = [], more = {}) {
    const exe = path.join(work, name + '.exe');
    const made = await run(kon, ['build', path.resolve(root, source), '-o', exe, ...flags, ...extra.map(x => (x.startsWith('-') ? x : path.resolve(root, x)))], more);
    assert.equal(made.status, 0, `${name}: ${made.out}${made.err}`);
    return { exe, log: made.out };
}
let optimized = 0, functions = 0;
async function optimize(source, name, extra, more = {}) {
    const made = await build(source, name, ['--kon-opt'], extra, { KON_OPT_CHECK: '1', ...more });
    const count = /K2-OPT: (\d+) of (\d+) functions optimized/.exec(made.log);
    assert.ok(count && !/K2-FAST-DEV|clang_compile|ld\.lld links this/.test(made.log), `${name}: not made by the optimizer alone\n${made.log}`);
    if (Object.keys(more).length === 0) {
        optimized += Number(count[1]);
        functions += Number(count[2]);
    }
    return { exe: made.exe, optimized: Number(count[1]), functions: Number(count[2]) };
}
function drop(...files) { for (const f of files) for (const end of ['', '.pdb']) fs.rmSync(f + end, { force: true }); }

// Every function's unwind record against the instructions it is about.
function checkImage(image) {
    const pe = image.readUInt32LE(60), sections = [];
    for (let i = 0; i < image.readUInt16LE(pe + 6); i++) {
        const at = pe + 264 + i * 40;
        sections.push([8, 12, 16, 20].map(k => image.readUInt32LE(at + k)));
    }
    const place = rva => { const s = sections.find(x => rva >= x[1] && rva < x[1] + Math.max(x[0], x[2])); assert.ok(s, 'an address outside the image'); return rva - s[1] + s[3]; };
    const table = place(image.readUInt32LE(pe + 136 + 24)), size = image.readUInt32LE(pe + 136 + 28);
    let last = 0, saved = 0, pushed = 0;
    for (let at = table; at < table + size; at += 12) {
        const [start, end, info] = [0, 4, 8].map(k => image.readUInt32LE(at + k));
        assert.ok(start >= last && end > start, 'functions out of order');
        last = end;
        const u = place(info), code = place(start), steps = image[u + 2];
        if (image[u + 3] !== 0) continue;
        let before = 256;
        for (let k = 0; k < steps;) {
            const offset = image[u + 4 + k * 2], what = image[u + 5 + k * 2], kind = what & 15, reg = what >> 4;
            assert.ok(offset < before && offset <= image[u + 1], 'steps of a prologue out of order');
            before = offset;
            if (kind === 0) {
                // push reg ends here.
                assert.equal(image[code + offset - 1], 0x50 + (reg & 7), 'a push that is not there');
                if (reg >= 8) assert.equal(image[code + offset - 2], 0x41);
                pushed++;
                k += 1;
            } else if (kind === 1) k += reg === 0 ? 2 : 3;
            else if (kind === 2) k += 1;
            else if (kind === 8) {
                saved++;
                k += 2;
            } else k += 1;
        }
    }
    return { saved, pushed };
}

(async () => {
    const bits = ['--link', 'v2/compiler/tests/simd_bits.c'];
    const programs = [['reads', `${fixtures}/optimizer/order.kon`], ['loops', `${fixtures}/optimizer/loops.kon`], ['bits', `${fixtures}/optimizer/bits.kon`], ['asks', `${fixtures}/optimizer/asks.kon`], ['address', `${fixtures}/optimizer/address.kon`], ['grow', `${fixtures}/optimizer/grow.kon`], ['pairs', `${fixtures}/simd/pairs.kon`], ['high', `${fixtures}/tv/high.kon`], ['turns', `${fixtures}/tv/turns.kon`],
        ['dead-store', `${fixtures}/optimizer/dead_store.kon`],
        ['abi', `${fixtures}/fast-dev/abi.kon`], ['float-abi', `${fixtures}/fast-dev/float-abi.kon`], ['floats', `${fixtures}/fast-dev/floats.kon`],
        ['order', `${fixtures}/fast-dev/order.kon`], ['lanes', `${fixtures}/simd/lanes.kon`, bits], ['values', `${fixtures}/phase2/values.kon`], ['dyn', `${fixtures}/phase3/dyn.kon`],
        ['generators', `${fixtures}/phase3/generators.kon`], ['closures', `${fixtures}/phase3/context-closures.kon`], ['scoped', `${fixtures}/alias-scopes/scoped.kon`],
        ['physics3d', 'v2/lib/physics3d_test.kon'], ['math3d', 'v2/lib/math3d_test.kon'], ['json', 'v2/lib/json_test.kon'], ['cloth', 'v2/lib/cloth_test.kon'], ['fracture', 'v2/lib/fracture_test.kon'], ['breaking', 'v2/lib/breaking_test.kon'], ['dents', 'v2/lib/dents_test.kon'], ['paper', 'v2/lib/paper_test.kon'], ['ground', 'v2/lib/ground_test.kon'],
        ['skin', 'v2/lib/skin_test.kon'], ['simd', 'v2/lib/simd_test.kon', bits], ['crypto', 'v2/lib/crypto_test.kon', ['--link', 'v2/lib/sys.c']], ['sort', 'v2/lib/sort_test.kon'],
        ['deflate', 'v2/lib/compress_test.kon', ['--link', 'v2/lib/sys.c']]].filter(p => fs.existsSync(path.join(root, p[1])));
    assert.ok(programs.length >= 17);
    const expected = {};
    await pool(programs, async ([name, source, extra = []]) => {
        const plain = await build(source, name + '-O2', ['--release'], extra);
        expected[name] = await run(plain.exe, []);
        const made = await optimize(source, name, extra);
        assert.deepEqual(await run(made.exe, []), expected[name], `${name}: differs from --release`);
        drop(plain.exe, made.exe);
    });
    assert.ok(optimized >= functions * 0.97, `only ${optimized} of ${functions} functions optimized`);
    console.log(`optimizer: ${programs.length} programs match --release, ${optimized} of ${functions} functions optimized: PASS`);

    const maker = await build(`${fixtures}/optimizer/optimize.kon`, 'optimize', ['--release'], ['--link', 'v2/compiler/cli_host.c', 'v2/lib/sys.c',
        'v2/runtime/path_bridge.c', 'v2/runtime/host_files.c', '-lshell32']);
    const text = path.join(root, `${fixtures}/optimizer/loops.ll`), at = name => path.join(work, name);
    const made = await run(maker.exe, [text, at('text.obj')]);
    assert.match(made.out, /^(\d+) of \1\r?\n$/, 'loops.ll: every function is optimized');
    for (const args of [['-O0', '-Wno-override-module', text, '-o', at('text-clang.exe')], [at('text.obj'), '-o', at('text-kon.exe')]]) {
        const linked = await run(env.KON_CC, args);
        assert.equal(linked.status, 0, linked.out + linked.err);
    }
    assert.ok(fs.readFileSync(at('text.obj')).includes('memset'));
    assert.deepEqual(await run(at('text-kon.exe'), []), await run(at('text-clang.exe'), []), 'loops.ll: the two programs differ');
    console.log('optimizer: loops that clear memory, and some that only look so: PASS');

    const settings = ['INLINE', 'PROMOTE', 'SIMPLIFY', 'THREAD', 'HOIST', 'CLEAN'].map(p => ({ ['KON_OPT_' + p]: '0' }));
    settings.push({ KON_OPT_GROW: '1', KON_OPT_NESTED: '1' }, { KON_OPT_INLINE: '0', KON_OPT_HALF: '0' }, { KON_OPT_INLINE: '0', KON_OPT_HALF: '1' });
    const jobs = [];
    for (const [name, source, extra = []] of programs) {
        if (['reads', 'loops', 'physics3d', 'json', 'lanes', 'abi', 'float-abi', 'floats', 'dyn', 'simd', 'grow'].includes(name)) settings.forEach((more, i) => jobs.push([name, source, extra, more, i]));
    }
    await pool(jobs, async ([name, source, extra, more, i]) => {
        const made = await optimize(source, `${name}-${i}`, extra, more);
        assert.deepEqual(await run(made.exe, []), expected[name], `${name} with ${JSON.stringify(more)}: differs`);
        if (more.KON_OPT_HALF) assert.ok(made.optimized > 5 && made.optimized < made.functions * 0.7, `${name}: ${made.optimized} of ${made.functions} is not half`);
        drop(made.exe);
    });
    console.log(`optimizer: ${jobs.length} builds with a pass left out or every other function left to the other backend: PASS`);

    // Frames share bytes by time (frame_v2.kon, regalloc_v2.pack_frame). Each planted fault there must change what some
    // of the programs do: a frame place given again while its value still lives, a slot taken to be needed only where
    // it is first used. `turn` rotates a number one bit too far.
    for (const planted of ['spills', 'slots', 'turn']) {
        const wrong = [];
        await pool(programs, async ([name, source, extra = []]) => {
            const made = await optimize(source, `${name}-fault-${planted}`, extra, { KON_RA_FAULT: planted });
            const got = await run(made.exe, []);
            if (got.out !== expected[name].out || got.status !== expected[name].status) wrong.push(name);
            drop(made.exe);
        });
        assert.ok(wrong.length > 0, `the planted fault ${planted} went unnoticed`);
        console.log(`optimizer: planted fault ${planted} found by ${wrong.length} of ${programs.length} programs: PASS`);
    }

    const features = new Set(Array.isArray(gen.FEATURES) ? gen.FEATURES : Object.keys(gen.FEATURES));
    let traps = 0, apart = 0;
    const before = [optimized, functions];
    await pool(Array.from({ length: Number(countArg) }, (_, i) => i), async i => {
        const seed = Number(seedArg) + (i >> 1), name = `${i & 1 ? 'float' : 'seed'}-${seed}`, file = path.join(work, name + '.kon');
        fs.writeFileSync(file, i & 1 ? floats(seed) : gen.generate(seed, new Set(), features).kon);
        const made = await optimize(file, name, []);
        const fast = await build(file, name + '-O2', ['--release']);
        const actual = await run(made.exe, []), wanted = await run(fast.exe, []);
        if (wanted.status !== 0) traps++;
        if (actual.out !== wanted.out || actual.status !== wanted.status || actual.err !== wanted.err) {
            const slow = await build(file, name + '-O0', []);
            assert.equal(actual.out, (await run(slow.exe, [])).out, `${name}: differs from clang, optimized or not`);
            assert.equal(actual.status, wanted.status, name);
            apart++;
            drop(slow.exe);
        }
        drop(file, made.exe, fast.exe);
    });
    const share = (optimized - before[0]) / (functions - before[1]);
    assert.ok(share >= 0.97, `only ${share * 100} % of the functions in random programs were optimized`);
    console.log(`optimizer: ${countArg} random programs, ${traps} of them trapping, ${apart} where clang -O2 parts from -O0: PASS`);

    const bench = await optimize('v2/lib/physics3d_test.kon', 'image', []);
    const steps = checkImage(fs.readFileSync(bench.exe));
    assert.ok(steps.saved > 20 && steps.pushed > 100, 'few registers saved');
    const again = await optimize('v2/lib/physics3d_test.kon', 'again', []);
    assert.ok(fs.readFileSync(bench.exe).equals(fs.readFileSync(again.exe)), 'the same source must give the same bytes');
    for (const flags of [['--release'], ['--fast-dev']]) {
        const refused = await run(kon, ['build', path.join(root, `${fixtures}/phase3/dyn.kon`), '-o', path.join(work, 'no.exe'), '--kon-opt', ...flags]);
        assert.equal(refused.status, 2, flags.join(' '));
    }
    console.log(`optimizer: unwind records of ${steps.pushed} pushes and ${steps.saved} xmm registers, the same bytes again, 2 refused combinations: PASS`);
    fs.rmSync(work, { recursive: true, force: true });
})().catch(error => { console.error(error); process.exitCode = 1; });
