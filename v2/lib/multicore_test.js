// Multi-core runtime tests (queued specs 1 phase 4, 3 phase 2, 4 phase 3): rings, the work-stealing pool, cancellation
// and supervision. Each program is built and run at O0 (--fast-dev), --release and --max-perf, then under ASan and the
// allocation-accounting runner, which must report zero live blocks. Negative programs must be refused by the checker
// with the expected diagnostic. `--stress N` runs the stress programs N more times in release.
//   node v2/lib/multicore_test.js [KON EMIT CLANG] [--only name] [--stress N] [--skip-sanitizers]
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const root = path.resolve(__dirname, '../..');
const exe = process.platform === 'win32' ? '.exe' : '';
const tools = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv.slice(2, 5).map(p => path.resolve(p)) : [];
const kon = tools[0] || path.join(root, 'target/v2-selfhost/kon' + exe);
const emitter = tools[1] || path.join(root, 'target/v2-selfhost/own_emit' + exe);
const clang = tools[2] || process.env.KON_CC || path.join(root, 'target/a6-tools/llvm-mingw-20261020-ucrt-x86_64/bin/clang' + exe);
const env = { ...process.env, KON_CC: clang };
const work = path.join(root, 'target/multicore');
fs.mkdirSync(work, { recursive: true });

const args = process.argv.slice(2);
const option = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const only = option('--only');
const stress = Number(option('--stress') || 0);
const sanitizers = !args.includes('--skip-sanitizers');

// [source, stress program?]
const programs = [
  ['v2/lib/ring_test.kon', false],
  ['v2/lib/ring_stress_test.kon', true],
  ['v2/lib/cancel_test.kon', false],
  ['v2/lib/cancel_scope_test.kon', true],
  ['v2/async/driver_test.kon', false],
  ['v2/lib/steal_test.kon', true],
  ['v2/async/multi_test.kon', true],
  ['v2/lib/supervisor_test.kon', true],
];
// [source, expected diagnostic code]
// The location is a suffix of the reported path and line, so a refusal for some other reason fails.
const neg = 'v2/lib/testdata/multicore/';
const refused = [
  [neg + 'steal-reject-shared-edit.kon', 'K2-TYPE-002', 'steal-reject-shared-edit.kon:12:'],
  [neg + 'steal-reject-input-write.kon', 'K2-BORROW-002', 'steal-reject-input-write.kon:8:'],
  [neg + 'steal-reject-raw-input.kon', 'K2-IFACE-001', 'steal-reject-raw-input.kon:8:'],
  [neg + 'steal-reject-raw-state.kon', 'K2-IFACE-001', 'steal-reject-raw-state.kon:8:'],
  [neg + 'steal-reject-forged-here.kon', 'K2-TYPE-002', 'steal-reject-forged-here.kon:7:'],
  [neg + 'steal-reject-io.kon', 'K2-IFACE-001', 'sys.kon:'],
  [neg + 'multi-reject-io-frame.kon', 'K2-IFACE-001', 'io.kon:'],
  [neg + 'multi-reject-raw-frame.kon', 'K2-IFACE-001', 'multi-reject-raw-frame.kon:8:'],
  [neg + 'multi-reject-shared-task.kon', 'K2-BORROW-001', 'multi-reject-shared-task.kon:13:'],
  [neg + 'cancel-reject-raw-send.kon', 'K2-IFACE-001', 'cancel-reject-raw-send.kon:5:'],
  [neg + 'cancel-reject-token-capture.kon', 'K2-IFACE-001', 'cancel-reject-token-capture.kon:11:'],
  [neg + 'cancel-reject-edit-two-tasks.kon', 'K2-BORROW-001', 'cancel-reject-edit-two-tasks.kon:6:'],
  [neg + 'sup-reject-raw-child.kon', 'K2-IFACE-001', 'sup-reject-raw-child.kon:10:'],
  [neg + 'sup-reject-shared-edit.kon', 'K2-TYPE-002', 'sup-reject-shared-edit.kon:14:'],
];

