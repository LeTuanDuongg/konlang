'use strict';
// Pins the fixes for the third attack, 2026-12-21 (docs/v3/security/attack-2026-12-21): contracts and range types,
// scoped regions, struct metadata while compiling, and the features added since the second attack.
// Every program in v2/ownership/tests/attack3/ says what must happen to it on its first lines:
//   // expect: reject K2-CODE[ text]   `kon check` refuses it with that code (and text)
//   // expect: trap text                it builds, and running it stops with that text
//   // expect: run out                  it builds and runs to exit 0, printing `out` (\n for a new line)
//   // flags: ...                       extra flags (a program may have several `flags` lines: one build each; a refused
//                                       program is checked with the first, as in `--strict-taint`)
// usage: node v2/compiler/tests/attack_third.js KON CLANG
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: attack_third.js KON CLANG');
const env = { ...process.env, KON_CC: clang };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/attack-third-'));
function run(exe, args, cwd = root, timeout = 180000) {
    const result = spawnSync(exe, args, { cwd, env, encoding: 'utf8', timeout, windowsHide: true });
    assert.ifError(result.error);
    return { status: result.status, text: (result.stdout + result.stderr).replace(/\r\n/g, '\n') };
}
const folder = path.join(root, 'v2/ownership/tests/attack3');
const counts = { reject: 0, trap: 0, run: 0 };
let checks = 0;
for (const name of fs.readdirSync(folder).filter(n => n.endsWith('.kon')).sort()) {
    const file = path.join(folder, name);
    const source = fs.readFileSync(file, 'utf8');
    const expect = /^\/\/ expect: (reject|trap|run) ?(.*)$/m.exec(source);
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
        continue;
    }
    for (const flags of builds) {
        const exe = path.join(work, name.replace(/\.kon$/, '') + '.exe');
        let result = run(kon, ['build', file, '-o', exe, ...flags]);
        assert.equal(result.status, 0, `${name} ${flags.join(' ')}: ${result.text}`);
        result = run(exe, [], work, 30000);
        if (kind === 'trap') {
            assert.notEqual(result.status, 0, `${name} ${flags.join(' ')} must stop: ${result.text}`);
            assert.ok(result.text.includes(detail), `${name} ${flags.join(' ')}: expected "${detail}": ${result.text}`);
        } else {
            assert.equal(result.status, 0, `${name} ${flags.join(' ')}: ${result.text}`);
            assert.equal(result.text, detail.replace(/\\n/g, '\n'), `${name} ${flags.join(' ')}`);
        }
        checks++;
    }
}
fs.rmSync(work, { recursive: true, force: true });
console.log(`attack third: ${counts.reject} programs refused, ${counts.trap} stopped when run, ${counts.run} legal neighbours run (${checks} checks)`);
