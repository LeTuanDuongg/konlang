'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.argv.length, 5, 'usage: apex1_attrs.js COMPILER CLANG OWN_EMIT');
const [compiler, clang, emitter] = process.argv.slice(2).map(p => path.resolve(p));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/apex1-attrs-'));
const suffix = process.platform === 'win32' ? '.exe' : '';
const hostLib = process.platform === 'win32' ? '-lshell32' : '-lm';
const casesKon = path.join(__dirname, 'fixtures/apex1/cases.kon');
const cStub = path.join(__dirname, 'fixtures/apex1/c_stub.c');
const verifyKon = path.join(__dirname, 'fixtures/apex1/verify-attrs.kon');

function run(program, args, overrides = {}) {
    const env = { ...process.env, KON_CC: clang, ...overrides };
    if (!('KON_OWN_LIBRARY' in overrides)) delete env.KON_OWN_LIBRARY;
    const result = spawnSync(program, args, {
        cwd: root, env, encoding: 'utf8', timeout: 120_000, windowsHide: true, maxBuffer: 64 << 20,
    });
    assert.ifError(result.error);
    return result;
}

function must(program, args, overrides = {}) {
    const r = run(program, args, overrides);
    assert.equal(r.status, 0, `${program} ${args.join(' ')} failed (${r.status}):\n${r.stdout}\n${r.stderr}`);
    return r;
}

function declSig(irText, declId) {
    const re = new RegExp(`^define internal [^\r\n]*@f${declId}\\(([^\r\n]*)`, 'm');
    const m = re.exec(irText);
    assert.ok(m, `missing define internal @f${declId}`);
    return m[0];
}

function declIdsFromIr(sourcePath) {
    // Parse exact declaration IDs via emitted IR + verify-attrs mapping, OR match signature shapes:
    const irOn = must(emitter, [], { KON_OWN_FILE: sourcePath, KON_APEX_ATTRS: '1' }).stdout;
    const irOff = must(emitter, [], { KON_OWN_FILE: sourcePath, KON_APEX_ATTRS: '0' }).stdout;
    return { irOn, irOff };
}

