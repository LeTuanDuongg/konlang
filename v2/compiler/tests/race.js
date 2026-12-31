'use strict';
// X6.3, `kon test --race` (docs/v3/language/RACE_DETECTOR.md). With --fast-dev and --kon-opt:
//   - each fixtures/race/racy-*.kon is reported, and both accesses of every report lead to a line marked `// race`;
//   - each fixtures/race/clean-*.kon, and the libraries' own thread tests, give no report, also when a seed makes threads
//     give way at other places;
//   - random programs of threads that start and join one another: which variables race follows from the starts and joins
//     alone, whatever the schedule, and exactly those are reported. With locks and events added to race-free ones: none.
// And a build without --race holds nothing of the detector.
// usage: node v2/compiler/tests/race.js KON CLANG [--seeds FIRST COUNT] [--only PATTERN]
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const assert = require('node:assert/strict');
if (process.platform !== 'win32') { console.log('race: the detector is for Windows'); process.exit(0); }
const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2, 4).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: race.js KON CLANG [--seeds FIRST COUNT]');
const seeds = process.argv.indexOf('--seeds');
const [firstSeed, seedCount] = seeds < 0 ? [10400, 24] : process.argv.slice(seeds + 1, seeds + 3).map(Number);
const env = { ...process.env, KON_CC: clang };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/race-'));
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/race');
const modes = ['--fast-dev', '--kon-opt'];
const libraries = ['actor', 'supervisor', 'steal', 'atomic_tx', 'cancel', 'cancel_scope', 'outside', 'message_chart', 'iso', 'cown', 'parallel', 'ring'];

