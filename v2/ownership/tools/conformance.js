// Runs canonical-v2 conformance fixtures through own_driver (source_ir -> own::check)
// and compares with the inventory's expectation.
//
//   node v2/ownership/tools/conformance.js <own_driver.exe> [id-prefix]
//
// Outcomes: pass; false-accept (expected reject, checker clean); false-reject
// (expected accept, ownership rejected); wrong-code; not-reached (the frontend
// rejected the source, so ownership never ran: neither a pass nor a failure).
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const repo = path.resolve(__dirname, '..', '..', '..');
const driver = process.argv[2];
const prefix = process.argv[3] || '';
const inventory = JSON.parse(fs.readFileSync(path.join(repo, 'v2/conformance/inventory.json'), 'utf8'));
const cases = (inventory.cases || inventory).filter(c => c.id.startsWith(prefix) &&
    /^(check|native|check-project|native-safety)$/.test(c.phase) && c.file && c.file.endsWith('.kon'));
const ownership = /^K2-(OWN|BORROW|CALL|DEFER|GUARD)-/;
const tally = {};
const details = [];
function count(key) { tally[key] = (tally[key] || 0) + 1; }
for (const c of cases) {
    let file = path.join(repo, 'v2/conformance', c.file);
    if (!fs.existsSync(file)) file = path.join(repo, 'v2/conformance/fixtures', c.file);
    if (!fs.existsSync(file)) { count('missing-file'); continue; }
    const run = spawnSync(driver, [], { cwd: repo, encoding: 'utf8', timeout: 60000,
        env: Object.assign({}, process.env, { KON_OWN_FILE: path.relative(repo, file).replace(/\\/g, '/') }) });
    const line = (run.stdout || '').replace(/\r?\n/g, '').trim();
    let outcome;
    if (run.status !== 0 || !line) outcome = 'crash';
    else if (line.startsWith('FRONTEND')) {
        const code = /^FRONTEND (\S+)/.exec(line)?.[1];
        outcome = c.accept ? 'not-reached' : (!c.code || code === c.code) ? 'frontend-pass' : 'wrong-code';
    }
    else if (line.startsWith('PROBLEMS')) outcome = 'contract-problem';
    else if (c.accept) outcome = line.startsWith('CLEAN') ? 'pass' : 'false-reject';
    else if (line.startsWith('CLEAN')) {
        // A code outside ownership belongs to an earlier phase the frontend does not enforce yet.
        outcome = c.code && !ownership.test(c.code) ? 'other-phase-code' : 'false-accept';
    } else if (!c.code || line.includes(c.code + '@')) outcome = 'pass';
    else outcome = ownership.test(c.code) ? 'wrong-code' : 'other-phase-code';
    count(outcome);
    if (outcome !== 'pass' && outcome !== 'not-reached' && outcome !== 'other-phase-code') details.push(`${outcome.padEnd(14)} ${c.id} expected=${c.accept ? 'accept' : (c.code || 'reject')} got: ${line.slice(0, 90)}`);
}
console.log('cases', cases.length, JSON.stringify(tally));
for (const d of details) console.log(d);
process.exitCode = Object.keys(tally).some(key => key !== 'pass' && key !== 'frontend-pass') ? 1 : 0;
