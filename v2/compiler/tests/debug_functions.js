'use strict';

// Spec 26.61: functions left unoptimized in an optimized build. The program behaves the same, the chosen functions have
// code of their own that nobody inlined, a game's state goes through swaps between optimized, partly optimized and plain
// builds, `kon play` takes a changed src/live.profile while it runs, and wrong names and files stop the build.
//   node v2/compiler/tests/debug_functions.js KON CLANG
// spec: 26.61/debug-function-name-given-as-often-as, 26.61/a-name-that-no-function-has-stops
// spec: 26.61/a-program-behaves-the-same-with-any, 26.61/live-profile-file-goes-with-hot-reload
// spec: 26.61/kon-play-reads-src-live-profile-and
// spec: 26.61/name-is-the-name-a-trap-report
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
const root = path.resolve(__dirname, '../../..');
if (process.platform !== 'win32') {
    console.log('Functions left unoptimized: skipped, --kon-opt writes Windows programs only');
    process.exit(0);
}
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/debug-functions-'));
const at = name => path.join(work, name);
const env = { ...process.env, KON_CC: clang, PATH: path.dirname(clang) + path.delimiter + process.env.PATH };
function run(program, args, extra = {}) {
    const done = spawnSync(program, args, { cwd: work, env: { ...env, ...extra }, encoding: 'utf8', timeout: 300000, windowsHide: true });
    assert.ifError(done.error);
    return { status: done.status, text: done.stdout + done.stderr };
}
function build(args, extra) {
    const done = run(kon, ['build', ...args], extra);
    assert.equal(done.status, 0, args.join(' ') + '\n' + done.text);
    return done.text;
}

// The functions of an object by the name a trap report shows, from its CodeView (S_GPROC32 records): name -> bytes.
function procedures(file) {
    const b = fs.readFileSync(file), found = new Map();
    for (let i = 0; i + 40 < b.length; ++i) {
        if (b.readUInt16LE(i) !== 0x1110) continue;
        const length = b.readUInt16LE(i - 2 < 0 ? 0 : i - 2);
        if (length < 37 || length > 400) continue;
        const end = b.indexOf(0, i + 37);
        const name = b.toString('latin1', i + 37, end);
        if (!/^[$\w.]+$/.test(name)) continue;
        found.set(name, (found.get(name) || []).concat(b.readUInt32LE(i + 14)));
    }
    return found;
}

fs.writeFileSync(at('other.kon'), 'pub func bump(x: i64): i64 {\n    return x + 7\n}\n');
fs.writeFileSync(at('main.kon'), `import "other.kon" as other

struct Counter {
    total: i64
    func add(edit self, x: i64) {
        self.total += x
    }
}
func bump(x: i64): i64 {
    let more = x * 3
    let less = more - x
    return less + 1
}
func pick(values: view List<i64>, at: u64): i64 {
    return values[at]
}
func larger<T>(a: T, b: T): T where T: Copy {
    return b
}
func main(): i32 {
    let values: List<i64> = list[4, 5, 6]
    var c = Counter { total: 0 }
    for i in 0..(1000 as u64) {
        c.add(bump(pick(view values, i % 3)))
        c.add(other.bump(larger<i64>(1, 2)))
    }
    let total = c.total
    print("{total}")
    let last = pick(view values, total as u64)
    print("{last}")
    return 0
}
`);

function checkPrograms() {
    const cases = [[], ['bump'], ['pick', 'Counter.add'], ['other.kon:bump'], ['larger', 'main.kon:bump'], ['main', 'pick', 'bump', 'Counter.add', 'larger']];
    const built = cases.map((names, i) => {
        const args = names.flatMap(name => ['--debug-function', name]);
        const object = at(`kept${i}.o`);
        build([at('main.kon'), '-o', at(`p${i}.exe`), '--kon-opt', '-g', ...args], { KON_OPT_KEEP: object });
        const ran = run(at(`p${i}.exe`), []);
        return { ran, has: procedures(object) };
    });
    for (const [i, { ran, has }] of built.entries()) {
        const what = 'with ' + (cases[i].join(', ') || 'no function chosen');
        assert.deepEqual(ran, built[0].ran, what + ': the same output, report and exit code');
        for (const name of cases[i]) assert.ok(has.has(name.replace(/^.*:/, '')), `${what}: ${name} has code of its own`);
    }
    assert.match(built[0].ran.text, /^19998\r?\ntrap: index out of bounds/, built[0].ran.text);
    assert.notEqual(built[0].ran.status, 0);
    // With none chosen these are parts of main; one file's `bump` leaves the other's alone.
    for (const name of ['bump', 'pick', 'Counter.add', 'larger']) assert.ok(!built[0].has.has(name), name + ' is inlined when it is not chosen');
    assert.equal(built[1].has.get('bump').length, 2, 'a plain name means every function of that name');
    assert.equal(built[3].has.get('bump').length, 1, 'a file name chooses one');
    assert.equal(built[4].has.get('bump').length, 1);
}

