// Differential campaign: each seed becomes a V2 and a C program, built and run; outputs must match.
// node fuzz.js <kon> <clang> <work-dir> <first-seed> <count> [jobs] [--prod3] [options]
// KON_CC must name Clang. Results go to <work-dir>/results.json; failing programs stay in <work-dir>/fail.
//
// Without --prod3 this is the original gate campaign: no extra features, `--release` and the default
// O0 build against C. --prod3 (roadmap Prod-3) adds:
//   - every feature in gen.js FEATURES, each first probed and turned off if the compiler rejects it;
//   - three builds, O0 (`-g` when the compiler accepts it), `--release` and `--max-perf`, whose exit
//     codes and stdout must agree with each other, and whose stdout must equal C's;
//   - exact J2 diagnostics at all three levels and silent optimized traps without --debug-traps;
//   - ASan (benchmarks/v3/core/tools/asan_run.js) and allocation accounting (acct_run.js, zero live
//     blocks) through own_emit.
// Options: --features=a,b (default all), --own-emit=<exe> (default own_emit beside <kon>),
//          --no-asan, --no-acct. The work directory must be inside the repository for ASan and accounting.
'use strict';
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs'), path = require('path');
const gen = require('./gen.js');
const { FEATURES } = gen;
const { PROBES } = require('./features.js');

const root = path.resolve(__dirname, '../..');
const sha = text => crypto.createHash('sha256').update(text).digest('hex');

function run(cmd, args, options, timeout) {
  return new Promise(resolve => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
    let out = '', err = '', timedOut = false;
    p.stdout.on('data', d => { if (out.length < 200000) out += d; });
    p.stderr.on('data', d => { if (err.length < 4000) err += d; });
    const timer = setTimeout(() => { timedOut = true; p.kill(); }, timeout);
    p.on('error', e => { clearTimeout(timer); resolve({ code: -1, out, err: String(e), timedOut }); });
    p.on('close', code => {
      clearTimeout(timer);
      resolve({ code, out: out.replace(/\r\n/g, '\n'), err: err.replace(/\r\n/g, '\n'), timedOut });
    });
  });
}

function rejection(compile, program) {
  if (compile.timedOut) return { category: 'compiler-hang', detail: '', program };
  const text = (compile.out + compile.err).replace(/\s+/g, ' ').trim();
  const m = text.match(/^K2-(\w+):? *(\w+)? *(?:at byte *(\d+))?/);
  if (!m) return { category: 'compiler-crash', detail: text.slice(0, 200) + ' code ' + compile.code, program };
  const at = m[3] ? JSON.stringify(program.kon.slice(Math.max(0, +m[3] - 25), +m[3] + 35)) : text.slice(0, 300);
  return { category: 'reject-' + m[1].toLowerCase() + (m[2] ? '-' + m[2] : ''), detail: at, program };
}

