'use strict';
// node v2/compiler/tests/replay.js KON CLANG
// Time-travel replay (docs/v3/language/REPLAY.md). orbs.kon fails on tick 73 after four right key sequences, with a wall
// clock in its state and its keys in a file. It is recorded once, the file is changed, and then:
//   1. the replay reaches the same failure, and shows the locals that explain it
//   2. ticks 72 and 73 are the same in debug, --release and --max-perf builds, bit for bit, from one recording
//   3. two recordings are compared: the first tick that differs, and the values
//   4. every tick and every event of three ticks can be shown under AddressSanitizer
//   5. recording allocates nothing, a run that succeeds leaves no file, and a build without the flag is unchanged by
//      @boundary
//   6. what is wrong is said: a program that reads something unrecorded, other sources, a cut or damaged trace
// spec: 26.26/the-result-is-unit-or-plain-data, 26.26/a-generic-function-cannot-be-a-boundary
// spec: 26.26/in-any-other-build-the-attribute-changes, 26.48/boundary-function-extern-its-result-is-recorded
// spec: 26.26/the-clock-network-and-input-externs-of
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
const fixtures = path.join(__dirname, 'fixtures/replay');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon replay-'));
const env = { ...process.env, KON_CC: clang };
delete env.KON_FAILURE_TRACE;
const suffix = process.platform === 'win32' ? '.exe' : '';

function run(bin, args, extra = {}, cwd = work) {
    const r = spawnSync(bin, args, { cwd, env: { ...env, ...extra }, encoding: 'utf8', timeout: 240000, windowsHide: true, maxBuffer: 64 << 20 });
    assert.ifError(r.error);
    return { status: r.status, out: r.stdout.replace(/\r/g, ''), err: r.stderr.replace(/\r/g, '') };
}
function build(source, name, flags, links) {
    const exe = path.join(work, name + suffix);
    const r = run(kon, ['build', source, '-o', exe, ...flags, '--link', ...links.map(l => path.join(root, l))], {}, root);
    assert.equal(r.status, 0, r.out + r.err);
    return exe;
}
const orbs = path.join(fixtures, 'orbs.kon'), sys = ['v2/lib/sys.c'];
const keysFile = path.join(work, 'the keys.bin');
function keys(...ticks) {
    const all = Buffer.alloc(200, 46);
    for (const t of ticks) all.write('ABBA', t);
    fs.writeFileSync(keysFile, all);
}
function record(exe, name) {
    const report = path.join(work, `${name}.json`);
    const r = run(exe, ['the keys.bin'], { KON_FAILURE_TRACE: report });
    return { ...r, trace: path.join(work, `${name}.ktr`), report };
}
const replay = (trace, ...args) => run(kon, ['replay', trace, ...args]);

