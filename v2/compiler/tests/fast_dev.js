'use strict';

// --fast-dev (spec 26.22): machine code the compiler writes itself, against the O0 build clang makes.
//  1. Every native conformance case and the programs listed below build both ways and behave the same: exit status,
//     stdout and stderr, trap reports with their call stacks included. At least half of each program's functions are
//     native in at least nine programs of ten; the share is printed.
//  2. Given OWN_EMIT, programs with values of every shape (abi.kon, float-abi.kon, vectors) are also made with every
//     other function left to clang, and then with the others, so that each kind of value crosses both ways.
//     narrow.kon: junk a C function leaves above an 8-, 16- or 32-bit result is dropped.
//     floats.kon: every floating-point operation on zeros, infinities, NaN and the ends of each integer type; and
//     the library's 3D physics, skinning and cloth tests, all but their exported entry native.
//     order.kon: a variable read and then changed in one expression. text.ll, vectors.ll and threads.ll: LLVM text the compiler
//     does not write today, given to the backend by itself (translate.kon), against clang's own program of it.
//  3. walk.kon: Windows walks the native frames, one larger than a page included, to the same depth.
//  4. Fuzz programs with every language feature (seeds 5300-5323), and random floating-point ones (seeds 1-24),
//     behave the same.
//  5. The same source builds the same bytes, no build folder stays behind, and each unsupported flag is refused.
// usage: node v2/compiler/tests/fast_dev.js KON CLANG [OWN_EMIT]
// spec: 26.22/kon-build-game-kon-fast-dev-makes, 26.22/limits-no-debug-information-so-a-debugger
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const gen = require('../../fuzz/gen.js');
const floats = require('./fixtures/fast-dev/float_gen.js');

assert.equal(process.platform, 'win32', '--fast-dev builds run on Windows');
const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, emitArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/fast_dev.js KON CLANG [OWN_EMIT]');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_BUILD_TIMINGS: '1' };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/fast-dev-'));
const fixtures = 'v2/compiler/tests/fixtures';

function run(program, args, more = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(program, args, { cwd: root, env: { ...env, ...more }, windowsHide: true });
        let out = '', err = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { err += d; });
        const timer = setTimeout(() => child.kill(), 120000);
        child.on('error', reject);
        child.on('close', (status, signal) => { clearTimeout(timer); resolve({ status: signal ?? status, out, err }); });
        child.stdin.end();
    });
}
const shares = [];
async function both(name, source, extra = []) {
    const [plain, fast] = ['O0', 'fast'].map(mode => path.join(work, `${name}-${mode}.exe`));
    const first = await run(kon, ['build', source, '-o', plain, ...extra]);
    assert.equal(first.status, 0, `${name}: ${first.out}${first.err}`);
    const second = await run(kon, ['build', source, '-o', fast, '--fast-dev', ...extra]);
    assert.equal(second.status, 0, `${name} --fast-dev: ${second.out}${second.err}`);
    const [, native, functions] = /K2-FAST-DEV: (\d+) of (\d+) functions native/.exec(second.out).map(Number);
    const expected = await run(plain, []);
    const actual = await run(fast, []);
    assert.deepEqual(actual, expected, `${name}: the two builds differ`);
    for (const file of [plain, plain + '.pdb', fast]) fs.rmSync(file, { force: true });
    const alone = !/clang_compile|ld\.lld links this/.test(second.out);
    return { name, native, functions, alone, result: actual };
}
// What Windows does not check when it loads an image, but relies on later.
function checkImage(image) {
    const pe = image.readUInt32LE(60), table = pe + 24 + 112, sections = [];
    for (let i = 0; i < image.readUInt16LE(pe + 6); i++) {
        const at = pe + 24 + 240 + i * 40;
        const [size, rva, stored, offset] = [8, 12, 16, 20].map(k => image.readUInt32LE(at + k));
        assert.ok(rva % 4096 === 0 && offset % 512 === 0 && stored % 512 === 0 && offset + stored <= image.length, 'a section out of place');
        if (i) assert.ok(rva >= sections[i - 1].rva + sections[i - 1].size, 'sections overlap');
        sections.push({ size, rva, stored, offset });
    }
    const place = rva => { const s = sections.find(x => rva >= x.rva && rva < x.rva + x.size); assert.ok(s, 'an address outside the image'); return rva - s.rva + s.offset; };
    const [unwind, unwindSize, , , moves, movesSize] = [24, 28, 32, 36, 40, 44].map(k => image.readUInt32LE(table + k));
    let last = 0;
    for (let at = place(unwind); at < place(unwind) + unwindSize; at += 12) {
        const [start, end, info] = [0, 4, 8].map(k => image.readUInt32LE(at + k));
        assert.ok(start >= last && end > start && end <= sections[0].rva + sections[0].size, 'functions out of order in .pdata');
        assert.equal(image[place(info)] & 7, 1, 'no unwind information');
        last = end;
    }
    assert.ok(unwindSize > 300, 'few functions with unwind information');
    let at = place(moves), previous = 0;
    const stop = at + movesSize, base = image.readBigUInt64LE(pe + 24 + 24);
    while (at < stop) {
        const page = image.readUInt32LE(at), size = image.readUInt32LE(at + 4);
        assert.ok(page > previous && size >= 8 && size % 4 === 0, 'a bad block of relocations');
        for (let k = at + 8; k < at + size; k += 2) {
            const item = image.readUInt16LE(k);
            if (item >> 12 === 0) continue;
            const target = image.readBigUInt64LE(place(page + (item & 4095))) - base;
            assert.ok(item >> 12 === 10 && target >= 0n && target < BigInt(image.readUInt32LE(pe + 24 + 56)), 'a relocated address outside the image');
        }
        previous = page;
        at += size;
    }
}
async function pool(items, work_) {
    let next = 0;
    await Promise.all(Array.from({ length: 6 }, async () => { while (next < items.length) await work_(items[next++]); }));
}

