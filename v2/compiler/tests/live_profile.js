'use strict';
// The live profile of std/profiler.kon and `kon profile live` (spec 26.65). In four kinds of build the functions of a running
// program show up with their share of the time, by name; threads, a deep stack and a program that mostly sleeps too. The
// program stays right while it is read without a pause. Only this machine may ask, and only in the one way there is; a
// program that does not import the module has none of it.
//   node v2/compiler/tests/live_profile.js KON CLANG
// spec: 26.65/profiler-listen-port, 26.65/kon-profile-live-port-seconds-1-60-rate, 26.65/how-it-looks, 26.65/names
// spec: 26.65/who-may-ask
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const [kon, clang] = process.argv.slice(2, 4).map(p => path.resolve(p));
const root = path.resolve(__dirname, '../../..');
if (process.platform !== 'win32') {
    console.log('Live profile: skipped, listen gives none outside Windows');
    process.exit(0);
}
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/live-profile-'));
const at = name => path.join(work, name);
const env = { ...process.env, KON_CC: clang, PATH: path.dirname(clang) + path.delimiter + process.env.PATH };
function run(program, args) {
    const done = spawnSync(program, args, { cwd: work, env, encoding: 'utf8', timeout: 120000, windowsHide: true });
    assert.ifError(done.error);
    return { status: done.status, text: (done.stdout + done.stderr).replaceAll('\r', '') };
}
const fixture = path.join(__dirname, 'fixtures/live-profile/busy.kon');
function build(name, flags, source = fixture) {
    const done = run(kon, ['build', source, '-o', at(name), ...flags]);
    assert.equal(done.status, 0, flags + done.text);
    return at(name);
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const started = new Set();
/** The program at work: its port, and what it printed when it has ended. */
async function start(program, seconds, mode) {
    fs.rmSync(at('port.txt'), { force: true });
    const child = spawn(program, [String(seconds), mode], { cwd: work, env, windowsHide: true });
    started.add(child);
    let text = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { text += data; });
    const ended = new Promise(resolve => child.on('close', code => { started.delete(child); resolve({ code, text, rounds: parseInt(text, 10) }); }));
    let port = '';
    for (const end = Date.now() + 20000; !port; await pause(10)) {
        assert.ok(Date.now() < end && started.has(child), text);
        if (fs.existsSync(at('port.txt'))) port = fs.readFileSync(at('port.txt'), 'utf8');
    }
    return { port: +port, ended };
}
const finished = async program => { const done = await program.ended; assert.equal(done.code, 0, JSON.stringify(done)); return done; };
const get = (port, where, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, path: where, method, headers, agent: false }, answer => {
        let body = '';
        answer.on('data', data => { body += data; });
        answer.on('end', () => resolve({ status: answer.statusCode, headers: answer.headers, body }));
        answer.on('error', reject);
    });
    request.on('error', reject);
    request.end();
});
/** Folded stacks as { stack, time }, and each function's own time. */
function read(answer) {
    assert.equal(answer.status, 200, answer.body);
    const stacks = answer.body.trimEnd().split('\n').map(line => {
        const parts = /^(\S+) (\d+)$/.exec(line);
        assert.ok(parts, line);
        return { names: parts[1].split(';'), time: +parts[2] };
    });
    const own = {};
    for (const one of stacks) own[one.names.at(-1)] = (own[one.names.at(-1)] || 0) + one.time;
    const all = stacks.reduce((sum, one) => sum + one.time, 0), cpu = +answer.headers['x-kon-processor-microseconds'];
    assert.ok(Math.abs(all - cpu) <= stacks.length, `the shares make up the whole: ${all} of ${cpu}`);
    return { stacks, own, all };
}
const near = (value, wanted, off, what) => assert.ok(Math.abs(value - wanted) <= off, `${what}: ${value}, not ${wanted}`);

