// Library tests: the game libraries (queued spec 9: blend, navmesh, crowd, anim_graph, spatial_audio, rollback, cloth)
// and the vocabulary libraries (array, peg, spread, ways and others). Each NAME_test.kon is built and run at O0, --fast-dev,
// --kon-opt, --release and --max-perf, must exit 0 and, for the libraries in `same` below, must print the same text in
// every mode; then it runs under ASan (O0 and --release) and the allocation-accounting runner, which must report zero
// live blocks. Then the programs in testdata/NAME/:
//   reject-*.kon   `kon check` refuses it with the code, and the text if given, of its line `// expect: CODE text`
//   trap-*.kon     builds, and stops in the function named by `// expect: NAME`, at O0, and stops in every other mode
//   faults.json    [what is broken, file in v2/lib, text, replacement]: with each, NAME_test.kon must fail
//   node v2/lib/game_libs_test.js [--only name,name] [--skip-sanitizers] [--kon KON --emit OWN_EMIT --clang CLANG]
// The compiler is target/v2-selfhost/kon-stage3.exe unless KON or --kon names another one; KON_CC overrides clang.
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const root = path.resolve(__dirname, '../..');
const exe = process.platform === 'win32' ? '.exe' : '';
const args = process.argv.slice(2);
const option = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const kon = path.resolve(option('--kon') || process.env.KON || path.join(root, 'target/v2-selfhost/kon-stage3' + exe));
const emitter = path.resolve(option('--emit') || path.join(root, 'target/v2-selfhost/own_emit' + exe));
const clang = path.resolve(option('--clang') || process.env.KON_CC || path.join(root, 'target/a6-tools/llvm-mingw-20261020-ucrt-x86_64/bin/clang' + exe));
const env = { ...process.env, KON_CC: clang };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/game-libs-'));

const only = option('--only') && option('--only').split(',');
const sanitizers = !args.includes('--skip-sanitizers');
const same = ['array', 'peg', 'index', 'message_chart', 'spread', 'ways', 'merge', 'near', 'quantity', 'settings', 'guest', 'again', 'folder', 'trust', 'fetch', 'futures', 'elementary', 'steps', 'fracture', 'breaking', 'dents', 'paper', 'ground', 'parallel', 'together', 'keeper', 'sum', 'odds', 'sort', 'store', 'db', 'hexgrid', 'timer', 'ktx2', 'picture', 'sound', 'httpd', 'rooms', 'hpack', 'h2', 'aes', 'p256', 'x509', 'tls13', 'safe', 'quic', 'h3', 'dual', 'matrix', 'ode', 'fit', 'stats', 'zstd_pack', 'numbers'];
const names = ['blend', 'navmesh', 'crowd', 'anim_graph', 'spatial_audio', 'rollback', 'cloth', ...same]
  .filter(n => !only || only.includes(n));
const modes = ['O0', '--fast-dev', '--kon-opt', '--release', '--max-perf'];