(async () => {
    const inventory = JSON.parse(fs.readFileSync(path.join(root, 'v2/conformance/inventory.json')));
    const programs = inventory.cases.filter(c => c.phase === 'native').map(c => [c.id, path.join('v2/conformance', c.file)]);
    for (const file of ['phase2/values', 'phase3/dyn', 'phase3/context-closures', 'phase3/generators', 'alias-scopes/scoped', 'contexts/main',
        'overloads/main', 'core-quality/if-values', 'core-quality/temporaries', 'core-quality/held', 'core-quality/insert', 'branching-writes/indexed', 'fast-dev/trap']) {
        programs.push([file.replaceAll('/', '-'), `${fixtures}/${file}.kon`]);
    }
    await pool(programs, async ([name, source]) => { shares.push(await both(name, source)); });
    const half = shares.filter(s => s.native * 2 >= s.functions).length;
    assert.ok(half * 10 >= shares.length * 9, `only ${half} of ${shares.length} programs are at least half native`);
    const total = key => shares.reduce((sum, s) => sum + s[key], 0);
    const trap = shares.find(s => s.name === 'fast-dev-trap');
    assert.match(trap.result.err + trap.result.out, /index out of bounds[\s\S]*third[\s\S]*outer[\s\S]*main/);
    console.log(`fast-dev: ${shares.length} programs match O0, ${half} at least half native, ${total('native')} of ${total('functions')} functions: PASS`);

    const abi = await both('abi', `${fixtures}/fast-dev/abi.kon`);
    assert.equal(abi.result.status, 0, abi.result.out);
    const walk = await both('walk', `${fixtures}/fast-dev/walk.kon`, ['--link', `${fixtures}/fast-dev/walk.c`]);
    assert.equal(walk.result.out.trim(), '22');
    assert.equal(walk.functions, walk.native, 'nothing is left to clang');
    const narrow = await both('narrow', `${fixtures}/fast-dev/narrow.kon`, ['--link', `${fixtures}/fast-dev/narrow.c`]);
    assert.equal(narrow.result.status, 0, 'a narrow result must lose what the callee left above it');
    console.log('fast-dev: every value shape, narrow C results, stack walks through native frames: PASS');

    const crossing = await both('float-abi', `${fixtures}/fast-dev/float-abi.kon`);
    assert.equal(crossing.result.status, 0, crossing.result.out);
    const values = await both('floats', `${fixtures}/fast-dev/floats.kon`);
    assert.equal(values.result.out.trim().split(/\r?\n/).length, 6, values.result.out);
    await pool(['physics3d_test', 'skin_test', 'cloth_test', 'fracture_test', 'breaking_test', 'dents_test', 'paper_test', 'ground_test', 'math3d_test', 'simd_test', 'crypto_test'], async name => {
        const made = await both(name, `v2/lib/${name}.kon`, { simd_test: ['--link', 'v2/compiler/tests/simd_bits.c'], crypto_test: ['--link', 'v2/lib/sys.c'] }[name] ?? []);
        assert.equal(made.result.status, 0, made.result.out);
        assert.equal(made.functions, made.native, `${name}: nothing is left to clang`);
        assert.ok(made.alone, `${name}: no clang and no ld.lld`);
    });
    assert.equal((await both('order', `${fixtures}/fast-dev/order.kon`)).result.out.trim(), 'order ok');
    const at = name => path.join(work, name);
    const good = async (program, args) => {
        const r = await run(program, args);
        assert.equal(r.status, 0, r.out + r.err);
        return r.out;
    };
    await good(kon, ['build', `${fixtures}/fast-dev/translate.kon`, '-o', at('translate.exe'), '--release', '--link', 'v2/lib/sys.c']);
    const compiler = ['-O0', '-Wno-override-module'];
    // Translates the LLVM text in a file and links what comes out; gives the program and the count of native functions.
    const translated = async (text, more = []) => {
        const base = at(path.basename(text, '.ll'));
        const count = (await good(at('translate.exe'), [text, base + '.obj', base + '-rest.ll'])).trim();
        await good(env.KON_CC, [...compiler, base + '-rest.ll', base + '.obj', ...more, '-o', base + '-fast.exe']);
        return { program: base + '-fast.exe', count };
    };
    for (const [name, count] of [['text', '14 of 14'], ['vectors', '24 of 33'], ['threads', '10 of 11']]) {
        const text = `${fixtures}/fast-dev/${name}.ll`, plain = at(name + '-clang.exe');
        await good(env.KON_CC, [...compiler, text, '-o', plain]);
        const made = await translated(text);
        assert.equal(made.count, count, 'only functions with a section of their own are left to clang');
        assert.equal(await good(made.program, []), await good(plain, []), `${name}.ll: the two programs differ`);
    }
    if (emitArg) {
        const runtime = [path.join(path.dirname(kon), 'kon-runtime.a'), '-lshell32', '-lws2_32'];
        const turns = ['fast-dev/abi', 'fast-dev/float-abi', 'fast-dev/floats', 'fast-dev/order', 'simd/lanes', 'phase2/values', 'phase3/dyn'];
        await pool(turns, async source => {
            const name = source.replace('/', '-'), file = `${fixtures}/${source}.kon`;
            const more = [...(source === 'simd/lanes' ? ['v2/compiler/tests/simd_bits.c'] : []), ...runtime];
            const text = await run(path.resolve(emitArg), [], { KON_OWN_FILE: path.join(root, file) });
            assert.equal(text.status, 0, text.err);
            fs.writeFileSync(at(name + '-all.ll'), text.out);
            await good(env.KON_CC, [...compiler, at(name + '-all.ll'), ...more, '-o', at(name + '-all.exe')]);
            const expected = await run(at(name + '-all.exe'), []);
            for (const turn of [0, 1]) {
                // A function with a section of its own is clang's.
                let n = 0;
                const part = at(`${name}-${turn}.ll`);
                fs.writeFileSync(part, text.out.replace(/^define .*(?= \{\r?$)/gm, head => (n++ % 2 === turn ? head + ' section ".text"' : head)));
                const made = await translated(part, more);
                assert.ok(n > 10 && Math.abs(Number(made.count.split(' ')[0]) * 2 - n) <= n / 10 + 2, `${name}: half of ${n} native, not ${made.count}`);
                assert.deepEqual(await run(made.program, []), expected, `${name}: with turn ${turn} the two programs differ`);
            }
        });
        console.log(`fast-dev: ${turns.length} programs with every other function left to clang, both ways round: PASS`);
    }
    console.log('fast-dev: floating point and vectors at their extremes, across the clang boundary and in six library tests: PASS');

    const link = ['--link', `${fixtures}/fast-dev/link_a.c`, `${fixtures}/fast-dev/link_b.c`, '-lntdll'];
    const linked = await both('linked', `${fixtures}/fast-dev/linked.kon`, link);
    assert.equal(linked.result.out.trim().split(/\s+/).join(' '), '323 48050 50027 148');
    assert.ok(linked.alone, 'no clang and no ld.lld');
    await good(kon, ['build', `${fixtures}/fast-dev/linked.kon`, '-o', at('linked.exe'), '--fast-dev', ...link]);
    checkImage(fs.readFileSync(at('linked.exe')));
    for (const name of ['physics3d_test', 'cloth_test']) {
        // Kon's linker, then ld.lld on the same object.
        const outputs = [];
        for (const more of [{}, { KON_FAST_DEV_LLD: '1' }]) {
            const made = await run(kon, ['build', `v2/lib/${name}.kon`, '-o', at(name + '.exe'), '--fast-dev'], more);
            assert.equal(made.status, 0, made.out + made.err);
            outputs.push(await run(at(name + '.exe'), []));
        }
        assert.deepEqual(outputs[0], outputs[1], `${name}: the two linkers differ`);
    }
    const twice = `${fixtures}/fast-dev/link_twice.c`;
    fs.copyFileSync(path.join(root, twice), at('twice.c'));
    // Kon's linker reports a missing or double symbol itself. C it has as an object (the object cache compiles it) it
    // links too; C still in source form goes to clang and ld.lld, whose message is "duplicate symbol".
    for (const [more, message] of [[[], /K2-LINK: Kon's linker cannot link this: undefined: kon_nobody_has_this/], [['--link', twice, at('twice.c')], /(defined twice|duplicate symbol): kon_nobody_has_this/]]) {
        const made = await run(kon, ['build', `${fixtures}/fast-dev/link_missing.kon`, '-o', at('no.exe'), '--fast-dev', ...more]);
        assert.equal(made.status, 7, made.out + made.err);
        assert.match(made.out + made.err, message);
    }
    console.log('fast-dev: Kon\'s linker on weak, duplicate, thread-local, common, imported and start-up symbols, and the errors of ld.lld: PASS');

    const features = new Set(Array.isArray(gen.FEATURES) ? gen.FEATURES : Object.keys(gen.FEATURES));
    let traps = 0;
    await pool(Array.from({ length: 24 }, (_, i) => 5300 + i), async seed => {
        const file = path.join(work, `seed-${seed}.kon`);
        fs.writeFileSync(file, gen.generate(seed, new Set(), features).kon);
        const made = await both(`seed-${seed}`, file);
        if (made.result.status !== 0) traps += 1;
    });
    await pool(Array.from({ length: 24 }, (_, i) => 1 + i), async seed => {
        const file = path.join(work, `float-${seed}.kon`);
        fs.writeFileSync(file, floats(seed));
        const made = await both(`float-${seed}`, file);
        assert.equal(made.functions, made.native, `float-${seed}: nothing is left to clang`);
    });
    console.log(`fast-dev: 24 fuzz programs match O0, ${traps} of them trapping, and 24 floating-point ones: PASS`);

    const again = path.join(work, 'again.exe');
    const build = (...flags) => {
        const made = spawnSync(kon, ['build', `${fixtures}/phase3/dyn.kon`, '-o', again, '--fast-dev', ...flags], { cwd: root, env, encoding: 'utf8' });
        assert.equal(made.status, 0, made.stdout);
        return fs.readFileSync(again);
    };
    assert.ok(build().equals(build()), 'the same source must build the same bytes');
    assert.ok(build().equals(build('--large-program')), '--large-program raises limits and changes nothing else');
    assert.deepEqual(fs.readdirSync(work).filter(f => f.startsWith('.kon-')), []);
    for (const flags of [['--release'], ['--hot-reload', '--release'], ['--sanitize=address'], ['--deterministic'], ['--max-perf'], ['--target', 'linux-x86_64', '--shared']]) {
        const refused = spawnSync(kon, ['build', `${fixtures}/phase3/dyn.kon`, '-o', path.join(work, 'no.exe'), '--fast-dev', ...flags], { cwd: root, env, encoding: 'utf8' });
        assert.equal(refused.status, 2, flags.join(' '));
        assert.match(refused.stdout, /K2-FAST-DEV/, flags.join(' '));
    }
    console.log('fast-dev: reproducible output, 6 refused combinations: PASS');
    fs.rmSync(work, { recursive: true, force: true });
})().catch(error => { console.error(error); process.exitCode = 1; });
