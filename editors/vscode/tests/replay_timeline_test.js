'use strict';
// node editors/vscode/tests/replay_timeline_test.js [KON CLANG]
// The table rows, and with a compiler the timeline over a real trace of a failing game.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const timeline = require('../replay_timeline');

const rows = timeline.compare({ a: 1, list: [5, 6] }, { a: 2, list: [5], b: true });
assert.deepEqual(rows.map(r => [r.name, r.value, r.before, r.change]), [
  ['a', '2', '1', 'changed'], ['list[0]', '5', '', ''], ['b', 'true', '', 'new'], ['list[1]', '', '6', 'gone'],
]);
assert.ok(timeline.compare(undefined, { a: 1 }).every(r => r.change === ''), 'the first tick marks nothing');
assert.match(timeline.html('abc'), /script-src 'nonce-abc'/);
assert.doesNotMatch(timeline.html('abc'), /innerHTML/);

(async () => {
  if (process.argv.length < 4) { console.log('replay timeline: rows PASS (no compiler given)'); return; }
  const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-timeline-'));
  fs.writeFileSync(path.join(work, 'game.kon'), `struct World {
    total: u64
    marks: List<u64>
}
func step(w: edit World, tick: u64) {
    w.total = w.total + tick
    if tick % 2 == 0 { w.marks.add(tick) }
    if tick == 5 {
        let gone = w.marks[99]
        print(gone)
    }
}
func main(): i32 {
    var w = World { total: 0, marks: list[] }
    for t in 0..10 { step(edit w, t as u64) }
    return 0
}
`);
  const game = path.join(work, process.platform === 'win32' ? 'game.exe' : 'game');
  const env = { ...process.env, KON_CC: clang };
  const built = spawnSync(kon, ['build', 'game.kon', '-o', game, '--trace-failure'], { cwd: work, env, encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout + built.stderr);
  assert.notEqual(spawnSync(game, [], { cwd: work, encoding: 'utf8' }).status, 0, 'the game must fail');
  const trace = path.join(work, 'kon-failure.ktr');
  const end = await timeline.replay(kon, trace, null);
  assert.equal(end.tick, 5);
  const cache = new Map();
  const two = await timeline.view(kon, trace, 2, cache);
  assert.equal(two.stopped, 'tick end');
  assert.deepEqual(two.state.map(r => [r.name, r.value, r.change]), [
    ['total', '3', 'changed'], ['marks[0]', '0', ''], ['marks[1]', '2', 'new'],
  ]);
  assert.match(two.frames[0].title, /^step {2}game\.kon:\d+$/);
  assert.equal(cache.size, 2, 'the tick before is kept');
  const first = await timeline.view(kon, trace, 0, cache);
  assert.ok(first.state.every(r => r.change === ''));
  const failed = await timeline.view(kon, trace, 5, cache);
  assert.equal(failed.stopped, 'failure');
  await assert.rejects(timeline.replay(kon, trace, 99), /ends in tick 5/);
  await assert.rejects(timeline.replay(kon, path.join(work, 'none.ktr'), null), /cannot read/);
  fs.rmSync(work, { recursive: true, force: true });
  console.log('replay timeline: rows, ticks 0, 2 and 5 of a real trace, and two errors PASS');
})().catch(error => { console.error(error); process.exit(1); });