try {
    const debug = build(orbs, 'orbs debug', ['--trace-failure'], sys);
    const release = build(orbs, 'orbs-release', ['--trace-failure', '--release'], sys);
    const fast = build(orbs, 'orbs-max', ['--trace-failure', '--max-perf'], sys);

    // Three sequences do nothing wrong, and leave nothing behind.
    keys(10, 20, 30);
    const fine = record(debug, 'fine');
    assert.equal(fine.status, 0);
    assert.ok(!fs.existsSync(fine.trace) && !fs.existsSync(fine.report));

    // 1. The failure, and then nothing left to read it from.
    keys(10, 20, 30, 64);
    const failed = record(debug, 'failed');
    assert.notEqual(failed.status, 0);
    assert.match(failed.err, /index out of bounds at .*orbs\.kon:100/);
    assert.equal(JSON.parse(fs.readFileSync(failed.report, 'utf8')).tick, 73);
    fs.writeFileSync(keysFile, 'x');
    const seen = replay(failed.trace, '--inspect');
    assert.equal(seen.status, 0, seen.out + seen.err);
    assert.match(seen.out, /73 whole ticks and 148 recorded values/);
    assert.match(seen.out, /stopped at the failure: a trap in tick 73, after 38 events; every tick before it ended in the recorded state/);
    assert.match(seen.out, /  hit at orbs\.kon:100\n    world = \(the state above\)\n    at = 2\n    power = 4\n    damage = 16\n/);
    assert.match(seen.out, /\n  bodies = 2 elements\n/);
    assert.match(seen.out, /\n  log = \["body 6 gone", "body 5 gone", "body 4 gone", "body 3 gone"\]\n/);
    assert.equal(replay(failed.trace, '--back', '0', '--json').out, replay(failed.trace, '--step', '73', '--json').out);
    console.log('a trap on tick 73 replayed without its input: PASS');

    // 2. One recording in three builds.
    for (const tick of [0, 12, 72, 73]) {
        const of = exe => { const r = replay(failed.trace, '--exe', exe, '--step', String(tick), '--inspect', '--json'); assert.equal(r.status, 0, r.out + r.err); return r.out; };
        const [a, b, c] = [debug, release, fast].map(of);
        const parsed = JSON.parse(a);
        assert.equal(parsed.tick, tick);
        assert.equal(parsed.stopped, tick === 73 ? 'failure' : 'tick end');
        assert.ok(parsed.state.bodies.length >= 2 && /0x[0-9a-f]{16}/.test(parsed.state.bodies[0].x));
        assert.equal(a, b, `tick ${tick}: debug and release`);
        assert.equal(a, c, `tick ${tick}: debug and max-perf`);
    }
    const before = JSON.parse(replay(failed.trace, '--step', '72', '--json').out), back = JSON.parse(replay(failed.trace, '--back', '1', '--json').out);
    assert.deepEqual(before, back);
    console.log('ticks 0, 12, 72 and 73 equal bit for bit at O0, release and max-perf: PASS');

    // 3. The same keys at another moment: the clock moved every body.
    keys(10, 20, 30, 64);
    const again = record(release, 'again');
    const against = replay(failed.trace, '--against', again.trace);
    assert.equal(against.status, 1);
    assert.match(against.out, /^the recordings first differ after tick 0\n/);
    assert.match(against.out, /\n  world\.bodies\[0\]\.x: \S+ \(0x[0-9a-f]{16}\) \| \S+ \(0x[0-9a-f]{16}\)\n/);
    assert.match(against.out, /\n  world\.millis: \d+ \| \d+\n/);
    const self = replay(failed.trace, '--against', failed.trace);
    assert.deepEqual([self.status, self.out], [0, 'the first 73 ticks end in the same state in both recordings\n']);
    console.log('two recordings compared: PASS');

    // Every kind of value, rows for an inspector, a step that is a method, and an end that is an exit status.
    const rows = build(path.join(fixtures, 'rows.kon'), 'rows', ['--trace-failure', '--release'], ['v2/compiler/tests/fixtures/replay/rows.c']);
    const told = run(rows, [], { KON_FAILURE_TRACE: path.join(work, 'rows.json') });
    assert.equal(told.status, 7);
    const kinds = replay(path.join(work, 'rows.ktr'), '--step', '3', '--inspect');
    assert.equal(kinds.status, 0, kinds.out + kinds.err);
    assert.match(kinds.out, /it ended with exit status 7 after tick 5\nstopped at the end of tick 3/);
    for (const line of ['  small = -3', '  bytes = [200, 200, 200]', '  grid = [[1, 2], [3, 4]]', '  shape = Text("odd \\"3\\"")', '  shapes = [Dot, Box(0.5 (0x3f000000), 0.25 (0x3e800000))]',
        '  pair = Pair { left: 0.1 (0x3fb999999999999a), right: -0 (0x8000000000000000) }', '  both = (4, true)', '  boxed = 3', '  maybe = none', '  outcome = err("three")', '  named = (not shown)',
        'inspector rows, published in tick 3', '  1   7     3    false  0.75 (0x3f400000)']) assert.ok(kinds.out.includes(`\n${line}`), `${line} in\n${kinds.out}`);
    console.log('every kind of value, inspector rows, exit status: PASS');

    // A connection: the replay has no peer, and reads the same bytes at the same port.
    const socket = process.platform === 'win32' ? ['-lws2_32'] : [];
    const wire = path.join(work, 'net' + suffix);
    const linked = run(kon, ['build', path.join(fixtures, 'net.kon'), '-o', wire, '--trace-failure', '--link', path.join(root, 'v2/lib/net.c'), path.join(root, 'v2/lib/sys.c'), ...socket], {}, root);
    assert.equal(linked.status, 0, linked.out + linked.err);
    assert.equal(run(wire, [], { KON_FAILURE_TRACE: path.join(work, 'net.json') }).status, 4);
    const [first, second] = [1, 2].map(() => replay(path.join(work, 'net.ktr'), '--json'));
    assert.deepEqual([first.status, first.err], [0, '']);
    assert.equal(first.out, second.out);
    const link = JSON.parse(first.out).state;
    assert.ok(link.port > 0 && link.sent === 15 && link.heard.length === 15 && link.heard[12] === 69);
    console.log('a TCP connection replayed without the peer: PASS');

    // 4. What is shown is only what is there.
    const checked = build(orbs, 'orbs-asan', ['--trace-failure', '--sanitize=address'], sys);
    let shown = 0;
    const under = (...args) => { const r = replay(failed.trace, '--exe', checked, '--inspect', ...args); assert.deepEqual([r.status, r.err], [0, ''], r.out + r.err); shown++; return r.out; };
    for (let tick = 0; tick <= 73; tick++) under('--step', String(tick));
    for (const tick of [40, 64, 73]) {
        const events = tick === 73 ? 38 : JSON.parse(replay(failed.trace, '--step', String(tick), '--json').out).events;
        for (let event = 1; event <= events; event++) assert.match(under('--step', `${tick}:${event}`), new RegExp(`stopped at tick ${tick}, before event ${event};`));
    }
    const rowsChecked = build(path.join(fixtures, 'rows.kon'), 'rows-asan', ['--trace-failure', '--sanitize=address'], ['v2/compiler/tests/fixtures/replay/rows.c']);
    for (let tick = 0; tick < 6; tick++) { const r = replay(path.join(work, 'rows.ktr'), '--exe', rowsChecked, '--step', String(tick), '--inspect'); assert.deepEqual([r.status, r.err], [0, ''], r.out + r.err); shown++; }
    console.log(`${shown} places shown under AddressSanitizer: PASS`);

    // 5. The counting allocator sees the same blocks with and without the recording.
    keys(10, 20, 30);
    const counted = flags => {
        const exe = build(orbs, `orbs-counted${flags.length}`, ['--release', ...flags], [...sys, 'benchmarks/v3/core/tools/acct.c']);
        return /allocs=\d+ frees=\d+ live_blocks=0/.exec(run(exe, ['the keys.bin']).err)[0];
    };
    assert.equal(counted(['--trace-failure']), counted([]));
    const plain = source => { const exe = build(source, 'plain', ['--release'], sys); const bytes = fs.readFileSync(exe); fs.rmSync(exe); return bytes; };
    const unmarked = path.join(work, 'orbs.kon');
    fs.writeFileSync(unmarked, fs.readFileSync(orbs, 'utf8').replace('@boundary\n', ''));
    assert.ok(plain(orbs).equals(plain(unmarked)), '@boundary changed an ordinary build');
    assert.ok(!plain(orbs).includes('KON-REPLAY'));
    console.log('recording allocates nothing, ordinary builds are unchanged: PASS');

    // 6. Mistakes.
    const blind = path.join(work, 'blind.kon');
    fs.writeFileSync(blind, fs.readFileSync(orbs, 'utf8').replace('@boundary\n', ''));
    const blindExe = build(blind, 'blind', ['--trace-failure'], sys);
    keys(10, 20, 30, 64);
    const blindRun = run(blindExe, ['the keys.bin'], { KON_FAILURE_TRACE: path.join(work, 'blind.json') });
    assert.notEqual(blindRun.status, 0);
    const other = fs.readFileSync(keysFile);
    other.write('BB', 10);
    fs.writeFileSync(keysFile, other);
    const lost = replay(path.join(work, 'blind.ktr'));
    assert.equal(lost.status, 1);
    assert.match(lost.out, /went another way than the recording at tick 1\d: the state differs\nsomething the program reads from outside is not recorded: mark the function that reads it @boundary\n  combo: recorded hash [0-9a-f]{16}, now [0-9a-f]{16}\n/);
    const stranger = replay(failed.trace, '--exe', blindExe);
    assert.deepEqual([stranger.status, stranger.out], [2, '']);
    assert.match(stranger.err, /is not a --trace-failure build of the sources this trace was recorded with/);
    const bytes = fs.readFileSync(failed.trace);
    const cut = path.join(work, 'cut.ktr');
    fs.writeFileSync(cut, bytes.subarray(0, 2000));
    const part = replay(cut, '--step', '5', '--json');
    assert.equal(part.status, 0, part.out + part.err);
    assert.match(part.err, /the recording has no end: the program was stopped from outside/);
    assert.equal(JSON.parse(part.out).tick, 5);
    for (const [length, name] of [[0, 'empty'], [20, 'short'], [60, 'header']]) {
        fs.writeFileSync(cut, bytes.subarray(0, length));
        const r = replay(cut);
        assert.equal(r.status, 2, name);
        assert.match(r.err, /is not a trace of a --trace-failure build/);
    }
    // Any damaged byte ends in an answer, not in a crash of the command: each one of the names at the front, where every
    // byte has a place of its own, and 60 of the rest.
    let random = 12345;
    const front = 60 + bytes.readUInt8(36);
    for (let i = 0; i < front; i++) {
        random = (Math.imul(random, 1103515245) + 12345) >>> 0;
        const bad = Buffer.from(bytes);
        const at = 36 + (i < front - 60 ? i : random % (bad.length - 36));
        bad[at] ^= 1 + (random >>> 24) % 255;
        fs.writeFileSync(cut, bad);
        const r = replay(cut);
        assert.ok([0, 1, 2].includes(r.status), `byte ${at}: ${r.status} ${r.err}`);
    }
    assert.equal(replay(failed.trace, '--step', '74').status, 2);
    assert.equal(replay(failed.trace, '--back', '74').status, 2);
    for (const bad of [['--step', 'x'], ['--step', '3:0'], ['--back', '1:2'], ['--steps', '1'], ['--step']]) assert.equal(replay(failed.trace, ...bad).status, 2, bad.join(' '));
    for (const [text, at] of [['@boundary\nfunc f(x: edit i32): i32 { return x }', '1:1'], ['@boundary\nfunc f(): String { return String("") }', '1:1'],
        ['@boundary\nfunc f<T>(x: T): i32 where T: Copy { return 1 }', '1:1'], ['@boundary(1)\nfunc f(): i32 { return 1 }', '1:1'], ['@boundary\nstruct S { x: i32 }', '1:1']]) {
        const file = path.join(work, 'bad.kon');
        fs.writeFileSync(file, `${text}\nfunc main(): i32 { return 0 }\n`);
        const r = run(kon, ['check', file]);
        assert.notEqual(r.status, 0, text);
        assert.ok(/K2-ATTR-00\d/.test(r.out) && r.out.includes(`bad.kon:${at}`), `${text}: ${r.out}`);
    }
    console.log('unrecorded input, other sources, cut and damaged traces, wrong options, 5 rejected @boundary: PASS');
} finally { fs.rmSync(work, { recursive: true, force: true }); }