async function checkBuilds() {
    // Functions stand on their own in unoptimized builds; the optimizing ones put `heavy` into `deep`, or all into `main`.
    for (const [name, flags, plain] of [['fast.exe', ['--fast-dev'], true], ['opt.exe', ['--kon-opt'], false], ['debug.exe', ['--link', '-lws2_32'], true], ['release.exe', ['--release', '--link', '-lws2_32'], false]]) {
        const program = await start(build(name, ['-g', ...flags]), 4, 'on');
        const answer = await get(program.port, '/profile?seconds=2&rate=1000');
        const { own, all, stacks } = read(answer);
        assert.equal(answer.headers['x-kon-names'], 'yes', name);
        assert.ok(stacks.some(one => one.names.includes('main')), name + answer.body);
        if (plain) {
            // `heavy` does three times the work of `light`.
            near(own.heavy / all, 0.75, 0.08, name + ' heavy');
            near(own.light / all, 0.25, 0.08, name + ' light');
            assert.ok(stacks.some(one => one.names.join(';').endsWith('main;deep;deep;deep;deep;deep;deep;heavy')), answer.body);
        }
        await finished(program);
    }
}

async function checkShapes() {
    const program = at('fast.exe');
    const table = async (mode, more = []) => {
        const one = await start(program, 3, mode);
        const done = run(kon, ['profile', 'live', String(one.port), '--seconds', '1', '--rate', '1000', '--folded', 'out.folded', ...more]);
        assert.equal(done.status, 0, done.text);
        await finished(one);
        return { text: done.text, folded: fs.readFileSync(at('out.folded'), 'utf8') };
    };
    const threads = await table('threads');
    assert.match(threads.text, /^\d+ ms of processor time in 1 s, \d+ samples\n {2}self ms {2}self % {2}total ms {2}total % {2}function\n +\d+ +\d+\.\d +\d+ +\d+\.\d {2}heavy\n/);
    const deep = await table('deep');
    assert.match(deep.text, / {2}deep\n/);
    // 256 functions of 3000: the innermost ones.
    assert.ok(deep.folded.split('\n').some(line => line.split(';').length === 256 && line.includes('deep;heavy ')), deep.folded.slice(0, 300));
    // This one sleeps for most of the time, which is no work. A few looks catch it on its way into the sleep, no more.
    // It works for so little that every look of the second may miss it; the answer then counts no sample, and nothing at the wait.
    const idle = await table('idle');
    const [, whole] = /^(\d+) ms/.exec(idle.text), mine = [...idle.text.matchAll(/^ +(\d+) +\d+\.\d +\d+ +\d+\.\d {2}(light|heavy|deep|main)$/gm)].reduce((sum, row) => sum + +row[1], 0);
    assert.ok(+whole < 500, idle.text);
    assert.ok(+whole === 0 || /, 0 samples\n/.test(idle.text) || mine * 2 >= +whole - 2, idle.text);
    const few = await table('alloc', ['--top', '2']);
    assert.match(few.text, /\n {2}and \d+ more \(--top N\)\n$/);
    // Without -g there are no names, which is said.
    const bare = await start(build('bare.exe', ['--fast-dev']), 3, 'on');
    const told = run(kon, ['profile', 'live', String(bare.port), '--seconds', '1']);
    assert.match(told.text, /have no names here: build it with -g/);
    assert.match(told.text, / {2}0x[0-9a-f]+\n/);
    await finished(bare);
}

async function checkUnderLoad() {
    // Read without a pause by two clients, while threads take and give memory and call through each other.
    for (const mode of ['threads', 'alloc', 'deep']) {
        const program = await start(at('opt.exe'), 5, mode);
        let over = false, looks = 0;
        const all = program.ended.then(() => { over = true; });
        const client = async () => { while (!over) { try { const answer = await get(program.port, '/profile?seconds=1&rate=1000'); looks += +answer.headers['x-kon-looks']; } catch { await pause(20); } } };
        await Promise.all([all, client(), client()]);
        await finished(program);
        assert.ok(looks > 300, String(looks));
    }
    // The program ends in the middle of a long profile: it does not wait for it, and the client gets what there is.
    const short = await start(at('fast.exe'), 2, 'on');
    const begun = Date.now();
    const cut = await get(short.port, '/profile?seconds=60');
    assert.ok(Date.now() - begun < 15000);
    assert.ok(read(cut).own.heavy > 0);
    await finished(short);
}

