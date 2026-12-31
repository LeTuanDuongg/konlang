'use strict';
// Compatibility has two obligations: equivalent common IR and independently
// checked V2 changes. The strict byte-for-byte comparator remains available.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const [bridge, native, compiler, clang] = process.argv.slice(2);
assert.ok(bridge && native && compiler && clang, 'usage: source_ir_acceptance.js BRIDGE NATIVE COMPILER CLANG');
function run(script, args, allowed = [0]) {
    const result = spawnSync(process.execPath, [path.join(__dirname, script), ...args], {
        cwd: root, encoding: 'utf8', timeout: 600000, maxBuffer: 8 << 20
    });
    assert.ifError(result.error);
    assert.ok(allowed.includes(result.status), `${script} exit ${result.status}\n${result.stdout}${result.stderr}`);
    // Exit 1 also covers assertion failures before the comparator writes
    // its report. Never validate an older JSON file after such a failure.
    if (script === 'source_ir_equivalence.js') {
        assert.match(result.stdout, /^Details: target\/source-ir-equivalence\.json\r?$/m,
            'source comparator stopped before writing a report\n' + result.stderr);
    }
    process.stdout.write(result.stdout);
    return result.status;
}
const rawStatus = run('source_ir_equivalence.js', [bridge, native], [0, 1]);
const bytes = fs.readFileSync(path.join(root, 'target/source-ir-equivalence.json'));
const raw = JSON.parse(bytes);
assert.equal(raw.groups.execution.length, 0, 'execution and malformed snapshots cannot be classified as V2 changes');
run('source_ir_trace.js', [bridge, native]);
run('source_ir_groups.js', []);
run('source_ir_extension_cases.js', [compiler, clang]);
const trace = JSON.parse(fs.readFileSync(path.join(root, 'target/source-ir-trace.json')));
const proof = JSON.parse(fs.readFileSync(path.join(root, 'target/source-ir-extension-checks.json')));
assert.equal(proof.reportHash, createHash('sha256').update(bytes).digest('hex'), 'semantic proof must use this exact corpus run');
assert.equal(proof.passed, raw.total - raw.matched);
assert.equal(proof.failures.length, 0);
assert.equal(proof.nativePassed, 8);
const transformed = trace.cases.filter(c => c.verifiedTransformation).length;
const corrections = trace.cases.filter(c => c.verifiedCorrection);
assert.ok(corrections.every(c => c.group === 'inferred-edit-pointee-copy'));
const intentionalLoweringChanges = trace.cases.filter(c => !c.verifiedTransformation && !c.verifiedCorrection);
assert.ok(intentionalLoweringChanges.every(c => ['builtin-scalar-parameter-lowering', 'temporary-materialization'].includes(c.group)),
    'unproved IR differences require a new explicit validation rule');
assert.equal(trace.cases.length, raw.groups.digest.length);
// The raw comparator exits 0 only when every difference is an exact match, a reviewed digest pair or a reviewed extension.
assert.equal(rawStatus, raw.unresolved === 0 ? 0 : 1);
assert.equal(raw.unresolved, 0, 'unresolved source-IR differences remain');
assert.equal(raw.matched + raw.reviewedDigests + raw.reviewedExtensions, raw.total);
const extensions = Object.values(raw.groups).flat().filter(c => c.extensionGroup);
assert.equal(extensions.length, raw.reviewedExtensions);
assert.equal(proof.ownershipExecutions, extensions.filter(c => c.extensionGroup === 'ownership-list-preallocation').length);
const equivalent = raw.matched + transformed;
console.log(`Compatibility PASS: ${equivalent}/${equivalent} common IR cases (${raw.matched} exact, ${transformed} proved transformations); ${corrections.length} approved semantic corrections; ${raw.total - equivalent - corrections.length} other V2 changes independently checked; ${raw.total}/${raw.total} covered.`);
console.log('This does not claim identical raw digests for V2 changes or qualify Gates A-G.');

fs.writeFileSync(path.join(root, 'target/source-ir-acceptance.json'), JSON.stringify({
    result: 'PASS', total: raw.total, exact: raw.matched, reviewedDigestPairs: raw.reviewedDigests, ownershipExecutions: proof.ownershipExecutions,
    reviewedExtensions: extensions.map(c => ({ file: c.file, group: c.extensionGroup })),
    provedTransformations: transformed, provedSemanticCorrections: corrections.length, extensionChecksPassed: proof.passed, nativeExecutionsPassed: proof.nativePassed,
    note: 'Reviewed extensions and approved semantic corrections are not counted as equivalent IR.'
}, null, 2));
