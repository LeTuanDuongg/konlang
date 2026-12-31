'use strict';
// kon build --trust-report (spec 20 item 5, docs/v3/roadmap/QUEUED_SPECS.md): the build prints and writes NAME.trust,
// listing unsafe blocks and extern declarations with file and line, the trusted modules used (v2/gpu, render_ng), the
// checks left out by current proofs with the sidecar hash, every @requires a proof assumes, and the --safe-only verdict.
//  1. a safe program with a @requires: nothing to trust but its @requires; std's own blocks listed apart;
//  2. a program with unsafe and extern "C": both listed with file and line; it still runs;
//  3. a program importing v2/gpu: the module is listed as trusted (finding Q);
//  4. a package under build/deps with unsafe: --safe-only would reject it, and the report says so without failing;
//  5. a --kon-opt build with a current proof sidecar: the function, the count, the sidecar's sha256 and certificate;
//     the same build without the flag writes no report and gives the same bytes.
// usage: node v2/compiler/tests/trust_report.js KON CLANG Z3
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, z3Arg] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/trust_report.js KON CLANG Z3');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_Z3: path.resolve(z3Arg) };
delete env.KON_TRUST_PROOFS;
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/trust-report-'));
const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true });
    fs.writeFileSync(path.join(work, name), text);
};
function run(args, more = {}) {
    const r = spawnSync(kon, args, { cwd: work, env: { ...env, ...more }, encoding: 'utf8', timeout: 600000, maxBuffer: 64 << 20, windowsHide: true });
    assert.ifError(r.error);
    return r;
}
function report(source, exe, ...flags) {
    const r = run(['build', source, '-o', exe, '--trust-report', ...flags]);
    assert.equal(r.status, 0, `${source}: ${r.stdout}${r.stderr}`);
    const file = path.join(work, exe.replace(/\.exe$/, '') + '.trust');
    assert.ok(fs.existsSync(file), `${file} is written`);
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(r.stdout.includes(text.split('\n')[0]), 'the report is printed too');
    assert.match(text, /^kon trust report 1\n/);
    return text;
}
const section = (text, title) => {
    const at = text.indexOf('\n' + title + ':');
    assert.ok(at >= 0, `section ${title} in\n${text}`);
    const end = text.indexOf('\n\n', at + 1);
    return text.slice(at + 1, end < 0 ? text.length : end);
};
const count = (text, title) => Number(section(text, title).split('\n')[0].split(': ')[1].split(' ')[0]);

// 1. Safe.
write('safe.kon', [
    '@requires(divisor != 0)',
    'func divide(value: i64, divisor: i64): i64 {',
    '    return value / divisor',
    '}',
    'func main(): i32 {',
    '    if divide(8, 2) != 4 { return 1 }',
    '    return 0',
    '}', ''].join('\n'));
const safe = report('safe.kon', 'safe.exe');
assert.equal(count(safe, 'unsafe blocks'), 0, safe);
assert.equal(count(safe, 'extern declarations'), 0, safe);
assert.equal(count(safe, 'trusted modules'), 0, safe);
assert.equal(count(safe, 'requires assumed at entry'), 1, safe);
assert.match(section(safe, 'requires assumed at entry'), /safe\.kon:1 @requires on divide: checked at run time/);
assert.match(safe, /\nsafe-only: accepted\n/);
assert.match(section(safe, 'checks left out by proofs'), /none: only --kon-opt builds/);
assert.match(safe, /\nstd \(trusted base\): \d+ unsafe blocks, \d+ extern declarations/);
assert.equal(spawnSync(path.join(work, 'safe.exe'), [], { windowsHide: true }).status, 0);

// 2. unsafe and extern "C".
write('raw.kon', [
    'extern "C" func abs(value: i32): i32',
    'func main(): i32 {',
    '    var x: i32 = 0',
    '    unsafe {',
    '        x = abs(-3)',
    '    }',
    '    if x != 3 { return 1 }',
    '    return 0',
    '}', ''].join('\n'));
const raw = report('raw.kon', 'raw.exe');
assert.equal(count(raw, 'unsafe blocks'), 1, raw);
assert.match(section(raw, 'unsafe blocks'), /raw\.kon:4 unsafe/);
assert.equal(count(raw, 'extern declarations'), 1, raw);
assert.match(section(raw, 'extern declarations'), /raw\.kon:1 extern "C" abs/);
assert.match(raw, /\nsafe-only: accepted\n  note: --safe-only limits packages under build\/deps/);
assert.equal(spawnSync(path.join(work, 'raw.exe'), [], { windowsHide: true }).status, 0, 'raw.exe runs');

