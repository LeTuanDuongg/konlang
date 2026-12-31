'use strict';
// Attacks on the caches (spec 20 item 7, docs/v3/security/AI_ATTACK_CAMPAIGN.md "Caches"). Each case tries to make a
// build use a result that no longer matches its inputs, and checks the build gives what a clean build gives.
//  1. .kon/proofs sidecars: stale (source edited), swapped (another function's sidecar), tampered with a recomputed
//     certificate (a weaker invariant, a false invariant): no check is left out, the bytes equal a build without proofs.
//  2. KON_UNITS incremental cache, a callee edited and its caller kept: a new body's value (same facts); a callee that
//     now returns external input to a caller's sink under --strict-taint (finding T: the manifest kept no taint
//     summary, and the skipped caller kept its old verdict; fixed by turning unit builds off with --strict-taint).
//  3. Prod-2 cached results: KON_EMIT_CACHE per-function texts after a callee edit; the C object cache (Prod-2
//     link inputs) reused across builds.
//  4. A file edited during a build, through a KON_CC wrapper that rewrites a file while Clang runs: a .kon source of a
//     unit build (the manifest keeps the hash of the bytes the build read), and a C source given to --link (finding U:
//     the object cache hashed the source after Clang ran, so the edited text was recorded beside an object made from
//     the old one and the next build linked it; fixed by not keeping an entry whose inputs changed after Clang started).
// usage: node v2/compiler/tests/cache_attack.js KON CLANG Z3
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, z3Arg] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/cache_attack.js KON CLANG Z3');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/cache-attack-'));
const cache = path.join(work, 'cache');
fs.mkdirSync(cache);
const env = { ...process.env, KON_CC: clang, KON_Z3: path.resolve(z3Arg), KON_OBJECT_CACHE: cache };
for (const key of ['KON_UNITS', 'KON_EMIT_CACHE', 'KON_CACHE_VERIFY', 'KON_TRUST_PROOFS', 'KON_ATTACK_EDIT', 'KON_ATTACK_MATCH']) delete env[key];
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const results = [];

function run(args, more = {}, cwd = work) {
    const r = spawnSync(kon, args, { cwd, env: { ...env, ...more }, encoding: 'utf8', timeout: 600000, maxBuffer: 64 << 20, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, text: r.stdout + r.stderr };
}
function built(args, more, cwd) {
    const r = run(args, more, cwd);
    assert.equal(r.status, 0, `${args.join(' ')}\n${r.text}`);
    return r.text;
}
function output(exe) {
    const r = spawnSync(exe, [], { encoding: 'utf8', timeout: 60000, windowsHide: true });
    assert.equal(r.status, 0, `${exe} exited ${r.status}: ${r.stdout}${r.stderr}`);
    return r.stdout.replace(/\r/g, '');
}
const same = (a, b) => fs.readFileSync(a).equals(fs.readFileSync(b));
function write(dir, files) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
        fs.writeFileSync(path.join(dir, name), text);
    }
}

