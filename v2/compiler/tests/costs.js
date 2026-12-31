'use strict';
// `@cost(...)`, `@alloc_at_most(...)` and `kon check --costs` (spec 26.77, extra roadmap X2.16).
//  1. The programs of fixtures/costs/, each with what must happen to it (expected_programs.js): a quadratic loop, one
//     hidden behind two calls, a clone in a loop and one byte too many are refused at the place that causes them, and
//     what cannot be bounded is refused as unknown.
//  2. fixtures/costs/std/library.kon calls functions of the standard library on inputs of growing size. The instructions
//     that run (count.c, one trap for each) must stay below 8 for each step of the bound and grow as it does; the bytes
//     asked of the heap (`--profile`) must stay below the bound itself.
//  3. A loop planted in a copy of the library's base64 encoder is refused in every function that states its cost.
//  4. A unit build counts what the units it leaves out do.
//  5. `kon check --costs` lists the functions of the program, known and unknown, and `kon lsp` marks what `kon check` refuses.
// spec: 26.77/what-is-counted, 26.77/the-expression, 26.77/a-cost-is-kept-or-the-build-stops, 26.77/unknown-is-an-error
// spec: 26.77/a-call-through-dyn, 26.77/a-function-handed-over, 26.77/a-foreign-function, 26.77/the-listing
// usage: node v2/compiler/tests/costs.js KON CLANG
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { programs, run, kon, root } = require('./expected_programs.js');
const clang = path.resolve(process.argv[3]);
const std = path.join(root, 'v2/compiler/tests/fixtures/costs/std');

// The sizes each function of library.kon gets for the program's `size`, and whether its steps reach the bound at all:
// `trim` and `push` stop early or meet a constant, so only the ceiling is asked of them; `picture` clears its pixels with one
// `memset`, which takes a few instructions for many bytes or, with `rep stosb`, one step for each.
// `join` asks the heap for a longer and longer text, and what the heap does for that depends on what lies free in it: it
// gets four pieces for each of the size, so that this part is small beside the copying.
const rows = {
    find: { given: n => ({ 'value.length': n, 'needle.length': n / 2 + 1 }) },
    compare: { given: n => ({ 'first.length': n, 'second.length': n }) },
    parse: { given: n => ({ 'value.length': n }) },
    upper: { given: n => ({ 'value.length': n }) },
    trim: { given: n => ({ 'value.length': n }), ceiling: true },
    join: { given: n => ({ 'pieces.length': 4 * n, 'each(pieces).length': 20, 'between.length': 2 }) },
    digits: { given: n => ({ value: 2 ** Math.floor(n / 9) - 1 }) },
    encode: { given: n => ({ 'data.length': n }) },
    decode: { given: n => ({ 'data.length': n }) },
    escape: { given: n => ({ 'data.length': n }) },
    checksum: { given: n => ({ 'data.length': n }) },
    sorted: { given: n => ({ 'values.length': n }) },
    picture: { given: n => ({ width: n / 8, height: 16 }), ceiling: true },
    waves: { given: n => ({ octaves: n / 8 }) },
    push: { given: n => ({ 'heap.priorities.length': n, 'heap.values.length': n }), ceiling: true },
};
// What a bound says for given sizes.
function value(bound, given) {
    return bound.split(' + ').reduce((sum, product) => sum + product.split(' * ').reduce((all, factor) => {
        if (/^\d+$/.test(factor)) return all * Number(factor);
        const log = /^log\((.*)\)$/.exec(factor), size = given[log ? log[1] : factor];
        assert.notEqual(size, undefined, `${bound}: no size for ${factor}`);
        return all * (log ? Math.floor(size).toString(2).length : size);
    }, 1), 0);
}
function listed(text) {
    const all = {};
    for (const [, name, steps, bytes] of text.matchAll(/^(\w+) at .*\n  steps (.*)\n  bytes (.*)$/gm)) all[name] = { steps, bytes };
    return all;
}
const measured = [];
async function library(work) {
    const source = path.join(std, 'library.kon');
    let result = await run(kon, ['check', source, '--costs']);
    assert.equal(result.status, 0, result.text);
    const bounds = listed(result.text);
    const object = path.join(work, 'count.o'), idle = path.join(work, 'idle.o'), nothing = path.join(work, 'idle.c');
    fs.writeFileSync(nothing, 'void count_begin(void) {}\nunsigned long long count_end(void) { return 0; }\n');
    execFileSync(clang, ['-O1', '-c', path.join(std, 'count.c'), '-o', object]);
    execFileSync(clang, ['-O1', '-c', nothing, '-o', idle]);
    const exe = path.join(work, 'library.exe'), other = path.join(work, 'library-bytes.exe'), trace = path.join(work, 'trace.json');
    result = await run(kon, ['build', source, '-o', exe, '--kon-opt', '--link', object]);
    assert.equal(result.status, 0, result.text);
    // The least of three runs: on a busy machine the runtime may do something once more in one of them.
    const runs = [];
    for (let i = 0; i < 3; i++) {
        const ran = await run(exe, []);
        assert.equal(ran.status, 0, ran.text);
        runs.push(ran.text);
    }
    result = await run(kon, ['build', source, '-o', other, `--profile=${trace}`, '--link', idle]);
    assert.equal(result.status, 0, result.text);
    result = await run(other, []);
    assert.equal(result.status, 0, result.text);
    const asked = {};
    for (const e of JSON.parse(fs.readFileSync(trace, 'utf8')).traceEvents) if (e.ph === 'E' && rows[e.name] && e.args) (asked[e.name] ??= []).push(e.args.bytes);
    for (const [name, row] of Object.entries(rows)) {
        const all = runs.map(text => [...text.matchAll(new RegExp(`^${name} (\\d+) (\\d+)$`, 'gm'))].map(m => [Number(m[1]), Number(m[2])]));
        for (const counts of all) assert.equal(counts.length, 5, `${name}: measured ${counts.length} times`);
        const counts = all[0].map(([size], i) => [size, Math.min(...all.map(run => run[i][1]))]);
        assert.ok(bounds[name] && !/unknown/.test(bounds[name].steps + bounds[name].bytes), `${name}: ${JSON.stringify(bounds[name])}`);
        const steps = counts.map(([size]) => value(bounds[name].steps, row.given(size)));
        counts.forEach(([size, count], i) => assert.ok(count <= 8 * steps[i], `${name} ${size}: ${count} instructions for ${steps[i]} steps (${bounds[name].steps})`));
        // From 128 to 512, where the constant parts no longer count for much.
        const grew = counts[4][1] / counts[2][1], said = steps[4] / steps[2];
        if (!row.ceiling) assert.ok(grew / said > 0.7 && grew / said < 1.35, `${name}: ${grew.toFixed(2)} times the instructions, ${said.toFixed(2)} times the steps (${bounds[name].steps})`);
        // `find` and its kind may be named the same in the library: the last five that ask for the most are not told
        // apart, so every call of that name is held to the bound of the largest size.
        const most = Math.max(...counts.map(([size]) => value(bounds[name].bytes, row.given(size)))), got = Math.max(0, ...(asked[name] ?? []));
        assert.ok(got <= most, `${name}: ${got} bytes asked for, ${most} stated (${bounds[name].bytes})`);
        measured.push(`${name.padEnd(9)} ${bounds[name].steps.padEnd(98)} ${said.toFixed(2).padStart(6)} ${grew.toFixed(2).padStart(6)}  ${bounds[name].bytes}: ${got} of ${most}`);
    }
}

