'use strict';
// Times compiler-MODE.exe, physics-MODE.exe (v2/lib/physics3d_bench.kon), simd-MODE.exe (benchmarks/v3/simd8/bench.kon)
// and fuse-MODE.exe (benchmarks/v3/fuse/bench.kon) in a folder, built before with no option (O0), --kon-opt (opt) and
// --release (O2), or other builds named by --modes. The modes take turns within each round, the order rotating, so a
// slow stretch of the machine hits every mode alike. The compiler is timed by its CPU time checking itself (compiler)
// and building itself with --kon-opt (selfbuild, which needs a compiler folder's kon-crt.a, kon-runtime.a and
// runtime/host.o in FOLDER); without optimization it needs more stack than a program gets, so it has no O0.
//
// The rules of spec 20 item 6 (bench_rules.js): runs pinned to the fastest cores at high priority, a run made while
// other work kept those cores busy is thrown away and made again, and the whole measurement is refused (exit 3) when
// the machine stays busy. Each row gives every mode's median and range and, against O2, the median of the per-round
// speed ratios, their range, a 95% interval and the verdict: faster, slower, or inconclusive.
//
// usage: node v2/compiler/tests/optimizer_bench.js FOLDER [compiler|selfbuild|physics|simd|fuse ...] [--rounds N]
//            [--modes opt,O2,...] [--json FILE]
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { Bench, compare, median } = require('./bench_rules.js');

const argv = process.argv.slice(2);
function option(name, fallback) {
    const at = argv.indexOf(name);
    if (at < 0) return fallback;
    const [value] = argv.splice(at, 2).slice(1);
    return value;
}
const rounds = Number(option('--rounds', '9'));
const modeList = option('--modes', '');
const jsonFile = option('--json', '');
const [work, ...selected] = argv;
assert.ok(work && Number.isInteger(rounds) && rounds >= 3, 'usage: optimizer_bench.js FOLDER [cases] [--rounds N >= 3] [--modes a,b] [--json FILE]');
const root = path.resolve(__dirname, '../../..');
const cases = ['compiler', 'selfbuild', 'physics', 'simd', 'fuse'];
const exe = (name, mode) => (name === 'selfbuild' ? 'compiler' : name) + '-' + mode + '.exe';

function readRun(name, output) {
    if (name === 'physics') {
        const digest = /peak_contacts=.+digest=.+/.exec(output)?.[0];
        assert.ok(digest, output);
        return { digest, values: { physics_ms: Number(/total_ms=(\d+)/.exec(output)?.[1]) } };
    }
    if (name === 'simd') {
        const lines = output.split(/\r?\n/);
        assert.equal(lines.pop(), 'same');
        const times = { particles: [], springs: [], mix: [] };
        for (const line of lines) {
            const [kernel, step, kind, ns] = line.split(' ');
            if (kind === '1' && Number(step) >= 5) times[kernel].push(Number(ns));
        }
        return { digest: 'same', values: Object.fromEntries(Object.entries(times).map(([k, list]) => [k + '_us', median(list) / 1000])) };
    }
    if (name === 'fuse') {
        // "fuse NAME ns" per kernel step, then "digest D".
        const digest = /digest \S+/.exec(output)?.[0];
        assert.ok(digest, output);
        const times = {};
        for (const line of output.split(/\r?\n/)) {
            const m = /^fuse (\S+) (\d+) (\d+)$/.exec(line);
            if (m && Number(m[2]) >= 3) (times[m[1]] ??= []).push(Number(m[3]));
        }
        return { digest, values: Object.fromEntries(Object.entries(times).map(([k, list]) => ['fuse_' + k + '_us', median(list) / 1000])) };
    }
    return { digest: '', values: {} };
}

async function main() {
    const bench = await new Bench().start();
    const report = { harness: 'v2/compiler/tests/optimizer_bench.js', folder: path.resolve(work), rounds, when: new Date().toISOString(), rows: [] };
    try {
        for (const name of selected.length ? selected : cases) {
            assert.ok(cases.includes(name), name);
            let modes = modeList ? modeList.split(',') : ['O0', 'opt', 'O2'];
            modes = modes.filter(mode => !((name === 'compiler' || name === 'selfbuild') && mode === 'O0'));
            modes = modes.filter(mode => fs.existsSync(path.resolve(work, exe(name, mode))));
            if (!modes.includes('O2') || modes.length < 2) { console.log(name, 'skipped: no builds'); continue; }
            // selfbuild: the compiler builds itself with --kon-opt, linked with the Kon runtime beside it in FOLDER.
            const scratch = path.resolve(work, 'selfbuild-out.exe');
            const args = name === 'compiler' ? ['check', 'v2/compiler/cli_v2.kon'] :
                name === 'selfbuild' ? ['build', 'v2/compiler/cli_v2.kon', '--kon-opt', '-o', scratch, '--link', path.resolve(work, 'runtime/host.o')] : [];
            const samples = {};
            let expected;
            // One run of each first, not counted: Defender reads a new executable on its first start.
            for (const mode of modes) await bench.run(path.resolve(work, exe(name, mode)), args, { cwd: root, timeout: 600000 });
            for (let round = 0; round < rounds; round++) {
                for (let i = 0; i < modes.length; i++) {
                    const mode = modes[(i + round) % modes.length];
                    const r = await bench.run(path.resolve(work, exe(name, mode)), args, { cwd: root, timeout: 600000 });
                    const { digest, values } = readRun(name, r.stdout.trim());
                    expected ??= digest;
                    assert.equal(digest, expected, name + '-' + mode + ' gave another result');
                    if (name === 'compiler' || name === 'selfbuild') values[name + '_cpu_ms'] = r.cpu;
                    for (const [key, value] of Object.entries(values)) {
                        assert.ok(Number.isFinite(value) && value > 0, key);
                        ((samples[key] ??= {})[mode] ??= [])[round] = value;
                    }
                }
            }
            for (const [key, data] of Object.entries(samples)) {
                const row = { key, modes: {} };
                for (const mode of modes) {
                    const list = data[mode];
                    row.modes[mode] = { median: +median(list).toFixed(3), min: +Math.min(...list).toFixed(3), max: +Math.max(...list).toFixed(3), samples: list };
                    if (mode !== 'O2') row.modes[mode].vs_O2 = compare(data.O2, list);
                }
                report.rows.push(row);
                const text = modes.map(mode => {
                    const m = row.modes[mode];
                    const v = m.vs_O2 ? ` ${m.vs_O2.percent}% of O2 [${m.vs_O2.range.join('-')}] 95% ${m.vs_O2.interval95.join('-')} ${m.vs_O2.verdict}` : '';
                    return `${mode}=${m.median} (${m.min}-${m.max})${v}`;
                }).join('  ');
                console.log(key, text);
            }
        }
    } catch (error) {
        if (/^REFUSED/.test(error.message)) {
            console.log(error.message);
            process.exitCode = 3;
            return;
        }
        throw error;
    } finally {
        report.machine = bench.machine();
        bench.close();
        console.log('machine', JSON.stringify(report.machine));
        if (jsonFile) fs.writeFileSync(jsonFile, JSON.stringify(report, null, 1));
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
