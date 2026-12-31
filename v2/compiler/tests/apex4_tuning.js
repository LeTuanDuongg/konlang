'use strict';

// Apex-4: opt-in CPU tuning, full LTO, PGO and --max-perf. Checks the CLI
// contract, output parity with --release, AVX2 code generation for
// --cpu=x86-64-v3, a PGO round trip, full-LTO shared exports and, with an NDK
// clang, Android AArch64 tuning.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.ok([4, 5].includes(process.argv.length), 'usage: apex4_tuning.js COMPILER CLANG [NDK_CLANG]');
const [compiler, clang, ndk] = process.argv.slice(2).map(p => p && path.resolve(p));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/apex4-tuning-'));
const suffix = process.platform === 'win32' ? '.exe' : '';
const tools = path.dirname(clang);
const objdump = path.join(tools, 'llvm-objdump' + suffix);
const nm = path.join(tools, 'llvm-nm' + suffix);

function run(program, args, overrides = {}, cwd = root) {
    const env = { ...process.env, KON_CC: clang, ...overrides };
    delete env.KON_OWN_LIBRARY;
    const result = spawnSync(program, args, { cwd, env, encoding: 'utf8', timeout: 180_000, windowsHide: true, maxBuffer: 64 << 20 });
    assert.ifError(result.error);
    return result;
}

function must(program, args, overrides = {}, cwd = root) {
    const result = run(program, args, overrides, cwd);
    assert.equal(result.status, 0, `${program} ${args.join(' ')} failed (${result.status}):\n${result.stdout}\n${result.stderr}`);
    return result;
}

const exe = name => path.join(work, name + suffix);

