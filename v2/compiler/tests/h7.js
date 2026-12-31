'use strict';
// H7 frame scratch scopes and the edit-parameter escape rule they rely on (docs/v3/roadmap/TRACK_H_REALTIME.md).
// usage: node v2/compiler/tests/h7.js COMPILER OWN_EMIT CLANG
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

assert.equal(process.argv.length, 5, 'usage: node v2/compiler/tests/h7.js COMPILER OWN_EMIT CLANG');
const [kon, emitter, clang] = process.argv.slice(2).map(value => path.resolve(value));
const root = path.resolve(__dirname, '../../..');
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/h7');
const suffix = process.platform === 'win32' ? '.exe' : '';
const work = fs.mkdtempSync(path.join(root, 'target/h7-'));
const env = { ...process.env, KON_CC: clang };
const run = (program, args) => spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 300_000, windowsHide: true, maxBuffer: 64 << 20 });

// A borrow written through an edit parameter is rejected like a returned one, in functions and scratch bodies.
for (const [name, at] of [['edit-param-escape', '2:61'], ['scratch-escape', '8:89']]) {
    const result = run(kon, ['build', path.join(fixtures, name + '.kon'), '-o', path.join(work, name + suffix)]);
    assert.notEqual(result.status, 0, name + ' was accepted');
    const text = result.stdout + result.stderr;
    assert.ok(text.includes('K2-BORROW-003: ') && text.includes(`${name}.kon:${at}`), `${name}:\n${text}`);
}

// Per-frame particle scratch: @noalloc, ASan, and the same allocation count for 1 and 1000 frames.
const source = fs.readFileSync(path.join(fixtures, 'particles.kon'), 'utf8');
const relative = [];
for (const frames of [1, 1000]) {
    const file = path.join(work, `particles-${frames}.kon`);
    fs.writeFileSync(file, source.replaceAll('FRAMES', String(frames)));
    relative.push(path.relative(root, file));
}
let result = run(kon, ['build', path.join(root, relative[1]), '-o', path.join(work, 'particles' + suffix), '--release']);
assert.equal(result.status, 0, result.stdout + result.stderr);
assert.equal(run(path.join(work, 'particles' + suffix), []).status, 0, 'particles');
result = run(process.execPath, [path.join(root, 'benchmarks/v3/core/tools/acct_run.js'), emitter, clang, '--debug', ...relative]);
assert.equal(result.status, 0, result.stdout + result.stderr);
const rows = [...result.stdout.matchAll(/particles-(\d+)\s+exit 0 allocs=(\d+) frees=\d+ live_blocks=0 live_bytes=0 peak=\S+ heap_calls=(\d+)/g)];
assert.equal(rows.length, 2, result.stdout);
assert.equal(rows[0][3], rows[1][3], 'heap calls must not grow with the number of scratch frames');
result = run(process.execPath, [path.join(root, 'benchmarks/v3/core/tools/asan_run.js'), emitter, clang, relative[1]]);
assert.match(result.stdout, /ASan programs: 1 passed, 0 failed/, result.stdout + result.stderr);

fs.rmSync(work, { recursive: true, force: true });
console.log(`H7 scratch: 2 escape rejections pinned; 1 and 1000 particle frames both made ${rows[0][3]} heap call(s); ASan clean`);
