'use strict';

// Spec 26.62: a running program frozen into an image and resumed from it, traps it survives, and patches it takes while
// it runs, each only after a person approved it.
//  1. Images of a state with every kind of storage: written, read in another process, the same run after it; cut, changed
//     and foreign ones refused; thousands of changed ones that are refused or give a state that can be dropped.
//  2. A TCP server under load survives traps and takes patches: no connection drops, every total is right. Libraries that
//     cannot be loaded, trap while loading or have another layout leave it as it was. Also under AddressSanitizer.
//  3. kon play --patches with kon patch and kon snapshot: a failure, wrong fixes refused for each reason, a right one that
//     only a console can approve, and a game that goes on from an image without its first ticks.
//  4. The game of a person at work goes on after traps, and takes the repaired source.
//   node v2/compiler/tests/live_patch.js KON CLANG Z3 [images|server|live|play]
// spec: 26.62/images, 26.62/the-guard, 26.62/kon-play-patches
// spec: 26.62/kon-patch-propose-folder-file-source-with-new, 26.62/kon-patch-show-approve-refuse-n
// spec: 26.62/kon-snapshot-save-file-session-dir-folder
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const [kon, clang, z3] = process.argv.slice(2, 5).map(p => path.resolve(p));
const only = process.argv[5];
const root = path.resolve(__dirname, '../../..');
if (process.platform !== 'win32') {
    console.log('Live patches: skipped, the guard is for Windows programs only');
    process.exit(0);
}
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/live-patch-'));
const at = (...names) => path.join(work, ...names);
const fixtures = path.join(__dirname, 'fixtures/live-patch');
const env = { ...process.env, KON_CC: clang, KON_Z3: z3, PATH: path.dirname(clang) + path.delimiter + process.env.PATH };
function run(program, args, extra = {}) {
    const done = spawnSync(program, args, { cwd: work, env, encoding: 'utf8', timeout: 300000, windowsHide: true, ...extra });
    assert.ifError(done.error);
    return { status: done.status, text: done.stdout + done.stderr };
}
function good(program, args) {
    const done = run(program, args);
    assert.equal(done.status, 0, args.join(' ') + '\n' + done.text);
    return done.text;
}
const std = name => path.join(root, 'v2/lib', name);
const part = name => path.join(path.dirname(kon), 'runtime', name);
const windows = ['-luser32', '-lgdi32', '-lwinmm', '-lws2_32'];
// The hot host and its window in Kon (runtime/*.o) and in C.
const hosts = {
    kon: { flags: ['--kon-opt'], host: [part('hot_reload.o'), part('tweak.o'), part('play_host.o')], library: ['--kon-opt'] },
    asan: { flags: ['--sanitize=address'], host: ['hot_reload.c', 'tweak.c', 'play.c', 'play_host.c', 'sys.c', 'net.c'].map(std), library: ['--sanitize=address'] },
};
function host(name, mode) {
    const file = at(`${name}-${mode}.exe`);
    good(kon, ['build', path.join(fixtures, name + '.kon'), '-o', file, ...hosts[mode].flags, '--link', ...hosts[mode].host, ...windows]);
    return file;
}
function library(name, source, edits, mode, more = []) {
    let text = fs.readFileSync(source, 'utf8').replaceAll('../../../../lib/', path.relative(work, path.join(root, 'v2/lib')).replaceAll('\\', '/') + '/');
    for (const [a, b] of edits) { assert.ok(text.includes(a), a); text = text.replace(a, b); }
    fs.writeFileSync(at(name + '.kon'), text);
    good(kon, ['build', at(name + '.kon'), '--hot-reload', '-o', at(name + '.dll'), ...hosts[mode].library, '--link', ...more]);
    return at(name + '.dll');
}
const plain = file => fs.readFileSync(file);

