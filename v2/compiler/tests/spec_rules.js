'use strict';
// One small program for each rule of the specification that no other suite holds (extra roadmap X6.12). The programs are in
// spec_rules/*.js, each under the names of the rules it tests (v2/tools/spec/README.md). A case is one of:
//   refuse('K2-CODE:LINE', source, ['from', 'to'])   `kon check` gives that code at that line. The pair is the control: with
//                                                    `from` changed to `to` the program is accepted, so nothing else in it is wrong.
//                                                    'K2' alone takes any code
//   accept(source)                                   `kon check` takes it
//   runs('out', source)                              prints exactly that and exits 0, built as O0 and with --kon-opt
//   stops('text', source)                            builds, and stops as it runs, saying that text
//   job('name', async tools => { })                  anything else; the tools are kon(args), write(files), folder and what module.exports gives below
//   finding('what is wrong', () => accept(source))   the compiler breaks the rule today, and this is what it does instead. When the
//                                                    case fails the finding is gone: write the rule's own case in its place
// A source is the text of the program, or { 'main.kon': text, 'other.kon': text }. An options object may come last:
// words (more text the compiler has to say), flags, modes (instead of the two), links.
// usage: node v2/compiler/tests/spec_rules.js KON CLANG [Z3] [OWN_EMIT] [--only WORD] [--show]
//   OWN_EMIT counts the blocks a program leaves on the heap; without it that case says it was skipped
//   --only takes the cases whose file or line has WORD in it (memory, memory.js:40); --show prints what the compiler said.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const args = process.argv.slice(2);
const option = name => { const at = args.indexOf(name); return at < 0 ? undefined : args.splice(at, 2)[1]; };
const flag = name => { const at = args.indexOf(name); if (at >= 0) args.splice(at, 1); return at >= 0; };
const only = option('--only');
const show = flag('--show');
const [kon, clang, z3, emitter] = args.map(p => path.resolve(p));
if (!kon || !clang) throw Error('usage: spec_rules.js KON CLANG [Z3] [OWN_EMIT] [--only WORD] [--show]');
const env = { ...process.env, KON_CC: clang, ...(z3 && { KON_Z3: z3 }) };
const windows = process.platform === 'win32';
const target = process.env.KON_TEST_DIR || path.join(root, 'target');
fs.mkdirSync(target, { recursive: true });
const work = fs.mkdtempSync(path.join(target, 'spec-rules-'));

