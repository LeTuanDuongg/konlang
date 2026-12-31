'use strict';
// node v2/compiler/tests/anything_modes.js KON CLANG
// The modes of `kon anything` for turning whole libraries into Kon: sessions on one handle (C, Python and Node), a corpus
// of files, a search for inputs that reach new code, a time budget, manifests of libraries and the batch over them. For each there is a port that passes and one
// with a planted difference, which must be found.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2).map(file => path.resolve(file));
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/anything-modes-'));
const env = { ...process.env, KON_CC: clang, LOCALAPPDATA: path.join(work, 'local'), KON_ABSORB_SOURCES: path.join(work, 'fetched') };
fs.mkdirSync(env.LOCALAPPDATA);
const fixtures = path.join(__dirname, 'fixtures/anything');
const at = (...parts) => path.join(work, ...parts);
const read = (...parts) => fs.readFileSync(at(...parts), 'utf8');
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
for (const name of ['blocks', 'stack', 'meter', 'frames', 'tally', 'deep']) fs.cpSync(path.join(fixtures, name), at(name), { recursive: true });
fs.mkdirSync(at('fetched'));
fs.renameSync(at('blocks/upstream'), at('fetched/blocks'));
fs.writeFileSync(at('blocks/library.json'), read('blocks/library.json').replace(/"@(.*?)@"/g, (_, name) => `"${sha(fs.readFileSync(at('fetched/blocks', name)))}"`));

const seed = '10100';
function anything(args, expected = 0) {
    return new Promise((done, stop) => {
        const child = spawn(kon, ['anything', ...args], { cwd: work, env, windowsHide: true });
        let out = '';
        for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { out += data; });
        child.on('error', stop);
        child.on('close', status => {
            try {
                assert.equal(status, expected, `kon anything ${args.join(' ')}: ${out}`);
                done(out);
            } catch (error) { stop(error); }
        });
    });
}
const answer = async (args, expected = 0) => JSON.parse(await anything([...args, '--jobs', '2', '--json'], expected));
const count = { planted: 0, compared: 0 };

// A copy of a pack with one thing in its port changed.
function planted(pack, name, right, wrong) {
    const copy = `${pack}-${name}`;
    fs.cpSync(at(pack), at(copy), { recursive: true });
    fs.rmSync(at(copy, 'receipt.json'), { force: true });
    fs.rmSync(at(copy, '.work'), { recursive: true, force: true });
    const file = path.join(copy, fs.readdirSync(at(copy)).find(name => name.endsWith('.kon')));
    const source = read(file);
    assert(source.includes(right), right);
    fs.writeFileSync(at(file), source.replace(right, wrong));
    // One build is enough to find it, and the test is over sooner.
    fs.writeFileSync(at(copy, 'pack.json'), JSON.stringify({ ...JSON.parse(read(copy, 'pack.json')), builds: ['O0'] }));
    count.planted++;
    return copy;
}

