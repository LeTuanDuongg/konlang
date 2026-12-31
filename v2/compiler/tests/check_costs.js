'use strict';
// What each safety check costs, in machine instructions on the path that runs, beside the same C at clang -O2 without the
// check (docs/v3/performance/CHECK_COSTS.md, extra roadmap X6.13).
//
// The rows are the functions of fixtures/checks/rows.kon, each with its twin in rows.c. trace.c runs both on the same
// objects, one instruction at a time, and counts; no number is typed by hand. Not counted: what a function needs to come
// in and go out (push, pop, ret, moving the stack pointer) and padding. A row for a loop runs it on 1000 and on 2000
// elements and takes the difference for one.
//
//  1. Every row gives in Kon what it gives in C, with --kon-opt and with --release.
//  2. No row runs more instructions, or asks more questions, than fixtures/checks/recorded.json says: a check that got
//     dearer fails here. One that got cheaper is named, to be recorded with --record.
//  3. The table in CHECK_COSTS.md is the recorded one.
//  4. The same with the optimizer's chains of comparisons switched off (KON_OPT_RANGES=0): some rows get dearer, and
//     the comparison of 2 says so.
// With --overflow it is the same for the checks `--check-overflow` makes: the rows of overflow.kon, which overflow.c has
// twice, bare and with clang's own question whether each result fits, and the table in OVERFLOW_CHECKS.md. There a row runs
// in four builds: Kon without the switch beside the bare C, and Kon with it beside the C that asks.
// usage: node v2/compiler/tests/check_costs.js KON CLANG [--record] [--overflow]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.platform, 'win32', '--kon-opt builds run on Windows');
const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, ...options] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/check_costs.js KON CLANG [--record] [--overflow]');
const kon = path.resolve(konArg), clang = path.resolve(clangArg), record = options.includes('--record'), overflow = options.includes('--overflow');
const fixtures = path.join(__dirname, 'fixtures/checks'), source = overflow ? 'overflow' : 'rows', recordFile = path.join(fixtures, overflow ? 'overflow.json' : 'recorded.json');
const page = path.join(root, 'docs/v3/performance', overflow ? 'OVERFLOW_CHECKS.md' : 'CHECK_COSTS.md'), pageName = path.basename(page);
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/check-costs-'));