let pass = 0, fail = 0;
function report(ok, label, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${!ok && detail ? ': ' + detail : ''}`);
  ok ? pass++ : fail++;
}

// `// link:` lines name C files and libraries; the v2/runtime ones are already in the toolchain's runtime archive.
function links(source) {
  const text = fs.readFileSync(path.join(root, source), 'utf8');
  return Array.from(text.matchAll(/^\/\/ link: (.+)$/gm), ([, l]) => l.trim()).filter(l => !l.startsWith('v2/runtime/'))
    .map(l => l.startsWith('-l') ? l : path.join(root, l));
}

function build(source, mode, output) {
  const flags = mode === 'o0' ? [] : ['--' + mode];
  const extra = links(source);
  const linkFlags = extra.length ? ['--link', ...extra] : [];
  return spawnSync(kon, ['build', path.join(root, source), ...flags, '-o', output, ...linkFlags], { cwd: root, env, encoding: 'utf8', timeout: 600000 });
}

// A timed-out run is retried once before it counts as a failure: the machine may be loaded.
function run(file, label) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const started = Date.now();
    const r = spawnSync(file, [], { cwd: root, encoding: 'utf8', timeout: 300000 });
    const ms = Date.now() - started;
    if (r.error && r.error.code === 'ETIMEDOUT') { console.log(`  timeout ${label} (attempt ${attempt + 1})`); continue; }
    return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', ms };
  }
  return { status: 'timeout', stdout: '', stderr: '', ms: 0 };
}

for (const [source, isStress] of programs) {
  const name = path.basename(source, '.kon');
  if (only && !name.includes(only)) continue;
  for (const mode of ['o0', 'release', 'max-perf']) {
    const output = path.join(work, `${name}-${mode}${exe}`);
    const b = build(source, mode, output);
    if (b.status !== 0) { report(false, `${name} ${mode} build`, (b.stdout + b.stderr).trim().slice(0, 400)); continue; }
    const r = run(output, `${name} ${mode}`);
    report(r.status === 0, `${name} ${mode} (${r.ms} ms)`, `exit ${r.status} ${r.stderr.slice(0, 300)}`);
    if (mode === 'release' && isStress) {
      for (let i = 0; i < stress; i++) {
        const again = run(output, `${name} stress ${i + 1}`);
        if (again.status !== 0) { report(false, `${name} stress run ${i + 1}`, `exit ${again.status}`); break; }
        if (i === stress - 1) report(true, `${name} stress: ${stress} more release runs`);
      }
    }
  }
  if (!sanitizers) continue;
  const tools = path.join(root, 'benchmarks/v3/core/tools');
  for (const [tool, label, extra] of [['asan_run.js', 'ASan O0', []], ['asan_run.js', 'ASan O2', ['--release']], ['acct_run.js', 'accounting', []]]) {
    const r = spawnSync(process.execPath, [path.join(tools, tool), emitter, clang, ...extra, source], { cwd: root, encoding: 'utf8', timeout: 900000 });
    const out = (r.stdout || '') + (r.stderr || '');
    let ok = r.status === 0;
    if (tool === 'acct_run.js') ok = ok && /exit 0 .*(live_blocks=0 live_bytes=0|no allocator activity)/.test(out);
    report(ok, `${name} ${label}`, out.trim().split('\n').slice(-3).join(' | '));
  }
}

for (const [source, code, where] of refused) {
  const name = path.basename(source, '.kon');
  if (only && !name.includes(only)) continue;
  const r = spawnSync(kon, ['check', path.join(root, source)], { cwd: root, env, encoding: 'utf8', timeout: 120000 });
  const out = (r.stdout || '') + (r.stderr || '');
  report(r.status !== 0 && out.startsWith(code) && out.includes(where), `${name} refused with ${code} at ${where}`, out.trim().slice(0, 300));
}

console.log(`multicore: ${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
