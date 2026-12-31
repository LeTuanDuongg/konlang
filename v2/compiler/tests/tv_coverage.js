'use strict';
// Translation validation coverage (docs/v3/research/TRANSLATION_VALIDATION.md): builds every program of the repository
// that has a main and builds with --release (the 719 of KON_OPTIMIZER.md; games, engine and GPU code left out) with
// --kon-opt-validate, runs it against its --release build, and counts per pass how many results z3 proved, refuted or
// could not decide, and how much longer the build took than with --kon-opt.
// usage: node v2/compiler/tests/tv_coverage.js KON CLANG Z3 [--every N] [--functions M] [--budget MS] [--jobs J] [--out FILE]
// --every N takes every N-th program, --functions M validates every M-th function of each (the rest unchecked).
const fs = require('node:fs');
const path = require('node:path');
const { execFile, execSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const args = process.argv.slice(2);
const [konArg, clangArg, z3Arg] = args;
const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const every = Number(option('--every', '1')), budget = option('--budget', '5000'), jobs = Number(option('--jobs', '4')), sample = option('--functions', '1');
const out = path.resolve(option('--out', path.join(root, 'target/tv-coverage.json')));
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_Z3: path.resolve(z3Arg), KON_BUILD_TIMINGS: '1', KON_OPT_VALIDATE_BUDGET: budget, KON_OPT_VALIDATE_EVERY: sample };
const work = fs.mkdtempSync(path.join(root, 'target/tv-coverage-'));
const run = (program, argv, more = {}, timeout = 3600000) => new Promise(resolve => {
    const started = Date.now();
    const child = execFile(program, argv, { cwd: root, env: { ...env, ...more }, timeout, maxBuffer: 256 << 20, windowsHide: true },
        (error, stdout, stderr) => resolve({ code: error ? (error.killed ? 'timeout' : error.code) : 0, out: stdout, err: stderr, ms: Date.now() - started }));
    child.stdin.end();
});
const files = execSync('git ls-files "v2/*.kon" "benchmarks/*.kon"', { cwd: root, encoding: 'utf8' }).trim().split(/\r?\n/)
    .filter(f => !/^v2\/(games|engine|gpu|gfx|android|godot)\//.test(f) && /^func main\(/m.test(fs.readFileSync(path.join(root, f), 'utf8')))
    .filter((f, i) => i % every === 0);
const totals = { programs: 0, built: 0, same: 0, differ: [], buildMs: 0, validateMs: 0, passes: {}, functions: { results: 0, allProved: 0 }, refuted: [] };
let next = 0;
(async () => {
    await Promise.all(Array.from({ length: jobs }, async () => {
        while (next < files.length) {
            const id = next++, file = files[id];
            const links = [...fs.readFileSync(path.join(root, file), 'utf8').matchAll(/^\/\/ link: (.+)$/gm)].map(m => m[1].trim());
            const extra = links.length ? ['--link', ...links] : [];
            const plain = path.join(work, `${id}r.exe`), fast = path.join(work, `${id}o.exe`), checked = path.join(work, `${id}v.exe`), log = path.join(work, `${id}.log`);
            const a = await run(kon, ['build', file, '-o', plain, '--release', ...extra]);
            if (a.code !== 0) continue;
            totals.programs++;
            const b = await run(kon, ['build', file, '-o', fast, '--kon-opt', ...extra]);
            const c = await run(kon, ['build', file, '-o', checked, '--kon-opt-validate', ...extra], { KON_OPT_VALIDATE_LOG: log });
            if (b.code !== 0 || c.code !== 0) { totals.differ.push([file, 'build', b.code, c.code]); continue; }
            totals.built++;
            totals.buildMs += b.ms;
            totals.validateMs += c.ms;
            const lines = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l)) : [];
            const byFunction = {};
            for (const l of lines) {
                const p = totals.passes[l.pass] ??= { results: 0, proved: 0, unchanged: 0, refuted: 0, unknown: 0, unsupported: 0, timeout: 0 };
                p.results++;
                p[l.status]++;
                if (l.status === 'proved' && l.why === 'unchanged') p.unchanged++;
                (byFunction[l.function] ??= []).push(l.status);
                if (l.status === 'refuted') totals.refuted.push({ file, ...l });
            }
            for (const k of Object.keys(byFunction)) {
                totals.functions.results++;
                if (byFunction[k].every(s => s === 'proved')) totals.functions.allProved++;
            }
            const x = await run(plain, [], {}, 60000), y = await run(checked, [], {}, 120000);
            if (x.code === y.code && x.out === y.out) totals.same++;
            else totals.differ.push([file, x.code, y.code]);
            for (const f of [plain, fast, checked, log]) fs.rmSync(f, { force: true });
            fs.writeFileSync(out, JSON.stringify({ done: id, of: files.length, ...totals }, null, 1));
        }
    }));
    fs.writeFileSync(out, JSON.stringify({ done: files.length, of: files.length, ...totals }, null, 1));
    console.log(JSON.stringify(totals, null, 1));
    fs.rmSync(work, { recursive: true, force: true });
})();
