'use strict';
// H1 @noalloc with the E1 @pure / @deterministic contracts (docs/v3/roadmap/TRACK_H_REALTIME.md).
// usage: node v2/compiler/tests/contracts.js COMPILER OWN_EMIT CLANG
// spec: 26.48/noalloc-function-it-and-everything-it-calls, 26.48/pure-function-it-and-everything-it-calls
// spec: 26.48/deterministic-function-the-same-input-gives-the
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

assert.equal(process.argv.length, 5, 'usage: node v2/compiler/tests/contracts.js COMPILER OWN_EMIT CLANG');
const [kon, emitter, clang] = process.argv.slice(2).map(value => path.resolve(value));
const root = path.resolve(__dirname, '../../..');
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/contracts');
const suffix = process.platform === 'win32' ? '.exe' : '';
const work = fs.mkdtempSync(path.join(root, 'target/contracts-'));
const env = { ...process.env, KON_CC: clang };

function run(program, args) {
    return spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 300_000, windowsHide: true, maxBuffer: 64 << 20 });
}
function build(name, file = path.join(fixtures, name + '.kon')) {
    return run(kon, ['build', file, '-o', path.join(work, name + suffix)]);
}

// Contracts that hold build and run.
let result = build('accepted');
assert.equal(result.status, 0, result.stdout + result.stderr);
assert.equal(run(path.join(work, 'accepted' + suffix), []).status, 0, 'accepted');

// Rejections name the contract, the effect, the offending site and every call on the way.
const rejected = [
    ['noalloc-chain', '@noalloc function tick reaches heap allocation', '4:5', ['level1', 'level2', 'level3', 'add']],
    ['noalloc-io', '@noalloc function report reaches I/O', '4:5', ['print']],
    ['noalloc-extern', '@noalloc function poll reaches an unverified effect', '6:21', ['mystery']],
    ['deterministic-clock', '@deterministic function stamp reaches clock', '6:21', ['kon_sys_monotonic_ms']],
    ['pure-hardware', '@pure function halt reaches a hardware operation', '6:14', ['kon_cpu_pause']],
    ['method', '@noalloc function history reaches heap allocation', '10:31', []],
];
for (const [name, message, at, chain] of rejected) {
    result = build(name);
    assert.equal(result.status, 4, `${name}: exit ${result.status}\n${result.stdout}${result.stderr}`);
    const text = result.stdout + result.stderr;
    assert.ok(text.includes(`K2-EFFECT-001: ${message} at `) && text.includes(`${name}.kon:${at}`), `${name}:\n${text}`);
    const related = [...text.matchAll(/K2-RELATED: calls (\S+) at /g)].map(match => match[1]);
    assert.deepEqual(related, chain, `${name} chain`);
}
result = build('arguments');
assert.notEqual(result.status, 0);
assert.match(result.stdout + result.stderr, /K2-ATTR-001: .*arguments\.kon:2:1/);

// Zero allocations inside the @noalloc entry points: 1 and 120 ticks allocate the same, all in setup.
const source = fs.readFileSync(path.join(fixtures, 'collision.kon'), 'utf8');
const relative = [];
for (const ticks of [1, 120]) {
    const file = path.join(work, `collision-${ticks}.kon`);
    fs.writeFileSync(file, source.replaceAll('TICKS', String(ticks)));
    relative.push(path.relative(root, file));
}
result = run(process.execPath, [path.join(root, 'benchmarks/v3/core/tools/acct_run.js'), emitter, clang, '--debug', ...relative]);
assert.equal(result.status, 0, result.stdout + result.stderr);
const rows = [...result.stdout.matchAll(/collision-(\d+)\s+exit 0 allocs=(\d+) frees=(\d+) live_blocks=0 live_bytes=0/g)];
assert.equal(rows.length, 2, result.stdout);
assert.equal(rows[0][2], rows[1][2], 'allocation count must not grow with the number of @noalloc ticks');

fs.rmSync(work, { recursive: true, force: true });
console.log(`H1/E1 contracts: accepted program ran; ${rejected.length + 1} rejections pinned with call chains; ` +
    `1 and 120 collision ticks both made ${rows[0][2]} allocations, zero live blocks`);