function checkImages(mode) {
    const program = host('image_host', mode), h3 = path.join(__dirname, 'fixtures/h3/game.kon');
    const tweaks = [mode === 'kon' ? part('tweak.o') : std('tweak.c')];
    const game = library('image-' + mode, h3, [], mode, tweaks);
    const file = at(mode + '.image');
    const whole = good(program, [game, 'write', file]);
    assert.equal(good(program, [game, 'read', file]), whole, 'the image goes on as the game it was taken from');
    // A state with another layout: the fields it still has come along.
    const wider = library('wider-' + mode, h3, [['    score: i64\n', '    extra: i64\n    score: i64\n'], ['score: 0,', 'extra: 5, score: 0,']], mode, tweaks);
    assert.equal(good(program, [wider, 'read', file]), whole, 'an image goes through the migration');
    const refuse = (what, bytes, why = 'Damaged') => {
        fs.writeFileSync(at('bad.image'), bytes);
        const done = run(program, [game, 'read', at('bad.image')]);
        assert.equal(done.status, 5, what + done.text);
        assert.ok(done.text.includes('ImageError.' + why), done.text);
        assert.match(done.text, /one world 4 4 /, 'the game keeps its own state');
    };
    const data = plain(file);
    refuse('empty', Buffer.alloc(0));
    refuse('cut', data.subarray(0, data.length - 1));
    refuse('longer', Buffer.concat([data, Buffer.alloc(1)]));
    refuse('foreign', plain(game).subarray(0, 4096));
    for (let i = 0; i < 24; ++i) {
        const changed = Buffer.from(data), spot = Math.floor(i * data.length / 24);
        changed[spot] ^= 1 << i % 8;
        refuse('one bit at ' + spot, changed);
    }
    const count = mode === 'kon' ? 4000 : 400;
    for (const seed of [10600, 10601, 10602]) {
        const done = good(program, [game, 'fuzz', String(seed), String(count)]);
        assert.match(done, /taken [1-9]\d* refused [1-9]\d*/);
        assert.ok(done.includes(whole.trim()), 'the state of before after each of them');
    }
}

