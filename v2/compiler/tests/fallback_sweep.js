'use strict';
// Konpiler coverage sweep (FAST_DEV_BACKEND.md, "No clang fallback"): builds every program of the repository that has
// a main (games, engine and GPU code left out, as tv_coverage.js) with --fast-dev and with --kon-opt, and counts what
// each build still hands to clang or ld.lld:
// - functions left to clang, by reason (K2-FAST-DEV), and functions --kon-opt hands to --fast-dev (K2-OPT);
// - every process a build starts (K2-TOOL, KON_BUILD_TIMINGS=1), with the object cache off so nothing hides in it;
// - links Kon's linker declines (K2-FAST-DEV: ld.lld links this).
// A program whose `// link:` lines name C sources needs clang for that C, not for Kon; it is counted apart. Only programs
// that build with --release count (as tv_coverage.js): fixtures for other machines, for one, build nowhere here.
// usage: node v2/compiler/tests/fallback_sweep.js KON CLANG [--modes fast-dev,kon-opt] [--every N] [--jobs J]
//        [--only REGEX] [--out FILE] [--strict]
// --strict exits 1 when any Kon build started clang or ld.lld, or left a function to clang.
const fs = require('node:fs');
const path = require('node:path');
const { execFile, execSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const args = process.argv.slice(2);
const [konArg, clangArg] = args;
const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const modes = option('--modes', 'fast-dev,kon-opt').split(',');
const every = Number(option('--every', '1')), jobs = Number(option('--jobs', '1'));
const only = option('--only', '');
const strict = args.includes('--strict');
// --no-release-check counts every program that reaches a backend (faster; for a look, not the final count).
const releaseCheck = !args.includes('--no-release-check');
const out = path.resolve(option('--out', path.join(root, 'target/fallback-sweep.json')));
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_BUILD_TIMINGS: '1', KON_OBJECT_CACHE: '0' };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/fallback-sweep-'));
const run = (program, argv, more = {}, timeout = 600000) => new Promise(resolve => {
    const started = Date.now();
    const child = execFile(program, argv, { cwd: root, env: { ...env, ...more }, timeout, maxBuffer: 256 << 20, windowsHide: true },
        (error, stdout, stderr) => resolve({ code: error ? (error.killed ? 'timeout' : error.code) : 0, out: stdout + stderr, ms: Date.now() - started }));
    child.stdin.end();
});
let files = execSync('git ls-files "v2/*.kon" "benchmarks/*.kon"', { cwd: root, encoding: 'utf8' }).trim().split(/\r?\n/)
    .filter(f => !/^v2\/(games|engine|gpu|gfx|android|godot)\//.test(f) && /^func main\(/m.test(fs.readFileSync(path.join(root, f), 'utf8')))
    // A fixture that Konpiler refuses on purpose says so.
    .filter(f => !/^\/\/ fallback_sweep: skip/m.test(fs.readFileSync(path.join(root, f), 'utf8')))
    .filter((f, i) => i % every === 0);
if (only) files = files.filter(f => new RegExp(only).test(f));
const fresh = () => ({ programs: 0, built: 0, rejected: 0, notAlone: [], slow: [], failed: [], handed: [], short: [], functions: 0, native: 0, leftToClang: {}, toFastDev: {}, tools: {}, lld: {},
    clangPrograms: [], cOnly: [] });
const totals = Object.fromEntries(modes.map(m => [m, fresh()]));
let next = 0;
const add = (map, key, n) => { map[key] = (map[key] || 0) + n; };
(async () => {
    await Promise.all(Array.from({ length: jobs }, async () => {
        while (next < files.length) {
            const id = next++, file = files[id];
            const links = [...fs.readFileSync(path.join(root, file), 'utf8').matchAll(/^\/\/ link: (.+)$/gm)].flatMap(m => m[1].trim().split(/\s+/));
            const cLinked = links.some(l => /\.(c|cc|cpp)$/i.test(l));
            const extra = links.length ? ['--link', ...links] : [];
            const reference = path.join(work, `${id}-release.exe`);
            const released = releaseCheck ? await run(kon, ['build', file, '-o', reference, '--release', ...extra], { KON_BUILD_TIMINGS: '0' }) : { code: 0 };
            fs.rmSync(reference, { force: true });
            if (released.code !== 0) {
                for (const mode of modes) totals[mode].rejected++;
                continue;
            }
            for (const mode of modes) {
                const t = totals[mode];
                t.programs++;
                const exe = path.join(work, `${id}-${mode}.exe`);
                // KON_OPT_CHECK=1 names each function --kon-opt hands to --fast-dev, and the line it stopped at.
                const r = await run(kon, ['build', file, '-o', exe, `--${mode}`, ...extra], mode === 'kon-opt' ? { KON_OPT_CHECK: '1' } : {});
                const lines = r.out.split(/\r?\n/);
                lines.forEach((l, i) => { if (l.startsWith('K2-OPT: not understood: ')) t.handed.push([file, l.slice(24, 140), (lines[i + 1] || '').trim().slice(0, 160)]); });
                const why = [];
                for (const l of lines) {
                    let m = /^K2-FAST-DEV: (\d+) of (\d+) functions native(.*)$/.exec(l);
                    if (m) {
                        if (mode === 'fast-dev') { t.native += Number(m[1]); t.functions += Number(m[2]); }
                        for (const part of m[3].split('; ').slice(1)) {
                            const k = /^(\d+) left to clang: (.*)$/.exec(part);
                            if (k) { add(t.leftToClang, k[2], Number(k[1])); why.push(`left: ${k[2]}`); }
                        }
                    }
                    m = /^K2-OPT: (\d+) of (\d+) functions optimized, (\d+) no longer needed(.*)$/.exec(l);
                    if (m) {
                        t.functions += Number(m[2]);
                        t.native += Number(m[1]);
                        if (Number(m[1]) < Number(m[2])) t.short.push([file, l]);
                        for (const part of m[4].split('; ').slice(1)) {
                            const k = /^(\d+) not understood: (.*)$/.exec(part);
                            if (k) add(t.toFastDev, k[2], Number(k[1]));
                        }
                    }
                    m = /^K2-TOOL: (.*?)( (.*))?$/.exec(l);
                    if (m) {
                        const tool = path.basename(m[1]).replace(/\.exe$/i, '');
                        // A test harness may run what it built; only compiler tools count.
                        if (/clang|lld|llvm|gcc|ld$/i.test(tool)) { add(t.tools, tool, 1); why.push(`tool: ${tool} ${m[3] || ''}`.trim()); }
                    }
                    m = /^K2-FAST-DEV: ld.lld links this: (.*)$/.exec(l);
                    if (m) { add(t.lld, m[1], 1); why.push(`lld: ${m[1]}`); }
                }
                // A program the front end rejects (a negative fixture) never reaches a backend.
                const backend = lines.some(l => /^K2-(FAST-DEV|OPT|LINK|CODEGEN|TOOL|OUTPUT)/.test(l) || /K2-TIME: (fast_dev|kon_opt)/.test(l));
                // Undefined symbols that a test harness supplies: the program does not build alone, with clang either.
                const alone = !lines.some(l => /^ld\.lld: error: undefined symbol|K2-FAST-DEV: ld\.lld links this: undefined/.test(l));
                if (r.ms > 5000) t.slow.push([file, r.ms]);
                if (r.code !== 0 && !backend) { t.rejected++; t.programs--; }
                else if (r.code !== 0 && !alone) { t.notAlone.push(file); t.programs--; continue; }
                else if (r.code !== 0) { t.failed.push([file, r.code, lines.filter(l => !/^K2-(TIME|TOOL)/.test(l)).slice(0, 4).join(' | ')]); }
                else t.built++;
                if (why.length) (cLinked ? t.cOnly : t.clangPrograms).push([file, ...why]);
                fs.rmSync(exe, { force: true });
                for (const extraFile of [exe.replace(/\.exe$/, '.pdb')]) fs.rmSync(extraFile, { force: true });
            }
            fs.writeFileSync(out, JSON.stringify({ done: id + 1, of: files.length, ...totals }, null, 1));
        }
    }));
    fs.writeFileSync(out, JSON.stringify({ done: files.length, of: files.length, ...totals }, null, 1));
    for (const mode of modes) {
        const t = totals[mode];
        console.log(`${mode}: ${t.built} of ${t.programs} built (${t.rejected} do not build with --release, ${t.notAlone.length} more need a harness's symbols); ${t.native} of ${t.functions} functions native/optimized; ${t.clangPrograms.length} Kon programs used clang or ld.lld, ` +
            `${t.cOnly.length} more link C sources; functions left to clang ${JSON.stringify(t.leftToClang)}; ` +
            `handed to --fast-dev ${JSON.stringify(t.toFastDev)}; tools ${JSON.stringify(t.tools)}; lld ${JSON.stringify(t.lld)}`);
    }
    fs.rmSync(work, { recursive: true, force: true });
    if (strict && modes.some(m => totals[m].clangPrograms.length > 0 || Object.keys(totals[m].leftToClang).length > 0)) process.exit(1);
})();
