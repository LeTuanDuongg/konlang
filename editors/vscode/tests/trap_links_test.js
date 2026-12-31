// usage: node editors/vscode/tests/trap_links_test.js
const assert = require('assert');
const path = require('path');
const { placeIn, candidates } = require('../trap_links');

const line = 'trap: index out of bounds at src/deep/in.kon:12';
const place = placeIn(line);
assert.deepStrictEqual([place.file, place.line], ['src/deep/in.kon', 12]);
assert.strictEqual(line.slice(place.start, place.start + place.length), 'src/deep/in.kon:12');
assert.strictEqual(placeIn('  Counter.bump at ../lib/đếm số.kon:7\r').file, '../lib/đếm số.kon');
assert.strictEqual(placeIn('  at at std/map.kon:40').file, 'std/map.kon');
// A compile error has a column and its own handling; other text is no place.
for (const other of ['K2-TYPE-002: type at a.kon:7:13', 'look at src/a.kon:3', 'trap: index out of bounds', '']) assert.strictEqual(placeIn(other), null, other);

const folder = path.resolve('/work/game'), compiler = path.resolve('/kon/bin/kon.exe'), unpacked = path.resolve('/data/toolchain/abc');
assert.deepStrictEqual(candidates('src/a.kon', [folder], compiler, [unpacked]), [path.join(folder, 'src/a.kon')]);
assert.deepStrictEqual(candidates('std/map.kon', [folder], compiler, [unpacked]),
  [path.join(folder, 'std/map.kon'), path.resolve('/kon/bin/std/map.kon'), path.resolve('/kon/std/map.kon'), path.join(unpacked, 'std/map.kon')]);
assert.deepStrictEqual(candidates('std/map.kon', [], 'kon', []), []);
assert.deepStrictEqual(candidates(path.join(folder, 'a.kon'), [], 'kon', []), [path.join(folder, 'a.kon')]);
console.log('trap links: passed');
