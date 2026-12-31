'use strict';

// node v2/lib/proc_assets_test.js <kon.exe> <own_emit.exe> <clang.exe>
// Verifies v2/lib/proc_assets.kon: proc_assets_test.kon gives the same digest at O0, --release and --max-perf, has
// no live blocks under the accounting allocator, is clean under ASan, and every documented example builds and runs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const [compilerArg, emitterArg, clangArg] = process.argv.slice(2);
assert.ok(compilerArg && emitterArg && clangArg, 'usage: node v2/lib/proc_assets_test.js <kon.exe> <own_emit.exe> <clang.exe>');
const compiler = path.resolve(compilerArg);
const emitter = path.resolve(emitterArg);
const clang = path.resolve(clangArg);
const work = fs.mkdtempSync(path.join(root, 'target/proc-assets-test-'));
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_FILE;
delete env.KON_OWN_LIBRARY;

function run(bin, args) {
    const res = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 300000, windowsHide: true, maxBuffer: 32 << 20 });
    if (res.status !== 0) throw new Error(`${path.basename(bin)} ${args.join(' ')} failed (${res.status}):\n${res.stdout || ''}${res.stderr || ''}`);
    return res.stdout || '';
}

let baseline = null;
for (const [mode, flags] of [['O0', []], ['O2', ['--release']], ['max-perf', ['--max-perf']]]) {
    const exe = path.join(work, `proc_assets_${mode}.exe`);
    const begun = Date.now();
    run(compiler, ['build', 'v2/lib/proc_assets_test.kon', '-o', exe, ...flags]);
    const built = Date.now() - begun;
    const ranAt = Date.now();
    const out = run(exe, []).trim();
    assert.match(out, /^proc_assets PASS: digest=\d+$/m, out);
    if (baseline === null) baseline = out;
    else assert.equal(out, baseline, `proc_assets parity mismatch in ${mode}`);
    console.log(`proc_assets (${mode}): PASS (${out}; build ${built} ms, run ${Date.now() - ranAt} ms)`);
}

const acctLog = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, clang, 'v2/lib/proc_assets_test.kon']);
const acct = /proc_assets_test\s+exit 0 allocs=(\d+) frees=(\d+) live_blocks=0 live_bytes=0/.exec(acctLog);
assert.ok(acct, acctLog);
console.log(`proc_assets acct: PASS (allocs=${acct[1]} frees=${acct[2]} live_blocks=0)`);

const asanLog = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emitter, clang, 'v2/lib/proc_assets_test.kon']);
assert.match(asanLog, /1 passed, 0 failed/);
console.log('proc_assets asan: PASS (1 passed, 0 failed)');

// Documented examples: each ```kon block in a /// comment is a program that must build and exit 0.
const source = fs.readFileSync(path.join(__dirname, 'proc_assets.kon'), 'utf8').split(/\r?\n/);
const examples = [];
let current = null;
for (const line of source) {
    const doc = /^\s*\/\/\/ ?(.*)$/.exec(line);
    if (!doc) { current = null; continue; }
    if (doc[1].startsWith('```kon')) { current = []; continue; }
    if (doc[1].startsWith('```') && current) { examples.push(current.join('\n')); current = null; continue; }
    if (current) current.push(doc[1]);
}
assert.ok(examples.length >= 1, 'no documented examples found');
const relative = path.relative(work, __dirname).split(path.sep).join('/');
examples.forEach((text, i) => {
    const file = path.join(work, `doctest_${i}.kon`);
    fs.writeFileSync(file, text.replace(/import "([a-z_0-9]+\.kon)"/g, `import "${relative}/$1"`) + '\n');
    const exe = path.join(work, `doctest_${i}.exe`);
    run(compiler, ['build', file, '-o', exe]);
    run(exe, []);
});
console.log(`proc_assets doctests: PASS (${examples.length} examples)`);
fs.rmSync(work, { recursive: true, force: true });
