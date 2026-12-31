'use strict';
// Pins the fixes for attack round 5, 2026-12-22, by Gemini (docs/v3/security/attack-2026-12-22-gemini-r5): edits kept in
// by-value parameters, link names, vacuous proofs of functions that call each other, derive(Flat) of range types and of
// structs with an `@invariant`, time that wraps, and the mailbox of an actor that was given up.
// Findings 21 and 22 (a cached unit that skipped --capabilities and effect contracts) are pinned by cache_attack.js.
// Every program in v2/ownership/tests/attack5/ says what must happen to it on its first lines, as in attack_fourth.js:
//   // expect: reject K2-CODE[ text]   `kon check` refuses it with that code (and text)
//   // expect: run out                  it builds and runs to exit 0, printing `out` (\n for a new line)
//   // expect: prove                    `kon ai-prove FILE NAME` gives each `// prove: NAME STATUS` line's status
//   // flags: ...                       extra flags (a program may have several `flags` lines: one build each; a refused
//                                       program is checked with the first)
// usage: node v2/compiler/tests/attack_fifth.js KON CLANG [Z3]
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const [kon, clang, z3] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: attack_fifth.js KON CLANG [Z3]');
const env = { ...process.env, KON_CC: clang };
const z3Path = z3 ?? path.join(root, 'target/tools/z3/bin/z3' + (process.platform === 'win32' ? '.exe' : ''));
if (fs.existsSync(z3Path)) env.KON_Z3 = z3Path;
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/attack-fifth-'));
function run(exe, args, cwd = root, timeout = 180000) {
    const result = spawnSync(exe, args, { cwd, env, encoding: 'utf8', timeout, windowsHide: true });
    assert.ifError(result.error);
    return { status: result.status, text: (result.stdout + result.stderr).replace(/\r\n/g, '\n') };
}
const folder = path.join(root, 'v2/ownership/tests/attack5');
const counts = { reject: 0, run: 0, prove: 0 };
let checks = 0;
// Every program is tried, and each that fails is named, so a run with an older compiler shows which findings it has.
const failed = [];
for (const name of fs.readdirSync(folder).filter(n => n.endsWith('.kon')).sort()) {
    try { pin(name); } catch (error) { failed.push(`${name}: ${String(error.message).split('\n')[0]}`); }
}
function pin(name) {
    const file = path.join(folder, name);
    const source = fs.readFileSync(file, 'utf8');
    const expect = /^\/\/ expect: (reject|run|prove) ?(.*)$/m.exec(source);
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
    for (const flags of builds) {
        const exe = path.join(work, name.replace(/\.kon$/, '') + '.exe');
        let result = run(kon, ['build', file, '-o', exe, ...flags]);
        assert.equal(result.status, 0, `${name} ${flags.join(' ')}: ${result.text}`);
        result = run(exe, [], work, 30000);
        assert.equal(result.status, 0, `${name} ${flags.join(' ')}: ${result.text}`);
        assert.equal(result.text, detail.replace(/\\n/g, '\n'), `${name} ${flags.join(' ')}`);
        checks++;
    }
}
// `kon test --explore` starts the program it built when the source is named with forward slashes.
try {
    fs.mkdirSync(path.join(work, 'sub'));
    fs.writeFileSync(path.join(work, 'sub/fixed.kon'), fs.readFileSync(path.join(root, 'v2/compiler/tests/fixtures/explore/fixed.kon'), 'utf8')
        .replaceAll('../../../../lib/', 'std/'));
    const result = run(kon, ['test', '--explore', '5', 'sub/fixed.kon'], work);
    assert.equal(result.status, 0, result.text);
    checks++;
} catch (error) { failed.push(`explore sub/fixed.kon: ${String(error.message).split('\n')[0]}`); }
fs.rmSync(work, { recursive: true, force: true });
if (failed.length > 0) {
    for (const line of failed) console.error(`FAIL ${line}`);
    console.error(`attack fifth: ${failed.length} programs failed`);
    process.exit(1);
}
console.log(`attack fifth: ${counts.reject} programs refused, ${counts.run} legal neighbours run, ` +
    `${counts.prove} file proved or refuted by kon ai-prove (${checks} checks)`);
