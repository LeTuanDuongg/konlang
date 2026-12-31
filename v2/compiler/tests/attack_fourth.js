'use strict';
// Pins the fixes for attack round 4, 2026-12-22, the first by Gemini (docs/v3/security/attack-2026-12-22): edit-binding
// chains, exported runtime names, hot reload of a Box field, kon ai-prove's contract kinds, stacked effect contracts,
// taint through reassigned function values and closures, the capability sandbox, and u64 range bounds.
// Every program in v2/ownership/tests/attack4/ says what must happen to it on its first lines:
//   // expect: reject K2-CODE[ text]   `kon check` refuses it with that code (and text)
//   // expect: trap text                it builds, and running it stops with that text (a --release or --max-perf
//                                       build, which has no trap reporter, stops with no output)
//   // expect: run out                  it builds and runs to exit 0, printing `out` (\n for a new line)
//   // expect: prove                    `kon ai-prove FILE NAME` gives each `// prove: NAME STATUS` line's status
//   // expect: hot V1 V2                V1 and V2 (paths in the folder) are hot-reload libraries; the program is a host
//                                       that loads V1 as hot_v1.dll, then V2 as hot_v2.dll. It is built with the C
//                                       runtime (v2/lib/hot_reload.c) and with the Kon one (runtime/hot_reload.o
//                                       beside the compiler), and must exit 0 printing 1, then 0.
//   // flags: ...                       extra flags (a program may have several `flags` lines: one build each; a refused
//                                       program is checked with the first)
// Packages for --safe-only and --capabilities live in attack4/build/deps/; paths in flags are from the tree's root.
// usage: node v2/compiler/tests/attack_fourth.js KON CLANG [Z3]
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const [kon, clang, z3] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: attack_fourth.js KON CLANG [Z3]');
const env = { ...process.env, KON_CC: clang };
const z3Path = z3 ?? path.join(root, 'target/tools/z3/bin/z3' + (process.platform === 'win32' ? '.exe' : ''));
if (fs.existsSync(z3Path)) env.KON_Z3 = z3Path;
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/attack-fourth-'));
function run(exe, args, cwd = root, timeout = 180000) {
    const result = spawnSync(exe, args, { cwd, env, encoding: 'utf8', timeout, windowsHide: true });
    assert.ifError(result.error);
    return { status: result.status, text: (result.stdout + result.stderr).replace(/\r\n/g, '\n') };
}
const folder = path.join(root, 'v2/ownership/tests/attack4');
const counts = { reject: 0, trap: 0, run: 0, prove: 0, hot: 0 };
let checks = 0;
// Every program is tried, and each that fails is named, so a run with an older compiler shows which findings it has.
const failed = [];
for (const name of fs.readdirSync(folder).filter(n => n.endsWith('.kon')).sort()) {
    try { pin(name); } catch (error) { failed.push(`${name}: ${String(error.message).split('\n')[0]}`); }
}
function pin(name) {
    const file = path.join(folder, name);
    const source = fs.readFileSync(file, 'utf8');
    const expect = /^\/\/ expect: (reject|trap|run|prove|hot) ?(.*)$/m.exec(source);
    assert.ok(expect, `${name}: no "// expect:" line`);
    const [, kind, detail] = expect;
    const builds = [...source.matchAll(/^\/\/ flags:(.*)$/gm)].map(m => m[1].trim().split(/\s+/).filter(Boolean));
    if (builds.length === 0) builds.push([]);
    counts[kind]++;
    if (kind === 'reject') {
        const result = run(kon, ['check', file, ...builds[0]]);
        assert.notEqual(result.status, 0, `${name} must be rejected: ${result.text}`);
        const [code, ...words] = detail.split(' ');
        assert.match(result.text, new RegExp(`${code}:`), `${name}: ${result.text}`);
        if (words.length) assert.ok(result.text.includes(words.join(' ')), `${name}: expected "${words.join(' ')}": ${result.text}`);
        checks++;
        return;
    }
    if (kind === 'prove') {
        const goals = [...source.matchAll(/^\/\/ prove: (\S+) (\S+)$/gm)];
        assert.ok(goals.length > 0, `${name}: no "// prove:" line`);
        assert.ok(env.KON_Z3, `${name}: kon ai-prove needs z3 (${z3Path})`);
        for (const [, fn, status] of goals) {
            const result = run(kon, ['ai-prove', file, fn]);
            const line = /^\{"function":.*$/m.exec(result.text);
            assert.ok(line, `${name} ${fn}: ${result.text}`);
            assert.equal(JSON.parse(line[0].replace(/,?\s*$/, '')).status, status, `${name} ${fn}: ${result.text}`);
            assert.equal(result.status, status === 'proved' ? 0 : 1, `${name} ${fn}: ${result.text}`);
            checks++;
        }
        return;
    }
    if (kind === 'hot') {
        const [v1, v2] = detail.split(' ').map(p => path.join(folder, p));
        const where = fs.mkdtempSync(path.join(work, 'hot-'));
        for (const [library, dll] of [[v1, 'hot_v1.dll'], [v2, 'hot_v2.dll']]) {
            const result = run(kon, ['build', library, '--hot-reload', '-o', path.join(where, dll)]);
            assert.equal(result.status, 0, `${name} ${dll}: ${result.text}`);
        }
        const runtime = path.join(path.dirname(kon), 'runtime');
        const hosts = [['C runtime', [path.join(root, 'v2/lib/hot_reload.c'), path.join(root, 'v2/lib/tweak.c'), path.join(root, 'v2/lib/sys.c')], []],
            ['Kon runtime', [path.join(runtime, 'hot_reload.o'), path.join(runtime, 'tweak.o')], ['--kon-opt']]];
        for (const [label, links, flags] of hosts) {
            const host = path.join(where, 'host.exe');
            let result = run(kon, ['build', file, '-o', host, ...flags, '--link', ...links]);
            assert.equal(result.status, 0, `${name} (${label}): ${result.text}`);
            result = run(host, [], where, 30000);
            assert.equal(result.status, 0, `${name} (${label}) must end normally: ${result.status} ${result.text}`);
            assert.equal(result.text, '1\n0\n', `${name} (${label})`);
            checks++;
        }
        return;
    }
    for (const flags of builds) {
        const exe = path.join(work, name.replace(/\.kon$/, '') + '.exe');
        let result = run(kon, ['build', file, '-o', exe, ...flags]);
        assert.equal(result.status, 0, `${name} ${flags.join(' ')}: ${result.text}`);
        result = run(exe, [], work, 30000);
        if (kind === 'trap') {
            assert.notEqual(result.status, 0, `${name} ${flags.join(' ')} must stop: ${result.text}`);
            // A --release or --max-perf build has no trap reporter (J2): its trap is the exit status alone.
            const bare = (flags.includes('--release') || flags.includes('--max-perf')) && !flags.includes('--debug-traps');
            if (bare) assert.equal(result.text, '', `${name} ${flags.join(' ')}: a bare trap prints nothing`);
            else assert.ok(result.text.includes(detail), `${name} ${flags.join(' ')}: expected "${detail}": ${result.text}`);
        } else {
            assert.equal(result.status, 0, `${name} ${flags.join(' ')}: ${result.text}`);
            assert.equal(result.text, detail.replace(/\\n/g, '\n'), `${name} ${flags.join(' ')}`);
        }
        checks++;
    }
}
fs.rmSync(work, { recursive: true, force: true });
if (failed.length > 0) {
    for (const line of failed) console.error(`FAIL ${line}`);
    console.error(`attack fourth: ${failed.length} programs failed`);
    process.exit(1);
}
console.log(`attack fourth: ${counts.reject} programs refused, ${counts.trap} stopped when run, ${counts.run} legal neighbours run, ` +
    `${counts.prove} proved or refuted by kon ai-prove, ${counts.hot} hot reload host (${checks} checks)`);
