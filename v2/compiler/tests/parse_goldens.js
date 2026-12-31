// Executes the parse phase: AST goldens and every phase=parse inventory case
// through the parse-only harness, so syntax is judged without the semantic
// analysis that later phases run.
//
//   node v2/compiler/tests/parse_goldens.js <parse_golden.exe> [id-prefix]
//
// Goldens compare the normalized AST JSON. Inventory cases require an accept
// for accept cases and a matching parser code for reject cases.
// spec: 25.4/syntax
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');

const repo = path.resolve(__dirname, '../../..');
const harness = path.resolve(process.argv[2]);
const prefix = process.argv[3] || '';
if (!harness) throw Error('usage: parse_goldens.js PARSE_GOLDEN [ID_PREFIX]');
const work = path.join(repo, 'target/parse-goldens');
fs.mkdirSync(work, { recursive: true });
const out = path.join(work, 'ast.json');

function parse(fixture) {
    const result = spawnSync(harness, [fixture, out], { cwd: repo, encoding: 'utf8', timeout: 60000 });
    assert.ifError(result.error);
    return { status: result.status, text: (result.stdout + result.stderr).trim() };
}

let goldenPassed = 0;
const failures = [];
const goldens = path.join(repo, 'v2/conformance/goldens');
for (const name of fs.readdirSync(goldens).filter(n => n.endsWith('.ast.json')).sort()) {
    const id = name.replace(/\.ast\.json$/, '');
    if (!id.startsWith(prefix)) continue;
    const fixture = path.join(repo, 'v2/conformance/fixtures', id + '.kon');
    const result = parse(fixture);
    if (result.status !== 0) { failures.push(`golden ${id}: parse exit ${result.status} ${result.text}`); continue; }
    const expected = JSON.parse(fs.readFileSync(path.join(goldens, name), 'utf8')).program;
    let actual;
    try { actual = JSON.parse(fs.readFileSync(out, 'utf8')); }
    catch (error) { failures.push(`golden ${id}: invalid JSON ${error.message}`); continue; }
    try {
        assert.deepStrictEqual(actual, expected);
        goldenPassed++;
    } catch (error) {
        failures.push(`golden ${id}: AST differs\n${String(error.message).split('\n').slice(0, 12).join('\n')}`);
    }
}

const inventory = JSON.parse(fs.readFileSync(path.join(repo, 'v2/conformance/inventory.json'), 'utf8'));
const cases = (inventory.cases || inventory).filter(c => c.phase === 'parse' && c.id.startsWith(prefix));
let casePassed = 0;
for (const c of cases) {
    let fixture = path.join(repo, 'v2/conformance', c.file);
    if (!fs.existsSync(fixture)) fixture = path.join(repo, 'v2/conformance/fixtures', c.file);
    const result = parse(fixture);
    if (c.accept) {
        if (result.status === 0) casePassed++;
        else failures.push(`case ${c.id}: expected accept, got ${result.status} ${result.text}`);
        continue;
    }
    if (result.status !== 3) { failures.push(`case ${c.id}: expected reject, got exit ${result.status}`); continue; }
    if (c.code && result.text !== c.code) { failures.push(`case ${c.id}: expected ${c.code}, got ${result.text}`); continue; }
    casePassed++;
}

console.log(`goldens ${goldenPassed}/${goldenPassed + failures.filter(f => f.startsWith('golden')).length}`, `parse cases ${casePassed}/${cases.length}`);
for (const failure of failures) console.log(failure);
process.exitCode = failures.length ? 1 : 0;