async function sessions() {
    for (const pack of ['blocks', 'stack', 'meter']) {
        const line = JSON.parse(read(pack, 'vectors.jsonl').split('\n')[0]);
        assert(Array.isArray(line.session) && line.result[0] === 'ok' || line.result[0] === '!', JSON.stringify(line));
        const verdict = await answer(['gate', pack, '--seed', seed, '--fuzz', '3000']);
        assert.equal(verdict.ok, true, JSON.stringify(verdict));
        assert.equal(verdict.compared, 3 * (verdict.recorded + 3000));
        count.compared += verdict.compared;
        await anything(['verify', path.join(pack, 'receipt.json')]);
    }
    for (const [pack, name, right, wrong, most, last] of [
        // Only seen after calls that do not themselves show it.
        ['blocks', 'state', 'b.state = b.state ^ (b.state >> 13)', 'b.state = b.state ^ (b.state >> 14)', 3, 'end'],
        ['blocks', 'reset', '    b.state = b.seed\n', '', 4, null],
        ['blocks', 'total', '    b.total = 0\n', '', 4, null],
        ['blocks', 'open', 'if room < 0 { return none }', '', 1, 'start'],
        ['stack', 'full', 's.items.length == s.limit', 's.items.length > s.limit', 7, 'push'],
        ['stack', 'swap', 'n > 1', 'n > 2', 5, null],
        ['meter', 'window', 'm.values.length > m.window', 'm.values.length > m.window + 1', 9, 'mean'],
        // A trap in the middle of a session.
        ['stack', 'trap', 'if s.items.length == 0 { return none }', '', 2, null],
    ]) {
        if (name === 'swap') {
            const longer = await answer(['diff', planted(pack, 'found', right, wrong), '--seed', seed, '--fuzz', '3000', '--as-found'], 1);
            assert(longer.counterexample.call.split('; ').length > most, longer.counterexample.call);
        }
        const copy = planted(pack, name, right, wrong);
        const verdict = await answer(['gate', copy, '--seed', seed, '--fuzz', '3000'], 1);
        const { call, step, original, port } = verdict.counterexample;
        const steps = call.split('; ');
        assert(steps.length <= most, `${copy}: ${call}`);
        assert.notEqual(original, port);
        if (last) assert(steps[step].startsWith(`${last}(`), `${copy}: ${call}, step ${step}`);
        assert(!fs.existsSync(at(copy, 'receipt.json')));
        // It is a recorded session now.
        const again = await answer(['diff', copy, '--fuzz', '0'], 1);
        assert(again.counterexample.call.split('; ').length <= most);
        console.log(`  session ${copy}: ${call} -> call ${step} is ${original}, not ${port.split('\n')[0]}`);
    }
    assert.match(await anything(['bridge', 'stack'], 1), /this pack compares sessions/);
    const manifest = JSON.parse(read('blocks/pack.json'));
    manifest.functions[3].room = 3;
    fs.cpSync(at('blocks'), at('narrow'), { recursive: true });
    fs.writeFileSync(at('narrow/pack.json'), JSON.stringify(manifest));
    fs.rmSync(at('narrow/vectors.jsonl'));
    assert.match(await anything(['record', 'narrow', '--seed', seed], 1), /needs more bytes than "room"/);
}