// options: { kon, clang, work, prod3, features: Set, ownEmit, asan, acct, debugFlags }
function createChecker(options) {
  const { kon, clang, work } = options;

  async function legacy(seed, skip, dir, program) {
    const konFile = path.join(dir, 'p.kon'), cFile = path.join(dir, 'p.c');
    fs.writeFileSync(konFile, program.kon);
    fs.writeFileSync(cFile, program.c);
    const c0 = path.join(dir, 'c0.exe'), c2 = path.join(dir, 'c2.exe'), k0 = path.join(dir, 'k0.exe'), k2 = path.join(dir, 'k2.exe');
    const built = await run(clang, ['-O0', '-w', cFile, '-o', c0], {}, 60000);
    if (built.code !== 0) return { category: 'generator-c', detail: built.err.slice(0, 400), program };
    const compile = await run(kon, ['build', 'p.kon', '-o', 'k2.exe', '--release'], { cwd: dir }, 60000);
    if (compile.code !== 0) return rejection(compile, program);
    const debug = await run(kon, ['build', 'p.kon', '-o', 'k0.exe'], { cwd: dir }, 60000);
    if (debug.code !== 0) return { category: 'debug-build-failed', detail: (debug.out + debug.err).slice(0, 200), program };
    await run(clang, ['-O2', '-w', cFile, '-o', c2], {}, 60000);
    const rc0 = await run(c0, [], {}, 10000), rc2 = await run(c2, [], {}, 10000);
    if (rc0.timedOut || rc0.code !== 0) return { category: 'generator-c-run', detail: 'code ' + rc0.code, program };
    if (rc0.out !== rc2.out) return { category: 'generator-c-ub', detail: '', program };
    const rk2 = await run(k2, [], {}, 10000), rk0 = await run(k0, [], {}, 10000);
    const describe = r => r.timedOut ? 'hang' : 'code ' + r.code;
    if (rk2.timedOut || rk2.code !== 0) return { category: 'runtime-release-' + describe(rk2).replace(' ', ''), detail: '', program, expected: rc0.out };
    if (rk0.timedOut || rk0.code !== 0) return { category: 'runtime-debug-' + describe(rk0).replace(' ', ''), detail: '', program, expected: rc0.out };
    if (rk2.out !== rc0.out) return { category: 'mismatch-release', detail: '', program, expected: rc0.out, actual: rk2.out };
    if (rk0.out !== rc0.out) return { category: 'mismatch-debug', detail: '', program, expected: rc0.out, actual: rk0.out };
    return { category: 'pass', program, lines: rc0.out.split('\n').length };
  }

  // ASan and accounting take a repository-relative source path and key their files by its base name.
  async function sanitizers(seed, konFile, program) {
    const rel = path.relative(root, konFile).split(path.sep).join('/');
    const name = path.basename(konFile, '.kon');
    const tools = path.join(root, 'benchmarks/v3/core/tools');
    const report = {};
    try {
      if (options.asan) {
        const a = await run(process.execPath, [path.join(tools, 'asan_run.js'), options.ownEmit, clang, rel], { cwd: root }, 300000);
        const line = (a.out.match(new RegExp(`^(PASS|FAIL) ${name}\\b.*$`, 'm')) || [''])[0];
        report.asan = line.slice(0, 300);
        if (/: emitter /.test(line)) return { category: 'own-emit-rejected', detail: line.slice(0, 300), program };
        if (/: link /.test(line)) return { category: 'asan-link-failed', detail: line.slice(0, 300), program };
        if (/AddressSanitizer: (?!ILL)|LeakSanitizer/.test(a.out)) return { category: 'asan-error', detail: line.slice(0, 300), program };
        const exit = +((line.match(/exit=(-?\d+)/) || [])[1]);
        if (program.trap ? !(exit > 0 || exit < 0) : !line.startsWith('PASS'))
          return { category: 'asan-' + (program.trap ? 'no-trap' : 'fail'), detail: line.slice(0, 300), program };
      }
      if (options.acct) {
        const a = await run(process.execPath, [path.join(tools, 'acct_run.js'), options.ownEmit, clang, rel], { cwd: root }, 300000);
        const line = (a.out.match(new RegExp(`^.*\\b${name}\\b.*$`, 'm')) || [''])[0].replace(/\s+/g, ' ');
        report.acct = line;
        if (/^FAIL/.test(line) || !line) return { category: 'acct-failed', detail: (line || a.out).slice(0, 300), program };
        const exit = +((line.match(/ exit (-?\d+)/) || [])[1]);
        const live = line.match(/live_blocks=(\d+) live_bytes=(\d+)/);
        if (program.trap ? exit === 0 : exit !== 0) return { category: 'acct-exit', detail: line, program };
        if (!program.trap && live && (+live[1] !== 0 || +live[2] !== 0)) return { category: 'acct-live-blocks', detail: line, program };
      }
    } finally {
      for (const dir of ['target/asan', 'target/acct'])
        for (const ext of ['.ll', '.exe', '.abi.c', '.pdb'])
          fs.rmSync(path.join(root, dir, name + ext), { force: true });
    }
    return { report };
  }

  function trapReport(program, file) {
    const [reason, statement] = {
      bounds: ['index out of bounds', 'show(trapList[trapIndex])'],
      divide: ['division by zero', 'show(100 / trapZero)'],
      unwrap: ['unwrap failed', 'show(trapOption.unwrap())'],
    }[program.trap];
    const line = program.kon.split('\n').findIndex(s => s.trim() === statement) + 1;
    if (!line) throw new Error('missing generated trap statement: ' + statement);
    const at = ' at ' + file + ':' + line + '\n';
    return 'trap: ' + reason + at + '  main' + at;
  }

  // The report without what the stop tells (spec 26.129), which has to be there and right.
  function untold(program, report) {
    const [words, values] = {
      bounds: ['trapList[trapIndex]', 'index [12], length 1'],
      divide: ['100 / trapZero', '100 / 0'],
      unwrap: ['trapOption.unwrap()', 'it is none'],
    }[program.trap];
    const told = new RegExp('^(trap: [^\\n]*\\n)  (?:`' + words.replace(/[.()[\]]/g, '\\$&') + '`: )?' + values + '\\n');
    return told.test(report) ? report.replace(told, '$1') : 'nothing told: ' + report;
  }

  async function prod3(seed, skip, dir, program) {
    const base = 'fz' + seed;
    const konFile = path.join(dir, base + '.kon'), cFile = path.join(dir, base + '.c');
    fs.writeFileSync(konFile, program.kon);
    fs.writeFileSync(cFile, program.c);
    const c0 = path.join(dir, 'c0.exe'), c2 = path.join(dir, 'c2.exe');
    const built = await run(clang, ['-O0', '-w', cFile, '-o', c0], {}, 60000);
    if (built.code !== 0) return { category: 'generator-c', detail: built.err.slice(0, 400), program };
    const modes = [
      { name: 'release', flags: ['--release'] },
      { name: 'debug', flags: options.debugFlags, reports: true },
      { name: 'maxperf', flags: ['--max-perf'] },
    ];
    const diagnostic = program.trap ? trapReport(program, base + '.kon') : '';
    if (program.trap) modes.push(
      { name: 'release-trace', flags: ['--release', '--debug-traps'], reports: true },
      { name: 'maxperf-trace', flags: ['--max-perf', '--debug-traps'], reports: true },
    );
    for (const mode of modes) {
      const compile = await run(kon, ['build', base + '.kon', '-o', `k-${mode.name}.exe`, ...mode.flags], { cwd: dir }, 120000);
      if (compile.code === 0) continue;
      const r = rejection(compile, program);
      if (mode.name !== 'release') r.category = `build-${mode.name}-` + r.category;
      return r;
    }
    await run(clang, ['-O2', '-w', cFile, '-o', c2], {}, 60000);
    const rc0 = await run(c0, [], {}, 10000), rc2 = await run(c2, [], {}, 10000);
    if (rc0.timedOut || rc0.code !== 0) return { category: 'generator-c-run', detail: 'code ' + rc0.code, program };
    if (rc0.out !== rc2.out) return { category: 'generator-c-ub', detail: '', program };
    const results = {};
    for (const mode of modes) results[mode.name] = await run(path.join(dir, `k-${mode.name}.exe`), [], {}, 10000);
    const release = results.release;
    for (const mode of modes) {
      const r = results[mode.name];
      if (r.timedOut) return { category: `runtime-${mode.name}-hang`, detail: '', program };
      if (!program.trap && r.code !== 0) return { category: `runtime-${mode.name}-code${r.code}`, detail: r.err.slice(0, 300), program, expected: rc0.out };
      if (program.trap && r.code === 0) return { category: `trap-missing-${mode.name}`, detail: program.trap, program, expected: rc0.out };
      if (r.out !== rc0.out) return { category: `mismatch-${mode.name}`, detail: '', program, expected: rc0.out, actual: r.out };
      if (r.code !== release.code) return { category: `exit-${mode.name}`, detail: `${r.code} vs release ${release.code}`, program };
      const expectedError = mode.reports ? diagnostic : '';
      const said = expectedError ? untold(program, r.err) : r.err;
      if (said !== expectedError) return { category: `stderr-${mode.name}`, detail: JSON.stringify([r.err, expectedError]).slice(0, 600), program };
    }
    const checks = await sanitizers(seed, konFile, program);
    if (checks.category) return checks;
    return {
      category: 'pass', program, lines: rc0.out.split('\n').length,
      exit: release.code, stdout: sha(release.out), stderr: release.err, ...checks.report,
    };
  }

  // One program, by seed and skipped statements. Returns a category and details.
  return async function check(seed, skip, tag) {
    const dir = path.join(work, 'w' + tag);
    fs.mkdirSync(dir, { recursive: true });
    const program = gen.generate(seed, skip, options.features);
    return options.prod3 ? prod3(seed, skip, dir, program) : legacy(seed, skip, dir, program);
  };
}

