'use strict';

// Verify opt-in --large-program mode:
// 1. Frozen docs/KON_INPUT_LIMITS.md defaults stay enforced without --large-program (>262,144 tokens rejected).
// 2. The exact same >262,144-token module passes `kon check --large-program` and `kon build --large-program`.
// 3. Duplicate `--large-program` is rejected with exit 2.
// 4. The same switch goes with --kon-opt and --fast-dev, which need no Clang for it. A program of more than 2,097,152 nodes is
//    refused in words that name the switch.
// 5. A program of 2,048 functions or more has its ownership checked on threads in every build: the image has the same bytes
//    and a mistake the same words as with KON_OWN_DEPTH=0, one thread.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [compiler, clang] = process.argv.slice(2).map(p => p && path.resolve(p));
assert.ok(compiler && clang, 'usage: node v2/compiler/tests/large_program.js KON CLANG');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-large-program-'));
const env = { ...process.env, KON_CC: clang };

function run(exe, args) {
    return spawnSync(exe, args, { env, encoding: 'utf8', timeout: 180000, windowsHide: true, maxBuffer: 16 << 20 });
}

try {
    // 28,000 tiny functions => ~308,000 tokens (> frozen 262,144 token limit), small IR & fast compile.
    const lines = [];
    const count = 28000;
    for (let i = 0; i < count; i++) {
        lines.push(`func f${i}(): i32 { return ${i % 97} }`);
    }
    lines.push(`func main(): i32 { if f0() + f${count - 1}() != ${(count - 1) % 97} { return 1 }\n return 0 }`);
    const bigFile = path.join(work, 'big_tokens.kon');
    fs.writeFileSync(bigFile, lines.join('\n') + '\n');

    // 1. Frozen default must reject >262,144 tokens.
    const defaultCheck = run(compiler, ['check', bigFile]);
    assert.notEqual(defaultCheck.status, 0, 'default kon check must reject >262,144 tokens');

    // 2. Opt-in --large-program must pass `kon check`.
    const largeCheck = run(compiler, ['check', bigFile, '--large-program']);
    assert.equal(largeCheck.status, 0, `kon check --large-program failed: ${largeCheck.stdout}${largeCheck.stderr}`);

    // 3. Duplicate --large-program rejected with exit 2.
    const dupFlag = run(compiler, ['check', bigFile, '--large-program', '--large-program']);
    assert.equal(dupFlag.status, 2, `duplicate --large-program expected exit 2, got ${dupFlag.status}`);

    // 4. Opt-in --large-program must also pass `kon build` and execute cleanly (smaller buildable >262k-token file
    //    using one function with many statements would hit backend faster; build big_tokens directly or a medium >262k token file).
    //    Use a 2-file or single-file ~270k-token program with 2,700 functions of 100 tokens? Even better: 100 functions with simple arithmetic!
    const buildLines = [];
    // Each `let vN = 1 + 2 + 3 + ...` adds ~100 tokens; 2,700 statements across 27 functions => ~275,000 tokens, tiny LLVM IR!
    for (let fn = 0; fn < 27; fn++) {
        buildLines.push(`func g${fn}(): i32 {`);
        buildLines.push(`    var s: i32 = 0`);
        for (let k = 0; k < 500; k++) {
            buildLines.push(`    s = s + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1`);
        }
        buildLines.push(`    return s`);
        buildLines.push(`}`);
    }
    buildLines.push(`func main(): i32 { if g0() + g26() != 10000 { return 1 }\n return 0 }`);
    const buildFile = path.join(work, 'big_build.kon');
    fs.writeFileSync(buildFile, buildLines.join('\n') + '\n');

    const defaultBuild = run(compiler, ['build', buildFile, '-o', path.join(work, 'fail.exe')]);
    assert.notEqual(defaultBuild.status, 0, 'default kon build must reject >262,144 tokens');

    const outExe = path.join(work, 'big_build.exe');
    const largeBuild = run(compiler, ['build', buildFile, '--large-program', '-o', outExe]);
    assert.equal(largeBuild.status, 0, `kon build --large-program failed: ${largeBuild.stdout}${largeBuild.stderr}`);

    const exec = run(outExe, []);
    assert.equal(exec.status, 0, `big_build.exe exited ${exec.status}`);

    // The same limits for Konpiler, which makes the program alone.
    const alone = { ...env, KON_CC: path.join(work, 'no-clang.exe') };
    const nodes = path.join(work, 'nodes.kon');
    const steps = Array.from({ length: 400 }, () => '    s = s + n * 3 + 1 + n + 2 + n + 3 + n + 4').join('\n');
    const turns = Array.from({ length: 340 }, (_, i) => `    all = all ^ much<${i}>(${i} + all)`).join('\n');
    fs.writeFileSync(nodes, `@wraps\nfunc much<const N: u64>(n: u64): u64 {\n    var s: u64 = N\n${steps}\n    return s\n}\n@wraps\nfunc main() {\n    var all: u64 = 1\n${turns}\n    print(all)\n}\n`);
    const tooMany = run(compiler, ['build', nodes, '--kon-opt', '-o', path.join(work, 'fail.exe')]);
    assert.notEqual(tooMany.status, 0, 'a usual build must refuse more than 2,097,152 nodes');
    assert.match(tooMany.stdout + tooMany.stderr, /limit: this program is larger than a usual build takes: build it with `--large-program`/);
    const said = [];
    for (const how of ['--fast-dev', '--kon-opt']) {
        for (const file of [buildFile, nodes]) {
            const image = path.join(work, 'alone.exe');
            const made = spawnSync(compiler, ['build', file, how, '--large-program', '-o', image], { env: alone, encoding: 'utf8', timeout: 180000, windowsHide: true });
            assert.equal(made.status, 0, `${how} --large-program: ${made.stdout}${made.stderr}`);
            const ran = run(image, []);
            assert.equal(ran.status, 0, `${how} --large-program: the program exited ${ran.status}`);
            if (file === nodes) said.push(ran.stdout);
        }
    }
    assert.ok(said[0].length > 1 && said[0] === said[1], '--fast-dev and --kon-opt disagree about a large program');

    // 6. Effect-work budget: 1023-step chain exceeds frozen 1,048,576 limit, rejected by default, accepted with --large-program.
    const chainLines = Array.from({ length: 1023 }, (_, i) =>
        `func step${i}() { ${i + 1 < 1023 ? `step${i + 1}()` : 'print(0)'} }`);
    chainLines.push('func main(): i32 { step0()\nreturn 0 }');
    const chainFile = path.join(work, 'chain_1023.kon');
    fs.writeFileSync(chainFile, chainLines.join('\n') + '\n');
    const chainDefault = run(compiler, ['check', chainFile]);
    assert.equal(chainDefault.status, 4, `expected exit 4 for 1023-chain default check, got ${chainDefault.status}`);
    assert.match(chainDefault.stdout + chainDefault.stderr, /K2-FRONTEND-001: compiler resource limit: effect-work budget exhausted/);
    const chainLarge = run(compiler, ['check', chainFile, '--large-program']);
    assert.equal(chainLarge.status, 0, `expected exit 0 for 1023-chain --large-program, got ${chainLarge.status}: ${chainLarge.stdout}${chainLarge.stderr}`);

    const body = Array.from({ length: 2200 }, (_, i) =>
        `func own${i}(n: u64): u64 {\n    var items: List<u64> = list[n]\n    items.add(${i})\n    let seen = view items\n    return seen.length\n}`);
    const entry = 'func main(): i32 { print(own0(1) + own2199(2))\nreturn 0 }\n';
    const good = path.join(work, 'threads.kon'), bad = path.join(work, 'threads_bad.kon');
    fs.writeFileSync(good, body.join('\n') + '\n' + entry);
    body[1500] = 'func own1500(items: List<u64>): u64 {\n    let moved = take items\n    return items.length\n}';
    fs.writeFileSync(bad, body.join('\n') + '\n' + entry);
    const images = [], words = [];
    for (const depth of ['0', '4']) {
        env.KON_OWN_DEPTH = depth;
        const image = path.join(work, 'threads.exe');
        const built = run(compiler, ['build', good, '--fast-dev', '-o', image]);
        assert.equal(built.status, 0, built.stdout + built.stderr);
        assert.equal(run(image, []).stdout.trim(), '4');
        images.push(fs.readFileSync(image));
        const refused = run(compiler, ['check', bad]);
        assert.equal(refused.status, 4, refused.stdout + refused.stderr);
        words.push(refused.stdout + refused.stderr);
    }
    delete env.KON_OWN_DEPTH;
    assert.ok(images[0].equals(images[1]), 'ownership on threads changed the image');
    assert.equal(words[1], words[0]);
    assert.match(words[0], /K2-OWN-001/);

    console.log('Opt-in --large-program: frozen default rejection (tokens + effect budget), --large-program check/build/run + 1023-chain, duplicate flag, --kon-opt and --fast-dev without Clang, ownership on threads PASS');
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}