// ---- The rows ----
const text = fs.readFileSync(path.join(fixtures, `${source}.kon`), 'utf8').replaceAll('\r\n', '\n');
const rows = [];
let group = '', next = null;
for (const line of text.split('\n')) {
    let m;
    if ((m = /^\/\/ ## (.+)/.exec(line))) group = m[1];
    else if ((m = /^\/\/ (?:each( \d+)? )?\| (.+)/.exec(line))) next = { group, what: m[2], each: line.startsWith('// each') ? Number(m[1] ?? 1) : 0 };
    else if (next && (m = /^func (\w+)\((\w+): (.+)\): u64/.exec(line))) {
        const kind = m[3].startsWith('edit World') ? 'world' : m[3].startsWith('ViewSlice') ? 'slice' : m[3].includes('region.') ? 'region' : 'pool';
        rows.push({ name: m[1], kind, ...next });
        next = null;
    }
}
assert.ok(rows.length > (overflow ? 20 : 50) && next === null, `${source}.kon: a row without its function`);
assert.equal(new Set(rows.map(r => r.name)).size, rows.length);

// ---- The program ----
const table = (kind, type) => {
    const mine = rows.map((r, i) => [r, i]).filter(([r]) => r.kind === kind);
    return { list: `let ${kind}_rows: List<${type}> = list[${mine.map(([r]) => r.name).join(', ')}]\n    let ${kind}_at: List<u32> = list[${mine.map(([, i]) => i).join(', ')}]`, count: mine.length };
};
const call = (kind, given) => `for i in 0..${kind}_rows.length {
        let row = ${kind}_rows[i]
        unsafe { costs_begin(${kind}_at[i]) }
        let got = row(${given})
        unsafe { costs_end() }
        seen ^= got
    }`;
const program = `${text}
extern "C" func costs_begin(row: u32)
extern "C" func costs_end()
func world(length: u64, width: u64): World {
    var w = World { list: list[], other: list[], points: list[], bytes: list[], array: [7; 16], text: String(""), maybe: some(11), answer: ok(12), x: 41.75, y: 0.0, z: 2.5, width: width, height: length / width }
    for i in 0..length {
        w.list.add(i * ${overflow ? 1000003 : 2654435761} + 17)
        w.other.add(i * ${overflow ? 3 : 40503} + 3)
        w.points.add(Point { x: i, y: i * 3, z: i * 5 })
        w.text.append("k")
    }
    return w
}
func measure(length: u64): u64 {
    var w = world(length, 40)
    let numbers = world(length, 40)
    let part = numbers.list.slice(0, length)
    var pool = refs.Pool<u64> { items: list[], owners: list[], places: list[], generations: list[], spare: list[] }
    let reference = pool.add(77)
    var seen: u64 = 0
    ${table('world', 'Func<edit World, u64, u64, u64>').list}
    ${table('slice', 'Func<ViewSlice<u64>, u64, u64>').list}
    ${table('pool', 'Func<view refs.Pool<u64>, refs.Ref<u64>, u64>').list}
    ${call('world', 'edit w, 5, 3')}
    ${call('slice', 'part, 5')}
    ${call('pool', 'view pool, reference')}
    region r: u64 {
        let first = r.add(76)
        let handle = r.add(78)
        ${table('region', 'Func<view region.Region<u64>, region.Handle<u64>, u64>').list}
        ${call('region', 'view r, handle').replace('\n        seen ^= got', '').replaceAll('\n', '\n    ')}
    }
    return seen
}
func main(): i32 {
    let a = measure(1000)
    let b = measure(2000)
    print("done {a} {b}")
    return 0
}
`.replaceAll('"../../../../lib/', '"../../v2/lib/');
fs.writeFileSync(path.join(work, 'costs.kon'), program);
fs.writeFileSync(path.join(work, 'names.c'), `#include <stdint.h>
typedef uint64_t Row(uint64_t, uint64_t, uint64_t, uint64_t);
struct Name { const char *name; Row *twin; };
${rows.map(r => `extern Row ${r.name};`).join('\n')}
const struct Name costs_rows[] = {
${rows.map(r => `    { "${r.name}", ${r.name} },`).join('\n')}
};
`);

function run(tool, args, more = {}) {
    const made = spawnSync(tool, args, { cwd: work, env: { ...process.env, KON_CC: clang, ...more }, encoding: 'utf8', windowsHide: true, timeout: 300000 });
    assert.ifError(made.error);
    if (made.status !== 0) throw Error(`${path.basename(tool)} ${args[0]}: exit ${made.status}\n${made.stdout}${made.stderr}`);
    return made.stdout;
}
const objectsOf = checked => [['-O2', path.join(fixtures, `${source}.c`)], ['-O1', path.join(fixtures, 'trace.c')], ['-O1', path.join(work, 'names.c')]].map(([level, file], i) => {
    const object = path.join(work, path.basename(file, '.c') + (checked && i === 0 ? '-checked.o' : '.o'));
    run(clang, [level, ...checked && i === 0 ? ['-DCHECKED'] : [], '-c', file, '-o', object]);
    return object;
});
const objects = objectsOf(false);

// The image's instructions by address: where each goes next, or nowhere. The zeros that pad the space before a function
// would throw the disassembler out of step, so it gets a copy in which they are int3; .pdata says where functions begin.
function instructions(exe) {
    const image = fs.readFileSync(exe), pe = image.readUInt32LE(60), base = Number(image.readBigUInt64LE(pe + 48)), all = new Map();
    const sections = Array.from({ length: image.readUInt16LE(pe + 6) }, (_, i) => [12, 8, 20].map(k => image.readUInt32LE(pe + 264 + i * 40 + k)));
    const place = rva => { const s = sections.find(x => rva >= x[0] && rva < x[0] + x[1]); return rva - s[0] + s[2]; };
    const functions = place(image.readUInt32LE(pe + 160)), size = image.readUInt32LE(pe + 164);
    for (let at = functions; at < functions + size; at += 12) for (let k = place(image.readUInt32LE(at)) - 1; image[k] === 0; k--) image[k] = 0xcc;
    exe = exe.replace(/\.exe$/, '-padded.exe');
    fs.writeFileSync(exe, image);
    let last = null;
    for (const line of run(path.join(path.dirname(clang), 'llvm-objdump.exe'), ['-d', '--no-show-raw-insn', exe]).split('\n')) {
        const m = /^\s*([0-9a-f]+):\s+(?:[a-z]+\s+)*?(\w+)(?:\s+(.*))?$/.exec(line.replace(/\s+#.*/, '').trimEnd());
        if (!m) continue;
        const at = parseInt(m[1], 16) - base, to = /^0x([0-9a-f]+)/.exec(m[3] ?? '');
        if (last) last.next = at;
        last = { word: m[2], to: to ? parseInt(to[1], 16) - base : null, next: null };
        all.set(at, last);
    }
    return all;
}
// Whether the program can still get from `at` to a `ret`: a check's other side cannot, whatever it says before it stops.
function returns(code, at) {
    const seen = new Set(), todo = [at];
    while (todo.length) {
        const here = todo.pop();
        if (here === null || seen.has(here)) continue;
        seen.add(here);
        const item = code.get(here);
        if (!item || /^(ud2|int3)$/.test(item.word)) continue;
        if (/^ret/.test(item.word)) return true;
        if (/^jmp/.test(item.word)) { if (item.to === null) return true; todo.push(item.to); continue; }
        if (/^j/.test(item.word)) todo.push(item.to);
        todo.push(item.next);
    }
    return false;
}

// What runs: { name: { c: [instructions, checks], kon: [...] } }, for one round where the row says so.
// Without the checks of overflow, unless `extra` asks for them.
function measure(mode, more = {}, extra = ['--no-check-overflow'], linked = objects) {
    const exe = path.join(work, `costs${mode}${extra.join('')}${Object.keys(more).length ? '-less' : ''}.exe`);
    run(kon, ['build', path.join(work, 'costs.kon'), '-o', exe, mode, ...mode === '--kon-opt' ? ['--no-debug-traps'] : [], ...extra, '--link', ...linked], more);
    const out = run(exe, []), all = {}, code = instructions(exe);
    assert.match(out, /^done \d+ \d+/m, out.slice(-300));
    for (const line of out.trim().split(/\r?\n/)) {
        const [name, who, instructions_, frame, calls, result, jumps] = line.split('\t');
        if (jumps === undefined) continue;
        let checks = 0;
        for (const jump of jumps ? jumps.split(',') : []) {
            const [at, times] = jump.split('*'), item = code.get(parseInt(at, 16));
            assert.ok(item && /^j/.test(item.word) && item.to !== null, `${name}: no jump at ${at}`);
            if (!returns(code, item.to) || !returns(code, item.next)) checks += Number(times);
        }
        ((all[name] ??= {})[who] ??= []).push({ counts: [Number(instructions_), checks], result });
    }
    const result = {};
    for (const row of rows) {
        const said = all[row.name];
        assert.ok(said?.kon?.length === 2 && said.c.length === 2, `${row.name}: not run`);
        for (let i = 0; i < 2; i++) assert.equal(said.kon[i].result, said.c[i].result, `${row.name} ${mode}: Kon and C give different results`);
        const count = who => [0, 1].map(k => {
            const [less, more_] = said[who].map(n => n.counts[k]);
            return row.each ? Math.round((more_ - less) * row.each / 10) / 100 : less;
        });
        result[row.name] = { c: count('c'), kon: count('kon') };
    }
    return result;
}

// ---- The record, the page and the comparison ----
const shown = n => Number.isInteger(n) ? String(n) : n.toFixed(2);
// Kon's and C's rows of the page. `more` is what Kon runs beyond C.
function pageOf(costs) {
    const cells = ([runs, checks], [plain]) => `${shown(runs)} | ${runs === plain ? '' : (runs > plain ? '+' : '−') + shown(Math.abs(Math.round((runs - plain) * 100) / 100))} | ${checks ? shown(checks) : ''}`;
    let out = '', last = '';
    for (const row of rows) {
        const { c, release, opt } = costs[row.name];
        if (row.group !== last) {
            out += `${last ? '\n' : ''}### ${row.group}\n\n| | C | \`--release\` | more | checks | \`--kon-opt\` | more | checks |\n| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |\n`;
            last = row.group;
        }
        out += `| ${row.what.replaceAll('|', '\\|')}${row.each ? ', one round' : ''} | ${shown(c[0])} | ${cells(release, c)} | ${cells(opt, c)} |\n`;
    }
    const left = rows.filter(r => costs[r.name].opt[1] > costs[r.name].release[1] + 0.5);
    const beside = ({ release, opt }) => { const by = Math.round((opt[0] - release[0]) * 100) / 100; return by === 0 ? 'as many instructions as' : `${shown(Math.abs(by))} ${by === 1 || by === -1 ? 'instruction' : 'instructions'} ${by > 0 ? 'more' : 'fewer'} than`; };
    out += `\n### Checks clang takes out and Konpiler does not\n\n${left.map(r => `- ${r.group}: ${r.what} (\`${r.name}\`): ${shown(costs[r.name].opt[1])} left, ${beside(costs[r.name])} \`--release\`\n`).join('')}`;
    const heavier = rows.filter(r => !left.includes(r) && costs[r.name].opt[0] >= costs[r.name].release[0] + 2);
    out += `\n### As many checks as with clang, but at least two instructions more\n\n${heavier.map(r => `- ${r.group}: ${r.what} (\`${r.name}\`): ${shown(costs[r.name].opt[0])} instead of ${shown(costs[r.name].release[0])}\n`).join('')}`;
    return out;
}
// What runs more, or asks more, than it did.
function dearer(costs, known) {
    const out = { up: [], down: [] };
    for (const row of rows) {
        const was = known[row.name];
        for (const mode of ['release', 'opt']) for (const [k, unit] of [[0, 'instructions'], [1, 'checks']]) {
            const by = costs[row.name][mode][k] - was[mode][k];
            if (Math.abs(by) > 0.005) out[by > 0 ? 'up' : 'down'].push(`${row.name} (${row.what}), ${mode === 'opt' ? '--kon-opt' : '--release'}: ${shown(costs[row.name][mode][k])} ${unit}, ${shown(was[mode][k])} recorded`);
        }
    }
    return out;
}
function overflows() {
    const asked = ['--check-overflow'], checked = objectsOf(true);
    const bare = measure('--kon-opt'), opt = measure('--kon-opt', {}, asked, checked), release = measure('--release', {}, asked, checked);
    // `c` and `opt` are without the checks, the other three with them.
    const costs = Object.fromEntries(rows.map(r => [r.name, { c: bare[r.name].c, asking: opt[r.name].c, opt: bare[r.name].kon, checking: opt[r.name].kon, release: release[r.name].kon }]));
    console.log(`check-costs: ${rows.length} rows give in Kon what they give in C, with and without the checks of overflow: PASS`);
    const more = (n, of) => { const by = Math.round((n - of) * 100) / 100; return by === 0 ? '' : (by > 0 ? '+' : '−') + shown(Math.abs(by)); };
    const pageOf = costs => {
        let out = '', last = '';
        for (const row of rows) {
            const { c, asking, opt, checking, release } = costs[row.name];
            if (row.group !== last) out += `${last ? '\n' : ''}### ${row.group}\n\n| | C | C that asks | more | \`--kon-opt\` | with the checks | more | checks | \`--release\` with the checks |\n| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |\n`;
            last = row.group;
            out += `| ${row.what}${row.each ? ', one round' : ''} | ${shown(c[0])} | ${shown(asking[0])} | ${more(asking[0], c[0])} | ${shown(opt[0])} | ${shown(checking[0])} | ${more(checking[0], opt[0])} | ${checking[1] > opt[1] ? shown(Math.round((checking[1] - opt[1]) * 100) / 100) : ''} | ${shown(release[0])} |\n`;
        }
        return out;
    };
    if (record) {
        fs.writeFileSync(recordFile, `{\n${rows.map(r => `  "${r.name}": ${JSON.stringify(costs[r.name])}`).join(',\n')}\n}\n`);
        const [head, , tail] = readPage();
        fs.writeFileSync(page, head + pageOf(costs) + tail);
        console.log('check-costs: recorded');
    }
    const known = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
    assert.deepEqual(Object.keys(known), rows.map(r => r.name), 'overflow.json has other rows than overflow.kon: record again');
    const up = [];
    for (const row of rows) for (const mode of ['checking', 'release']) for (const [k, unit] of [[0, 'instructions'], [1, 'checks']])
        if (costs[row.name][mode][k] > known[row.name][mode][k] + 0.005) up.push(`${row.name} (${row.what}), ${mode}: ${shown(costs[row.name][mode][k])} ${unit}, ${shown(known[row.name][mode][k])} recorded`);
    assert.deepEqual(up, [], `checks of overflow got dearer:\n${up.join('\n')}`);
    assert.equal(readPage()[1], pageOf(known), `${pageName} does not show what is recorded: record again`);
    // What the switch does is what the counts say: without it no calculation is asked.
    assert.ok(rows.filter(r => costs[r.name].checking[1] > costs[r.name].opt[1]).length >= 15, 'the switch made no checks');
    console.log('check-costs: no check of overflow dearer than recorded, and the page shows the record: PASS');
    if (!process.env.COSTS_KEEP) fs.rmSync(work, { recursive: true, force: true });
}
const costsOf = (opt, release) => Object.fromEntries(rows.map(r => [r.name, { c: opt[r.name].c, release: release[r.name].kon, opt: opt[r.name].kon }]));
const begin = '<!-- made by check_costs.js --record, not by hand -->\n', end = '<!-- end -->';
const readPage = () => { const all = fs.readFileSync(page, 'utf8').replaceAll('\r\n', '\n'), i = all.indexOf(begin), j = all.indexOf(end, i); assert.ok(i > 0 && j > i, `${pageName}: no place for the table`); return [all.slice(0, i + begin.length), all.slice(i + begin.length, j), all.slice(j)]; };

if (overflow) {
    overflows();
    process.exit(0);
}
const opt = measure('--kon-opt'), release = measure('--release'), costs = costsOf(opt, release);
console.log(`check-costs: ${rows.length} rows give in Kon what they give in C, with --kon-opt and --release: PASS`);
if (record) {
    fs.writeFileSync(recordFile, `{\n${rows.map(r => `  "${r.name}": ${JSON.stringify(costs[r.name])}`).join(',\n')}\n}\n`);
    const [head, , tail] = readPage();
    fs.writeFileSync(page, head + pageOf(costs) + tail);
    console.log('check-costs: recorded');
}
const known = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
assert.deepEqual(Object.keys(known), rows.map(r => r.name), 'recorded.json has other rows than rows.kon: record again');
for (const r of rows) assert.deepEqual(costs[r.name].c, known[r.name].c, `${r.name}: the C is not what it was, so clang or rows.c changed: record again`);
const changed = dearer(costs, known);
for (const line of changed.down) console.log(`cheaper now, record it: ${line}`);
assert.deepEqual(changed.up, [], `checks got dearer:\n${changed.up.join('\n')}`);
assert.equal(readPage()[1], pageOf(known), 'CHECK_COSTS.md does not show what is recorded: record again');
console.log(`check-costs: no row dearer than recorded${changed.down.length ? `, ${changed.down.length} numbers lower` : ''}, and the page shows the record: PASS`);

const worse = dearer(costsOf(measure('--kon-opt', { KON_OPT_SIMPLIFY: '0', KON_OPT_FITS: '0' }), release), known).up;
assert.ok(worse.length >= 10 && worse.some(line => /^loop_index .* checks/.test(line)), `without the pass that answers checks only ${worse.length} numbers rise: ${worse.join('\n')}`);
console.log(`check-costs: with KON_OPT_SIMPLIFY=0 and KON_OPT_FITS=0 the comparison names ${worse.length} numbers that rose (${worse.find(line => /^loop_index .* checks/.test(line))}): PASS`);
if (!process.env.COSTS_KEEP) fs.rmSync(work, { recursive: true, force: true });