try {
    // 1. CLI contract. Every tuning flag needs a release build, check rejects
    // them, unknown values fail, and the CPU must suit the target.
    const source = 'benchmarks/v3/boxes.kon';
    const rejected = [
        ['--cpu=x86-64-v3'], ['--lto=full'], ['--pgo-gen'], ['--pgo-use=missing.profdata'],
        ['--release', '--cpu=pentium'], ['--release', '--lto=fat'], ['--release', '--cpu='],
        ['--release', '--cpu=armv8.2-a+dotprod'],
        ['--release', '--target', 'android-aarch64', '--cpu=x86-64-v3'],
        ['--release', '--target', 'android-aarch64', '--cpu=native'],
        ['--max-perf', '--target', 'android-aarch64'],
        ['--release', '--pgo-gen', '--pgo-use=x.profdata'],
        ['--release', '--pgo-use='], ['--release', '--pgo-use=profile.txt'],
        ['--release', '--pgo-use=' + path.join(work, 'absent.profdata')],
        ['--release', '--lto', '--lto=full'], ['--release', '--cpu=native', '--cpu=x86-64-v3'],
    ];
    for (const flags of rejected) {
        const result = run(compiler, ['build', source, '-o', exe('rejected'), ...flags]);
        assert.equal(result.status, 2, `${flags.join(' ')}: ${result.stdout}${result.stderr}`);
        assert.ok(!fs.existsSync(exe('rejected')), flags.join(' '));
    }
    for (const flag of ['--cpu=native', '--lto=full', '--pgo-gen', '--max-perf']) {
        const result = run(compiler, ['check', source, flag]);
        assert.equal(result.status, 2, `check ${flag}: ${result.stdout}${result.stderr}`);
    }

    // 2. Output parity with --release for each tuning mode.
    const cases = [
        { name: 'boxes', source: 'benchmarks/v3/boxes.kon', links: [], stdout: '325376' },
        { name: 'aggregate-abi', source: 'v2/compiler/tests/fixtures/native-aggregate-abi.kon', links: ['v2/compiler/tests/aggregate_abi.c'] },
        { name: 'scope-channels', source: 'v2/compiler/tests/fixtures/scoped-runtime/scope-channels.kon', links: [], stdout: '42' },
        { name: 'voxel-headless', source: 'v2/godot/voxel/headless.kon', links: [], stdout: '963849' },
        { name: 'aosoa', source: 'v2/lib/aosoa_test.kon', links: [] },
    ];
    const modes = [
        ['release', ['--release']], ['x86-64-v3', ['--release', '--cpu=x86-64-v3']],
        ['native', ['--release', '--cpu=native']], ['full-lto', ['--release', '--lto=full']],
        ['thin-lto', ['--release', '--lto=thin']], ['max-perf', ['--max-perf']],
    ];
    for (const test of cases) {
        let expected;
        for (const [label, flags] of modes) {
            const binary = exe(`${test.name}-${label}`);
            must(compiler, ['build', test.source, '-o', binary, ...flags, ...(test.links.length ? ['--link', ...test.links] : [])]);
            const out = must(binary, []).stdout.trim();
            if (test.stdout !== undefined) assert.equal(out, test.stdout, `${test.name}/${label}`);
            if (expected === undefined) expected = out;
            assert.equal(out, expected, `${test.name}/${label} differs from --release`);
            fs.unlinkSync(binary);
        }
    }

    // 3. --cpu=x86-64-v3 emits 256-bit AVX code; portable --release does not.
    // A sum that may stop is made one number at a time.
    const matrix = 'benchmarks/v3/matrix.kon', unchecked = ['--no-check-overflow'];
    const portable = exe('matrix-portable');
    const tuned = exe('matrix-v3');
    must(compiler, ['build', matrix, '-o', portable, '--release', ...unchecked]);
    must(compiler, ['build', matrix, '-o', tuned, '--release', '--cpu=x86-64-v3', ...unchecked]);
    assert.equal(must(portable, []).stdout, must(tuned, []).stdout, 'matrix output');
    if (fs.existsSync(objdump)) {
        const ymm = file => /%ymm\d+/.test(must(objdump, ['-d', '--no-show-raw-insn', file]).stdout);
        assert.ok(!ymm(portable), 'portable --release must not use AVX registers');
        assert.ok(ymm(tuned), '--cpu=x86-64-v3 must use AVX registers');
        // With LTO, code generation happens at link time and must keep the CPU.
        const linked = exe('matrix-lto-v3');
        must(compiler, ['build', matrix, '-o', linked, '--release', '--lto=full', '--cpu=x86-64-v3', ...unchecked]);
        assert.ok(ymm(linked), 'full LTO must keep --cpu=x86-64-v3');
        const fullOnly = exe('matrix-lto');
        must(compiler, ['build', matrix, '-o', fullOnly, '--release', '--lto=full', ...unchecked]);
        assert.ok(!ymm(fullOnly), 'full LTO alone must stay portable');
    }

    // 4. PGO round trip: an instrumented run writes a raw profile, which
    // --pgo-use accepts directly (merged with the pinned llvm-profdata) or as
    // merged .profdata.
    const tokenize = 'benchmarks/v3/tokenize.kon';
    const instrumented = exe('tokenize-gen');
    must(compiler, ['build', tokenize, '-o', instrumented, '--release', '--pgo-gen']);
    const raw = path.join(work, 'tokenize.profraw');
    const reference = must(instrumented, [], { LLVM_PROFILE_FILE: raw }).stdout;
    assert.ok(fs.statSync(raw).size > 0, 'instrumented run wrote no profile');
    const fromRaw = exe('tokenize-use-raw');
    must(compiler, ['build', tokenize, '-o', fromRaw, '--release', '--pgo-use=' + raw]);
    assert.equal(must(fromRaw, []).stdout, reference, 'PGO build from .profraw');
    const merged = path.join(work, 'tokenize.profdata');
    must(path.join(tools, 'llvm-profdata' + suffix), ['merge', '-o', merged, raw]);
    const fromMerged = exe('tokenize-use');
    must(compiler, ['build', tokenize, '-o', fromMerged, '--max-perf', '--pgo-use=' + merged]);
    assert.equal(must(fromMerged, []).stdout, reference, 'PGO build from .profdata');
    const plain = exe('tokenize-release');
    must(compiler, ['build', tokenize, '-o', plain, '--release']);
    assert.ok(!fs.readFileSync(plain).equals(fs.readFileSync(fromRaw)), 'the profile must change code generation');
    assert.ok(!/__llvm_profile/.test(must(nm, ['--defined-only', fromRaw]).stdout), 'a PGO-use build must not carry instrumentation');

    // 5. Full LTO keeps the exported extern "C" symbols of a shared library.
    const dll = path.join(work, process.platform === 'win32' ? 'abi_full.dll' : 'libabi_full.so');
    must(compiler, ['build', 'v2/compiler/tests/fixtures/native-aggregate-abi.kon', '-o', dll,
        '--shared', '--release', '--lto=full', '--cpu=x86-64-v3', '--link', 'v2/compiler/tests/aggregate_abi.c']);
    const exported = must(nm, ['-g', '--defined-only', dll]).stdout;
    assert.match(exported, /\becho\b/, exported);
    assert.match(exported, /\bread\b/, exported);

    // 6. Android AArch64: dot-product tuning with full LTO cross-links.
    if (ndk) {
        const elfOut = path.join(work, 'scope-channels-arm64');
        must(compiler, ['build', 'v2/compiler/tests/fixtures/scoped-runtime/scope-channels.kon', '-o', elfOut,
            '--target', 'android-aarch64', '--release', '--lto=full', '--cpu=armv8.2-a+dotprod'], { KON_CC: ndk });
        const elf = fs.readFileSync(elfOut);
        assert.equal(elf.subarray(0, 4).toString('hex'), '7f454c46');
        assert.equal(elf.readUInt16LE(18), 183);
    }

    console.log(`Apex-4 tuning: ${rejected.length} rejected flag sets, ${cases.length} programs across ${modes.length} modes, AVX2 code, PGO round trip and full-LTO exports${ndk ? ', Android AArch64 dotprod cross-link' : ''} passed`);
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}