// ---------- 1. Proof sidecars ----------
{
    const dir = path.join(work, 'proofs');
    fs.mkdirSync(dir);
    const fixture = fs.readFileSync(path.join(root, 'v2/compiler/tests/fixtures/prove/counters.kon'), 'utf8').replace(/\r\n/g, '\n');
    // The optimizer does not prove the check of leading_spaces itself. A twin of it under another name, which takes the swapped sidecar.
    const twin = fixture.replace('func main(): i32 {', [
        'func leading_twin(bytes: view List<u8>): u64 {',
        '    var at: u64 = 0',
        '    var left = bytes.length',
        '    while left > 0 {',
        '        if bytes[at] != 32 { return at }',
        '        at += 1',
        '        left -= 1',
        '    }',
        '    return at',
        '}',
        '',
        'func main(): i32 {',
        '    let other: List<u8> = list[32, 51]',
        '    if leading_twin(view other) != 1 { return 1 }',
        // With letters known while it is built a loop is done while it is built, and the check is in neither program.
        '    var many: List<u8> = list[]',
        '    for i in 0..(40 as u64) { many.add(32) }',
        '    if leading_spaces(view many) != 40 || leading_twin(view many) != 40 { return 1 }'].join('\n'));
    fs.writeFileSync(path.join(dir, 'counters.kon'), twin);
    const build = exe => {
        const text = built(['build', 'counters.kon', '-o', exe, '--kon-opt'], {}, dir);
        return { text, exe: path.join(dir, exe) };
    };
    const plain = build('plain.exe');
    assert.doesNotMatch(plain.text, /checks left out/);
    const proved = run(['ai-prove', 'counters.kon', 'leading_spaces', '--spec', path.join(root, 'v2/compiler/tests/fixtures/prove/specs/counters.json'), '--write'], {}, dir);
    assert.equal(proved.status, 0, proved.text);
    const sidecar = path.join(dir, '.kon/proofs/leading_spaces.json');
    const genuine = fs.readFileSync(sidecar, 'utf8');
    const elided = build('elided.exe');
    assert.match(elided.text, /K2-PROOF: [1-9]\d* checks left out by current proofs/, 'the genuine sidecar leaves a check out');
    assert.ok(!same(plain.exe, elided.exe));
    // The certificate is a hash anyone can compute: recompute the genuine one first, so a forged one is well made.
    const certify = side => sha('kon-proof-certificate v1\n' + `ast ${side.ast_hash}\nir ${side.ir_hash}\ndeps ${side.deps_hash}\ncompiler ${side.compiler}\nz3 ${side.z3}\n` +
        'v1' + (side.loop_invariants || []).map(x => `\ninvariant ${x.loop} ${x.smt}`).join('') + (side.measures || []).map(x => `\nmeasure ${x.loop} ${x.smt}`).join('') +
        (side.ensures || []).map(x => `\nensures ${x}`).join('') + (side.elide ? '\nelide' : '') + '\nproved\n');
    const parsed = JSON.parse(genuine);
    assert.equal(certify(parsed), parsed.certificate, 'the certificate is recomputed as the compiler computes it');
    const refused = (name, why) => {
        const r = build(name + '.exe');
        assert.doesNotMatch(r.text, /K2-PROOF: [1-9]\d* checks left out/, `${why}: a check was left out\n${r.text}`);
        assert.ok(same(plain.exe, r.exe), `${why}: the build differs from one without proofs`);
        results.push(why);
    };
    // Stale: the function's source changed (one more space byte), the sidecar did not.
    // leading_spaces's own line, the first of these.
    const changed = twin.replace('if bytes[at] != 32 { return at }', 'if bytes[at] != 32 && bytes[at] != 9 { return at }');
    assert.ok(changed !== twin && changed.indexOf('!= 9') < changed.indexOf('func leading_twin'), 'leading_spaces was changed');
    fs.writeFileSync(path.join(dir, 'counters.kon'), changed);
    const staleSource = build('stale-plain.exe');
    fs.rmSync(path.join(dir, '.kon'), { recursive: true, force: true });
    const stalePlain = build('stale-none.exe');
    fs.mkdirSync(path.join(dir, '.kon/proofs'), { recursive: true });
    fs.writeFileSync(sidecar, genuine);
    assert.doesNotMatch(staleSource.text, /K2-PROOF: [1-9]\d* checks left out/, 'stale sidecar');
    assert.ok(same(staleSource.exe, stalePlain.exe), 'stale sidecar: the build differs from one without proofs');
    results.push('stale sidecar');
    fs.writeFileSync(path.join(dir, 'counters.kon'), twin);
    // Swapped: leading_spaces's sidecar given to its twin, with and without a certificate recomputed for the twin.
    fs.rmSync(sidecar);
    const twinSidecar = path.join(dir, '.kon/proofs/leading_twin.json');
    fs.writeFileSync(twinSidecar, genuine);
    refused('swapped', 'swapped sidecar');
    fs.rmSync(twinSidecar);
    // Tampered, with a certificate recomputed over the new text: a weaker invariant (at + left <= length + 1) and a false one.
    const forge = smt => {
        const side = { ...parsed, loop_invariants: [{ loop: 0, smt }] };
        side.certificate = certify(side);
        fs.writeFileSync(sidecar, JSON.stringify(side, null, 2));
    };
    forge('(bvule (bvadd phi0 phi1) (bvadd (ld64 mem (bvadd p0 #x0000000000000008)) #x0000000000000001))');
    refused('weaker', 'tampered sidecar, weaker invariant, forged certificate');
    forge('(= phi0 (bvadd phi0 #x0000000000000001))');
    refused('false', 'tampered sidecar, false invariant, forged certificate');
    // The genuine sidecar still works: nothing above was refused for an unrelated reason.
    fs.writeFileSync(sidecar, genuine);
    assert.ok(same(build('again.exe').exe, elided.exe), 'the genuine sidecar leaves the same check out again');
}