function refused(args, status, words) {
    const done = run(kon, ['build', at('main.kon'), '-o', at('refused.exe'), ...args]);
    assert.equal(done.status, status, args.join(' ') + '\n' + done.text);
    assert.match(done.text, words, args.join(' '));
    assert.ok(!fs.existsSync(at('refused.exe')) && !fs.existsSync(at('refused.dll')), args.join(' ') + ': nothing is written');
}
function checkRefusals() {
    const chosen = ['--debug-function', 'bump'];
    refused(['--kon-opt', '--debug-function', 'bumb'], 14, /K2-DEBUG-FN: no function of this program is called `bumb`/);
    refused(['--kon-opt', '--debug-function', 'other.kon:pick'], 14, /`other\.kon:pick`/);
    refused(['--kon-opt', '--debug-function', 'ther.kon:bump'], 14, /`ther\.kon:bump`/);
    refused(['--kon-opt', '--debug-function', ''], 14, /K2-DEBUG-FN/);
    for (const flags of [[], ['--fast-dev'], ['--release'], ['--kon-opt', '--no-debug-traps']]) refused([...flags, ...chosen], 2, /K2-DEBUG-FN: --debug-function goes with --kon-opt/);
    refused(['--kon-opt', '--debug-function'], 2, /K2-DEBUG-FN: --debug-function needs the name/);
    refused(['--hot-reload', '--live-profile'], 2, /K2-LIVE-PROFILE: --live-profile takes one file/);
    const profile = text => { fs.writeFileSync(at('bad.profile'), text); return ['--live-profile', at('bad.profile')]; };
    refused(profile('optimize\n'), 2, /K2-LIVE-PROFILE: --live-profile goes with --hot-reload/);
    refused([...profile('optimize\n'), '--hot-reload', '--kon-opt'], 2, /K2-LIVE-PROFILE/);
    for (const [text, words] of [
        ['optimise\n', /line 1 is neither/], ['optimize\n\n# a comment\ndebug\n', /line 4 is neither/], ['optimize\ndebug a b\n', /line 2 is neither/],
        ['debug bump\n', /needs `optimize`/], [Buffer.from([100, 101, 98, 117, 103, 32, 255, 10]), /line 1 is not UTF-8/],
    ]) refused([...profile(text), '--hot-reload'], 2, words);
}

// A game whose state goes through builds of each kind; host.c of the hot-reload test does the swaps and counts blocks.
function checkSwaps() {
    const fixtures = path.join(__dirname, 'fixtures/h3');
    const game = fs.readFileSync(path.join(fixtures, 'game.kon'), 'utf8').replace(/\r\n/g, '\n')
        .replaceAll('"../../../../lib/', '"../../v2/lib/')
        .replace('func gain()', '@tweak(-1, 1)\nconst bias: i64 = -1\nfunc gain()').replace('return 1 }', 'return bias + 1 }');
    fs.writeFileSync(at('game.kon'), game);
    fs.writeFileSync(at('other_state.kon'), game.replace('    score: i64\n', '    score: i64\n    extra: i64\n').replace('score: 0,', 'score: 0, extra: 0,'));
    fs.writeFileSync(at('live.profile'), '');
    const library = (name, source, profile) => {
        if (profile === null) fs.rmSync(at('live.profile'), { force: true }); else fs.writeFileSync(at('live.profile'), profile);
        build([at(source), '--hot-reload', '--live-profile', at('live.profile'), '-o', at(name)], { KON_OPT_KEEP: at(name + '.o') });
        return at(name);
    };
    const whole = library('whole.dll', 'game.kon', '# all of it\noptimize\n');
    const some = library('some.dll', 'game.kon', 'optimize\r\ndebug step  # where the trouble is\r\ndebug gain\r\n');
    const plain = library('plain.dll', 'game.kon', null);
    const other = library('other.dll', 'other_state.kon', 'optimize\n');
    assert.ok(!fs.existsSync(at('plain.dll.o')), 'without a profile the optimizer does not run');
    // The same bytes as the flags the profile stands for.
    build([at('game.kon'), '--hot-reload', '--fast-dev', '-o', at('flag.dll')]);
    assert.ok(fs.readFileSync(plain).equals(fs.readFileSync(at('flag.dll'))), 'no profile: as --fast-dev');
    build([at('game.kon'), '--hot-reload', '--kon-opt', '--debug-function', 'gain', '--debug-function', 'step', '-o', at('flag.dll')]);
    assert.ok(fs.readFileSync(some).equals(fs.readFileSync(at('flag.dll'))), 'a profile: as --kon-opt with --debug-function');
    assert.equal(run(clang, ['-O2', path.join(fixtures, 'host.c'), '-o', at('host.exe')]).status, 0);
    const outputs = [[whole, some], [some, plain], [plain, whole]].map(([a, b], i) => {
        const done = run(at('host.exe'), [at(`live${i}.dll`), a, b, other, '50']);
        assert.equal(done.status, 0, done.text);
        return done.text;
    });
    assert.equal(outputs[1], outputs[0]);
    assert.equal(outputs[2], outputs[0], 'the game goes on the same whichever builds take turns');
}