const mean = ['return total / among }', 'if among == 0 { return 0 }\n    return total / among }'];
const extra = [['    served: u64\n', '    extra: i64\n    served: u64\n'], ['served: 0,', 'extra: 0, served: 0,']];
const save = `
pub func save(world: view World): List<u8> {
    var out: List<u8> = list[]
    for i in 0..world.clients.length {
        for k in (0 as u64)..8 { out.add((world.clients[i].total >> ((k * 8) as i64) & 255) as u8) }
    }
    return out
}
`;
const load = `
pub func load(world: edit World, data: view List<u8>) {
    let count = data.length / 8
    for i in 0..count {
        var total: i64 = 0
        for k in (0 as u64)..8 { total = total | (data[i * 8 + k] as i64) << ((k * 8) as i64) }
        world.clients.add(Client { name: "client {i}", total: total, requests: list[] })
    }
    // extra
}
`;
const loadExtra = load.replace('// extra', 'world.extra = count as i64');
async function checkServer(mode) {
    const program = host('server_host', mode), source = path.join(fixtures, 'server.kon');
    const more = [mode === 'kon' ? part('tweak.o') : std('tweak.c')];
    if (mode === 'asan') more.push(std('play.c'));
    const make = (name, edits, tail = '') => {
        const copy = at(`${name}-${mode}-source.kon`);
        fs.writeFileSync(copy, fs.readFileSync(source, 'utf8') + tail);
        return library(`${name}-${mode}`, copy, edits, mode, more);
    };
    const first = make('first', [], save + load);
    const wide = make('wide', [mean, ...extra]);
    const hook = make('hook', [mean], save + load + '\npub func onReload(world: edit World) {\n    world.clients.clear()\n    let none_ = world.clients[0].total\n}\n');
    const loader = make('loader', [mean, ...extra], save + loadExtra.replace('let count = data.length / 8', 'let count = data.length / 8 + 1'));
    const fixed = make('fixed', [mean], save + load);
    const moved = make('moved', [mean, ...extra], save + loadExtra);
    fs.writeFileSync(at('junk.dll'), 'not a library');
    const session = at('session-' + mode);
    fs.mkdirSync(session);
    const live = at(`live-${mode}.dll`);
    fs.copyFileSync(first, live);
    const server = spawn(program, [live, session], { cwd: work, env, windowsHide: true });
    let text = '', over = false;
    for (const stream of [server.stdout, server.stderr]) stream.on('data', data => { text += data; });
    const ended = new Promise(resolve => server.on('close', code => { over = true; resolve(code); }));
    try {
        for (const end = Date.now() + 60000; !fs.existsSync(path.join(session, 'port')); await pause(20)) assert.ok(Date.now() < end && !over, text);
        const port = +fs.readFileSync(path.join(session, 'port'), 'utf8');
        const connect = () => new Promise((resolve, reject) => {
            const socket = net.connect(port, '127.0.0.1', () => resolve(ask));
            let held = '', waiting;
            socket.on('data', data => {
                held += data;
                const end = held.indexOf('\n');
                if (end >= 0) { const line = held.slice(0, end).trim(); held = held.slice(end + 1); waiting(line); }
            });
            socket.on('error', reject);
            socket.on('close', () => { if (!ask.done) reject(new Error('a connection dropped')); if (waiting) waiting('dropped'); });
            const ask = line => new Promise(answered => { waiting = answered; socket.write(line + '\n'); });
            ask.end = () => { ask.done = true; socket.end(); };
        });
        const control = await connect();
        let going = true, answered = 0, trapped = 0, repaired = 0, phase = 'first';
        const worst = {};
        // Each client keeps its own books and asks one request after another.
        const clients = Array.from({ length: 8 }, async (_, who) => {
            const ask = await connect();
            let total = 0;
            for (let n = 1; going; ++n) {
                const begun = process.hrtime.bigint();
                if (n % 40 === 0) {
                    const during = phase, answer = await ask(`${who} 2 0`);
                    if (answer === 'Ran.Trapped') { ++trapped; assert.equal(during, 'first', 'the repaired code traps no more'); }
                    else { ++repaired; assert.equal(answer, '0'); assert.notEqual(phase, 'first'); }
                } else if (n % 7 === 0) {
                    assert.equal(await ask(`${who} 2 3`), String(Math.trunc(total / 3)));
                } else {
                    total += n;
                    assert.equal(await ask(`${who} 1 ${n}`), String(total), `client ${who}: nothing is lost`);
                }
                ++answered;
                const ms = Number(process.hrtime.bigint() - begun) / 1e6;
                worst[phase] = Math.max(worst[phase] || 0, ms);
            }
            ask.end();
            return total;
        });
        const all = Promise.all(clients);
        const load_ = async count => { for (const end = answered + count; answered < end;) { await Promise.race([pause(5), all]); assert.ok(!over, text); } };
        await load_(2000);
        for (const [file, why] of [[at('junk.dll'), 'NotLoadable'], [wide, 'LayoutChanged'], [hook, 'Trapped'], [loader, 'Trapped']]) {
            assert.equal(await control('patch ' + file), 'Loaded.' + why);
            await load_(400);
            assert.equal(phase, 'first');
        }
        assert.ok(trapped > 0);
        const before = trapped;
        // The answer to a request sent just before the patch may still be the old one.
        phase = 'swapping';
        assert.equal(await control('patch ' + fixed), 'Loaded.InPlace');
        phase = 'fixed';
        await load_(1500);
        assert.equal(await control('patch ' + moved), 'Loaded.Migrated');
        await load_(1500);
        going = false;
        await all;
        assert.ok(repaired > 0 && trapped <= before + 8);
        const last = await control('end');
        assert.match(last, /^\d+ \d+$/, last + ' ' + await ended + ' ' + text);
        control.end();
        assert.equal(await ended, 0, text);
        const found = /traps (\d+) blocks (\d+)/.exec(text);
        assert.ok(found, text);
        assert.equal(+found[1], trapped);
        assert.equal(+found[2], 0, 'no block of the library is left');
        assert.ok(!text.includes('AddressSanitizer'), text);
        assert.deepEqual(fs.readdirSync(work).filter(name => name.includes('.hot-')), [], 'private copies left behind');
        // The last failures are there, and no more than sixteen.
        const kept = fs.readdirSync(session).filter(name => name.startsWith('failure-'));
        assert.ok(kept.length >= 2 && kept.length <= 32, kept.join());
        return `${answered} answers, ${trapped} traps survived, slowest answer ${worst.first.toFixed(0)} ms before and ${worst.fixed.toFixed(0)} ms after the patch`;
    } finally {
        if (!over) spawnSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { windowsHide: true });
        await ended;
    }
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
// Commands for the host of a session; their counter is shared with kon patch.
function asker(session, alive) {
    return async command => {
        const counter = path.join(session, 'next'), n = fs.existsSync(counter) ? +fs.readFileSync(counter, 'utf8') : 0;
        fs.writeFileSync(counter, String(n + 1));
        fs.writeFileSync(path.join(session, 'new.json'), JSON.stringify(command));
        fs.renameSync(path.join(session, 'new.json'), path.join(session, `cmd-${n}.json`));
        const answer = path.join(session, `res-${n}.json`);
        for (const end = Date.now() + 60000; !fs.existsSync(answer); await pause(5)) { assert.ok(Date.now() < end, 'no answer'); alive(); }
        const found = JSON.parse(fs.readFileSync(answer, 'utf8'));
        fs.rmSync(answer);
        return found;
    };
}

