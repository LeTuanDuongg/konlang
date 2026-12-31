'use strict';
// spec: 1.4/kon-build-check-overflow-in-every-kind
// Kon itself with `--check-overflow` (docs/v3/performance/OVERFLOW_CHECKS.md, "What still stands before the default"). New code
// that wraps on purpose lacks its `@wraps` until something runs it with the checks, and nothing else in the gate does: the
// suites run a compiler without them. Here everything Kon is made of has them:
//
//   runtime   every object of v2/runtime/kon, and with them suites that go through the parts only some programs link
//   compiler  this tree's compiler, itself checked and with the checks as its default. It has to make the same bytes as KON, of
//             programs with and without the checks: the compiler, the big tools, and one in PARTS of all programs in the repository
//   std       the test programs of v2/lib, checked, linked with the checked runtime
//   game      `kon new --game3d` and `kon play` with that compiler: host, runtime and game
//
// What it finds is a trap that names the line: `trap: integer overflow at FILE:LINE`. Mark the function `@wraps` if it is
// meant to wrap, and mend it if it is not.
// Only a stop in the runtime itself names none: run the program that ended with 0xc000001d (3221225501) in a debugger.
//
// usage: node v2/compiler/tests/overflow_everywhere.js KON CLANG [SEED] [--forget FILE:FUNCTION] [--only PART,PART] [--every] [--keep]
//        SEED chooses which of the programs; --every takes all of them (15 minutes); --forget is the control: the tree
//        without one mark (`nothing`: with all)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const checked = require('./checked_compiler.js');
const { root } = checked;
if (process.platform !== 'win32') { console.log('overflow everywhere: skipped, Konpiler makes programs for Windows'); process.exit(0); }

const given = process.argv.slice(2), words = [];
const asked = { forget: '', only: '', every: false, keep: false };
for (let i = 0; i < given.length; i++) {
    if (given[i] === '--forget' || given[i] === '--only') asked[given[i].slice(2)] = given[++i];
    else if (given[i] === '--every' || given[i] === '--keep') asked[given[i].slice(2)] = true;
    else words.push(given[i]);
}
const [konArg, clangArg, seed = '0'] = words;
if (!konArg || !clangArg) throw Error('usage: overflow_everywhere.js KON CLANG [SEED] [--forget FILE:FUNCTION] [--only PART,PART] [--every] [--keep]');
const kon = path.resolve(konArg), clang = path.resolve(clangArg), PARTS = 16, wide = Math.max(2, Math.min(8, os.cpus().length >> 1));
const wants = part => !asked.only || asked.only.split(',').includes(part);
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/overflow-everywhere-')), at = (...names) => path.join(work, ...names);
const wrong = [], done = [];

// Files of the tree read otherwise by every compiler: `FILE|OTHER*FILE|OTHER`.
const others = [];
function other(file, text) {
    const to = at(`other-${others.length}.kon`);
    fs.writeFileSync(to, text);
    others.push(`${path.join(root, file)}|${to}`);
}
const planted = asked.forget && asked.forget !== 'nothing';
if (planted) {
    const cut = asked.forget.lastIndexOf(':'), file = asked.forget.slice(0, cut), name = asked.forget.slice(cut + 1);
    const text = fs.readFileSync(path.join(root, file), 'utf8'), without = text.replace(new RegExp(`^@wraps\\r?\\n((?:pub |export )*func ${name}\\()`, 'm'), '$1');
    if (without === text) { fs.rmdirSync(work); throw Error(`${file} has no @wraps on ${name}`); }
    other(file, without);
}
const usual = 'v2/compiler/overflow_words_v2.kon', usualText = fs.readFileSync(path.join(root, usual), 'utf8');
if (!/^pub func usual\(\): bool \{ return (true|false) \}$/m.test(usualText)) throw Error(`${usual} no longer says the default as this reads it`);
other(usual, usualText.replace(/^pub func usual\(\): bool \{ return false \}$/m, 'pub func usual(): bool { return true }'));
const tree = { KON_SOURCE_OVERLAY: others.join('*') };