// One line in the loop of the library's encoder, and what each function that calls it says of itself is false.
async function planted(work) {
    const folder = path.join(work, 'planted');
    fs.mkdirSync(folder, { recursive: true });
    const codec = fs.readFileSync(path.join(root, 'v2/lib/codec.kon'), 'utf8').replace(/\r\n/g, '\n');
    const loop = '    while i < data.length {\n        let b0 = data[i] as u64\n';
    assert.equal(codec.split(loop).length, 2);
    const main = 'import "codec.kon" as codec\n@cost(n)\nfunc encode(data: view List<u8>): String { return codec.base64Encode(data) }\n' +
        'func main() {\n    let data: List<u8> = list[1, 2]\n    let text = encode(view data)\n}\n';
    fs.writeFileSync(path.join(folder, 'main.kon'), main);
    fs.writeFileSync(path.join(folder, 'codec.kon'), codec);
    let result = await run(kon, ['check', path.join(folder, 'main.kon')]);
    assert.equal(result.status, 0, result.text);
    const bad = codec.replace(loop, loop + '        for again in 0..data.length { if data[again] == 0 { break } }\n');
    fs.writeFileSync(path.join(folder, 'codec.kon'), bad);
    const line = bad.slice(0, bad.indexOf('for again')).split('\n').length;
    result = await run(kon, ['check', path.join(folder, 'main.kon')]);
    assert.notEqual(result.status, 0, 'accepted');
    assert.match(result.text, /^K2-COST-001: encode is marked @cost\(n\), but this makes it up to \d+ \* data\.length \* data\.length/m);
    assert.match(result.text, new RegExp(`steps at .*codec\\.kon:${line}:9`));
}

