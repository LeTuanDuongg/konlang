// usage: node editors/vscode/tests/kon_errors_test.js
const assert = require('assert');
const { parseErrors, withoutRepeats, chooseCompiler } = require('../kon_errors');

const moved = parseErrors([
  'warning from something else',
  'K2-OWN-001: value was moved or is not initialized at \\\\?\\C:\\dự án\\game.kon:4:11',
  '',
  'K2-RELATED: related ownership location at \\\\?\\C:\\dự án\\game.kon:3:13',
  '',
].join('\r\n'));
assert.strictEqual(moved.length, 1);
assert.strictEqual(moved[0].code, 'K2-OWN-001');
assert.strictEqual(moved[0].message, 'value was moved or is not initialized');
assert.strictEqual(moved[0].file, 'C:\\dự án\\game.kon');
assert.strictEqual(moved[0].line, 4);
assert.strictEqual(moved[0].column, 11);
assert.deepStrictEqual(moved[0].related, [{ file: 'C:\\dự án\\game.kon', line: 3, column: 13 }]);

const word = parseErrors('K2-TYPE-002: type at C:\\a\\b.kon:7:13\n');
assert.strictEqual(word[0].message, 'Type mismatch');
assert.strictEqual(word[0].file, 'C:\\a\\b.kon');

const word2 = parseErrors('K2-CALL-001: argument has no addressable place or has the wrong view/edit capability at /home/a/b.kon:3:23\n');
assert.strictEqual(word2[0].file, '/home/a/b.kon');
assert.strictEqual(word2[0].column, 23);

// A hint line after an error is not an error.
assert.strictEqual(parseErrors('K2-CALL-001: wrong at a.kon:1:1\n\nhint: bind it to a local\n').length, 1);
assert.strictEqual(parseErrors('K2-MATCH-001: match at a.kon:2:3\n')[0].message, 'This match does not cover every case');

const build = parseErrors('K2-LINK: linking failed\n');
assert.strictEqual(build[0].file, null);
assert.strictEqual(withoutRepeats(build).length, 1);
assert.strictEqual(withoutRepeats(parseErrors('K2-OWN-001: x at a.kon:1:1\nK2-LINK: linking failed\n')).length, 1);

assert.deepStrictEqual(parseErrors('all fine\n'), []);
// Related with nothing before it is dropped, not a crash.
assert.deepStrictEqual(parseErrors('K2-RELATED: related ownership location at a.kon:1:1\n'), []);

const has = list => file => list.includes(file);
assert.strictEqual(chooseCompiler('C:\\x\\kon.exe', 'C:\\L', has(['C:\\x\\kon.exe', 'C:\\L\\Kon\\kon.exe'])), 'C:\\x\\kon.exe');
assert.strictEqual(chooseCompiler('C:\\missing.exe', 'C:\\L\\', has(['C:\\L\\Kon\\kon.exe'])), 'C:\\L\\Kon\\kon.exe');
assert.strictEqual(chooseCompiler('', 'C:\\L', has([])), 'kon');
assert.strictEqual(chooseCompiler('', undefined, has([])), 'kon');
console.log('kon_errors passed');
