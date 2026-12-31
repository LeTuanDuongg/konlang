'use strict';
// K2-MATCH-002: nothing may follow an unguarded bare-name binding or `_` in a match.
// K2-MATCH-003: a bare name inside another pattern may not spell a variant of its enum.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
const root = path.resolve(__dirname, '../../..');
const fixtures = 'v2/compiler/tests/fixtures/match-reach/';
const work = fs.mkdtempSync(path.join(root, 'target/match-reach-'));
function run(program, args) {
    const result = spawnSync(program, args, { cwd: root, env: { ...process.env, KON_CC: clang },
        encoding: 'utf8', timeout: 120000, windowsHide: true });
    assert.ifError(result.error);
    return { status: result.status, text: result.stdout + result.stderr };
}
for (const flags of [[], ['--release']]) {
    const program = path.join(work, 'accept' + (flags.length ? '-release' : '') + '.exe');
    const built = run(kon, ['build', fixtures + 'accept.kon', '-o', program, ...flags]);
    assert.equal(built.status, 0, built.text);
    const ran = run(program, []);
    assert.equal(ran.status, 0, `accept.kon failed its check ${ran.status} ${flags}`);
}
const unreachable = 'match: an arm before this one takes every value, so this one is never reached';
const bare = spelling => `this bare name is a new binding that matches every value; write \`${spelling}\` to match the variant`;
// Bare variants are reported at the name to fix; other cases at the arm that cannot run.
const rejected = [
    ['reject-first', bare('Way.Up'), '8:9', '9:9'],
    ['reject-middle', bare('Way.Down'), '9:9', '10:9'],
    ['reject-payload', bare('Way.Count(...)'), '8:9', '9:9'],
    ['reject-view', bare('Way.Up'), '8:9', '9:9'],
    ['reject-guard-then-bare', bare('Way.Down'), '9:9', '10:9'],
    ['reject-imported', bare('ways.Way.Up'), '4:9', '5:9'],
    ['reject-generic', bare('Slot.Empty'), '7:9', '8:9'],
    ['reject-after-binding', unreachable, '9:9', '8:9'],
    ['reject-after-wildcard', unreachable, '10:9', '9:9'],
    ['reject-option', unreachable, '4:9', '3:9'],
];
for (const [name, message, at, related] of rejected) {
    const { status, text } = run(kon, ['check', fixtures + name + '.kon']);
    assert.equal(status, 3, name + ': ' + text);
    const lines = text.trim().split(/\r?\n/).filter(line => !line.startsWith('hint: '));
    assert.equal(lines.length, 2, text);
    assert.ok(lines[0].startsWith(`K2-MATCH-002: ${message} at `) && lines[0].endsWith(`${name}.kon:${at}`), text);
    assert.ok(lines[1].startsWith('K2-RELATED: ') && lines[1].endsWith(`${name}.kon:${related}`), text);
}
// In a `let ... else` the `else` is what never runs, and the message says so.
{
    const { status, text } = run(kon, ['check', fixtures + 'reject-let-else.kon']);
    assert.equal(status, 3, text);
    assert.match(text, /^K2-FRONTEND-001: syntax: the name `Up` takes every value, so this `else` would never run at .*reject-let-else\.kon:7:9\r?\n/);
}
const nested = [
    ['nested-option', 'Way.Up', '8:14'],
    ['nested-tuple', 'Way.Down', '9:10'],
    ['nested-deep', 'Way.Count(...)', '11:29'],
    ['nested-if', 'Way.Up', '7:13'],
    ['nested-let-else', 'Way.Up', '7:14'],
    ['nested-generic', 'Way.Down', '8:14'],
];
for (const [name, spelling, at] of nested) {
    const { status, text } = run(kon, ['check', fixtures + name + '.kon']);
    assert.equal(status, 3, name + ': ' + text);
    const lines = text.trim().split(/\r?\n/);
    assert.equal(lines.length, 1, text);
    assert.ok(lines[0].startsWith(`K2-MATCH-003: ${bare(spelling)} at `) && lines[0].endsWith(`${name}.kon:${at}`), text);
}
fs.rmSync(work, { recursive: true, force: true });
console.log(`match reachability: accepted forms run at O0/O2, ${rejected.length} pinned K2-MATCH-002, one useless else and ${nested.length} K2-MATCH-003 rejections passed`);
