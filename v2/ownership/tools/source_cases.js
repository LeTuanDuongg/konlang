// Runs tests/fixtures/*.kon (canonical-v2 sources in the frontend's supported
// subset) through own_driver and checks each file's first-line expectation:
//   // expect: clean            the checker accepts it
//   // expect: K2-...           that code is reported, and no other code
//   // expect: K2-...,K2-...    exactly these codes are reported
//   // expect: frontend         the frontend rejects it before ownership runs
//   // pending: <reason>        (second line) a frontend rejection counts as pending
//
//   node v2/ownership/tools/source_cases.js <own_driver.exe>
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const repo = path.resolve(__dirname, '..', '..', '..');
const dir = path.join(repo, 'v2/ownership/tests/fixtures');
let passed = 0;
let failed = 0;
let pending = 0;
for (const name of fs.readdirSync(dir).filter(f => f.endsWith('.kon')).sort()) {
    const lines = fs.readFileSync(path.join(dir, name), 'utf8').split(/\r?\n/);
    const first = lines[0];
    const match = /^\/\/ expect: (\S+)/.exec(first);
    if (!match) continue;
    const run = spawnSync(process.argv[2], [], { cwd: repo, encoding: 'utf8', timeout: 60000,
        env: Object.assign({}, process.env, { KON_OWN_FILE: 'v2/ownership/tests/fixtures/' + name }) });
    const line = (run.stdout || '').replace(/\r?\n/g, '').trim();
    if (lines[1].startsWith('// pending:') && line.startsWith('FRONTEND')) { pending++; continue; }
    let ok;
    if (run.status !== 0) ok = false;
    else if (match[1] === 'frontend') ok = line.startsWith('FRONTEND');
    else if (match[1] === 'clean') ok = line.startsWith('CLEAN');
    else {
        const codes = line.startsWith('CODES') ? line.split(' ').slice(1).map(c => c.split('@')[0]) : [];
        const expected = match[1].split(',');
        ok = codes.length > 0 && codes.every(c => expected.includes(c)) && expected.every(c => codes.includes(c));
    }
    if (ok) passed++;
    else { failed++; console.log(`FAIL ${name} expected=${match[1]} got: ${line || 'exit ' + run.status}`); }
}
console.log(`${passed} passed; ${failed} failed; ${pending} pending on the frontend`);
process.exit(failed ? 1 : 0);