// The game of a person at work: from tick 100 on every step traps, until its source is saved again.
async function checkLive() {
    const project = at('working'), game = path.join(project, 'src/game.kon'), session = path.join(project, 'build/play/live');
    fs.mkdirSync(path.join(project, 'src'), { recursive: true });
    const text = fs.readFileSync(path.join(fixtures, 'game.kon'), 'utf8');
    fs.writeFileSync(game, text.replace('play.input().buttons != 0', 'world.tick >= 100'));
    const live = spawn(kon, ['play', 'working', '--hidden', '--seconds', '100'], { cwd: work, env, windowsHide: true });
    let said = '', over = false;
    for (const stream of [live.stdout, live.stderr]) stream.on('data', data => { said += data; });
    const ended = new Promise(resolve => live.on('close', () => { over = true; resolve(); }));
    const ask = asker(session, () => assert.ok(!over, said));
    const until = async (what, found) => { for (const end = Date.now() + 60000; !await found(); await pause(30)) assert.ok(Date.now() < end && !over, what + '\n' + said); };
    try {
        await until('the live game', () => fs.existsSync(path.join(session, 'ready.json')));
        await until('traps', async () => (await ask({ op: 'about' })).traps > 20);
        const stuck = await ask({ op: 'about' });
        assert.deepEqual([stuck.tick, stuck.stopped, stuck.failure], [99, false, 3], 'it waits before the tick that traps');
        fs.writeFileSync(game, text);
        await until('the repaired game', async () => (await ask({ op: 'inspect' })).tick > 130);
        const now = await ask({ op: 'inspect' });
        // A save the watcher sees half done is built twice.
        assert.ok(now.reloads === 1 || now.reloads === 2, String(now.reloads));
        assert.equal(now.numbers[0], now.tick, 'the state came along');
        // Another state: what is new and what is gone is said (spec 26.66), and `restart` begins again with the new init.
        // Without `save` and `load`, which would take care of it themselves.
        fs.writeFileSync(game, text.slice(0, text.indexOf('pub func save(')).replace('    title: String\n', '    lives: i64\n').replace(', title: String("start")', ', lives: 3').replace('        world.title = "tick {world.tick}"\n', '').replace('score: 0,', 'score: 400,'));
        await until('another state', async () => (await ask({ op: 'inspect' })).reloads > now.reloads);
        const later = await ask({ op: 'inspect' });
        assert.ok(later.tick > now.tick && later.numbers[0] < 400, JSON.stringify(later));
        assert.deepEqual(await ask({ op: 'restart' }), { op: 'restart', ok: true, tick: 0 });
        const begun = await ask({ op: 'inspect' });
        assert.ok(begun.tick < 60 && begun.numbers[0] >= 400, JSON.stringify(begun));
        await ask({ op: 'stop' });
        await ended;
        assert.match(said, /new build swapped in at tick \d+, state kept\s+kon play: {3}lives: new\s+kon play: {3}title: gone/);
        return `a live game that trapped ${stuck.traps} times in a row went on when its source was saved`;
    } finally {
        if (!over) spawnSync('taskkill', ['/PID', String(live.pid), '/T', '/F'], { windowsHide: true });
        await ended;
    }
}

