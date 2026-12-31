'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname, '../..');
assert(process.argv[2], 'usage: exit_test.js CLANG');
const clang = path.resolve(process.argv[2]);
const work = fs.mkdtempSync(path.join(root, 'target/fuzz-exit-'));
const missing = path.join(work, 'missing-compiler.exe');
const result = spawnSync(process.execPath,
    [path.join(__dirname, 'fuzz.js'), missing, clang, work, '7460', '1', '1'],
    {encoding: 'utf8', windowsHide: true, timeout: 10000});
assert.ifError(result.error);
assert.equal(result.status, 1, result.stdout + result.stderr);
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(work, 'results.json'))).counts,
    {'compiler-crash': 1});
console.log('fuzzer: a compiler invocation failure exits 1 and retains its report');