async function corpora() {
    // Valid frames, larger than any call that is made up; one file of 1200 has a frame of 251 bytes.
    let state = 10101;
    const next = limit => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 8) % limit; };
    fs.mkdirSync(at('inputs/deep'), { recursive: true });
    for (let n = 0; n < 1200; n++) {
        const frames = [];
        for (let k = next(12); k >= 0; k--) frames.push(Buffer.from([k]), Buffer.alloc(k, next(256)), Buffer.from([200]), Buffer.alloc(200, n & 255));
        if (n === 777) frames.push(Buffer.from([251]), Buffer.alloc(251, 7));
        if (n % 50 === 49) frames.push(Buffer.from([9, 1]));
        fs.writeFileSync(at(n % 2 ? 'inputs/deep' : 'inputs', `${n}.bin`), Buffer.concat(frames));
    }
    assert.match(await anything(['record', 'frames', '--corpus', 'inputs', '--seed', seed]), /corpus: 2400 cases/);
    assert(read('frames/corpus.jsonl').length < 800 * 2400, 'only digests are kept');
    const verdict = await answer(['gate', 'frames', '--seed', seed, '--fuzz', '1000']);
    assert.equal(verdict.ok, true, JSON.stringify(verdict));
    assert.equal(verdict.files, 2400);
    assert.equal(verdict.compared, 3 * (2400 + 2000));
    count.compared += verdict.compared;
    // Right on every new call, and wrong on one file.
    const rare = planted('frames', 'rare', 'if n > size {', 'if n > size && n != 251 {');
    const index = read(rare, 'corpus.jsonl');
    fs.rmSync(at(rare, 'corpus.jsonl'));
    await anything(['diff', rare, '--seed', seed, '--fuzz', '1000']);
    fs.writeFileSync(at(rare, 'corpus.jsonl'), index);
    const found = await answer(['gate', rare, '--seed', seed, '--fuzz', '1000'], 1);
    assert.match(found.error, /^file deep\/777\.bin: longest\(/);
    assert(found.counterexample.arguments[0].length <= 2 + 2 * 252, 'made as small as one frame');
    console.log(`  corpus ${rare}: ${found.error.split('\n')[0].slice(0, 120)}`);
    // A corpus that cannot be recorded: the error was freed twice, and the program then never ended and could not be stopped.
    assert.match(await anything(['record', 'frames', '--corpus', 'no-such-folder', '--seed', seed], 1), /no-such-folder/);
    // Sessions take the files in parts.
    fs.cpSync(at('blocks'), at('fed'), { recursive: true });
    assert.match(await anything(['record', 'fed', '--corpus', 'inputs', '--seed', seed]), /corpus: 1200 cases/);
    assert.match(read('fed/corpus.jsonl'), /\["add","@0-\d+"\]/);
    const session = await answer(['gate', 'fed', '--seed', seed, '--fuzz', '1000']);
    assert.equal(session.ok, true, JSON.stringify(session));
    count.compared += session.compared;
    const long = planted('fed', 'long', 'b.total += data.length', 'b.total += data.length & 1023');
    assert.match((await answer(['gate', long, '--seed', seed, '--fuzz', '1000'], 1)).error, /^file .*add\(/s);
    // A file of the corpus that changed is not compared with an old answer.
    const before = fs.readFileSync(at('inputs/0.bin'));
    fs.appendFileSync(at('inputs/0.bin'), 'x');
    assert.match(await anything(['gate', 'frames', '--fuzz', '1000'], 1), /changed since it was recorded: .*inputs\/0\.bin/);
    fs.writeFileSync(at('inputs/0.bin'), before);
    // Out of time is no pass, and leaves no old receipt.
    await anything(['gate', 'frames', '--seed', seed, '--fuzz', '1000']);
    assert(fs.existsSync(at('frames/receipt.json')));
    assert.match(await anything(['gate', 'frames', '--fuzz', '200000', '--budget', '1'], 1), /the time budget ran out/);
    assert(!fs.existsSync(at('frames/receipt.json')));
    assert.deepEqual(fs.readdirSync(at('frames/.work')).filter(name => name.startsWith('run-')), []);
}

async function searches() {
    // The last lines of the original need four right parts one after the other: calls made up at random never get there.
    await anything(['record', 'deep', '--seed', seed]);
    const lines = said => /deep\.c: (\d+) of 25 lines ran, and (\d+) of 26 ways/.exec(said).slice(1).map(Number);
    const before = await anything(['reach', 'deep']);
    assert(lines(before)[0] < 12, before);
    assert.match(before, /lines that never ran: .*21-22|lines that never ran: \d+-29/);
    // Wrong only there. The same with the original in Python, where only the port's places are counted.
    const copy = planted('deep', 'last', 'sum += 1000', 'sum += 1001');
    assert.equal((await answer(['diff', copy, '--seed', seed, '--fuzz', '20000'])).ok, true);
    const found = await answer(['diff', copy, '--seed', seed, '--fuzz', '0', '--search', '2000000'], 1);
    assert.match(found.counterexample.original, /^1\d\d\d$/);
    console.log(`  search ${copy}: ${found.counterexample.call} is ${found.counterexample.original}, not ${found.counterexample.port}`);
    const early = planted('deep', 'python', 'return -4', 'return -5');
    fs.writeFileSync(at(early, 'pack.json'), JSON.stringify({ ...JSON.parse(read(early, 'pack.json')), original: { host: 'python', module: 'deep.py' } }));
    assert.equal((await answer(['diff', early, '--seed', seed, '--fuzz', '1000'])).ok, true);
    assert.equal((await answer(['diff', early, '--seed', seed, '--fuzz', '0', '--search', '60000'], 1)).counterexample.original, '-4');
    assert.match(await anything(['reach', early], 1), /only the lines of a C original/);
    // What a search found is recorded, and reaches the same lines without another one.
    const said = await anything(['record', 'deep', '--count', '0', '--search', '60000', '--seed', seed, '--jobs', '2']);
    assert.match(said, /search: 60000 calls tried, \d+ kept; \d+ of \d+ places of the code ran/);
    assert.match(read('deep/vectors.jsonl'), /"from":"search"/);
    const after = await anything(['reach', 'deep']);
    assert(lines(after)[0] >= 19, after);
    const verdict = await answer(['gate', 'deep', '--seed', seed, '--fuzz', '1000', '--search', '2000']);
    assert.equal(verdict.ok, true, JSON.stringify(verdict));
    assert.equal(verdict.search.tried, 2000);
    count.compared += verdict.compared;
    // Sessions are searched too.
    const session = planted('stack', 'searched', 's.items.length == s.limit', 's.items.length > s.limit');
    fs.rmSync(at(session, 'vectors.jsonl'));
    assert.match((await answer(['diff', session, '--seed', seed, '--fuzz', '0', '--search', '20000'], 1)).counterexample.call, /push/);
}

async function programs() {
    fs.mkdirSync(at('sheets'));
    for (let n = 0; n < 60; n++) {
        const rows = Array.from({ length: n % 7 }, (_, k) => `n${(n * k) % 5},${n === 48 && k === 3 ? 5000 : n + k}`);
        fs.writeFileSync(at('sheets', `${n}.csv`), rows.concat('').join('\n'));
    }
    assert.match(await anything(['record', 'tally', '--corpus', 'sheets', '--jobs', '4', '--', '--least', '3']), /corpus: 60 cases/);
    const verdict = await answer(['gate', 'tally']);
    assert.equal(verdict.ok, true, JSON.stringify(verdict));
    assert.equal(verdict.compared, 3 * 60);
    count.compared += verdict.compared;
    const copy = planted('tally', 'large', 'totals[i].sum < least', 'totals[i].sum < least || totals[i].sum == 5000');
    const found = await answer(['gate', copy], 1);
    assert.match(found.error, /case 48\.csv of the corpus/);
    console.log(`  corpus ${copy}: ${found.counterexample.difference}, input ${found.counterexample.input}`);
}

async function batches() {
    // What a manifest must say.
    const good = JSON.parse(read('blocks/library.json'));
    const library = (name, change, pack = {}) => {
        fs.mkdirSync(at('wave', name), { recursive: true });
        for (const file of ['NOTICE.md', 'shim.c', 'blocks.kon', 'pack.json', 'vectors.jsonl']) fs.copyFileSync(at('blocks', file), at('wave', name, file));
        const manifest = structuredClone(good);
        manifest.name = name;
        change(manifest);
        fs.writeFileSync(at('wave', name, 'library.json'), JSON.stringify(manifest));
        fs.writeFileSync(at('wave', name, 'pack.json'), JSON.stringify({ ...JSON.parse(read('blocks/pack.json')), ...pack }));
    };
    // A header is put where the C looks for it.
    library('fine', m => { m.files[0].as = 'include/blocks.h'; m.files.push({ ...good.files[0] }); });
    fs.writeFileSync(at('wave/fine/shim.c'), read('blocks/shim.c').replace('inc/', 'include/'));
    library('wrong', () => {});
    fs.writeFileSync(at('wave/wrong/blocks.kon'), read('wave/wrong/blocks.kon').replace('* 16777619 + (k as u32)', '* 16777619 + (k as u32) / 2'));
    library('absent', m => { m.folder = 'not-fetched'; });
    library('altered', m => { m.files[1].sha256 = sha('other bytes'); });
    library('copyleft', m => { m.licence = 'GPL-2.0-only'; });
    library('forbidden', m => { m.files.push({ path: 'tests/blocks_test.c', sha256: sha('x'), why: 'its tests' }); });
    library('escaping', m => { m.files[0].path = '../blocks/inc/blocks.h'; });
    library('leaving', m => { m.files[0].as = '../blocks.h'; });
    library('unexplained', m => { delete m.files[0].why; });
    library('unnoticed', m => { m.source = 'https://example.com/other'; });
    // A header that belongs to another library comes with that one's manifest, and is checked against it.
    for (const [name, digest] of [['header', good.files[0].sha256], ['header-altered', sha('other bytes')]]) {
        fs.mkdirSync(at('needed', name), { recursive: true });
        fs.copyFileSync(at('blocks/NOTICE.md'), at('needed', name, 'NOTICE.md'));
        fs.writeFileSync(at('needed', name, 'library.json'), JSON.stringify({ ...good, name, files: [{ ...good.files[0], sha256: digest }] }));
    }
    const needing = (...needs) => m => { m.files.shift(); m.needs = needs; };
    library('needing', needing('../../needed/header/library.json'));
    library('needing-none', needing());
    library('needing-altered', needing('../../needed/header-altered/library.json'));
    library('needing-absent', needing('../../needed/nothing/library.json'));
    // An #include reaches only the files the manifest names.
    library('reaching', () => {});
    fs.writeFileSync(at('wave/reaching/shim.c'), '#include "tests/blocks_test.c"\n' + read('blocks/shim.c'));
    const said = JSON.parse(await anything(['batch', 'wave', '--fuzz', '1000', '--seed', seed, '--jobs', '3', '--out', 'report.md', '--json'], 1));
    const rows = Object.fromEntries(said.libraries.map(row => [row.name, row]));
    assert.equal(said.ok, false);
    assert.equal(said.absorbed, 2);
    assert.equal(rows.needing.status, 'absorbed', JSON.stringify(rows.needing));
    assert.equal(rows.fine.status, 'absorbed', JSON.stringify(rows.fine));
    for (const [name, status, why] of [
        ['wrong', 'failed', /start\(.*is .* in the original, and in the port/s], ['absent', 'not compared', /not fetched/], ['altered', 'failed', /not the bytes library\.json names: .*blocks\.c/],
        ['copyleft', 'failed', /not a licence this repository takes in: GPL/], ['forbidden', 'failed', /must not be read: tests\/blocks_test\.c/],
        ['escaping', 'failed', /must stay in the library's folder/], ['leaving', 'failed', /must stay in the library's folder/], ['unexplained', 'failed', /say why for inc\/blocks\.h/],
        ['unnoticed', 'failed', /licence notice does not name its source/], ['reaching', 'failed', /blocks_test\.c' file not found/],
        ['needing-none', 'failed', /blocks\.h' file not found/], ['needing-altered', 'failed', /not the bytes library\.json names: .*blocks\.h/], ['needing-absent', 'failed', /manifest it needs cannot be read/],
    ]) {
        // A manifest that cannot be read is named by its folder.
        assert.equal(rows[name].status, status, `${name}: ${JSON.stringify(rows[name])}`);
        assert.match(rows[name].why, why, name);
        count.planted++;
    }
    const report = read('report.md');
    assert.match(report, /^2 of 15 libraries absorbed\./);
    assert.match(report, /\| fine \| 1\.0 \| MIT \| absorbed \|/);
    assert.deepEqual(fs.readdirSync(at('wave/.work')).filter(name => name.startsWith('run-')), []);
    for (const name of Object.keys(rows)) if (name !== 'fine') fs.rmSync(at('wave', name), { recursive: true });
    assert.match(await anything(['batch', 'wave', '--fuzz', '1000', '--seed', seed]), /^1 of 1 libraries absorbed/);
    assert.match(await anything(['batch', 'inputs'], 1), /no library\.json/);
}

// A command that is ended from outside takes along the program it started, which else would search on for hours.
async function ended() {
    // Without .work: other groups run in that folder of `blocks` at this moment, and what they made there comes and goes.
    fs.cpSync(at('blocks'), at('blocks-ended'), { recursive: true, filter: from => path.basename(from) !== '.work' });
    const running = () => {
        const asked = spawnSync('powershell', ['-NoProfile', '-Command', "(Get-CimInstance Win32_Process -Filter \"Name='kon-anything.exe'\").CommandLine"], { encoding: 'utf8', windowsHide: true });
        assert.equal(asked.status, 0, asked.stderr);
        return asked.stdout.split('\n').filter(line => line.includes(at('blocks-ended'))).length;
    };
    const child = spawn(kon, ['anything', 'record', at('blocks-ended'), '--search', '1000000000', '--seed', seed], { cwd: work, env, stdio: 'ignore', windowsHide: true });
    const gone = new Promise(done => child.on('exit', done));
    const until = async wanted => { for (let tries = 0; tries < 60; tries++) { if (running() === wanted) return true; await new Promise(done => setTimeout(done, 250)); } return false; };
    assert(await until(1), 'the search did not start');
    child.kill();
    await gone;
    assert(await until(0), 'kon-anything went on after the command that started it was ended');
}

(async () => {
    for (const name of ['python', 'node']) assert.equal(spawnSync(name, ['--version'], { windowsHide: true }).status, 0, `this test needs ${name}`);
    for (const pack of ['blocks', 'stack', 'meter']) await anything(['record', pack, '--seed', seed]);
    // Groups that change no pack another one reads run at the same time.
    await Promise.all([sessions(), corpora(), searches(), programs(), batches(), ended()]);
    fs.rmSync(work, { recursive: true, force: true });
    console.log(`kon anything, whole libraries: ${count.compared} comparisons equal, ${count.planted} planted differences and bad manifests found; sessions in C, Python and Node, corpora of functions, sessions and programs, searches, time budget, manifests, batch and an end from outside passed`);
})().catch(error => { console.error(error); process.exit(1); });