// 3. v2/gpu.
const gpuImport = path.relative(work, path.join(root, 'v2/gpu/c_layout.kon')).replace(/\\/g, '/');
write('gpu.kon', [
    `import "${gpuImport}" as c`,
    'func main(): i32 {',
    '    var l = c.layout()',
    '    c.put16(edit l, 7)',
    '    if l.bytes.length != 2 { return 1 }',
    '    return 0',
    '}', ''].join('\n'));
const gpu = report('gpu.kon', 'gpu.exe');
assert.equal(count(gpu, 'trusted modules'), 1, gpu);
assert.match(section(gpu, 'trusted modules'), /finding Q/);
assert.match(section(gpu, 'trusted modules'), /v2\/gpu\/c_layout\.kon \(v2\/gpu\)/);

// 4. A package that --safe-only would reject.
write('build/deps/peek/peek.kon', 'pub func value(): u64 {\n    var x: u64 = 5\n    unsafe { x = x + 1 }\n    return x\n}\n');
write('app.kon', 'import "build/deps/peek/peek.kon" as peek\nfunc main(): i32 {\n    if peek.value() != 6 { return 1 }\n    return 0\n}\n');
const app = report('app.kon', 'app.exe');
assert.match(app, /\nsafe-only: rejected \(1 unsafe blocks in packages without the unsafe capability\)/);
assert.equal(count(app, 'unsafe blocks'), 1, app);
assert.match(section(app, 'unsafe blocks'), /build\/deps\/peek\/peek\.kon:3 unsafe/);
const strict = run(['build', 'app.kon', '-o', 'strict.exe', '--safe-only']);
assert.notEqual(strict.status, 0, 'and --safe-only does reject it');

// 5. A proved check left out.
fs.copyFileSync(path.join(root, 'v2/compiler/tests/fixtures/prove/parser.kon'), path.join(work, 'parser.kon'));
const proved = run(['ai-prove', 'parser.kon', 'trimmed_end', '--spec', path.join(root, 'v2/compiler/tests/fixtures/prove/specs/trim.json'), '--write']);
assert.equal(proved.status, 0, proved.stdout + proved.stderr);
const sidecar = path.join(work, '.kon/proofs/trimmed_end.json');
const sidecarHash = crypto.createHash('sha256').update(fs.readFileSync(sidecar)).digest('hex');
const certificate = JSON.parse(fs.readFileSync(sidecar, 'utf8')).certificate;
const opt = report('parser.kon', 'proved.exe', '--kon-opt');
assert.equal(count(opt, 'checks left out by proofs'), 1, opt);
const line = section(opt, 'checks left out by proofs').split('\n')[1];
assert.match(line, /^  trimmed_end \(.*parser\.kon\): [1-9]\d* checks left out, 0 kept; sidecar .*trimmed_end\.json sha256 /);
assert.ok(line.includes(`sha256 ${sidecarHash}`), `${line} names the sidecar's hash ${sidecarHash}`);
assert.ok(line.includes(`certificate ${certificate}`), 'and its certificate');
assert.match(opt, /\nbuild: kon-opt\n/);
// The report changes nothing in the program, and no report is written without the flag.
const plain = run(['build', 'parser.kon', '-o', 'plain.exe', '--kon-opt']);
assert.equal(plain.status, 0, plain.stdout + plain.stderr);
assert.ok(!fs.existsSync(path.join(work, 'plain.trust')), 'no report without --trust-report');
assert.ok(fs.readFileSync(path.join(work, 'plain.exe')).equals(fs.readFileSync(path.join(work, 'proved.exe'))), 'the same bytes with and without the report');
// A tampered sidecar leaves nothing out, and the report says none.
fs.writeFileSync(sidecar, fs.readFileSync(sidecar, 'utf8').replace(/"certificate": "[0-9a-f]+"/, '"certificate": "' + '0'.repeat(64) + '"'));
const refused = report('parser.kon', 'refused.exe', '--kon-opt');
assert.equal(count(refused, 'checks left out by proofs'), 0, refused);
// An inherited KON_TRUST_PROOFS never makes a build without the flag write anything.
const stray = path.join(work, 'stray.txt');
const quiet = run(['build', 'parser.kon', '-o', 'quiet.exe', '--kon-opt'], { KON_TRUST_PROOFS: stray });
assert.equal(quiet.status, 0);
assert.ok(!fs.existsSync(stray), 'KON_TRUST_PROOFS from the environment is ignored');

fs.rmSync(work, { recursive: true, force: true });
console.log('trust-report: safe, unsafe + extern "C", v2/gpu trusted, --safe-only verdict, proved checks with sidecar hash and certificate; same bytes with and without: PASS');
