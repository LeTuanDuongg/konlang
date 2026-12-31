'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.argv.length, 4, 'usage: arena_string_length.js KON CLANG');
const [kon, clang] = process.argv.slice(2).map(value => path.resolve(value));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/arena-view-'));
const fixture = path.join(__dirname, 'fixtures/arena-view/arena-string-length.kon');
const source = fs.readFileSync(fixture, 'utf8');
function run(program, args, status = 0) {
    const result = spawnSync(program, args, { cwd: root, encoding: 'utf8', timeout: 60000,
        env: { ...process.env, KON_CC: clang }, windowsHide: true });
    assert.ifError(result.error);
    const text = result.stdout + result.stderr;
    if (status === 'trap') assert(result.signal || result.status !== 0);
    else assert.equal(result.status, status, text);
    return text;
}
function variant(name, change) {
    const file = path.join(work, name + '.kon');
    const modified = change(source);
    assert.notEqual(source, modified);
    fs.writeFileSync(file, modified);
    return file;
}
const outside = variant('outside', s => s.replace('next[0]', 'next[1]'));
for (const flags of [[], ['--release', '--debug-traps']]) {
    const exe = path.join(work, process.platform === 'win32' ? 'test.exe' : 'test');
    run(kon, ['build', fixture, '-o', exe, ...flags]);
    run(exe, []);
    run(kon, ['build', outside, '-o', exe, ...flags]);
    assert.match(run(exe, [], 'trap'), /trap: index out of bounds at .*outside\.kon:17\b/);
}
for (const [name, statement, code] of [
    ['reset', 'arena.reset()', 'K2-BORROW-001'],
    ['mutate', 'let item = edit items[0]', 'K2-BORROW-002'],
]) {
    const file = variant(name, s => s.replace('    var total', '    ' + statement + '\n    var total'));
    assert.match(run(kon, ['check', file], 4), new RegExp(code + ':[^\\n]*' + name + '\\.kon:9:\\d+'));
}
console.log('FrameArena<String>: read, reset, reuse, bounds and refused changes passed');
