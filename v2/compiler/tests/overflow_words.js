'use strict';
// spec: 1.4/kon-build-check-overflow-in-every-kind
// `--check-overflow` and `--no-check-overflow` (spec 1.4): every command that builds a program takes both and builds it so,
// and so do the two that only read one, `kon lsp` and `kon mcp`. With neither word each does what
// `usual` in v2/compiler/overflow_words_v2.kon says. overflow.js has what the checks themselves do.
// usage: node v2/compiler/tests/overflow_words.js KON CLANG [Z3]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { Server } = require('../../../benchmarks/v3/lsp/client.js');

const [konArg, clangArg, z3Arg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/overflow_words.js KON CLANG [Z3]');
const root = path.resolve(__dirname, '../../..'), kon = path.resolve(konArg);
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/overflow-words-')), at = (...names) => path.join(work, ...names);
const env = { ...process.env, KON_CC: path.resolve(clangArg), ...z3Arg ? { KON_Z3: path.resolve(z3Arg) } : {} };
const usual = /^pub func usual\(\): bool \{ return (true|false) \}$/m.exec(fs.readFileSync(path.join(root, 'v2/compiler/overflow_words_v2.kon'), 'utf8'))?.[1];
assert.ok(usual, 'overflow_words_v2.kon no longer says the default as this reads it');
const ON = '--check-overflow', OFF = '--no-check-overflow', STOPS = /integer overflow at [^\n]*\.kon:\d+/;

function run(program, args, more = {}) {
    return new Promise((done, fail) => execFile(program, args, { cwd: work, env: { ...env, ...more }, encoding: 'utf8', timeout: 300000, maxBuffer: 1 << 26, windowsHide: true }, (error, out, err) => {
        if (error && typeof error.code !== 'number') fail(error); else done({ status: error ? error.code : 0, text: (out + err).replaceAll('\r', '') });
    }));
}
function write(name, text) {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), text);
    return name;
}
// `one(words)` answers whether what was built then checks. Both words, and neither.
async function ways(name, one) {
    for (const [words, wanted] of [[[ON], true], [[OFF], false], [[], usual === 'true']]) assert.equal(await one(words), wanted, `${name} ${words}`);
    return name;
}
const byte = 'func add(a: u8, b: u8): u8 { return a + b }\n', sum = `${byte}func main(): i32 {\n    let x = add(250, 10)\n    print(x)\n    return 0\n}\n`;
const constant = 'const LAST: u8 = 250 + 10\nfunc main() { print(LAST) }\n';
// A program that stops, or goes on with 4.
const stopped = (r, good = 0) => {
    if (STOPS.test(r.text)) { assert.notEqual(r.status, 0, r.text); return true; }
    assert.equal(r.status, good, r.text);
    return false;
};
const refused = text => /K2-CONST-001/.test(text);