function start(program, args, options = {}) {
    return new Promise(ended => execFile(program, args, { cwd: options.cwd ?? root, env: { ...process.env, KON_CC: clang, ...options.env }, encoding: 'utf8', timeout: options.timeout ?? 300000, windowsHide: true, maxBuffer: 1 << 27 },
        (error, out, err) => ended({ status: !error ? 0 : error.killed ? 'no end' : error.code, text: (out + err).replaceAll('\r', '') })));
}
// The line of a stop, else the last of what was said.
const said = result => /trap: integer overflow at [^\n]*/.exec(result.text)?.[0] ?? `exit ${result.status}: ${result.text.trim().slice(-300)}`;

// Every program of the repository, and the ones each seed shares.
const large = ['v2/tools/graph/graph.kon', 'v2/tools/sandbox/main.kon', 'v2/ownership/tools/own_emit_v2.kon', 'v2/lib/physics3d_bench.kon', 'v2/dist/kon.kon'];
function programs() {
    const found = [], skip = /^(target|build|node_modules|\.|controls)/;
    const look = folder => {
        for (const entry of fs.readdirSync(path.join(root, folder), { withFileTypes: true })) {
            const name = `${folder}/${entry.name}`;
            if (entry.isDirectory()) { if (!skip.test(entry.name)) look(name); }
            else if (entry.name.endsWith('.kon') && /^(?:pub |export )*func main\(/m.test(fs.readFileSync(path.join(root, name), 'utf8'))) found.push(name);
        }
    };
    for (const folder of ['v2', 'benchmarks/v3', 'examples']) if (fs.existsSync(path.join(root, folder))) look(folder);
    const rest = found.filter(f => !large.includes(f) && f !== 'v2/compiler/cli_v2.kon').sort();
    return { all: rest.length, chosen: asked.every ? rest : rest.filter((_, i) => i % PARTS === Number(seed) % PARTS) };
}
// `source` built by both, with and without the checks: the same bytes, or refused by both.
async function compare(source, first, second, count, extra = []) {
    // To the same place, whose name is in the image.
    const exe = at(`c${count.id = (count.id ?? 0) + 1}.exe`);
    for (const flag of ['--no-check-overflow', '--check-overflow']) {
        const results = [], images = [];
        for (const compiler of [first, second]) {
            results.push(await start(compiler, ['build', source, '-o', exe, '--kon-opt', flag, ...extra]));
            images.push(fs.existsSync(exe) ? fs.readFileSync(exe) : Buffer.alloc(0));
            for (const file of [exe, `${exe}.pdb`]) fs.rmSync(file, { force: true });
        }
        const [a, b] = results.map(r => r.status);
        if (/trap: integer overflow/.test(results[1].text)) wrong.push(`the compiler, building ${source} with ${flag}: ${said(results[1])}`);
        else if (a !== b) wrong.push(`${source} with ${flag}: KON ${said(results[0])}, the checked compiler ${said(results[1])}`);
        else if (a === 0 && !(images[0].length && images[0].equals(images[1]))) wrong.push(`${source} with ${flag}: other bytes from the checked compiler`);
        else if (a === 0) count.same++;
        else count.refused++;
    }
}
async function main() {
    // The control ends with the first part that notices.
    const goesOn = part => wants(part) && !(planted && wrong.length);
    const began = Date.now(), seconds = () => `${Math.round((Date.now() - began) / 1000)} s`;
    // KON beside a checked runtime: what it links is checked too.
    const runtime = at('runtime'), builder = path.join(runtime, 'usual.exe');
    const objects = await checked.runtime(kon, clang, runtime, ['--check-overflow'], tree);
    fs.copyFileSync(kon, builder);
    done.push(`${Object.keys(objects).length} runtime objects`);
    // The compiler with the checks, once beside the usual runtime, whose programs can be compared with KON's, and once beside the checked one.
    const beside = at('compiler'), whole = path.join(runtime, 'kon.exe');
    let compiler = '';
    if (wants('compiler') || wants('game')) {
        await checked.compiler(builder, clang, runtime, ['--check-overflow'], tree);
        fs.mkdirSync(beside);
        for (const name of ['std', 'unicode', 'runtime', 'kon-runtime.a', 'kon-crt.a', 'kon-race.a']) {
            const from = path.join(path.dirname(kon), name);
            if (fs.existsSync(from)) fs.cpSync(from, path.join(beside, name), { recursive: true });
        }
        compiler = path.join(beside, 'kon.exe');
        fs.copyFileSync(whole, compiler);
    }
    // First, since it is quick and goes through all of them.
    if (wants('game')) {
        const go = (args, timeout) => start(whole, args, { cwd: work, timeout, env: { PATH: path.dirname(clang) + path.delimiter + process.env.PATH } });
        const made = await go(['new', 'game', '--game3d']);
        // The game's own code is the user's: with `--no-check-overflow` it goes on as before.
        for (const more of [[], ['--no-check-overflow']]) {
            if (made.status !== 0) break;
            const played = await go(['play', 'game', '--headless', '--ticks', '120', '--inputs', '40*moveX=1;40*moveY=1,jump;40*moveX=-1', ...more], 600000);
            if (played.status !== 0 || !/"ticks":\s*120\b/.test(played.text)) wrong.push(`kon play ${more.join(' ')}: ${said(played)}`);
        }
        if (made.status !== 0) wrong.push(`kon new: ${said(made)}`);
        done.push('a new game3d played');
    }
    if (goesOn('compiler')) {
        const count = { same: 0, refused: 0 }, { all, chosen } = programs();
        await compare('v2/compiler/cli_v2.kon', kon, compiler, count, ['--link', path.join(path.dirname(kon), 'runtime/host.o')]);
        if (count.same !== 2 && !wrong.length) wrong.push('the compiler does not build itself');
        // A compiler that stops on itself stops everywhere.
        if (!wrong.length) await checked.each([...large, ...chosen], wide, source => compare(source, kon, compiler, count));
        // Most of the others are tests of what is refused, or want an object beside them.
        if (!wrong.length && (all < 1500 || count.same < chosen.length / 2)) wrong.push(`only ${count.same} builds of ${chosen.length} of ${all} programs`);
        done.push(`${count.same} builds of ${1 + large.length + chosen.length} of ${all} programs the same bytes (${count.refused} refused by both)`);
    }
    if (goesOn('std')) {
        const lib = path.join(root, 'v2/lib'), here = at('std'), names = fs.readdirSync(lib).filter(f => f.endsWith('_test.kon')).map(f => f.slice(0, -9)).filter(name => name !== 'lanes_f64').sort();
        // lanes_f64_test is a tool that builds programs itself, with a gate row of its own.
        // As std_modes.js: what two of them need, and the pictures one reads.
        const links = { simd: ['--link', path.join(root, 'v2/compiler/tests/simd_bits.c')], tweak: ['--link', path.join(runtime, 'runtime/tweak.o')] };
        fs.cpSync(path.join(lib, 'testdata'), path.join(here, 'v2/lib/testdata'), { recursive: true });
        let passed = 0;
        await checked.each(names, wide, async name => {
            const exe = path.join(here, `${name}.exe`), built = await start(builder, ['build', path.join(lib, `${name}_test.kon`), '-o', exe, '--kon-opt', '--check-overflow', ...links[name] ?? []], { env: tree });
            if (built.status !== 0) { wrong.push(`std ${name}: not built: ${said(built)}`); return; }
            const ran = await start(exe, [], { cwd: here, timeout: 120000 });
            if (ran.status !== 0) wrong.push(`std ${name}: ${said(ran)}`); else passed++;
        });
        if (names.length < 100) wrong.push(`only ${names.length} tests of std`);
        done.push(`${passed} tests of std`);
    }
    if (goesOn('runtime')) {
        // Hashes of the live profile, of a reloaded game's state and types, of tweaks, and of a recording.
        const suites = ['h4_trace.js', 'replay.js', 'race.js', 'hot_host.js', 'tweak_constants.js'];
        const run = async name => {
            const ran = await start(process.execPath, [path.join(__dirname, name), builder, clang], { timeout: 900000 });
            if (ran.status !== 0) wrong.push(`${name} with the checked runtime: ${said(ran)}`);
        };
        await checked.each([...suites], 3, run);
        // It asks for shares of time, so nothing runs beside it.
        await run('live_profile.js');
        done.push(`${suites.length + 1} suites with the checked runtime`);
    }
    if (wrong.length || asked.keep) console.log(`kept: ${work}`); else fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
    for (const line of wrong.sort().slice(0, 40)) console.log(`FAIL ${line}`);
    console.log(`overflow everywhere: ${done.join(', ')} (${seconds()}): ${wrong.length ? `${wrong.length} FAILED` : 'PASS'}`);
    if (wrong.length) process.exitCode = 1;
}
main().catch(error => { console.log(`kept: ${work}\nFAIL ${error.message.slice(0, 3000)}`); process.exitCode = 1; });
