'use strict';

// node v2/compiler/tests/profile_folded.js KON
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

assert.ok(process.argv.length >= 3, 'usage: profile_folded.js KON');
const kon = path.resolve(process.argv[2]);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-folded-'));
const event = (ph, name, ts, tid = 1) => ({ ph, name, ts, pid: 1, tid });
const trace = path.join(work, 'trace.json');
// main(0..100) calls step twice (10..30, 40..70), the second calls hit (50..60); another thread runs work in between.
fs.writeFileSync(trace, JSON.stringify({ traceEvents: [
    event('B', 'main', 0), event('B', 'step', 10), event('B', 'work', 15, 2), event('E', 'step', 30),
    event('B', 'step', 40), event('E', 'work', 45, 2), event('B', 'hit', 50), event('E', 'hit', 60),
    event('E', 'step', 70), event('E', 'main', 100),
] }));
const r = spawnSync(kon, ['profile', 'folded', trace], { encoding: 'utf8', windowsHide: true });
assert.equal(r.status, 0, r.stdout + r.stderr);
assert.deepEqual(r.stdout.trim().split(/\r?\n/).sort(), ['main 50', 'main;step 40', 'main;step;hit 10', 'work 30']);
fs.writeFileSync(trace, '{"functions":[]}');
assert.equal(spawnSync(kon, ['profile', 'folded', trace]).status, 2);
fs.rmSync(work, { recursive: true, force: true });
console.log('profile folded: nested stacks, self time and two threads');