const jobs = [
    async () => {
        write('build.kon', sum);
        for (const words of [[ON, OFF], [OFF, ON], [ON, ON], [OFF, OFF]]) for (const command of [['build', 'build.kon', '-o', 'two.exe'], ['check', 'build.kon']]) {
            const r = await run(kon, [...command, ...words]);
            assert.equal(r.status, 2, r.text);
            assert.match(r.text, /K2-USAGE: --check-overflow and --no-check-overflow: one of them, once/);
        }
        assert.ok(!fs.existsSync(at('two.exe')));
        for (const [i, flags] of [[], ['--fast-dev'], ['--kon-opt'], ['--release'], ['--trace-failure'], ['--sanitize=address'], ['--max-perf']].entries()) await ways(`kon build ${flags}`, async words => {
            const exe = `kinds${i}/build${words}.exe`;
            fs.mkdirSync(at(`kinds${i}`), { recursive: true });
            const made = await run(kon, ['build', 'build.kon', '-o', exe, ...flags, ...words]);
            assert.equal(made.status, 0, made.text);
            const r = await run(at(exe), []);
            // --release and --max-perf stop without the words.
            if (r.status !== 0 && ['--release', '--max-perf'].includes(flags[0])) return true;
            return stopped(r);
        });
        return 'kon build, seven kinds';
    },
    async () => { write('constant.kon', constant); return ways('kon check', async words => { const r = await run(kon, ['check', 'constant.kon', ...words]); assert.equal(r.status !== 0, refused(r.text), r.text); return refused(r.text); }); },
    async () => { write('race.kon', sum); return ways('kon test --race', async words => stopped(await run(kon, ['test', '--race', '--runs', '1', ...words, 'race.kon']))); },
    async () => {
        write('explore.kon', sum);
        return ways('kon test --explore, --order', async words => {
            const order = `explore${words}.order`, found = stopped(await run(kon, ['test', '--explore', '3', '--save', order, ...words, 'explore.kon']));
            if (found) assert.equal(stopped(await run(kon, ['test', '--order', order, ...words, 'explore.kon'])), true);
            return found;
        });
    },
    async () => {
        write('fuzz.kon', '@fuzz\nfunc after(a: i64): bool {\n    let next = a * 9223372036854775807\n    return next != 3 || a != 0\n}\nfunc main() { }\n');
        return ways('kon test, a property', async words => { const r = await run(kon, ['test', '--fuzz-runs=300', '--fuzz-seed=10', ...words, at('fuzz.kon')]); return stopped(r); });
    },
    async () => {
        for (const name of ['', ON, OFF]) write(`freeze${name}/app.kon`, sum);
        return ways('kon freeze, kon test of what it kept', async words => {
            const file = `freeze${words}/app.kon`, keeps = await run(kon, ['freeze', file, 'add', ...words]), found = STOPS.test(keeps.text);
            if (!found) assert.match(keeps.text, /1 call of add kept/);
            // Kept from a program that goes on, and asked of one that does as it is told.
            const kept = await run(kon, ['freeze', file, 'add', OFF]);
            assert.match(kept.text, /1 call of add kept/);
            const again = await run(kon, ['test', ...words, file]);
            assert.equal(again.status !== 0, found, again.text);
            return found;
        });
    },
    async () => {
        // The third tick with `burn` takes one from nothing.
        write('ticks.kon', 'struct Tank derive(Copy) { left: u8 }\nfunc full(): Tank { return Tank { left: 2 } }\n@deterministic\n@simulation(start: full, rate: 60)\n@always(state.left != 77)\n' +
            'func step(state: edit Tank, tick: u64, burn: bool) {\n    if burn { state.left -= 1 }\n}\nfunc main() {\n    var tank = full()\n    step(edit tank, 0, true)\n    print(tank.left)\n}\n');
        return ways('kon check --ticks', async words => { const r = await run(kon, ['check', 'ticks.kon', '--ticks', '3', ...words]); assert.ok(r.status === 1 || r.status === 0 && /no break in 3 ticks/.test(r.text), r.text); return r.status === 1; });
    },
];
if (z3Arg) jobs.push(
    // True only where a sum that does not fit goes no further, and so only of such a build.
    async () => {
        write('prove.kon', '@ensures(r => r >= a)\npub func more(a: u64, b: u64): u64 { return a + b }\nfunc main() { print(more(1, 2)) }\n');
        return ways('kon build --prove', async words => { const r = await run(kon, ['build', 'prove.kon', '-o', `prove${words}.exe`, '--prove', ...words]); assert.ok(r.status === 0 || r.status === 4, r.text); return r.status === 0; });
    },
    async () => {
        write('ai.kon', '@ensures(r => r >= a)\npub func more(a: u64, b: u64): u64 { return a + b }\nfunc main() { print(more(1, 2)) }\n');
        return ways('kon ai-prove', async words => { const r = await run(kon, ['ai-prove', 'ai.kon', 'more', ...words]); assert.match(r.text, /"status": ?"(proved|counterexample)"/); return /"status": ?"proved"/.test(r.text); });
    });
