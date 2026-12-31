'use strict';
// The 60 cases of benchmarks/v3/k2, benchmarks/v3/core and benchmarks/v3/boxes.kon: programs built by Konpiler
// (--kon-opt) against the same programs built by clang -O2 (--release), by the rules of spec 20 item 6 (bench_rules.js).
//
// The two builds of a case take turns on one fast core at high priority, and what counts is the processor cycles of
// their processes. The whole table is made twice, the second time from its end. A row is `faster` or `slower` only when
// the 95% intervals of both passes lie on that side of 100% by more than 1%; everything else is a `tie`. "alone" is the
// same share, with its own verdict, without the cycles an empty program takes: Kon's runtime starts sooner than clang's C
// runtime, and most of these programs are short, so only "alone" compares the code made of the program itself.
//
// usage: node v2/compiler/tests/k2_bench.js FOLDER [NAME ...] [--build KON] [--rounds N] [--json FILE]
//   --build KON   makes FOLDER/NAME-opt.exe and FOLDER/NAME-O2.exe first (KON_CC names clang)
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { Bench, compare, median } = require('./bench_rules.js');

const argv = process.argv.slice(2);
function option(name, fallback) {
    const at = argv.indexOf(name);
    return at < 0 ? fallback : argv.splice(at, 2)[1];
}
const kon = option('--build', ''), rounds = Number(option('--rounds', '15')), jsonFile = option('--json', '');
const [folder, ...chosen] = argv;
assert.ok(folder && Number.isInteger(rounds) && rounds >= 5, 'usage: k2_bench.js FOLDER [NAME ...] [--build KON] [--rounds N >= 5] [--json FILE]');
const root = path.resolve(__dirname, '../../..'), work = path.resolve(folder), k2 = path.join(root, 'benchmarks/v3/k2');
fs.mkdirSync(work, { recursive: true });

// The input files of these three are made by their own scripts, which hand them to compare.js.
const inputs = {};
const at = require.resolve(path.join(k2, 'compare.js'));
require.cache[at] = { id: at, filename: at, loaded: true, exports: spec => { inputs[spec.workload] = spec; } };
for (const name of ['backup', 'deflate', 'inflate', 'wav']) require(path.join(k2, name + '.js'));

const words = {
    base64: ['header', 'packet', 'bulk'], contacts: ['cluster', 'sparse', 'masked'], normals: ['normal', 'chunk', 'small'],
    paths: ['pillars', 'weighted', 'rooms'], raster: ['boxes', 'terrain', 'distant', 'wall'],
    regex: ['route', 'search', 'long', 'large', 'find', 'branch'], sha256: ['small', 'packet', 'bulk'],
    terrain: ['octaves', 'coarse', 'detail'], url: ['asset', 'host', 'query'],
};
const plain = ['frames', 'meshing', 'media', 'region', 'sessions', 'simulation', 'web', 'boxes', 'collect_add', 'collect_reserve',
    'generic_calls', 'iter_fold', 'lazy_take', 'loop_fold', 'loop_fold_noreserve', 'repeat_generic'];
const cases = [];
for (const [name, list] of Object.entries(words)) for (const word of list) cases.push({ name, label: `${name} ${word}`, args: [word] });
for (const [name, spec] of Object.entries(inputs)) {
    for (const word of Object.keys(spec.calls)) {
        const file = path.join(work, `${name}-${word}.z`);
        fs.writeFileSync(file, spec.fixture(word));
        cases.push({ name, label: `${name} ${word}`, args: [file] });
    }
}
for (const name of plain) cases.push({ name, label: name, args: [] });

const source = name => name === 'start' ? path.join(work, 'start.kon') :
    [path.join(k2, name + '.kon'), path.join(root, `benchmarks/v3/core/${name}.kon`), path.join(root, `benchmarks/v3/${name}.kon`)].find(f => fs.existsSync(f));
const exe = (name, mode) => path.join(work, `${name}-${mode}.exe`);