async function checkPlay() {
    const project = at('project'), game = path.join(project, 'src/game.kon'), session = path.join(project, 'build/play/served');
    fs.mkdirSync(path.join(project, 'src'), { recursive: true });
    fs.mkdirSync(path.join(project, 'replays'));
    const text = fs.readFileSync(path.join(fixtures, 'game.kon'), 'utf8');
    fs.writeFileSync(game, text);
    // Forty ticks with a jump at the end, which must stay as they are.
    const replay = JSON.parse(good(kon, ['play', 'project', '--ticks', '40', '--inputs', '39*;1*jump=1', '--record', 'project/replays/jump.kin']).split('\n').find(line => line.startsWith('{')));
    assert.ok(replay.replay.checks >= 40);
    // Gate 6: to tick 60, an image, and on from there with other code.
    const first = JSON.parse(good(kon, ['play', 'project', '--ticks', '60', '--save-snapshot', 'at60.image']).split('\n').find(line => line.startsWith('{')));
    assert.equal(first.image.tick, 60);
    const crash = run(kon, ['play', 'project', '--ticks', '1', '--inputs', '1*jump=1', '--resume-snapshot', 'at60.image']);
    assert.notEqual(crash.status, 0, 'the deliberate bug');
    fs.writeFileSync(game, text.replace('return LEVELS[at]', 'if at > 3 { return 4 }\n    return LEVELS[at]'));
    const resumed = JSON.parse(good(kon, ['play', 'project', '--ticks', '1', '--inputs', '1*jump=1', '--resume-snapshot', 'at60.image']).split('\n').find(line => line.startsWith('{')));
    assert.equal(resumed.tick, 61, 'ticks 1 to 60 did not run again');
    assert.deepEqual(resumed.numbers.slice(0, 3), [65, 6, 61]);
    fs.writeFileSync(game, text);
    fs.writeFileSync(at('cut.image'), plain(at('at60.image')).subarray(0, 100));
    assert.match(run(kon, ['play', 'project', '--ticks', '1', '--resume-snapshot', 'cut.image']).text, /the image is refused: ImageError.Damaged/);

    const served = spawn(kon, ['play', 'project', '--patches', '--serve', session], { cwd: work, env, windowsHide: true });
    let said = '', over = false;
    for (const stream of [served.stdout, served.stderr]) stream.on('data', data => { said += data; });
    const ended = new Promise(resolve => served.on('close', () => { over = true; resolve(); }));
    const ask = asker(session, () => assert.ok(!over, said));
    const patch = (...words) => run(kon, ['patch', ...words, 'project', '--session', session]);
    try {
        for (const end = Date.now() + 90000; !fs.existsSync(path.join(session, 'ready.json')); await pause(20)) assert.ok(Date.now() < end && !over, said);
        await ask({ op: 'step', ticks: 60 });
        const jumped = await ask({ op: 'step', inputs: [{ repeat: 1, jump: true }] });
        assert.deepEqual([jumped.tick, jumped.traps, jumped.stopped], [60, 1, false], 'the trap took one tick and nothing else');
        const state = async () => { const now = await ask({ op: 'inspect' }), about = await ask({ op: 'about' }); return JSON.stringify([now.tick, now.numbers, now.checkpointChecksum, now.liveBlocks, about.library]); };
        const kept = await state();
        assert.match((await ask({ op: 'reload' })).error, /only patches a person approved/);
        assert.match((await ask({ op: 'restart' })).error, /keeps its state/);

        // Each wrong patch is refused for its reason; the game and its source stay.
        const propose = (edits, ...more) => {
            let next = text;
            for (const [a, b] of edits) { assert.ok(next.includes(a), a); next = next.replace(a, b); }
            fs.writeFileSync(at('next.kon'), next);
            return patch('propose', '--file', 'project/src/game.kon', '--with', 'next.kon', ...more);
        };
        const fix = ['return LEVELS[at]', 'if at > 3 { return 4 }\n    return LEVELS[at]'];
        const field = [['    score: i64\n', '    lives: i64\n    score: i64\n'], ['score: 0,', 'lives: 3, score: 0,']];
        const hooks = text.slice(text.indexOf('pub func save('));
        const start = 'pub func load(world: edit World, data: view List<u8>) {\n';
        const wrong = [
            ['the old source', [], /the new source is the old one/],
            ['a type error', [['return LEVELS[at]', 'return "four"']], /the edit gate/],
            ['a broken promise', [fix, ['return x + 1 }', 'return x - 1 }']], /"stage":"contract"/],
            ['a changed replay', [fix, ['world.tick += 1', 'world.tick += 2']], /"stage":"replay"/],
            ['no repair', [['LEVELS[at]', 'LEVELS[at + 0]']], /the failure is still there with the patch/],
            ['another layout', [fix, ...field, [hooks, '']], /LayoutChanged/],
            ['a migration that promises nothing', [fix, ...field], /`load` has no proved @ensures/],
            ['a migration that traps', [fix, ...field, [start, start + '    let first = data[data.length]\n']], /still there with the patch[^]*Trapped/],
        ];
        for (const [what, edits, why] of wrong) {
            // Without `save` a replay has no checkpoint, so it would refuse first.
            const kin = path.join(project, 'replays/jump.kin'), aside = what === 'another layout';
            if (aside) fs.renameSync(kin, at('jump.kin'));
            const done = propose(edits);
            if (aside) fs.renameSync(at('jump.kin'), kin);
            assert.equal(done.status, 1, what + '\n' + done.text);
            assert.match(done.text, why, what);
            assert.equal(await state(), kept, what + ' leaves the game as it was');
            assert.equal(fs.readFileSync(game, 'utf8'), text);
        }

        // The same through `kon mcp`: a wrong one refused, a right one numbered, and nothing loaded or written.
        const tool = given => {
            fs.writeFileSync(at('call.ndjson'), JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'kon_patch_propose', arguments: given } }) + '\n');
            const { result } = JSON.parse(good(kon, ['mcp', '--input', at('call.ndjson')]));
            return { failed: result.isError === true, ...JSON.parse(result.content[0].text) };
        };
        const given = { path: 'project/src/game.kon', project: 'project', session };
        const unrepaired = tool({ ...given, source: text.replace('LEVELS[at]', 'LEVELS[at + 0]') });
        assert.deepEqual([unrepaired.ok, unrepaired.failed], [false, true]);
        assert.match(unrepaired.said, /the failure is still there with the patch/);
        const repaired = tool({ ...given, source: text.replace(...fix) });
        assert.equal(repaired.ok, true, repaired.said);
        assert.ok(fs.existsSync(path.join(session, `patch-${repaired.number}`, 'patch.json')), String(repaired.number));
        assert.match(tool({ ...given, session: at('nowhere'), source: 'x' }).said, /no program runs in this session/);
        assert.match(tool({ ...given, path: '--no-failure', source: 'x' }).said, /cannot begin with -/);
        assert.equal(await state(), kept, 'the tool leaves the game as it was');
        assert.equal(fs.readFileSync(game, 'utf8'), text);
        assert.ok(!fs.existsSync(path.join(session, 'proposed.kon')));

        // The right one waits for a person.
        const offered = propose([fix]);
        assert.equal(offered.status, 0, offered.text);
        const number = /patch approve (\d+)/.exec(offered.text)[1], folder = path.join(session, 'patch-' + number);
        assert.match(offered.text, /- .*return LEVELS\[at\]/);
        assert.match(offered.text, /happens again without the patch, and not with it/);
        assert.equal(await state(), kept, 'a checked patch is not loaded');
        const load_ = () => ask({ op: 'patch', number: +number });
        assert.match((await load_()).error, /no person approved/);
        const facts = JSON.parse(fs.readFileSync(path.join(folder, 'patch.json'), 'utf8')), short = facts.library.slice(0, 8);
        const piped = run(kon, ['patch', 'approve', number, 'project', '--session', session], { input: short + '\r\n' });
        assert.equal(piped.status, 1);
        assert.match(piped.text, /a person approves at the console; there is none here/);
        // An approval of something else, and one for another version of the program.
        for (const [approval, why] of [[{ library: '0'.repeat(64), base: facts.base }, /not the one that was approved/], [{ library: facts.library, base: facts.library }, /another version of the program/]]) {
            fs.writeFileSync(path.join(folder, 'approved.json'), JSON.stringify(approval));
            assert.match((await load_()).error, why);
        }
        fs.rmSync(path.join(folder, 'approved.json'));
        good(clang, ['-O1', path.join(fixtures, 'answer.c'), '-o', at('answer.exe')]);
        const approve = line => {
            const done = run(at('answer.exe'), [line, at('answer.txt'), kon, 'patch', 'approve', number, 'project', '--session', session]);
            return { status: done.status, text: fs.readFileSync(at('answer.txt'), 'utf8') };
        };
        const no = approve('no');
        assert.equal(no.status, 1, no.text);
        assert.match(no.text, /not approved/);
        assert.equal(await state(), kept);
        // Changed after the check.
        const library_ = plain(path.join(folder, 'game.dll'));
        fs.writeFileSync(path.join(folder, 'game.dll'), Buffer.concat([library_, Buffer.alloc(1)]));
        assert.match(approve(short).text, /not the one that was checked/);
        fs.writeFileSync(path.join(folder, 'game.dll'), library_);
        const yes = approve(short);
        assert.equal(yes.status, 0, yes.text);
        assert.match(yes.text, /"outcome":"Loaded.InPlace"/);
        assert.equal(fs.readFileSync(game, 'utf8'), text.replace(...fix), 'the source follows');
        const old = JSON.parse(kept), now = JSON.parse(await state());
        assert.deepEqual(now.slice(0, 4), old.slice(0, 4), 'the state came along');
        assert.equal(now[4], facts.library);
        const again = await ask({ op: 'step', inputs: [{ repeat: 1, jump: true }] });
        assert.deepEqual([again.tick, again.traps], [61, undefined], 'the jump works now');
        assert.equal(run(kon, ['patch', 'approve', number, 'project', '--session', session]).status, 1, 'once is enough');

        // Another layout, with a `load` whose promise is proved; then refused by the person.
        const wider = text.replace(...fix);
        let next = wider;
        for (const [a, b] of [...field, [start, '@ensures(world.lives == 3)\n' + start + '    read(edit world, data)\n    world.lives = 3\n}\nfunc read(world: edit World, data: view List<u8>) {\n']]) next = next.replace(a, b);
        fs.writeFileSync(at('next.kon'), next);
        const layout = patch('propose', '--file', 'project/src/game.kon', '--with', 'next.kon', '--no-failure');
        assert.equal(layout.status, 0, layout.text);
        assert.match(layout.text, /another layout through `save` and `load`, whose contract is proved/);
        const second = /patch approve (\d+)/.exec(layout.text)[1];
        assert.equal(patch('refuse', second).status, 0);
        assert.match(run(at('answer.exe'), [short, at('answer.txt'), kon, 'patch', 'approve', second, 'project', '--session', session]).status + fs.readFileSync(at('answer.txt'), 'utf8'), /refused or loaded before/);
        good(kon, ['snapshot', 'save', 'live.image', 'project', '--session', session]);
        assert.equal(JSON.parse(good(kon, ['play', 'project', '--ticks', '4', '--resume-snapshot', 'live.image']).split('\n').find(line => line.startsWith('{'))).tick, 65);
        await ask({ op: 'stop' });
        await ended;
        return `${wrong.length} wrong patches refused, the right one loaded at tick 60 after a person's yes`;
    } finally {
        if (!over) spawnSync('taskkill', ['/PID', String(served.pid), '/T', '/F'], { windowsHide: true });
        await ended;
    }
}

(async () => {
    const told = [];
    if (!only || only === 'images') for (const mode of Object.keys(hosts)) checkImages(mode);
    if (!only || only === 'server') for (const mode of Object.keys(hosts)) told.push(`${mode} server: ${await checkServer(mode)}`);
    if (!only || only === 'live') told.push(await checkLive());
    if (!only || only === 'play') told.push(await checkPlay());
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    console.log(['Live patches: images go on as the game did, changed ones are refused', ...told].join('; '));
})().catch(problem => { console.error(problem); process.exit(1); });
