'use strict';
// Re-prove already approved Core, Advanced and edit-copy pairs for a checkout root.
// Digests include absolute source identity, so a new root needs new pairs. This tool never
// widens the reviewed set: it only re-proves, at this root, that each already-listed reviewed
// file differs in exactly the reviewed shape (source_ir_trace.js validators), and proposes the
// resulting pairs. `--apply` writes them into the baseline; review the diff before committing.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const [bridge, native] = process.argv.slice(2, 4);
const apply = process.argv.includes('--apply');
assert.ok(bridge && native, 'usage: source_ir_review_root.js BRIDGE NATIVE [--apply]');
const { normalRoot } = require('./source_ir_digest_policy');
const here = normalRoot(root);
const baselineFile = path.join(__dirname, 'source_ir_digest_baseline.json');
const baseline = JSON.parse(fs.readFileSync(baselineFile, 'utf8'));
const groupName = { 'generic-instance-copy': 'track-b-generic-instance-copy',
    'prelude-name-interning': 'track-b-prelude-name-interning', 'source-span-reindexing': 'advanced-source-span-reindexing',
    'inferred-edit-pointee-copy': 'inferred-edit-pointee-copy', 'temporary-materialization': 'held-view-temporaries' };
// A held view temporary (spec 26.14) is lowered differently on purpose; the trace names its shape without proving a
// transformation, as source_ir_acceptance.js allows for this group. Its digests also depend on the root.
const listed = new Map();
for (const group of baseline.groups.filter(g => Object.values(groupName).includes(g.id))) {
    for (const entry of group.cases) listed.set(entry.file, group.id);
}
for (const script of [['source_ir_equivalence.js', bridge, native], ['source_ir_trace.js', bridge, native]]) {
    const r = spawnSync(process.execPath, [path.join(__dirname, script[0]), ...script.slice(1)], { cwd: root, encoding: 'utf8', timeout: 900000, maxBuffer: 64 << 20 });
    assert.ifError(r.error);
    if (script[0] === 'source_ir_trace.js') assert.equal(r.status, 0, 'trace validators failed:\n' + r.stdout + r.stderr);
}
const report = JSON.parse(fs.readFileSync(path.join(root, 'target/source-ir-equivalence.json'), 'utf8'));
const trace = JSON.parse(fs.readFileSync(path.join(root, 'target/source-ir-trace.json'), 'utf8'));
assert.equal(report.groups.execution.length + report.groups['native-rejection'].length + report.groups.diagnostics.length, 0,
    'execution/diagnostic differences cannot be reviewed by digest');
const hex = s => s.trimEnd().split('\n').slice(1).map(w => BigInt(w).toString(16).padStart(16, '0')).join('');
const proposal = [];
for (const entry of report.groups.digest) {
    if (entry.baselineGroup) continue;                                   // already reviewed at this root
    const expected = listed.get(entry.file);
    assert.ok(expected, `${entry.file}: not an approved file; needs a new review`);
    const traced = trace.cases.find(c => c.file === entry.file);
    assert.ok(traced && (traced.verifiedTransformation || traced.verifiedCorrection || expected === 'held-view-temporaries'),
        `${entry.file}: difference shape not proved`);
    assert.equal(groupName[traced.group], expected, `${entry.file}: traced as ${traced.group}, reviewed as ${expected}`);
    proposal.push({ group: expected, entry: { file: entry.file, bridge: hex(entry.reference.stdout), native: hex(entry.actual.stdout), root: here } });
}
const missing = [...listed.keys()].filter(f => !report.groups.digest.some(e => e.file === f));
assert.equal(missing.length, 0, 'listed reviewed files no longer differ here: ' + missing.join(', '));
const alreadyReviewed = report.groups.digest.filter(entry => entry.baselineGroup && listed.has(entry.file)).length;
fs.writeFileSync(path.join(root, 'target/source-ir-review-root.json'), JSON.stringify({ root: here, proposal }, null, 2));
console.log(`root ${here}: ${proposal.length} reviewed pairs re-proved (${report.reviewedDigests} already reviewed here)`);
if (apply && proposal.length) {
    assert.equal(proposal.length + alreadyReviewed, listed.size, 'the review must cover all listed reviewed files');
    for (const { group, entry } of proposal) {
        const { cases } = baseline.groups.find(g => g.id === group);
        // A pair of an older compiler at this root gives way to the one proved now.
        const old = cases.findIndex(c => c.file === entry.file && normalRoot(c.root) === here);
        if (old >= 0) cases[old] = entry;
        else cases.push(entry);
    }
    baseline.groupCounts = Object.fromEntries(baseline.groups.map(g => [g.id, g.cases.length]));
    fs.writeFileSync(baselineFile, JSON.stringify(baseline, null, 2) + '\n');
    console.log('baseline updated; review `git diff` before committing');
}