async function units(work) {
    const copy = path.join(work, 'units');
    fs.cpSync(path.join(root, 'v2/compiler/tests/fixtures/costs/units'), copy, { recursive: true });
    const more = { KON_UNITS: '1', KON_OBJECT_CACHE: path.join(work, 'unit-cache') };
    const exe = path.join(copy, 'main.exe'), main = path.join(copy, 'main.kon');
    const build = () => run(kon, ['build', main, '-o', exe, '--large-program'], { more });
    let result = await build();
    assert.equal(result.status, 0, result.text);
    result = await run(exe, []);
    assert.equal(result.text, '3\n');
    // First a change that keeps to the cost, then one that does not.
    const text = fs.readFileSync(main, 'utf8');
    fs.writeFileSync(main, text.replace('out += 1 }', 'out += 2 }'));
    result = await build();
    assert.equal(result.status, 0, result.text);
    fs.writeFileSync(main, text.replace('if one {', 'if helper.has(xs, x + 1) {'));
    result = await build();
    assert.notEqual(result.status, 0, 'accepted, with the loop in a unit that was not built again');
    assert.match(result.text, /^K2-COST-001: tally is marked @cost\(n\)/m);
}

const fixture = name => path.join(root, 'v2/compiler/tests/fixtures/costs', name);
async function listing() {
    const said = await run(kon, ['check', fixture('run-stated.kon'), '--costs']);
    assert.equal(said.status, 0, said.text);
    const all = listed(said.text);
    assert.match(all.total.steps, /^\d+ \* xs\.length \+ \d+$/);
    assert.equal(all.total.bytes, '0');
    assert.equal(all.doubled.bytes, '8 * xs.length');
    assert.match(all.count.steps, /^\d+ \* log\(self\.value\) \+ \d+$/);
    assert.match(all.cells.steps, /\* rows\.length \* each\(rows\)\.length \+/);
    assert.match(all.each_one.steps, /^xs\.length \* calls\(f\) \+/);
    assert.ok(all.main, 'main is not listed');
    // Unknown is no error where nothing is stated; the standard library is not listed.
    const other = await run(kon, ['check', path.join(root, 'v2/lib/sort.kon'), '--costs']);
    assert.equal(other.status, 0, other.text);
    assert.match(listed(other.text).heapSort.steps, /^unknown: .* at .*:\d+:\d+$/);
    const user = await run(kon, ['check', path.join(std, 'library.kon'), '--costs']);
    assert.ok(listed(user.text).encode && !listed(user.text).base64Encode, 'a function of the library is listed');
}

async function editor() {
    const file = fixture('reject-behind-call.kon'), uri = pathToFileURL(file).href;
    const good = fs.readFileSync(file, 'utf8').replace(/^@cost\(n\)/m, '@cost(n * n)');
    const input = Buffer.concat([
        { id: 1, method: 'initialize', params: {} },
        { method: 'textDocument/didOpen', params: { textDocument: { uri, version: 1, text: fs.readFileSync(file, 'utf8') } } },
        { method: 'textDocument/didChange', params: { textDocument: { uri, version: 2 }, contentChanges: [{ text: good }] } },
        { id: 2, method: 'shutdown', params: {} }, { method: 'exit', params: {} },
    ].map(message => {
        const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }));
        return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]);
    }));
    const ran = spawnSync(kon, ['lsp'], { input, timeout: 60000, windowsHide: true });
    assert.equal(ran.status, 0, String(ran.stdout) + ran.stderr);
    const reports = [...ran.stdout.toString().matchAll(/\{"jsonrpc".*?(?=Content-Length|$)/gs)].map(m => JSON.parse(m[0]))
        .filter(m => m.method === 'textDocument/publishDiagnostics').map(m => m.params);
    const bad = reports.find(r => r.version === 1 && r.diagnostics.length);
    assert.ok(bad, JSON.stringify(reports));
    assert.equal(bad.diagnostics[0].code, 'K2-COST-001');
    assert.equal(bad.diagnostics[0].range.start.line, 6);
    assert.deepEqual(reports.filter(r => r.version === 2).at(-1).diagnostics, []);
}

programs('costs', [{ name: 'library', go: library }, { name: 'planted', go: planted }, { name: 'units', go: units },
    { name: 'listing', go: listing }, { name: 'editor', go: editor }]).then(counts => {
    if (!counts) return;
    if (process.argv.includes('--table')) console.log(measured.join('\n'));
    console.log(`costs: ${counts.reject} programs refused, ${counts.run} run the same in 4 kinds of build, ${measured.length} library functions ` +
        'stay below their bounds and grow as they say: PASS');
});
