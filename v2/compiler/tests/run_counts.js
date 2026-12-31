'use strict';
// X1.12, optimizing with what a real run showed (v2/compiler/counts_v2.kon, weigh_v2.kon, spec 26.98): `--kon-opt --pgo-gen`
// and `--kon-opt --pgo-use=FILE.konprof`.
//  1. The counts are right: each function of work.kon ran as often as its text says; two runs add up; another build's file
//     is written over.
//  2. The same source and the same file make the same image, and the program does what it does without a profile.
//  3. A profile of other source: a comment, a line break, another name for a local or a new function leaves every count in
//     use; a changed function loses its own and no other.
//  4. Planted wrong profiles (nothing ran, everything always, numbers at random): the same output, the same trap report,
//     under the graph's and the register allocator's own checks; with Z3 the validator proves the passes of such a build.
//  5. The usual way of a branch comes first in the machine code, whichever it is in the text.
//  6. A counting build that runs on hands its counts over: `kon profile live PORT --counts FILE`.
//  7. A damaged file, a missing one and options that do not go together are refused, and leave no program.
// spec: 26.98/kon-opt-pgo-gen, 26.98/kon-opt-pgo-use-file-konprof, 26.98/no-result-depends-on-a-count
// spec: 26.98/what-changed-is-left-out-function-by-function, 26.98/the-same-source-and-the-same-file-give
// spec: 26.98/a-file-that-is-missing-cut-off, 26.98/limits
// usage: node v2/compiler/tests/run_counts.js KON CLANG [Z3] [SEED]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const [kon, clang] = process.argv.slice(2, 4).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: run_counts.js KON CLANG [Z3] [SEED]');
const rest = process.argv.slice(4);
const seed = Number(rest.find(a => /^\d+$/.test(a)) || 10584);
const z3 = rest.find(a => !/^\d+$/.test(a));
const root = path.resolve(__dirname, '../../..');
const fixture = path.join(root, 'v2/compiler/tests/fixtures/run_counts/work.kon');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/run-counts-'));
const lanes = Number(process.env.KON_TEST_LANES) || Math.min(4, Math.max(1, os.cpus().length >> 2));
const checks = { KON_OPT_CHECK: '1', KON_RA_CHECK: '1' };

function run(exe, list, extra, cwd) {
    const env = { ...process.env, KON_CC: clang, ...extra };
    if (!extra || !extra.KON_PROFILE_OUT) delete env.KON_PROFILE_OUT;
    return new Promise(done => execFile(exe, list, { cwd: cwd || root, env, encoding: 'utf8', windowsHide: true, timeout: 600000, maxBuffer: 64 << 20 },
        (error, stdout, stderr) => done({ status: error ? error.code ?? error.signal : 0, text: (stdout + stderr).replace(/\r\n/g, '\n') })));
}
async function pool(jobs) {
    let next = 0;
    await Promise.all(Array.from({ length: lanes }, async () => { while (next < jobs.length) await jobs[next++](); }));
}
async function good(file, name, flags, extra, kind = '--kon-opt') {
    const exe = path.join(work, name + '.exe');
    const r = await run(kon, ['build', file, '-o', exe, kind, ...flags], extra);
    assert.equal(r.status, 0, `${file} ${flags.join(' ')}\n${r.text}`);
    const said = /K2-PROFILE: .*: counts for (\d+) of (\d+) functions, (\d+) changed since/.exec(r.text);
    return { exe, text: r.text, said: said && said.slice(1).map(Number) };
}
// What a program does, in its normal way and in its trap.
async function does(exe) {
    const [a, b] = [await run(exe, []), await run(exe, ['trap'])];
    return [a.text, a.status, b.text, b.status];
}