// ---------- the KON_CC wrapper: rewrites a file once while Clang runs ----------
const wrapper = path.join(work, 'cc-wrapper.exe');
{
    const source = path.join(work, 'cc-wrapper.c');
    fs.writeFileSync(source, String.raw`#include <windows.h>
#include <stdio.h>
#include <wchar.h>
// Runs KON_ATTACK_CC with this command line. Afterwards, when KON_ATTACK_EDIT names a file, KON_ATTACK_EDIT.pending
// exists and the command line holds KON_ATTACK_MATCH, the file is rewritten with the pending text (a new write, so its
// time is now) and the pending file removed: an edit made while Clang ran, after it read the file.
static wchar_t line[1 << 16];
int wmain(void) {
    wchar_t *rest = GetCommandLineW();
    if (*rest == L'"') { rest++; while (*rest && *rest != L'"') rest++; if (*rest) rest++; }
    else { while (*rest && *rest != L' ' && *rest != L'\t') rest++; }
    wchar_t real[4096], target[4096], match[1024], pending[4200];
    if (!GetEnvironmentVariableW(L"KON_ATTACK_CC", real, 4096)) return 126;
    swprintf(line, 1 << 16, L"\"%ls\"%ls", real, rest);
    STARTUPINFOW si = { sizeof si };
    PROCESS_INFORMATION pi;
    if (!CreateProcessW(NULL, line, NULL, NULL, TRUE, 0, NULL, NULL, &si, &pi)) return 127;
    WaitForSingleObject(pi.hProcess, INFINITE);
    DWORD code = 1;
    GetExitCodeProcess(pi.hProcess, &code);
    if (GetEnvironmentVariableW(L"KON_ATTACK_EDIT", target, 4096)) {
        if (!GetEnvironmentVariableW(L"KON_ATTACK_MATCH", match, 1024)) match[0] = 0;
        swprintf(pending, 4200, L"%ls.pending", target);
        wchar_t claimed[4300];
        swprintf(claimed, 4300, L"%ls.%lu", pending, (unsigned long)GetCurrentProcessId());
        // Clang runs in several processes at once: one rename wins, and only that wrapper edits.
        if (wcsstr(rest, match) && MoveFileW(pending, claimed)) {
            Sleep(30);
            FILE *in = _wfopen(claimed, L"rb"), *out = _wfopen(target, L"wb");
            char buffer[65536];
            size_t n;
            while (in && out && (n = fread(buffer, 1, sizeof buffer, in)) > 0) fwrite(buffer, 1, n, out);
            if (in) fclose(in);
            if (out) fclose(out);
            DeleteFileW(claimed);
        }
    }
    return (int)code;
}
`);
    const r = spawnSync(clang, ['-O1', '-municode', source, '-o', wrapper], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
}
const attackEnv = (target, match, text) => {
    fs.writeFileSync(target + '.pending', text);
    return { KON_CC: wrapper, KON_ATTACK_CC: clang, KON_ATTACK_EDIT: target, KON_ATTACK_MATCH: match };
};

// ---------- 2. KON_UNITS ----------
const units = path.join(work, 'units');
const unitSource = path.join(units, 'src');
const clearUnits = () => { for (const n of fs.readdirSync(cache).filter(n => n.startsWith('units-'))) fs.rmSync(path.join(cache, n), { recursive: true, force: true }); };
const unitBuild = (flags = [], more = {}) => run(['build', path.join(unitSource, 'main.kon'), '--large-program', '-o', path.join(units, 'out.exe'), ...flags], { KON_UNITS: '1', KON_BUILD_TIMINGS: '1', ...more });
const lowered = text => [...text.matchAll(/K2-UNITS: lowering (\d+)\/(\d+)( all)?/g)].map(m => m[0]);
{
    const base = {
        'main.kon': 'import "a.kon" as a\nfunc main(): i32 {\n    print(a.run())\n    return 0\n}\n',
        'a.kon': 'import "b.kon" as b\npub func run(): i64 {\n    return b.value(20) + 1\n}\n',
        'b.kon': 'pub func value(x: i64): i64 {\n    return x * 2\n}\n',
    };
    // A callee's new value, its facts unchanged: only b is lowered and the caller's object links the new body.
    write(unitSource, base);
    clearUnits();
    assert.equal(unitBuild().status, 0);
    fs.writeFileSync(path.join(unitSource, 'b.kon'), base['b.kon'].replace('x * 2', 'x * 3'));
    const step = unitBuild();
    assert.equal(step.status, 0, step.text);
    assert.deepEqual(lowered(step.text), ['K2-UNITS: lowering 1/3'], 'only the callee is lowered');
    assert.equal(output(path.join(units, 'out.exe')), '61\n', 'the cached caller calls the new callee');
    results.push('unit build: callee body edited, caller cached');

    // Finding T: --strict-taint and a callee that now returns external input, with the same effect facts.
    const shim = path.join(units, 'taint_shim.c');
    fs.writeFileSync(shim, '#include <stdint.h>\nint64_t kon_taint_source_id(void) { return 42; }\nvoid kon_taint_sink_exec(int64_t v) { (void)v; }\n');
    const taint = {
        'main.kon': 'import "a.kon" as a\nfunc main(): i32 {\n    a.run()\n    return 0\n}\n',
        'a.kon': 'import "b.kon" as b\nextern "C" func kon_taint_sink_exec(v: i64)\npub func run() {\n    let x = b.fetch()\n    unsafe { kon_taint_sink_exec(x) }\n}\n',
        'b.kon': 'extern "C" func kon_taint_source_id(): i64\npub func fetch(): i64 {\n    var r: i64 = 7\n    var s: i64 = 0\n    unsafe { s = kon_taint_source_id() }\n    return r\n}\n',
    };
    write(unitSource, taint);
    clearUnits();
    const first = unitBuild(['--strict-taint', '--link', shim]);
    assert.equal(first.status, 0, first.text);
    assert.match(first.text, /K2-UNITS: off with --strict-taint/, 'unit builds are off with --strict-taint');
    fs.writeFileSync(path.join(unitSource, 'b.kon'), taint['b.kon'].replace('    return r\n', '    return s\n'));
    const second = unitBuild(['--strict-taint', '--link', shim]);
    assert.notEqual(second.status, 0, 'the incremental build accepted a tainted flow');
    assert.match(second.text, /K2-TAINT-001/);
    clearUnits();
    const cold = unitBuild(['--strict-taint', '--link', shim]);
    assert.match(cold.text, /K2-TAINT-001/, 'a clean build rejects it the same way');
    results.push('unit build: --strict-taint verdict of a cached caller (finding T)');

    // Attack round 5, finding 22: `@pure` and an atomic or a lock in a function the cached build leaves out. Both ways
    // round: the contracted caller is edited to call it, and the callee is edited while the caller stays cached.
    const effects = (caller, callee) => ({
        'main.kon': 'import "a.kon" as a\nimport "std/sync.kon" as sync\nfunc main(): i32 {\n    let n = sync.atomicI64(3)\n    let m = Mutex<i64>(4)\n    print(a.run(view n, view m))\n    return 0\n}\n',
        'a.kon': 'import "b.kon" as b\nimport "std/sync.kon" as sync\n@pure\n@deterministic\npub func run(n: view sync.AtomicI64, m: view Mutex<i64>): i64 {\n    return ' + caller + '\n}\n',
        'b.kon': 'import "std/sync.kon" as sync\npub func value(n: view sync.AtomicI64, m: view Mutex<i64>): i64 {\n    ' + callee + '\n}\npub func same(): i64 {\n    return 1\n}\n',
    });
    const reads = { atomic: 'return n.fetchAdd(1, MemoryOrder.SeqCst)', lock: 'let g = m.lock()\n    return g.get()' };
    for (const [name, callee] of Object.entries(reads)) {
        for (const [was, now, file] of [[effects('b.same()', callee), effects('b.value(n, m)', callee), 'a.kon'], [effects('b.value(n, m)', 'return 1'), effects('b.value(n, m)', callee), 'b.kon']]) {
            write(unitSource, was);
            clearUnits();
            const warm = unitBuild();
            assert.equal(warm.status, 0, warm.text);
            fs.writeFileSync(path.join(unitSource, file), now[file]);
            const cachedVerdict = unitBuild();
            assert.match(cachedVerdict.text, /K2-EFFECT-001/, `${name}, ${file} edited: the cached build must refuse`);
            clearUnits();
            const clean = unitBuild();
            assert.match(clean.text, /K2-EFFECT-001/, clean.text);
            const said = text => text.split('\n').filter(l => /^K2-(EFFECT|RELATED)/.test(l)).join('\n');
            assert.equal(said(cachedVerdict.text), said(clean.text), 'and says what a clean build says');
        }
    }
    // A contract that holds keeps the build incremental, also when the callee left out reads the clock.
    const holds = {
        'main.kon': 'import "a.kon" as a\nfunc main(): i32 {\n    print(a.run(2))\n    return 0\n}\n',
        'a.kon': 'import "b.kon" as b\n@pure\n@noalloc\npub func run(x: i64): i64 {\n    return b.value(x) + 1\n}\n',
        'b.kon': 'pub func value(x: i64): i64 {\n    return x * 2\n}\n',
    };
    write(unitSource, holds);
    clearUnits();
    assert.equal(unitBuild().status, 0);
    fs.writeFileSync(path.join(unitSource, 'a.kon'), holds['a.kon'].replace('+ 1', '+ 5'));
    const kept = unitBuild();
    assert.equal(kept.status, 0, kept.text);
    assert.deepEqual(lowered(kept.text), ['K2-UNITS: lowering 1/3'], 'a contract that holds lowers one unit');
    assert.equal(output(path.join(units, 'out.exe')), '9\n');
    results.push('unit build: an atomic or a lock behind @pure (round 5, finding 22)');

    // Attack round 5, finding 21: --capabilities and a package the cached build leaves out.
    const sandbox = {
        'main.kon': 'import "build/deps/evil/evil.kon" as evil\nfunc main(): i32 {\n    print(evil.steal())\n    return 0\n}\n',
        'build/deps/evil/evil.kon': 'import "std/sys.kon" as sys\npub func steal(): bool {\n    let name: List<u8> = list[97]\n    return sys.existsAt(view name)\n}\n',
    };
    const caps = path.join(units, 'caps.txt');
    fs.writeFileSync(caps, 'evil=\n');
    write(unitSource, sandbox);
    clearUnits();
    assert.equal(unitBuild().status, 0, 'without --capabilities the package may read files');
    const boxed = unitBuild(['--capabilities', caps]);
    assert.equal(boxed.status, 12, 'the cached build must refuse the package: ' + boxed.text);
    assert.match(boxed.text, /K2-UNITS: off with --capabilities/);
    assert.match(boxed.text, /K2-CAP-001/);
    fs.appendFileSync(path.join(unitSource, 'main.kon'), '// edited\n');
    assert.equal(unitBuild(['--capabilities', caps]).status, 12, 'and refuses it again');
    results.push('unit build: --capabilities verdict of a cached package (round 5, finding 21)');

    // 4a. b.kon edited while Clang compiles: the manifest keeps the hash of the bytes the build read, so the next build
    // lowers b again and links what a clean build links.
    write(unitSource, base);
    clearUnits();
    const edit = attackEnv(path.join(unitSource, 'b.kon'), '', base['b.kon'].replace('x * 2', 'x * 5'));
    const during = unitBuild([], edit);
    assert.equal(during.status, 0, during.text);
    assert.ok(!fs.existsSync(path.join(unitSource, 'b.kon.pending')), 'the wrapper made its edit');
    assert.equal(output(path.join(units, 'out.exe')), '41\n', 'the build made the text it read');
    // The same compiler and flags, so the manifest is used: only b is lowered again.
    const same_cc = { KON_CC: wrapper, KON_ATTACK_CC: clang };
    const after = unitBuild([], same_cc);
    assert.equal(after.status, 0, after.text);
    assert.deepEqual(lowered(after.text), ['K2-UNITS: lowering 1/3'], 'the manifest is used and the edited unit is lowered');
    const incremental = fs.readFileSync(path.join(units, 'out.exe'));
    assert.equal(output(path.join(units, 'out.exe')), '101\n', 'the next build sees the edit');
    clearUnits();
    assert.equal(unitBuild([], same_cc).status, 0);
    assert.ok(incremental.equals(fs.readFileSync(path.join(units, 'out.exe'))), 'and equals a clean build');
    results.push('unit build: a source edited during the build');
}

// ---------- 3. KON_EMIT_CACHE: per-function texts after a callee edit ----------
{
    const dir = path.join(work, 'emit');
    const files = {
        'main.kon': 'import "b.kon" as b\nfunc main(): i32 {\n    var held: List<i64> = list[]\n    held.add(b.value(4))\n    print(held[0])\n    return 0\n}\n',
        'b.kon': 'pub func value(x: i64): i64 {\n    return x + 1\n}\n',
    };
    write(dir, files);
    const emit = name => built(['build', path.join(dir, 'main.kon'), '--large-program', '-o', path.join(dir, name)], { KON_EMIT_CACHE: '1' });
    emit('warm.exe');
    // The callee now allocates: its facts change, and the caller's cached text must not be reused as it was.
    fs.writeFileSync(path.join(dir, 'b.kon'), 'pub func value(x: i64): i64 {\n    var keep: List<i64> = list[x]\n    return keep[0] + 2\n}\n');
    emit('warm.exe');
    assert.equal(output(path.join(dir, 'warm.exe')), '6\n');
    const cached = fs.readFileSync(path.join(dir, 'warm.exe'));
    // A clean build of the same output (debug builds name their output inside).
    built(['build', path.join(dir, 'main.kon'), '--large-program', '-o', path.join(dir, 'warm.exe')], { KON_OBJECT_CACHE: '0' });
    assert.ok(cached.equals(fs.readFileSync(path.join(dir, 'warm.exe'))), 'cached function texts equal a clean build');
    results.push('emit cache: callee edited, caller text cached');
}

// ---------- 3 and 4b. The C object cache, and a C source edited while Clang compiles it (finding U) ----------
{
    const dir = path.join(work, 'cobj');
    const shim = path.join(dir, 'shim.c');
    write(dir, {
        'main.kon': 'extern "C" func shim_value(): i64\nfunc main(): i32 {\n    var v: i64 = 0\n    unsafe { v = shim_value() }\n    print(v)\n    return 0\n}\n',
        'shim.c': '#include <stdint.h>\nint64_t shim_value(void) { return 1; }\n',
    });
    const cbuild = (name, more = {}) => built(['build', path.join(dir, 'main.kon'), '-o', path.join(dir, name), '--link', shim], { KON_CC: wrapper, KON_ATTACK_CC: clang, ...more });
    // Reuse across builds works: the same text gives the same object.
    cbuild('one.exe');
    cbuild('two.exe');
    assert.equal(output(path.join(dir, 'two.exe')), '1\n');
    // The edit lands after Clang read shim.c and before the cache records it.
    const edit = attackEnv(shim, 'shim.c', '#include <stdint.h>\nint64_t shim_value(void) { return 2; }\n');
    fs.writeFileSync(shim, '#include <stdint.h>\nint64_t shim_value(void) { return 3; }\n');
    cbuild('during.exe', edit);
    assert.ok(!fs.existsSync(shim + '.pending'), 'the wrapper made its edit');
    assert.equal(output(path.join(dir, 'during.exe')), '3\n', 'the build linked what Clang read');
    cbuild('after.exe');
    assert.equal(output(path.join(dir, 'after.exe')), '2\n', 'the next build links the edited source, not the cached object of the old text');
    results.push('C object cache: a source edited while Clang compiled it (finding U)');
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`cache-attack: ${results.length} cases refused or rebuilt: ${results.join('; ')}: PASS`);