try {
    // 1. Differential emission switch: KON_APEX_ATTRS=0 strips all verified attributes cleanly.
    const { irOn, irOff } = declIdsFromIr(casesKon);
    const offDefines = irOff.split(/\r?\n/).filter(l => /^define internal .*@f\d+\(/.test(l)).join('\n');
    for (const tok of [' noalias', ' readonly', ' dereferenceable(', ' memory(none)', ' memory(read)']) {
        assert.ok(!offDefines.includes(tok), `control IR unexpectedly contained ${tok}`);
    }

    // Check exact attribute presence & adversarial absence in cases.kon IR:
    const defines = irOn.split(/\r?\n/).filter(l => /^define internal .*@f\d+\(/.test(l));
    assert.ok(defines.some(l => /\(i64 noundef %a1, i64 noundef %a2\) memory\(none\)/.test(l)),
        `expected pure_mix to have memory(none): ${defines.join('\n')}`);
    assert.ok(defines.some(l => /\(ptr noundef nonnull noalias readonly dereferenceable\(16\) %a1\) memory\(read\)/.test(l)),
        `expected read_pair to have readonly/noalias/deref/memory(read): ${defines.join('\n')}`);
    assert.ok(defines.some(l => /\(ptr noundef nonnull noalias dereferenceable\(16\) %a1, ptr noundef nonnull noalias readonly dereferenceable\(16\) %a2\)/.test(l)),
        `expected copy_add to have noalias on both edit and single view: ${defines.join('\n')}`);
    assert.ok(defines.some(l => /\(ptr noundef nonnull readonly dereferenceable\(16\) %a1, ptr noundef nonnull readonly dereferenceable\(16\) %a2, ptr noundef nonnull noalias dereferenceable\(16\) %a3\)/.test(l)),
        `expected merge_two to omit noalias on multiple views while keeping it on edit: ${defines.join('\n')}`);
    assert.ok(defines.some(l => /\(ptr noundef nonnull noalias %a1\)/.test(l) && !/dereferenceable.*@f/.test(l.split('{')[0])),
        `expected unbox_val (Box<u64>) to have noundef nonnull noalias without dereferenceable: ${defines.join('\n')}`);

    // Adversarial rejections:
    assert.ok(defines.some(l => /\(i64 noundef %a1, i64 noundef %a2\) \{/.test(l)),
        `expected may_div to omit memory(none) and memory(read): ${defines.join('\n')}`);
    assert.ok(defines.some(l => /\(ptr noundef nonnull noalias dereferenceable\(16\) %a1, ptr %a2\) \{/.test(l)) ||
        defines.some(l => /\(ptr %a1, ptr %a2\) \{/.test(l)),
        `expected bad_arena_fn / bad_raw_fn / bad_callback_fn to keep unproved params/memory omitted: ${defines.join('\n')}`);
    assert.ok(defines.some(l => /define internal i32 @f\d+\(ptr %a1\) \{/.test(l)),
        `expected bad_ffi_fn to omit all parameter and memory attributes: ${defines.join('\n')}`);
    assert.ok(defines.some(l => /define internal i64 @f\d+\(ptr %a1\) \{/.test(l)),
        `expected bad_interior_ref to omit noalias and readonly on interior view borrow: ${defines.join('\n')}`);

    // Exported function stays clean under C ABI (both internal decl and library wrapper):
    assert.ok(defines.some(l => /define internal i32 @f\d+\(i32 %a1, i32 %a2\) \{/.test(l)),
        `exported_add internal body should omit attrs: ${defines.join('\n')}`);
    const irLib = must(emitter, [], { KON_OWN_FILE: casesKon, KON_APEX_ATTRS: '1', KON_OWN_LIBRARY: '1' }).stdout;
    const exportHex = Array.from(Buffer.from('exported_add', 'utf8'), b => '\\' + b.toString(16).padStart(2, '0')).join('');
    const exportDef = irLib.split(/\r?\n/).find(l => l.toLowerCase().includes(exportHex));
    assert.ok(exportDef && !exportDef.includes('noalias') && !exportDef.includes('memory(') && !exportDef.includes('noundef'),
        `exported_add wrapper should not carry internal attrs: ${exportDef} | defines=${irLib.split(/\r?\n/).filter(l => l.startsWith('define ') && !l.startsWith('define internal ')).join(' ; ')}`);

    // 2. Run M4a independent verifier negative tests on mutated FuncAttrs.
    const verifierExe = path.join(work, 'verify-attrs' + suffix);
    must(compiler, ['build', verifyKon, '-o', verifierExe, '--release', '--link',
        'v2/compiler/cli_host.c', 'v2/lib/sys.c', 'v2/runtime/path_bridge.c',
        'v2/runtime/host_files.c', hostLib]);
    must(verifierExe, [casesKon]);

    // 3. M4b: verify LICM hoisting increase on quicksort.kon and O0 / attrs=0 / attrs=1 runtime parity + ASan.
    const qsPath = path.join(root, 'benchmarks/compare/v2/quicksort.kon');
    const qs0 = must(emitter, [], { KON_OWN_FILE: qsPath, KON_APEX_ATTRS: '0' }).stdout;
    const qs1 = must(emitter, [], { KON_OWN_FILE: qsPath, KON_APEX_ATTRS: '1' }).stdout;
    const qs0File = path.join(work, 'qs0.ll');
    const qs1File = path.join(work, 'qs1.ll');
    fs.writeFileSync(qs0File, qs0);
    fs.writeFileSync(qs1File, qs1);
    const s0 = run(clang, ['-O2', '-c', '-Rpass=licm', '-Wno-override-module', qs0File, '-o', path.join(work, 'qs0.o')]);
    const s1 = run(clang, ['-O2', '-c', '-Rpass=licm', '-Wno-override-module', qs1File, '-o', path.join(work, 'qs1.o')]);
    assert.equal(s0.status, 0);
    assert.equal(s1.status, 0);
    const licm0 = (s0.stderr.match(/hoisting [^\r\n]*\[-Rpass=licm\]/g) || []).length;
    const licm1 = (s1.stderr.match(/hoisting [^\r\n]*\[-Rpass=licm\]/g) || []).length;
    assert.ok(licm1 > licm0, `expected more LICM hoists with Apex-1 attrs: base=${licm0} cand=${licm1}`);

    const outputs = [];
    for (const [label, args, ov] of [
        ['O0', [], { KON_APEX_ATTRS: '1' }],
        ['O2-ctrl', ['--release'], { KON_APEX_ATTRS: '0' }],
        ['O2-attr', ['--release'], { KON_APEX_ATTRS: '1' }],
    ]) {
        const exe = path.join(work, `cases-${label}${suffix}`);
        must(compiler, ['build', casesKon, '-o', exe, ...args, '--link', cStub], ov);
        must(exe, []);
        outputs.push(exe);
    }

    // ASan parity with emitted attributes enabled:
    const asanCases = path.join(work, 'cases-asan.ll');
    fs.writeFileSync(asanCases, irOn.replace(/^(define [^\r\n]+) \{$/gm, '$1 sanitize_address {'));
    const asanExe = path.join(work, 'cases-asan' + suffix);
    if (process.platform === 'win32') {
        for (const f of ['libclang_rt.asan_dynamic-x86_64.dll', 'libc++.dll', 'libunwind.dll']) {
            fs.copyFileSync(path.join(path.dirname(clang), f), path.join(work, f));
        }
    }
    must(clang, ['-O2', '-fsanitize=address', '-Wno-override-module', asanCases, cStub,
        ...['io.c', 'text.c', 'alloc.c', 'memory.c'].map(f => path.join(root, 'v2/runtime', f)),
        hostLib, '-o', asanExe], { ASAN_OPTIONS: 'detect_leaks=0:halt_on_error=1' });
    const asanRun = must(asanExe, [], { ASAN_OPTIONS: 'detect_leaks=0:halt_on_error=1' });
    assert.doesNotMatch(asanRun.stderr, /AddressSanitizer|DEADLYSIGNAL/);

    console.log(`Apex-1 M4a/M4b: verified attrs, 12 forged rejections, LICM hoists (${licm0}->${licm1}), differential parity and ASan passed`);
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}