// The file: magic, functions, counts; name, tree and branches of each function; the counts.
function read(file) {
    const bytes = fs.readFileSync(file);
    const at = i => bytes.readBigUInt64LE(i * 8);
    const functions = Number(at(1));
    assert.equal(bytes.subarray(0, 8).toString(), 'KONCNT01');
    let next = 3 + functions * 3;
    const out = [];
    for (let i = 0; i < functions; i++) {
        const branches = Number(at(3 + i * 3 + 2));
        out.push({ name: at(3 + i * 3), tree: at(3 + i * 3 + 1), runs: Number(at(next)),
            ways: Array.from({ length: branches }, (_, k) => [Number(at(next + 1 + k * 2)), Number(at(next + 2 + k * 2))]) });
        next += 1 + branches * 2;
    }
    assert.equal(next * 8, bytes.length);
    return { bytes, counts: (3 + functions * 3) * 8, functions: out };
}
// The profile with every count replaced; `make` gets the number of the count and what it was.
function planted(from, file, make) {
    const bytes = Buffer.from(from.bytes);
    for (let at = from.counts, i = 0; at < bytes.length; at += 8, i++) bytes.writeBigUInt64LE(make(i, bytes.readBigUInt64LE(at)), at);
    fs.writeFileSync(file, bytes);
    return file;
}
function dice(number) {
    let state = BigInt(number) * 0x9E3779B97F4A7C15n & 0xFFFFFFFFFFFFFFFFn | 1n;
    return () => {
        state = (state ^ (state << 13n)) & 0xFFFFFFFFFFFFFFFFn;
        state ^= state >> 7n;
        state = (state ^ (state << 17n)) & 0xFFFFFFFFFFFFFFFFn;
        return state;
    };
}