// The live game: its profile is written, broken, repaired and removed while it runs.
async function checkPlay() {
    const project = at('project');
    fs.mkdirSync(path.join(project, 'src'), { recursive: true });
    const lib = path.join(path.dirname(kon), 'std').replaceAll('\\', '/');
    assert.ok(fs.existsSync(lib), lib);
    fs.writeFileSync(path.join(project, 'src/game.kon'), `import "std/play.kon" as play

pub struct World {
    tick: u64
    moved: i64
}
func advance(x: i64): i64 {
    return x + 1
}
pub func init(): World {
    return World { tick: 0, moved: 0 }
}
pub func step(world: edit World, dt: f64) {
    world.tick += 1
    world.moved = advance(world.moved)
}
pub func render(world: view World) {
}
`);
    const profile = path.join(project, 'src/live.profile'), session = path.join(project, 'build/play/live');
    const live = spawn(kon, ['play', project, '--hidden', '--seconds', '110'], { cwd: work, env, windowsHide: true });
    let text = '', over = false, turn = 0;
    for (const stream of [live.stdout, live.stderr]) stream.on('data', data => { text += data; });
    const ended = new Promise(resolve => live.on('close', () => { over = true; resolve(); }));
    async function until(what, found) {
        for (const end = Date.now() + 60000; Date.now() < end && !over;) {
            const value = await found();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 40));
        }
        // It may have happened just before the game ended.
        const last = await found();
        if (last) return last;
        assert.fail(`${what}: did not happen\n${text}`);
    }
    // The host's answer to a command file. What it prints comes when it ends.
    async function ask(op) {
        const stem = name => path.join(session, `${name}-${turn}.json`);
        fs.writeFileSync(stem('new'), JSON.stringify({ op }));
        fs.renameSync(stem('new'), stem('cmd'));
        await until(`an answer to ${op}`, () => fs.existsSync(stem('res')));
        return JSON.parse(fs.readFileSync(path.join(session, `res-${turn++}.json`), 'utf8'));
    }
    const swaps = async count => until(`swap ${count}`, async () => (await ask('inspect')).reloads === count);
    try {
        await until('the live game', () => fs.existsSync(path.join(session, 'ready.json')));
        await until('a first second', async () => (await ask('inspect')).tick > 60);
        fs.writeFileSync(profile, 'optimize\n');
        await swaps(1);
        fs.writeFileSync(profile, 'optimize\ndebug advance\n');
        await swaps(2);
        const log = path.join(session, 'build.log');
        fs.writeFileSync(profile, 'optimize\ndebug advanse\n');
        await until('a refused build', () => fs.readFileSync(log, 'utf8').includes('`advanse`'));
        await until('a second after it', async () => { const at_ = (await ask('inspect')).tick; await new Promise(resolve => setTimeout(resolve, 1000)); return (await ask('inspect')).tick > at_; });
        fs.rmSync(profile);
        await swaps(3);
        await ask('stop');
        await ended;
    } finally {
        if (!over) spawnSync('taskkill', ['/PID', String(live.pid), '/T', '/F'], { windowsHide: true });
        await ended;
    }
    const ticks = [...text.matchAll(/new build swapped in at tick (\d+), state kept/g)].map(found => +found[1]);
    assert.equal(ticks.length, 3, text);
    assert.ok(ticks[0] > 60 && ticks[1] > ticks[0] && ticks[2] > ticks[1], 'the world goes on: ' + ticks);
    assert.match(text, /not built, the running game goes on:\s+K2-DEBUG-FN: no function of this program is called `advanse`/);
}

(async () => {
    checkPrograms();
    checkRefusals();
    checkSwaps();
    await checkPlay();
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    console.log('Functions left unoptimized: 6 choices behave alike and keep their own code, 3 pairs of hot-reload builds take turns on one state, kon play follows its profile, 17 wrong choices refused');
})().catch(problem => { console.error(problem); process.exit(1); });