function run(program, given, { cwd = root, more = {}, timeout = 300000, input } = {}) {
    return new Promise((done, fail) => {
        const child = execFile(program, given, { cwd, env: { ...env, ...more }, encoding: 'utf8', timeout, maxBuffer: 64 << 20, windowsHide: true }, (error, stdout, stderr) => {
            if (error && (typeof error.code !== 'number' || error.killed)) { fail(error); return; }
            done({ status: error ? error.code : 0, text: (stdout + stderr).replace(/\r\n/g, '\n') });
        });
        // A program that has ended already reads nothing; what it did is judged above.
        child.stdin.on('error', () => {});
        child.stdin.end(input ?? '');
    });
}
const jobs = [];
const counts = { refuse: 0, accept: 0, runs: 0, stops: 0, job: 0, finding: 0 };
let made = 0;
let wrong = '';
// A folder of its own for each program; `main` is its first file.
function write(source) {
    const folder = path.join(work, String(++made));
    const files = typeof source === 'string' ? { 'main.kon': source } : source;
    for (const [name, text] of Object.entries(files)) {
        const file = path.join(folder, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text.replace(/^\n/, ''));
    }
    return { folder, main: path.join(folder, Object.keys(files)[0]) };
}
function add(kind, go) {
    // The line of the case in its file names it.
    const at = /[\\/]spec_rules[\\/](\w+\.js):(\d+)/.exec(new Error().stack);
    const name = `${at[1]}:${at[2]}`;
    if (only && !name.includes(only)) return;
    if (!wrong) { counts[kind]++; jobs.push({ name, go }); return; }
    const said = wrong;
    counts.finding++;
    jobs.push({ name, go: async () => {
        try { await go(); } catch (error) { throw Error(`this finding is gone, write the rule's own case instead: ${said}\n${error.message}`); }
    } });
}
function finding(what, one) { wrong = what; try { one(); } finally { wrong = ''; } }
const isOptions = value => value && typeof value === 'object' && !Array.isArray(value);
function replaced(source, [from, to]) {
    const files = typeof source === 'string' ? { 'main.kon': source } : { ...source };
    const holds = Object.keys(files).filter(name => files[name].includes(from));
    assert.ok(holds.length === 1 && files[holds[0]].split(from).length === 2, `the text of the control must stand once: ${from}`);
    files[holds[0]] = files[holds[0]].replace(from, () => to);
    return files;
}
async function check(source, { flags = [] }) {
    const { main } = write(source);
    const said = await run(kon, ['check', main, ...flags]);
    if (show) console.log(said.text.trim());
    return said;
}
function refuse(wanted, source, control, options = {}) {
    if (isOptions(control)) [options, control] = [control, undefined];
    add('refuse', async () => {
        const said = await check(source, options);
        const [code, line] = wanted.split(':');
        assert.notEqual(said.status, 0, `accepted, ${wanted} expected`);
        assert.ok(said.text.split('\n').some(l => l.startsWith(code === 'K2' ? 'K2-' : `${code}:`) && (!line || new RegExp(`\\.kon:${line}:\\d+$`).test(l))), `${wanted} expected:\n${said.text}`);
        for (const word of options.words ?? []) assert.ok(said.text.includes(word), `"${word}" expected:\n${said.text}`);
        if (!control) return;
        const other = await check(replaced(source, control), options);
        assert.equal(other.status, 0, `the control is refused too:\n${other.text}`);
    });
}
function accept(source, options = {}) {
    add('accept', async () => {
        const said = await check(source, options);
        assert.equal(said.status, 0, said.text);
    });
}
const suffix = windows ? '.exe' : '';
async function build(source, mode, options, name = 'main') {
    const { folder, main } = write(source);
    const exe = path.join(folder, name + suffix);
    // A C file among the sources is linked.
    const links = [...(typeof source === 'string' ? [] : Object.keys(source).filter(n => n.endsWith('.c')).map(n => path.join(folder, n))), ...(options.links ?? [])];
    const said = await run(kon, ['build', main, '-o', exe, ...mode, ...(options.flags ?? []), ...(links.length ? ['--link', ...links] : [])]);
    if (show && said.text.trim()) console.log(said.text.trim());
    return { ...said, exe, folder };
}
async function each(source, options, judge) {
    for (const mode of options.modes ?? [[], ['--kon-opt']]) {
        const label = mode.join(' ') || 'O0';
        const built = await build(source, mode, options);
        assert.equal(built.status, 0, `${label} does not build:\n${built.text}`);
        const ran = await run(built.exe, options.args ?? [], { cwd: built.folder, timeout: 60000, input: options.input });
        if (show) console.log(`${label}: exit ${ran.status}: ${JSON.stringify(ran.text)}`);
        judge(ran, label);
    }
}
function runs(out, source, options = {}) {
    add('runs', () => each(source, options, (ran, label) => {
        assert.equal(ran.text.trimEnd(), out.trim(), label);
        assert.equal(ran.status, 0, `${label}: exit ${ran.status}`);
    }));
}
function stops(text, source, options = {}) {
    add('stops', () => each(source, options, (ran, label) => {
        assert.notEqual(ran.status, 0, `${label}: it went on: ${ran.text}`);
        assert.ok(ran.text.includes(text), `${label}: "${text}" expected: ${ran.text}`);
    }));
}
const tools = { kon: (given, more) => run(kon, given, more), compiler: kon, run, write, build, check, root, work, clang, z3, emitter, windows, suffix };
const job = (name, go) => add('job', () => go(tools));

for (const file of fs.readdirSync(path.join(__dirname, 'spec_rules')).filter(n => n.endsWith('.js')).sort()) {
    require(path.join(__dirname, 'spec_rules', file))({ refuse, accept, runs, stops, job, finding });
}
async function all() {
    assert.ok(jobs.length > 0, 'no such case');
    let next = 0, failed = 0;
    const worker = async () => {
        while (next < jobs.length) {
            const one = jobs[next++];
            try { await one.go(); } catch (error) {
                failed++;
                console.error(`FAIL ${one.name}: ${error.message}`);
                // In a planted-fault run (verify_mutants.js) the first one is enough.
                if (process.env.KON_TEST_DIR) console.error(`AssertionError ${one.name}: ${error.message.split('\n')[0]}`);
            }
        }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
    if (failed > 0) { console.error(`rules of the specification: ${failed} of ${jobs.length} cases failed`); process.exitCode = 1; return; }
    console.log(`rules of the specification: ${counts.refuse} programs refused and ${counts.accept} taken, ${counts.runs} run and ${counts.stops} stopped the same at O0 and ` +
        `with --kon-opt, ${counts.job} other cases, ${counts.finding} findings as they were: PASS`);
}
all().catch(error => { console.error(error); process.exitCode = 1; });