async function checkRequests() {
    const program = await start(at('fast.exe'), 14, 'on'), port = program.port;
    let refused = 0;
    const refuse = async (what, status, ...how) => { const answer = await get(port, ...how); assert.equal(answer.status, status, what); assert.ok(!/ \d+$/.test(answer.body), what); ++refused; };
    assert.match((await get(port, '/')).body, /^Kon live profile\n/);
    await refuse('a page in a browser', 403, '/profile?seconds=1', { Origin: 'http://example.com' });
    await refuse('a page that says it is local', 403, '/profile?seconds=1', { origin: `http://127.0.0.1:${port}` });
    await refuse('a name of another host that leads here', 403, '/profile?seconds=1', { Host: `example.com:${port}` });
    await refuse('a name that starts alike', 403, '/profile?seconds=1', { Host: 'localhost.example.com' });
    await refuse('POST', 405, '/profile?seconds=1', {}, 'POST');
    await refuse('another path', 404, '/profiles');
    for (const query of ['seconds=0', 'seconds=61', 'seconds=', 'seconds=-1', 'seconds=1x', 'seconds=99999999999999999999', 'rate=9', 'rate=1001', 'seconds=1&rate=0']) await refuse(query, 400, '/profile?' + query);
    // Half a request, one that never ends and one that is too long hold nobody up for long.
    const silent = net.connect(port, '127.0.0.1');
    silent.on('error', () => {});
    await pause(100);
    const begun = Date.now();
    assert.equal((await get(port, '/')).status, 200);
    assert.ok(Date.now() - begun < 6000, 'a client that says nothing is let go');
    silent.destroy();
    const long = net.connect(port, '127.0.0.1');
    long.on('error', () => {});
    long.write('GET /profile HTTP/1.1\r\nX: ' + 'a'.repeat(100000));
    await new Promise(resolve => long.on('close', resolve));
    assert.equal((await get(port, '/', { Host: 'localhost:' + port })).status, 200);
    // Not on any other address of this machine.
    const others = Object.values(os.networkInterfaces()).flat().filter(one => one.family === 'IPv4' && !one.internal);
    for (const one of others) {
        const open = await new Promise(resolve => {
            const socket = net.connect({ port, host: one.address, timeout: 2000 }, () => { socket.destroy(); resolve(true); });
            for (const event of ['error', 'timeout']) socket.on(event, () => { socket.destroy(); resolve(false); });
        });
        assert.ok(!open, one.address);
    }
    // The port is this program's: another one that asks for it gets none.
    assert.equal(run(at('fast.exe'), ['1', 'on', String(port)]).status, 3);
    // What is wrong on the client's side is said.
    for (const args of [[], ['0'], ['70000'], [String(port), '--seconds', '0'], [String(port), '--seconds'], [String(port), '--what', '1']]) {
        const done = run(kon, ['profile', 'live', ...args]);
        assert.equal(done.status, 2, args.join(' ') + done.text);
        ++refused;
    }
    await finished(program);
    const nobody = run(kon, ['profile', 'live', String(port), '--seconds', '1']);
    assert.equal(nobody.status, 1);
    assert.match(nobody.text, /nothing answers on port/);
    const other = http.createServer((_, answer) => answer.end('hello'));
    await new Promise(resolve => other.listen(0, '127.0.0.1', resolve));
    const wrong = await new Promise(resolve => {
        const child = spawn(kon, ['profile', 'live', String(other.address().port), '--seconds', '1'], { cwd: work, env, windowsHide: true });
        let text = '';
        child.stdout.on('data', data => { text += data; });
        child.on('close', code => resolve({ code, text }));
    });
    other.close();
    assert.equal(wrong.code, 1);
    assert.match(wrong.text, /is no Kon profile/);
    // A program that does not ask for it has none of it.
    fs.writeFileSync(at('plain.kon'), 'func main() {\n    print("hello")\n}\n');
    assert.ok(!fs.readFileSync(build('plain.exe', ['--fast-dev'], at('plain.kon'))).includes('X-Kon-'));
    assert.ok(fs.readFileSync(at('fast.exe')).includes('X-Kon-'));
    return refused + 2;
}

(async () => {
    try {
        await checkBuilds();
        await checkShapes();
        await checkUnderLoad();
        const refused = await checkRequests();
        fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
        console.log(`Live profile: names and shares are right in 4 kinds of build, with threads, a deep stack and a sleeper; a program read without a pause stays right; ${refused} wrong requests and commands refused: PASS`);
    } finally {
        for (const child of started) child.kill();
    }
})().catch(problem => { console.error(problem); process.exit(1); });