async function main() {
    const plain = await good(fixture, 'plain', []);
    const expected = await does(plain.exe);
    assert.match(expected[0], /work 17032249\n$/);
    assert.match(expected[2], /index out of bounds at work\.kon:\d+\n(?: {2}(?:.*index \d+, )?length \d+\n)? {2}pick at/);

    // 1. The counts.
    const counting = await good(fixture, 'counting', ['--pgo-gen']);
    assert.notEqual((await run(counting.exe, [], {}, work)).status, null);
    const own = path.join(work, 'counting.konprof');
    const once = read(own);
    const runs = once.functions.map(f => f.runs);
    // bend, Meter.read and area once a step; fib(15) calls itself 1973 times in all; work, main and pick once.
    assert.equal(runs.filter(n => n === 5000).length, 3, 'runs: ' + runs);
    assert.equal(runs.filter(n => n === 1973).length, 1, 'runs: ' + runs);
    assert.ok(runs.filter(n => n === 0).length >= 1 && runs.filter(n => n === 1).length >= 3, 'runs: ' + runs);
    // bend: x & 63 == 5 at 5 of each 64 numbers' first 5000, and x & 1 == 0 at the even ones of the rest.
    const seldom = Array.from({ length: 5000 }, (_, x) => x).filter(x => (x & 63) === 5).length;
    assert.ok(once.functions.some(f => f.runs === 5000 && f.ways.some(([of, yes]) => of === 5000 && (yes === seldom || yes === 5000 - seldom))), 'no branch goes as x & 63 == 5 does');
    const fib = once.functions.find(f => f.runs === 1973);
    assert.deepEqual(fib.ways[0], [1973, 987], 'fib: n < 2');
    assert.deepEqual(await does(counting.exe), expected, 'a counting build does what the plain one does');
    fs.rmSync(path.join(root, 'counting.konprof'), { force: true });
    await run(counting.exe, [], { KON_PROFILE_OUT: own });
    const twice = read(own);
    assert.deepEqual(twice.functions, once.functions.map(f => ({ ...f, runs: f.runs * 2, ways: f.ways.map(w => w.map(n => n * 2)) })), 'two runs add up');
    const none = path.join(work, 'trapped.konprof');
    await run(counting.exe, ['trap'], { KON_PROFILE_OUT: none });
    assert.ok(!fs.existsSync(none), 'a program that ends in a trap writes no counts');
    const foreign = path.join(work, 'foreign.konprof');
    fs.writeFileSync(foreign, Buffer.concat([Buffer.from('KONCNT01'), Buffer.alloc(once.bytes.length - 8, 7)]));
    await run(counting.exe, [], { KON_PROFILE_OUT: foreign });
    assert.ok(fs.readFileSync(foreign).equals(once.bytes), 'a file of another build is written over');
    console.log(`run counts: ${runs.length} functions of work.kon counted right, ${once.functions.reduce((n, f) => n + f.ways.length, 0)} branches; runs of one build add up: PASS`);

    // 2. The same image again.
    fs.writeFileSync(own, once.bytes);
    const used = await good(fixture, 'used', [`--pgo-use=${own}`], checks);
    const again = await good(fixture, 'again', [`--pgo-use=${own}`]);
    assert.deepEqual(used.said, [runs.length, runs.length, 0], used.text);
    const image = file => fs.readFileSync(file);
    assert.ok(image(used.exe).equals(image(again.exe)), 'the same source and profile made two images');
    assert.ok(!image(used.exe).equals(image(plain.exe)), 'the profile changed nothing');
    assert.ok(image(plain.exe).equals(image((await good(fixture, 'plain2', [])).exe)));
    assert.deepEqual(await does(used.exe), expected);
    console.log('run counts: the same source and file make the same image, which does what the plain one does: PASS');

    // 3. Other source.
    const source = fs.readFileSync(fixture, 'utf8').replace(/\r\n/g, '\n');
    const change = (from, to) => {
        assert.equal(source.split(from).length, 2, from);
        return source.replace(from, () => to);
    };
    const edits = [
        ['comment', change('    var out = x\n', '    // why\n\n    var out = x // it\n'), 0, true],
        ['line', change('func fib(n: i64): i64 {\n', 'func fib(\n    n: i64\n): i64 {\n'), 0, true],
        ['local', source.replace(/\bmeter\b/g, 'gauge'), 0, true],
        ['new', change('func fib(', 'func newer(a: i64): i64 {\n    if a > 3 { return a }\n    return 3\n}\nfunc fib('), 0, true],
        ['operator', change('out = out + 7', 'out = out + 8'), 1, false],
        ['way', change('    if n < 2 { return n }\n', '    if n < 2 { return n }\n    if n == 400 { return 7 }\n'), 1, true],
        ['method', change('        self.seen += 1\n', '        self.seen += 2\n'), 1, false],
        ['two', change('    if n < 2 {', '    if n <= 1 {').replace('w * h', 'h * w'), 2, true],
    ];
    await pool(edits.map(([name, text, changed, same]) => async () => {
        fs.mkdirSync(path.join(work, name));
        const file = path.join(work, name, 'work.kon');
        fs.writeFileSync(file, text);
        const a = await good(file, name + '-used', [`--pgo-use=${own}`], checks), b = await good(file, name + '-plain', []);
        assert.deepEqual(await does(a.exe), await does(b.exe), name);
        if (same) assert.equal((await does(a.exe))[0], expected[0], name);
        assert.deepEqual([a.said[0], a.said[2]], [runs.length - changed, changed], `${name}: ${a.text}`);
    }));
    console.log(`run counts: ${edits.length} edits of the source lose the counts of the functions they change and of no other: PASS`);

    // 4. Wrong profiles.
    const most = 0xFFFFFFFFFFFFFFFFn;
    const wrong = [['nothing', () => 0n], ['everything', () => most], ['never-yes', (i) => (i % 2 ? 0n : 1000000n)], ['turned', (i, n) => (n > 3n ? 1n : 40000n)]];
    for (let k = 0; k < 12; k++) {
        const roll = dice(seed + k);
        wrong.push(['random-' + (seed + k), () => { const n = roll(); return [n, n % 100n, n % 3n, 0n][Number(roll() % 4n)]; }]);
    }
    const images = new Set();
    await pool(wrong.map(([name, make]) => async () => {
        const file = planted(once, path.join(work, name + '.konprof'), make);
        const b = await good(fixture, 'wrong-' + name, [`--pgo-use=${file}`], checks);
        assert.deepEqual(b.said, [runs.length, runs.length, 0], name);
        assert.deepEqual(await does(b.exe), expected, name);
        images.add(image(b.exe).toString('latin1'));
    }));
    assert.ok(images.size > wrong.length / 2, `only ${images.size} images: the profiles are not used`);
    console.log(`run counts: ${wrong.length} planted wrong profiles make ${images.size} images that all do the same: PASS`);
    if (z3) {
        // Every pass of small.kon is proved, with a right profile and with wrong ones: a count is no fact to a pass.
        const small = path.join(path.dirname(fixture), 'small.kon');
        const made = await good(small, 'small', ['--pgo-gen']);
        const right = path.join(work, 'small.konprof');
        const answer = await run(made.exe, [], { KON_PROFILE_OUT: right });
        const counts = read(right);
        const files = [['right', right], ...['nothing', 'everything', 'turned'].map(name =>
            ['small-' + name, planted(counts, path.join(work, `small-${name}.konprof`), wrong.find(w => w[0] === name)[1])])];
        let results = 0;
        await pool(files.map(([name, file]) => async () => {
            // Without the reporter, which every program has for a full stack and some of whose passes take z3 too long.
            const b = await good(small, 'proved-' + name, [`--pgo-use=${file}`, '--no-debug-traps'], { KON_Z3: path.resolve(z3) }, '--kon-opt-validate');
            assert.deepEqual(b.said, [3, 3, 0]);
            const line = /^K2-OPT-VALIDATE: (.*?); refuted 0, unknown 0, unsupported 0, timeout 0, vacuous 0;/m.exec(b.text);
            assert.ok(line, `${name}: not everything is proved\n${b.text}`);
            for (const [, proved, all] of line[1].matchAll(/ (\d+)\/(\d+)/g)) {
                assert.equal(proved, all, b.text);
                results += Number(all);
            }
            assert.deepEqual(await run(b.exe, []), answer, name);
        }));
        console.log(`run counts: the validator proves all ${results} pass results of small.kon with one right and 3 wrong profiles: PASS`);
    } else console.log('run counts: SKIP the validator (no Z3 given)');

    // 5. The order of blocks.
    const order = path.join(path.dirname(fixture), 'order.kon');
    const usual = path.join(work, 'order.konprof'), other_way = path.join(work, 'order-turned.konprof');
    const asked = await run((await good(order, 'order', ['--pgo-gen'])).exe, [], { KON_PROFILE_OUT: usual });
    // `turned`: the way that never ran always does.
    const ways = read(usual);
    const step = ways.functions.find(f => f.ways.some(([of, yes]) => of === 900 && yes === 0) && f.runs === 900);
    const all = ways.functions.reduce((list, f) => list.concat(f === step ? [f.runs, ...f.ways.flatMap(([of, yes]) => [of, of - yes])] : [f.runs, ...f.ways.flat()]), []);
    planted(ways, other_way, i => BigInt(all[i]));
    const first = [];
    for (const [name, flags] of [['text', []], ['usual', [`--pgo-use=${usual}`]], ['turned', [`--pgo-use=${other_way}`]]]) {
        const b = await good(order, 'order-' + name, flags, checks);
        assert.deepEqual(await run(b.exe, []), asked, name);
        const places = [1592594996, 1247265502].map(number => {
            const bytes = Buffer.alloc(4);
            bytes.writeUInt32LE(number);
            const at = image(b.exe).indexOf(bytes);
            assert.ok(at > 0 && image(b.exe).indexOf(bytes, at + 1) < 0, `${name}: ${number} is not once in the code`);
            return at;
        });
        first.push(places[0] < places[1] ? 'rare' : 'usual');
    }
    assert.deepEqual(first, ['rare', 'usual', 'rare'], 'which way comes first in the code: without a profile, with it, with it turned');
    console.log('run counts: the usual way comes first in the machine code, and changes place with the counts: PASS');

    // 6. From a program that runs on.
    const server = path.join(path.dirname(fixture), 'server.kon');
    const listens = await good(server, 'server', ['--pgo-gen']);
    const child = spawn(listens.exe, [], { cwd: work, windowsHide: true, env: { ...process.env, KON_PROFILE_OUT: path.join(work, 'server-end.konprof') } });
    try {
        const ended = new Promise(done => child.on('close', code => done(code)));
        const port = path.join(work, 'port.txt');
        for (const end = Date.now() + 20000; !fs.existsSync(port) || !fs.readFileSync(port, 'utf8');) {
            assert.ok(Date.now() < end && child.exitCode === null, 'server.kon does not listen');
            await new Promise(done => setTimeout(done, 20));
        }
        const asked = path.join(work, 'server.konprof');
        const got = await run(kon, ['profile', 'live', fs.readFileSync(port, 'utf8'), '--counts', asked]);
        assert.deepEqual([got.status, got.text], [0, '']);
        const live = read(asked);
        const step = live.functions.find(f => f.runs === 777);
        assert.ok(step && step.ways.some(([of, yes]) => of === 777 && yes === 111), 'step: x % 7 == 0');
        fs.writeFileSync(path.join(work, 'stop.txt'), '');
        assert.equal(await ended, 0);
        const last = read(path.join(work, 'server-end.konprof'));
        assert.ok(last.bytes.subarray(0, last.counts).equals(live.bytes.subarray(0, live.counts)), 'the same head');
        assert.equal(last.functions.find(f => f.name === step.name).runs, 777);
        const b = await good(server, 'server-used', [`--pgo-use=${asked}`], checks);
        assert.deepEqual(b.said, [live.functions.length, live.functions.length, 0]);
    } finally { child.kill(); }
    console.log('run counts: a program that runs on hands over the counts it has so far: PASS');

    // 7. What is refused.
    const bad = { empty: Buffer.alloc(0), text: Buffer.from('not a profile at all, and longer than its head'), short: once.bytes.subarray(0, once.bytes.length - 8), long: Buffer.concat([once.bytes, Buffer.alloc(8)]) };
    for (const [name, at, value] of [['functions', 8, most], ['cells', 16, most / 8n], ['branches', 24 + 16, most], ['branches-half', 24 + 16, 1n << 63n], ['magic', 0, 5n]]) {
        bad[name] = Buffer.from(once.bytes);
        bad[name].writeBigUInt64LE(value, at);
    }
    await pool(Object.entries(bad).map(([name, bytes]) => async () => {
        const file = path.join(work, `bad-${name}.konprof`);
        fs.writeFileSync(file, bytes);
        const exe = path.join(work, `bad-${name}.exe`);
        const r = await run(kon, ['build', fixture, '-o', exe, '--kon-opt', `--pgo-use=${file}`]);
        assert.equal(r.status, 6, name + r.text);
        assert.match(r.text, /K2-PROFILE: .*(it is no profile of a counting build|it is cut off or damaged)/, name);
        assert.ok(!fs.existsSync(exe), name);
    }));
    const other = path.join(work, 'x.profdata');
    fs.writeFileSync(other, 'x');
    const refused = [[`--pgo-use=${other}`, '--kon-opt'], [`--pgo-use=${own}`, '--max-perf'], [`--pgo-use=${own}`, '--fast-dev'], [`--pgo-use=${own}`], ['--pgo-use=missing.konprof', '--kon-opt'],
        ['--pgo-gen', '--kon-opt', '--shared'], ['--pgo-gen', `--pgo-use=${own}`, '--kon-opt'], ['--pgo-gen', '--kon-opt', '--race'], ['--pgo-gen', '--fast-dev'], ['--pgo-gen']];
    await pool(refused.map((flags, i) => async () => {
        const exe = path.join(work, `refused-${i}.exe`);
        const r = await run(kon, ['build', fixture, '-o', exe, ...flags]);
        assert.notEqual(r.status, 0, flags.join(' '));
        assert.ok(!fs.existsSync(exe), flags.join(' '));
    }));
    console.log(`run counts: ${Object.keys(bad).length} damaged files and ${refused.length} pairs of options refused: PASS`);
}
main().then(() => fs.rmSync(work, { recursive: true, force: true }), error => { console.error(error); process.exitCode = 1; });