// ---- the editor and kon mcp: errors of constants, as typed ----
jobs.push(async () => ways('kon lsp', async words => {
    const server = new Server(kon, ['lsp', ...words], env);
    // One that says nothing is ended, which ends every wait for it.
    const late = setTimeout(() => server.child.kill(), 30000);
    try {
        await server.request('initialize', { capabilities: {} });
        server.notify('initialized');
        const doc = await server.open(at(`typed${words}.kon`), constant.replace('250 + 10', '250 + 5'));
        assert.deepEqual(doc.diagnostics, [], `kon lsp ${words}`);
        await server.edit(doc, doc.text.indexOf('+ 5') + 2, 1, '10');
        const found = doc.diagnostics.map(d => `${d.code} ${d.range.start.line}`);
        assert.ok(found.length === 0 || found.length === 1 && found[0] === 'K2-CONST-001 0', JSON.stringify(doc.diagnostics));
        // Mended, it goes away again.
        await server.edit(doc, doc.text.indexOf('+ 10') + 2, 2, '4');
        assert.deepEqual(doc.diagnostics, []);
        const ended = await server.stop();
        assert.equal(ended, 0, `kon lsp ${words} ended with ${ended}: ${server.stderr}`);
        return found.length === 1;
    } finally {
        clearTimeout(late);
        server.child.kill();
    }
}));
let calls = 0;
async function tool(words, name, given) {
    const file = write(`request${++calls}.ndjson`, `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: given } })}\n`);
    const r = await run(kon, ['mcp', ...words, '--input', file]);
    assert.equal(r.status, 0, r.text);
    return JSON.parse(JSON.parse(r.text.slice(r.text.indexOf('{'))).result.content[0].text);
}
jobs.push(async () => ways('kon mcp, kon_check_overlay', async words => {
    const report = await tool(words, 'kon_check_overlay', { path: at('overlay.kon'), source: constant });
    assert.equal(report.ok, !report.diagnostics.some(d => d.code === 'K2-CONST-001'), JSON.stringify(report));
    return !report.ok;
}));
// ---- a game ----
jobs.push(async () => {
    const made = await run(kon, ['new', 'game', '--game2d']);
    assert.equal(made.status, 0, made.text);
    const file = at('game/src/game.kon'), text = fs.readFileSync(file, 'utf8');
    fs.appendFileSync(file, '\npub func fuel(left: u8): u8 { return left - 1 }\n');
    const play = words => run(kon, ['play', 'game', '--headless', '--ticks', '3', ...words]);
    await ways('kon play', async words => {
        // The word reaches the build of the game, whose list of arguments kon patch and the edit gate go by.
        const r = await play(words), given = fs.readFileSync(at('game/build/play/build.args'), 'utf8').split('\n');
        assert.equal(r.status, 0, r.text);
        assert.deepEqual([ON, OFF].filter(w => given.includes(w)), words);
        return words.length ? given.includes(ON) : usual === 'true';
    });
    assert.equal((await run(kon, ['play', 'game', '--headless', '--ticks', '1', ON, OFF])).status !== 0, true, 'kon play with both');
    // An edit through kon mcp is checked as the game that was built last, whatever kon mcp itself was told.
    const edited = `${fs.readFileSync(file, 'utf8')}\nconst FULL: u8 = 250 + 10\n`;
    for (const word of [ON, OFF]) {
        const played = await play([word]);
        assert.equal(played.status, 0, `kon play ${word}: ${played.text}`);
        const answer = await tool([], 'kon_write_source', { path: file, source: edited });
        assert.equal(answer.ok, word === OFF, JSON.stringify(answer).slice(0, 2000));
        if (word === ON) assert.match(JSON.stringify(answer), /K2-CONST-001/);
        fs.writeFileSync(file, `${text}\npub func fuel(left: u8): u8 { return left - 1 }\n`);
    }
    return 'kon play, the edit gate';
});
// ---- the web, where a clang for it is known ----
if (env.KON_WASM_CC) jobs.push(async () => {
    write('web.kon', 'export func add(a: u32): u32 { return (a as u8 + 10) as u32 }\n');
    return ways('kon build --target wasm32-freestanding', async words => {
        const made = await run(kon, ['build', 'web.kon', '-o', `web${words}.wasm`, '--target', 'wasm32-freestanding', ...words]);
        assert.equal(made.status, 0, made.text);
        const module = new WebAssembly.Module(fs.readFileSync(at(`web${words}.wasm`)));
        try { assert.equal(new WebAssembly.Instance(module, {}).exports.add(250), 4); return false; } catch (error) { if (error instanceof WebAssembly.RuntimeError) return true; throw error; }
    });
});

(async () => {
    const wrong = [], right = [];
    let next = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
        while (next < jobs.length) { const job = jobs[next++]; try { right.push(await job()); } catch (error) { wrong.push(error); } }
    }));
    for (const error of wrong) console.log(`FAIL ${error.stack.slice(0, 2500)}`);
    if (wrong.length) { console.log(`overflow words: ${wrong.length} of ${jobs.length} FAILED; kept: ${work}`); process.exitCode = 1; return; }
    console.log(`overflow words: ${right.sort().join('; ')}: each does as it is told, and with neither word ${usual === 'true' ? 'stops' : 'wraps'}: PASS`);
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
})();