let pass = 0, fail = 0;
function report(ok, label, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${!ok && detail ? ': ' + detail : ''}`);
  ok ? pass++ : fail++;
}

// A timed-out run is retried once before it counts as a failure: the machine may be loaded.
async function run(file, list, timeout = 600000, more = {}) {
  for (let attempt = 0; ; attempt++) {
    const started = Date.now();
    const r = await new Promise(done => {
      const child = spawn(file, list, { cwd: root, env: { ...env, ...more }, windowsHide: true });
      let stdout = '', stderr = '', late = false;
      const timer = setTimeout(() => { late = true; child.kill(); }, timeout);
      child.stdout.on('data', d => { stdout += d; });
      child.stderr.on('data', d => { stderr += d; });
      child.on('error', e => { clearTimeout(timer); done({ status: 'cannot start', stdout, stderr: String(e), late }); });
      child.on('close', status => { clearTimeout(timer); done({ status, stdout, stderr, late }); });
    });
    r.ms = Date.now() - started;
    if (r.late && attempt === 0) { console.log(`  timeout ${path.basename(file)} (attempt 1)`); continue; }
    if (r.late) r.status = 'timeout';
    return r;
  }
}

// `// link:` lines name C files and libraries; the v2/runtime ones are already in the toolchain's runtime archive.
function links(source) {
  const text = fs.readFileSync(path.join(root, source), 'utf8');
  return Array.from(text.matchAll(/^\/\/ link: (.+)$/gm), ([, l]) => l.trim()).filter(l => !l.startsWith('v2/runtime/'))
    .map(l => l.startsWith('-l') ? l : path.join(root, l));
}
const linked = source => { const extra = links(source); return extra.length ? ['--link', ...extra] : []; };
function build(source, mode, output) {
  return run(kon, ['build', source, ...(mode === 'O0' ? [] : [mode]), '-o', output, ...linked(source)]);
}
const image = (name, mode) => path.join(work, `${name}-${mode.replace(/^--/, '')}${exe}`);
const expected = source => {
  const m = /^\/\/ expect: (\S+) ?(.*)$/m.exec(fs.readFileSync(path.join(root, source), 'utf8'));
  if (!m) throw new Error(`${source} has no line // expect:`);
  return { code: m[1], text: m[2].trim() };
};

// Independent jobs, two at a time: each compiler uses several cores and other sessions share the machine.
const jobs = [];
for (const name of names) {
  const source = `v2/lib/${name}_test.kon`;
  const printed = new Map();
  let left = modes.length;
  for (const mode of modes) jobs.push(async () => {
    const b = await build(source, mode, image(name, mode));
    if (b.status !== 0) report(false, `${name} ${mode} build`, (b.stdout + b.stderr).trim().slice(0, 400));
    else {
      const r = await run(image(name, mode), [], 300000);
      printed.set(mode, r.stdout);
      report(r.status === 0, `${name} ${mode} (${r.ms} ms)`, `exit ${r.status} ${(r.stdout + r.stderr).slice(-300)}`);
    }
    if (--left === 0 && same.includes(name)) {
      report(printed.size === modes.length && new Set(printed.values()).size === 1 && printed.get('O0').length > 0,
        `${name} prints the same in every mode`, JSON.stringify([...printed]).slice(0, 600));
    }
  });
  const tools = path.join(root, 'benchmarks/v3/core/tools');
  // The table of a type, and std/zstd, are built by `kon` alone, not by the emitter that the tools below take.
  const byKon = ['together', 'db', 'ktx2', 'fetch'].includes(name);
  if (sanitizers && byKon) jobs.push(async () => {
    const b = await build(source, '--sanitize=address', image(name, 'asan'));
    const r = b.status === 0 ? await run(image(name, 'asan'), [], 300000) : b;
    report(r.status === 0, `${name} ASan`, (r.stdout + r.stderr).slice(0, 600));
  });
  if (sanitizers && !byKon) for (const [tool, label, extra] of [['asan_run.js', 'ASan O0', []], ['asan_run.js', 'ASan O2', ['--release']], ['acct_run.js', 'accounting', []]]) jobs.push(async () => {
    // A folder of its own: two runs of one program would else write the same file.
    const own = { KON_MEMORY_WORK: path.join(work, `${name}-${label.replace(' ', '-')}`) };
    const r = await run(process.execPath, [path.join(tools, tool), emitter, clang, ...extra, source], 900000, own);
    const out = r.stdout + r.stderr;
    let ok = r.status === 0;
    if (tool === 'acct_run.js') ok = ok && /exit 0 .*(live_blocks=0 live_bytes=0|no allocator activity)/.test(out);
    report(ok, `${name} ${label}`, out.trim().split('\n').slice(-3).join(' | '));
  });
  const folder = path.join(root, 'v2/lib/testdata', name);
  const planted = fs.existsSync(folder) ? fs.readdirSync(folder).filter(f => /^(reject|trap)-.*\.kon$/.test(f)) : [];
  for (const file of planted) {
    const program = `v2/lib/testdata/${name}/${file}`;
    const want = expected(program);
    if (file.startsWith('reject-')) jobs.push(async () => {
      const r = await run(kon, ['check', program]);
      const out = r.stdout + r.stderr;
      report(r.status !== 0 && out.includes(want.code) && out.includes(want.text), `${name} ${file} is ${want.code}`, `exit ${r.status} ${out.slice(0, 400)}`);
    });
    else for (const mode of modes) jobs.push(async () => {
      const output = image(`${name}-${path.basename(file, '.kon')}`, mode);
      const b = await build(program, mode, output);
      if (b.status !== 0) return report(false, `${name} ${file} ${mode} build`, (b.stdout + b.stderr).slice(0, 400));
      const r = await run(output, [], 60000);
      const out = r.stdout + r.stderr;
      report(typeof r.status === 'number' && r.status !== 0 && !r.stdout.includes('not reached') && (mode !== 'O0' || out.includes(want.code)),
        `${name} ${file} ${mode} stops`, `exit ${r.status} ${out.slice(0, 400)}`);
    });
  }
  const list = path.join(folder, 'faults.json');
  const faults = fs.existsSync(list) ? JSON.parse(fs.readFileSync(list, 'utf8')) : [];
  faults.forEach(([what, file, text, replacement], i) => jobs.push(async () => {
    const label = `${name} notices a fault: ${what}`;
    const original = path.join(root, 'v2/lib', file), broken = path.join(work, `${name}-fault${i}.kon`), output = image(name, `fault${i}`);
    const code = fs.readFileSync(original, 'utf8').replace(/\r\n/g, '\n');
    if (code.split(text).length !== 2) return report(false, label, `${file} does not have this text exactly once: ${text}`);
    fs.writeFileSync(broken, code.replace(text, () => replacement));
    const b = await run(kon, ['build', source, '-o', output, ...linked(source)], 600000, { KON_SOURCE_OVERLAY: `${original}|${broken}` });
    if (b.status !== 0) return report(false, label, `the broken library must still build: ${(b.stdout + b.stderr).slice(0, 400)}`);
    const r = await run(output, [], 300000);
    report(typeof r.status === 'number' && r.status !== 0, label, `exit ${r.status}`);
  }));
}

(async () => {
  if (jobs.length === 0) { console.log('no library matches --only'); process.exitCode = 2; return; }
  let next = 0;
  const worker = async () => { while (next < jobs.length) await jobs[next++](); };
  await Promise.all([worker(), worker()]);
  console.log(`game libs: ${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
  if (!fail) fs.rmSync(work, { recursive: true, force: true });
})();