// Builds each feature's probe and returns the accepted features plus a record of every decision.
async function probe(options) {
  const dir = path.join(options.work, 'probe');
  fs.mkdirSync(dir, { recursive: true });
  const accepted = new Set(), record = {};
  for (const name of options.features) {
    const file = path.join(dir, name + '.kon');
    fs.writeFileSync(file, PROBES[name]);
    const b = await run(options.kon, ['build', name + '.kon', '-o', name + '.exe', '--release'], { cwd: dir }, 120000);
    const text = (b.out + b.err).trim().split('\n')[0] || '';
    if (b.code !== 0) { record[name] = 'off: ' + text.replace(/\\\\\?\\.*[\\/]/, '').slice(0, 200); continue; }
    const r = await run(path.join(dir, name + '.exe'), [], {}, 10000);
    if (r.code !== 0) { record[name] = `off: probe exited ${r.code}`; continue; }
    accepted.add(name);
    record[name] = 'on';
  }
  // Prod-3 asks for O0 with -g. Until the compiler accepts -g, O0 is its default build.
  fs.writeFileSync(path.join(dir, 'g.kon'), 'func main(): i32 { return 0 }\n');
  const g = await run(options.kon, ['build', 'g.kon', '-o', 'g.exe', '-g'], { cwd: dir }, 120000);
  const debugFlags = g.code === 0 ? ['-g'] : [];
  record['-g'] = g.code === 0 ? 'on' : `off: kon build -g exited ${g.code}; O0 uses the default build`;
  if (accepted.has('arenaview') && !accepted.has('arena')) { accepted.delete('arenaview'); record.arenaview = 'off: needs arena'; }
  return { accepted, record, debugFlags };
}