async function build() {
    const jobs = [...new Set(['start', ...cases.map(c => c.name)])].flatMap(name => [[name, 'opt', '--kon-opt'], [name, 'O2', '--release']]);
    await Promise.all(Array.from({ length: 6 }, async () => {
        for (let job; (job = jobs.shift());) {
            const [name, mode, flag] = job, file = source(name);
            const link = fs.readFileSync(file, 'utf8').includes('sys.kon') ? ['--link', path.join(root, 'v2/lib/sys.c')] : [];
            const status = await new Promise(done => spawn(path.resolve(kon), ['build', file, flag, ...link, '-o', exe(name, mode)],
                { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] }).on('close', done));
            assert.equal(status, 0, `${name}-${mode} was not built`);
        }
    }));
}

async function main() {
    fs.writeFileSync(path.join(work, 'start.kon'), 'func main() { print(1) }\n');
    if (kon) await build();
    const table = [{ name: 'start', label: 'start', args: [] }, ...cases.filter(c => !chosen.length || chosen.includes(c.name))];
    // Both builds must say the same, but for a time some of them print.
    for (const c of table) {
        const [a, b] = ['opt', 'O2'].map(mode => {
            const r = spawnSync(exe(c.name, mode), c.args, { cwd: root, encoding: 'latin1', maxBuffer: 1 << 28 });
            assert.equal(r.status, 0, `${c.label}-${mode}: exit ${r.status} ${r.stderr}`);
            return r.stdout;
        });
        c.same = a === b;
    }
    const other = table.filter(c => !c.same).map(c => c.label);
    console.log(`outputs: ${table.length - other.length} of ${table.length} the same${other.length ? '; other: ' + other.join(', ') : ''}`);
    const bench = await new Bench().start();
    const report = { harness: 'v2/compiler/tests/k2_bench.js', folder: work, rounds, when: new Date().toISOString(), rows: [] };
    try {
        for (const c of table) c.passes = [];
        for (const list of [table, [...table].reverse()]) for (const c of list) c.passes.push(await bench.series([exe(c.name, 'opt'), exe(c.name, 'O2')], c.args, { cwd: root, rounds }));
        // What an empty program takes, per pass and build.
        const start = table[0].passes.map(pass => pass.map(median));
        const share = (c, without) => {
            const passes = c.passes.map((pass, i) => pass.map((list, k) => list.map(x => x - (without ? start[i][k] : 0))));
            const parts = passes.map(([opt, O2]) => compare(O2, opt, 0.01));
            const { percent, interval95, range } = compare(passes.flatMap(p => p[1]), passes.flatMap(p => p[0]));
            const verdict = ['faster', 'slower'].find(v => parts.every(p => p.verdict === v)) ?? 'tie';
            return { percent, interval95, range, passes: parts.map(p => p.percent), verdict };
        };
        for (const c of table) {
            const [opt, O2] = [0, 1].map(k => median(c.passes.flatMap(p => p[k])));
            report.rows.push({ case: c.label, opt, O2, whole: share(c, false), alone: c.name === 'start' ? null : share(c, true), samples: c.passes });
        }
    } catch (error) {
        if (!/^REFUSED/.test(error.message)) throw error;
        console.log(error.message);
        process.exitCode = 3;
        return;
    } finally {
        report.machine = bench.machine();
        bench.close();
        console.log('machine', JSON.stringify(report.machine));
        if (jsonFile) fs.writeFileSync(jsonFile, JSON.stringify(report));
    }
    const mean = (list, key) => Math.exp(list.reduce((s, r) => s + Math.log(r[key].percent), 0) / list.length).toFixed(1);
    const [first, ...rows] = report.rows;
    const cells = s => s ? `${s.percent.toFixed(1)} (${s.interval95.map(x => x.toFixed(1)).join('-')}) | ${s.verdict}` : '|';
    console.log('| Case | Konpiler, M cycles | clang -O2 | % of clang (95%) | verdict | alone, % (95%) | alone |\n| --- | ---: | ---: | ---: | --- | ---: | --- |');
    for (const r of [first, ...rows.sort((a, b) => a.whole.percent - b.whole.percent)])
        console.log(`| ${r.case} | ${(r.opt / 1e6).toFixed(1)} | ${(r.O2 / 1e6).toFixed(1)} | ${cells(r.whole)} | ${cells(r.alone)} |`);
    for (const key of ['whole', 'alone']) {
        const count = v => rows.filter(r => r[key].verdict === v).length;
        console.log(`${key}: ${rows.length} cases, ${count('faster')} faster, ${count('tie')} tied, ${count('slower')} slower; geometric mean ${mean(rows, key)}%`);
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
