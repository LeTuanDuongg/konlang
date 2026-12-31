'use strict';
// Pins the fixes for attack round 6, 2026-12-23, by Gemini (docs/v3/security/attack-2026-12-23-gemini-r6): borrows kept by a
// closure that took a reference, saves that say a Box is empty or ask nothing of a `where`, taint through a name for a
// place, `..old` of a @no_drop struct, and the race detector on the stores of @cached functions.
// The programs of findings 34 to 38 and 40 are here too: `text-*` is a `view str` that became a `str` and lost its loan (38), `box-*` a `Box<dyn I>` changed
// by one of its functions while something of it was lent (40).
// spec: 2.1/a-str-lives-as-long-as-the-program
// Every program in v2/ownership/tests/attack6/ and v2/compiler/tests/fixtures/attack6/ says what must happen to it on its first lines, as in attack_fourth.js:
//   // expect: reject K2-CODE[ text]   `kon check` refuses it with that code (and text)
//   // expect: run out                  it builds and runs to exit 0, printing `out` (\n for a new line)
//   // flags: ...                       extra flags (a program may have several `flags` lines: one build each; a refused
//                                       program is checked with the first)
// usage: node v2/compiler/tests/attack_sixth.js KON CLANG
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: attack_sixth.js KON CLANG');
const env = { ...process.env, KON_CC: clang };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/attack-sixth-'));
function run(exe, args, cwd = root, timeout = 180000) {
    const result = spawnSync(exe, args, { cwd, env, encoding: 'utf8', timeout, windowsHide: true });
    assert.ifError(result.error);
    return { status: result.status, text: (result.stdout + result.stderr).replace(/\r\n/g, '\n') };
}
const folders = ['v2/ownership/tests/attack6', 'v2/compiler/tests/fixtures/attack6'].map(f => path.join(root, f));
const counts = { reject: 0, run: 0 };
let checks = 0;
// The programs whose message gives the hint that mended.txt follows.
const hinted = [];
// Every program is tried, and each that fails is named, so a run with an older compiler shows which findings it has.
const failed = [];
for (const folder of folders) {
    for (const name of fs.readdirSync(folder).filter(n => n.endsWith('.kon')).sort()) {
        try { pin(folder, name); } catch (error) { failed.push(`${name}: ${String(error.message).split('\n')[0]}`); }
    }
}
function pin(folder, name) {
    const file = path.join(folder, name);
    const source = fs.readFileSync(file, 'utf8');
    const expect = /^\/\/ expect: (reject|run) ?(.*)$/m.exec(source);
    assert.ok(expect, `${name}: no "// expect:" line`);
    const [, kind, detail] = expect;
    const builds = [...source.matchAll(/^\/\/ flags:(.*)$/gm)].map(m => m[1].trim().split(/\s+/).filter(Boolean));
    if (builds.length === 0) builds.push([]);
    counts[kind]++;
    if (kind === 'reject') {
        const result = run(kon, ['check', file, ...builds[0]]);
        assert.notEqual(result.status, 0, `${name} must be rejected: ${result.text}`);
        const [code, ...words] = detail.split(' ');
        if (result.text.includes('is text of the program itself')) hinted.push(name.replace(/\.kon$/, ''));
        assert.match(result.text, new RegExp(`${code}:`), `${name}: ${result.text}`);
        if (words.length) assert.ok(result.text.includes(words.join(' ')), `${name}: expected "${words.join(' ')}": ${result.text}`);
        checks++;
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
// The hint for a `view str` kept as a `str` has to lead to a program that is taken (mended.txt). Where the bytes still go too
// early, the borrow itself has to be named next, and the same program with the uses first is taken.
const LET_GO = '    eat(take text)\n';
const mended = fs.readFileSync(path.join(root, 'v2/compiler/tests/fixtures/attack6/mended.txt'), 'utf8').replace(/\r\n/g, '\n').split('\n== ').slice(1);
let followed = 0;
function follow(name, way, lines) {
    const from = folders.map(f => path.join(f, `${name}.kon`)).find(f => fs.existsSync(f));
    assert.ok(from, 'no such program');
    let source = fs.readFileSync(from, 'utf8').replace(/\r\n/g, '\n');
    for (const line of lines) {
        const [old, next] = line.split(' ==> ');
        assert.equal(source.split(old).length, 2, `"${old}" has to stand there once`);
        source = source.replace(old, () => next);
    }
    // Beside the program, so that its imports are found.
    const file = path.join(path.dirname(from), `$mended-${process.pid}.kon`);
    const check = text => { fs.writeFileSync(file, text); return run(kon, ['check', file]); };
    try {
        let result = check(source);
        if (way === 'view str' && source.includes(LET_GO)) {
            assert.match(result.text, /^K2-BORROW-001:/, result.text);
            const end = source.lastIndexOf(source.endsWith('    return 0\n}\n') ? '    return 0\n}' : '}');
            source = source.slice(0, end) + LET_GO + source.slice(end);
            result = check(source.replace(LET_GO, ''));
        }
        assert.equal(result.status, 0, result.text);
    } finally { fs.rmSync(file, { force: true }); }
    followed++;
    checks++;
}
const advised = new Set();
for (const part of mended) {
    const [head, ...lines] = part.split('\n').filter(Boolean);
    const [name, way] = head.split(': ');
    advised.add(name);
    try { follow(name, way, lines); } catch (error) { failed.push(`${name}, mended with ${way}: ${String(error.message).split('\n')[0]}`); }
}
for (const name of hinted) if (!advised.has(name)) failed.push(`${name}: mended.txt does not follow its hint`);
fs.rmSync(work, { recursive: true, force: true });
if (failed.length > 0) {
    for (const line of failed) console.error(`FAIL ${line}`);
    console.error(`attack sixth: ${failed.length} programs failed`);
    process.exit(1);
}
console.log(`attack sixth: ${counts.reject} programs refused, ${counts.run} legal neighbours run, ${followed} hints followed (${checks} checks)`);