function run(exe, args, extra = {}, cwd = root) {
    return new Promise((resolve, reject) => execFile(exe, args, { cwd, env: { ...env, ...extra }, encoding: 'utf8', timeout: 300000,
        maxBuffer: 64 << 20, windowsHide: true }, (error, stdout, stderr) => {
        if (error && (error.code === undefined || error.killed || error.code === null)) { reject(Error(`${path.basename(exe)} ${args.join(' ')}: ${error.message}`)); return; }
        resolve({ status: error ? error.code : 0, text: (stdout + stderr).replace(/\r\n/g, '\n') });
    }));
}
// The reports of a run: two accesses each, as the `file:line` places that led to them, and the byte of the block.
function reports(text) {
    return text.split(/^race: two accesses of the same memory, and nothing orders them\n/m).slice(1).map(part => {
        const [first, rest] = part.split(/^ {2}an earlier /m);
        const [second, memory] = (rest ?? '').split(/^ {2}the memory: /m);
        const places = side => [...(side ?? '').matchAll(/ at ([\w.-]+):(\d+) in /g)].map(m => `${m[1]}:${m[2]}`);
        return { accesses: [first, second], places: [places(first), places(second)], byte: Number(/^byte (\d+) of/.exec(memory ?? '')?.[1] ?? -1) };
    });
}
const checks = [];
for (const mode of modes) {
    for (const file of fs.readdirSync(fixtures).filter(f => /^(racy|clean)-.*\.kon$/.test(f))) {
        const name = file.slice(0, -4);
        checks.push([`${name} ${mode}`, async () => {
            const exe = path.join(work, `${name}${mode}.exe`);
            const c = path.join(fixtures, `${name}.c`);
            const made = await run(kon, ['build', path.join(fixtures, file), '-o', exe, '--race', mode, ...(fs.existsSync(c) ? ['--link', c] : [])]);
            assert.equal(made.status, 0, made.text);
            const marked = fs.readFileSync(path.join(fixtures, file), 'utf8').split('\n')
                .flatMap((line, i) => line.includes('// race') ? [`${file}:${i + 1}`] : []);
            for (const seed of ['0', '1', '2', '3']) {
                const ran = await run(exe, [], { KON_RACE_SEED: seed });
                const found = reports(ran.text);
                if (name.startsWith('clean')) {
                    assert.equal(ran.status, 0, ran.text);
                    assert.equal(found.length, 0, ran.text);
                    assert.match(ran.text, /^done$/m);
                    assert.doesNotMatch(ran.text, /lost|early|nothing$/m);
                    continue;
                }
                assert.equal(ran.status, 66, `seed ${seed}: ${ran.text}`);
                assert.ok(found.length > 0, ran.text);
                for (const report of found) for (const side of [0, 1]) {
                    if (fs.existsSync(c)) assert.match(report.accesses[side], /in C code\n/, ran.text);
                    else assert.ok(report.places[side].some(place => marked.includes(place)), `a place that is not marked: ${ran.text}`);
                }
            }
        }]);
    }
}
for (const name of libraries) {
    checks.push([`library ${name}`, async () => {
        const copy = path.join(work, `lib-${name}`);
        fs.mkdirSync(copy);
        const source = path.join(copy, `${name}.kon`);
        const lib = path.relative(copy, path.join(root, 'v2/lib')).replace(/\\/g, '/');
        let text = fs.readFileSync(path.join(root, 'v2/lib', `${name}_test.kon`), 'utf8').replace(/^import "(?!\.)/gm, `import "${lib}/`);
        if (name === 'ring') {
            // Its threads spin, and on a busy machine each value through a full ring can cost a time slice: fewer values.
            const fewer = text.replace(/\b(pass|passMany)\((\d+), (\d+)000\)/g, '$1($2, $3)');
            assert.notEqual(fewer, text);
            text = fewer;
        }
        fs.writeFileSync(source, text);
        const result = await run(kon, ['test', '--race', '--runs', '3', source]);
        assert.equal(result.status, 0, result.text);
        assert.match(result.text, /race: none in /);
        assert.deepEqual(fs.readdirSync(copy), [`${name}.kon`], 'something was left behind');
    }]);
}

function random(seed) {
    let state = BigInt(seed) * 0x9E3779B97F4A7C15n & 0xffffffffffffffffn;
    return n => {
        state = (state + 0x9E3779B97F4A7C15n) & 0xffffffffffffffffn;
        let z = state;
        z = (z ^ z >> 30n) * 0xBF58476D1CE4E5B9n & 0xffffffffffffffffn;
        z = (z ^ z >> 27n) * 0x94D049BB133111EBn & 0xffffffffffffffffn;
        return Number((z ^ z >> 31n) % BigInt(n));
    };
}
// A program and the variables that race in it. Threads 1 to 3; each is started once, by main or by a thread before it,
// and joined by the one that started it. Everything is on numbers: variables 0 to 4, then what the locks need.
function program(seed, locked, again = 0) {
    const pick = random(seed + again * 1000003);
    const bodies = [[], [], [], []];
    const parent = [0, 0, pick(3) === 0 ? 1 : 0, pick(3) === 0 ? 2 : 0];
    for (let t = 0; t < 4; t++) {
        const steps = [];
        const some = () => { for (let i = 1 + pick(2); i > 0; i--) steps.push({ kind: pick(5) < 2 ? 'write' : 'read', at: pick(5) }); };
        some();
        const children = [1, 2, 3].filter(c => parent[c] === t);
        const open = [];
        for (const c of children) {
            steps.push({ kind: 'start', thread: c });
            open.push(c);
            some();
            if (open.length > 0 && pick(2) === 0) {
                steps.push({ kind: 'join', thread: open.splice(pick(open.length), 1)[0] });
                some();
            }
        }
        while (open.length > 0) {
            steps.push({ kind: 'join', thread: open.shift() });
            some();
        }
        bodies[t] = steps;
    }
    // What happened before each step, as sets of steps, by going through the starts and joins.
    const before = new Map();
    const all = [];
    const go = (t, known) => {
        for (const step of bodies[t]) {
            step.thread_ = t;
            before.set(step, new Set(known));
            known.add(step);
            all.push(step);
            if (step.kind === 'start') step.end = go(step.thread, new Set(known));
            if (step.kind === 'join') for (const other of bodies[t].find(s => s.kind === 'start' && s.thread === step.thread).end) known.add(other);
        }
        return known;
    };
    go(0, new Set());
    const access = all.filter(s => s.kind === 'read' || s.kind === 'write');
    const racy = new Set();
    let pairs = 0;
    for (const a of access) for (const b of access) {
        if (a !== b && a.at === b.at && (a.kind === 'write' || b.kind === 'write') && !before.get(a).has(b) && !before.get(b).has(a)) {
            racy.add(a.at);
            pairs++;
        }
    }
    // Each pair was counted twice, and only 20 reports are shown.
    if (pairs > 40) return program(seed, locked, again + 1);
    const lines = ['import "threads.kon" as threads', '', 'extern "C" func AcquireSRWLockExclusive(lock: *u8)', 'extern "C" func ReleaseSRWLockExclusive(lock: *u8)',
        'extern "C" func AcquireSRWLockShared(lock: *u8)', 'extern "C" func ReleaseSRWLockShared(lock: *u8)', ''];
    const body = (t, indent) => bodies[t].flatMap((step, i) => {
        const cell = `*((at as u64 + ${(step.at ?? 0) * 8}) as *u64)`;
        const lock = `(at as u64 + ${80 + (step.at ?? 0) * 8}) as *u8`;
        if (step.kind === 'start') return [`let t${step.thread} = threads.CreateThread(0 as *u8, 0, work${step.thread}, at, 0, 0 as *u32)`];
        if (step.kind === 'join') return [`threads.join(t${step.thread})`];
        const guard = locked && racy.has(step.at);
        if (step.kind === 'write') return [...(guard ? [`AcquireSRWLockExclusive(${lock})`] : []), `${cell} = ${i + 1}`, ...(guard ? [`ReleaseSRWLockExclusive(${lock})`] : [])];
        return [...(guard ? [`AcquireSRWLockShared(${lock})`] : []), `if ${cell} == 99 { print("no") }`, ...(guard ? [`ReleaseSRWLockShared(${lock})`] : [])];
    }).map(line => indent + line);
    for (const t of [3, 2, 1]) lines.push(`func work${t}(at: *u8): u32 {`, '    unsafe {', ...body(t, '        '), '    }', '    return 0', '}');
    lines.push('func main() {', `    let numbers: List<u64> = list[${Array(20).fill('0').join(', ')}]`, '    unsafe {', '        let at = numbers.data() as *u8', ...body(0, '        '), '    }', '    print("done")', '}', '');
    return { text: lines.join('\n'), racy: locked ? [] : [...racy].sort() };
}
const counted = { racy: 0, clean: 0 };
fs.copyFileSync(path.join(fixtures, 'threads.kon'), path.join(work, 'threads.kon'));
for (let i = 0; i < seedCount; i++) {
    const seed = firstSeed + i;
    checks.push([`random ${seed}`, async () => {
        for (const locked of [false, true]) {
            const { text, racy } = program(seed, locked);
            const name = `random-${seed}${locked ? '-locked' : ''}`;
            const source = path.join(work, `${name}.kon`);
            fs.writeFileSync(source, text);
            const exe = path.join(work, `${name}.exe`);
            const made = await run(kon, ['build', source, '-o', exe, '--race', modes[seed % 2]]);
            assert.equal(made.status, 0, made.text);
            counted[racy.length > 0 ? 'racy' : 'clean']++;
            for (const at of ['0', String(seed)]) {
                const ran = await run(exe, [], { KON_RACE_SEED: at });
                const found = [...new Set(reports(ran.text).map(r => r.byte / 8))].sort();
                assert.deepEqual(found, racy, `seed ${at}, ${source}\n${ran.text}`);
                assert.equal(ran.status, racy.length > 0 ? 66 : 0, ran.text);
            }
        }
    }]);
}
checks.push(['kon test', async () => {
    const racy = path.join(work, 'racy-counter.kon');
    const clean = path.join(work, 'clean-locks.kon');
    for (const file of [racy, clean]) fs.copyFileSync(path.join(fixtures, path.basename(file)), file);
    let result = await run(kon, ['test', '--race', clean, racy]);
    assert.equal(result.status, 1, result.text);
    assert.match(result.text, /race: none in .*clean-locks\.kon/);
    assert.match(result.text, /race: .*racy-counter\.kon has a race \(run 1 of 1\)/);
    assert.ok(!fs.existsSync(`${racy}.race.exe`), 'the program was left behind');
    // A file named without its folder.
    result = await run(kon, ['test', '--race', 'clean-locks.kon'], {}, work);
    assert.equal(result.status, 0, result.text);
    assert.match(result.text, /race: none in clean-locks\.kon/);
    for (const args of [['--race'], ['--race', '--runs', '0', racy], ['--race', '--runs', racy], ['--race', '--release', racy], ['--race', '--what', racy]]) {
        result = await run(kon, ['test', ...args]);
        assert.equal(result.status, 2, `${args.join(' ')}: ${result.text}`);
    }
}]);
checks.push(['builds that --race does not go with', async () => {
    const source = path.join(fixtures, 'clean-release.kon');
    for (const flags of [['--release'], ['--trace-failure'], ['--hot-reload'], ['--no-debug-traps'], ['--sanitize=address'], ['--shared'],
        ['--profile'], ['--lto'], ['--target', 'wasm32']]) {
        const result = await run(kon, ['build', source, '-o', path.join(work, 'refused.exe'), '--race', ...flags]);
        assert.notEqual(result.status, 0, flags.join(' '));
        assert.ok(!fs.existsSync(path.join(work, 'refused.exe')), flags.join(' '));
    }
}]);
// The switch only raises the limits here: a program of this backend is made whole, not of pieces of an earlier build that never
// met the detector's pass.
checks.push(['a large program', async () => {
    for (const mode of ['--fast-dev', '--kon-opt']) {
        const exe = path.join(work, `large${mode}.exe`);
        const made = await run(kon, ['build', path.join(fixtures, 'racy-counter.kon'), '-o', exe, '--race', '--large-program', mode]);
        assert.equal(made.status, 0, made.text);
        assert.equal((await run(exe, [])).status, 66, `${mode}: nothing was found`);
    }
}]);
checks.push(['off', async () => {
    for (const mode of ['', '--fast-dev', '--kon-opt', '--release']) {
        const exe = path.join(work, `off${mode}.exe`);
        const saved = path.join(work, `off${mode}.ll`);
        const made = await run(kon, ['build', path.join(fixtures, 'clean-release.kon'), '-o', exe, ...(mode ? [mode] : [])], { KON_SAVE_IR: saved });
        assert.equal(made.status, 0, made.text);
        assert.ok(!fs.readFileSync(saved, 'utf8').includes('race'), `${mode}: the text names the detector`);
        assert.ok(!fs.readFileSync(exe, 'latin1').includes('nothing orders them'), `${mode}: the detector is in the program`);
    }
}]);

const failed = [];
const only = process.argv.indexOf('--only');
const queue = only < 0 ? checks.slice() : checks.filter(([name]) => new RegExp(process.argv[only + 1]).test(name));
const asked = queue.length;
async function worker() {
    for (let check = queue.shift(); check; check = queue.shift()) {
        try { await check[1](); } catch (error) { failed.push(`${check[0]}: ${String(error.message).split('\n').slice(0, 16).join(' | ')}`); }
    }
}
Promise.all([worker(), worker(), worker()]).then(() => {
    if (only < 0 && (counted.racy === 0 || counted.clean === 0)) failed.push('random: programs of one kind only');
    if (failed.length > 0) {
        for (const line of failed.sort()) console.error(`FAIL ${line}`);
        console.error(`race: ${failed.length} of ${asked} checks failed; programs in ${work}`);
        process.exit(1);
    }
    fs.rmSync(work, { recursive: true, force: true });
    console.log(`race: planted races found and race-free programs quiet in ${modes.length} modes; ${counted.racy} random programs with races, ` +
        `${counted.clean} without; ${asked} checks`);
});