async function versions(options) {
  const first = async (cmd, args) => ((await run(cmd, args, {}, 30000)).out.split('\n')[0] || '').trim();
  const hash = file => fs.existsSync(file) ? sha(fs.readFileSync(file)) : 'missing';
  return {
    node: process.version,
    clang: await first(options.clang, ['--version']),
    kon: hash(options.kon),
    ownEmit: options.ownEmit ? hash(options.ownEmit) : null,
    platform: `${process.platform}-${process.arch}`,
  };
}

function parseArguments(argv) {
  const positional = argv.filter(a => !a.startsWith('--'));
  const flags = argv.filter(a => a.startsWith('--'));
  const flag = name => flags.find(f => f === name || f.startsWith(name + '='));
  const value = name => { const f = flag(name); return f && f.includes('=') ? f.slice(f.indexOf('=') + 1) : null; };
  // Builds run in per-worker directories, so a tool named by a relative path is made absolute.
  const absolute = p => p && /[\\/]/.test(p) ? path.resolve(p) : p;
  const [kon, clang] = positional.slice(0, 2).map(absolute);
  const [, , work, first, count, jobsArg] = positional;
  const prod3 = !!flag('--prod3');
  const names = value('--features');
  const features = prod3 ? new Set(names ? names.split(',').filter(Boolean) : Object.keys(FEATURES)) : new Set();
  for (const f of features) if (!FEATURES[f]) throw new Error('unknown feature ' + f);
  const ownEmit = value('--own-emit') || path.join(path.dirname(kon), 'own_emit' + (process.platform === 'win32' ? '.exe' : ''));
  return {
    kon, clang, work: path.resolve(work), first: +first, count: +count, jobs: +(jobsArg || 8), prod3, features,
    ownEmit: path.resolve(ownEmit), asan: prod3 && !flag('--no-asan'), acct: prod3 && !flag('--no-acct'), debugFlags: [],
  };
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  fs.mkdirSync(path.join(options.work, 'fail'), { recursive: true });
  const started = Date.now();
  let probes = null;
  if (options.prod3) {
    const p = await probe(options);
    options.features = p.accepted;
    options.debugFlags = p.debugFlags;
    probes = p.record;
    console.log('probes', JSON.stringify(probes));
  }
  const check = createChecker(options);
  const start = options.first, total = options.count;
  let next = start;
  const counts = {}, samples = {}, featurePasses = {}, exits = {};
  const digests = [];
  let printed = 0;
  async function worker(tag) {
    while (next < start + total) {
      const seed = next++;
      let result;
      try { result = await check(seed, null, tag); }
      catch (e) { result = { category: 'harness-error', detail: String(e && e.stack || e) }; }
      counts[result.category] = (counts[result.category] || 0) + 1;
      if (result.category === 'pass' && options.prod3) {
        for (const f of result.program.used) featurePasses[f] = (featurePasses[f] || 0) + 1;
        const key = result.program.trap ? `trap-${result.program.trap}:${result.exit}` : String(result.exit);
        exits[key] = (exits[key] || 0) + 1;
        digests.push([seed, result.stdout]);
      }
      if (result.category !== 'pass') {
        samples[result.category] = samples[result.category] || [];
        if (samples[result.category].length < 8) {
          samples[result.category].push({ seed, detail: result.detail });
          if (result.program) {
            fs.writeFileSync(path.join(options.work, 'fail', `${result.category}-${seed}.kon`), result.program.kon);
            fs.writeFileSync(path.join(options.work, 'fail', `${result.category}-${seed}.c`), result.program.c);
          }
        }
      }
      printed += 1;
      if (printed % 100 === 0) console.log(printed, JSON.stringify(counts));
    }
  }
  await Promise.all(Array.from({ length: options.jobs }, (_, i) => worker(i)));
  digests.sort((a, b) => a[0] - b[0]);
  const report = { counts, samples };
  if (options.prod3) {
    Object.assign(report, {
      seeds: [start, start + total - 1], probes, debugFlags: options.debugFlags,
      checks: { asan: options.asan, acct: options.acct }, featurePasses, exits,
      stdoutDigest: sha(digests.map(d => d.join(' ')).join('\n')),
      minutes: +((Date.now() - started) / 60000).toFixed(1), versions: await versions(options),
    });
  }
  fs.writeFileSync(path.join(options.work, 'results.json'), JSON.stringify(report, null, 1));
  console.log('done', JSON.stringify(counts));
  for (const k of Object.keys(samples)) console.log(k, JSON.stringify(samples[k].slice(0, 3)));
  process.exitCode = counts.pass === total && Object.keys(counts).every(k => k === 'pass') ? 0 : 1;
}

if (require.main === module) main();

module.exports = { createChecker, parseArguments, probe };
