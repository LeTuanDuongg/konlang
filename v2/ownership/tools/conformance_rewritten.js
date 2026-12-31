// Secondary evidence while the frontend lacks strings and methods: rewrites each
// conformance fixture mechanically into the frontend's subset, runs it through
// own_driver and compares with the inventory's expectation.
//   String("...")   -> take of a fresh String parameter of the enclosing function
//   x.byteLength    -> __size(x)      x.append("...") -> __append(edit x)
// The sources are not the fixtures themselves, so this is not conformance; a case
// the rewrite cannot express still stops in the frontend and counts as not-reached.
//
//   node v2/ownership/tools/conformance_rewritten.js <own_driver.exe> <scratch-dir> [id-prefix]
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const repo = path.resolve(__dirname, '..', '..', '..');
const [driver, scratch, prefix = ''] = process.argv.slice(2);
const inventory = JSON.parse(fs.readFileSync(path.join(repo, 'v2/conformance/inventory.json'), 'utf8'));
const cases = (inventory.cases || inventory).filter(c => c.id.startsWith(prefix) &&
    /^(check|native|check-project)$/.test(c.phase) && c.file && c.file.endsWith('.kon'));
const ownership = /^K2-(OWN|BORROW|CALL|DEFER|GUARD)-/;
const PRELUDE = 'func __size(value: view String): u64 {\n    return 1\n}\nfunc __append(value: edit String) {\n}\n';

function rewrite(source) {
    const out = [];
    let current = -1;
    let params = [];
    const lines = source.split(/\r?\n/);
    function flush() {
        if (current < 0 || params.length === 0) return;
        const extra = params.map(p => `${p}: String`).join(', ');
        out[current] = out[current].replace(/\(([^)]*)\)/, (m, a) => `(${a.trim() ? a + ', ' : ''}${extra})`);
    }
    for (let line of lines) {
        if (/^func /.test(line)) { flush(); current = out.length; params = []; }
        line = line.replace(/String\("[^"]*"\)/g, () => {
            const name = `__s${params.length}`;
            params.push(name);
            return `take ${name}`;
        });
        line = line.replace(/([A-Za-z_][\w.]*)\.byteLength/g, '__size($1)');
        line = line.replace(/([A-Za-z_][\w.]*)\.append\("[^"]*"\)/g, '__append(edit $1)');
        out.push(line);
    }
    flush();
    return PRELUDE + out.join('\n');
}

const tally = {};
const details = [];
for (const c of cases) {
    let file = path.join(repo, 'v2/conformance', c.file);
    if (!fs.existsSync(file)) file = path.join(repo, 'v2/conformance/fixtures', c.file);
    if (!fs.existsSync(file)) continue;
    const temp = path.join(scratch, c.id + '.kon');
    fs.writeFileSync(temp, rewrite(fs.readFileSync(file, 'utf8')));
    const run = spawnSync(driver, [], { cwd: repo, encoding: 'utf8', timeout: 60000,
        env: Object.assign({}, process.env, { KON_OWN_FILE: temp.replace(/\\/g, '/') }) });
    const line = (run.stdout || '').replace(/\r?\n/g, '').trim();
    let outcome;
    if (run.status !== 0 || !line) outcome = 'crash';
    else if (line.startsWith('FRONTEND')) outcome = 'not-reached';
    else if (line.startsWith('PROBLEMS')) outcome = 'contract-problem';
    else if (c.accept) outcome = line.startsWith('CLEAN') ? 'pass' : 'false-reject';
    else if (line.startsWith('CLEAN')) outcome = c.code && !ownership.test(c.code) ? 'other-phase' : 'false-accept';
    else if (!c.code || line.includes(c.code + '@')) outcome = 'pass';
    else outcome = ownership.test(c.code) ? 'wrong-code' : 'other-phase';
    tally[outcome] = (tally[outcome] || 0) + 1;
    if (!['pass', 'not-reached', 'other-phase'].includes(outcome)) {
        details.push(`${outcome.padEnd(13)} ${c.id} expected=${c.accept ? 'accept' : (c.code || 'reject')} got: ${line.slice(0, 80)}`);
    }
}
console.log('cases', cases.length, JSON.stringify(tally));
for (const d of details) console.log(d);
