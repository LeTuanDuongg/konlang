'use strict';
const assert = require('node:assert/strict');
const { reviewedDigest } = require('./source_ir_digest_policy');
const baseline = require('./source_ir_digest_baseline.json');
const snapshot = digest => 'ok\n' + digest.match(/.{16}/g).map(word => BigInt('0x' + word).toString()).join('\n') + '\n';
let count = 0;
for (const group of baseline.groups) for (const entry of group.cases) {
    const reference = snapshot(entry.bridge), actual = snapshot(entry.native);
    assert.equal(reviewedDigest(entry.file, reference, actual, entry.root), group.id);
    const changed = snapshot((BigInt('0x' + entry.native) ^ 1n).toString(16).padStart(64, '0'));
    assert.equal(reviewedDigest(entry.file, reference, changed, entry.root), null, 'changed V2 digest must fail');
    const changedReference = snapshot((BigInt('0x' + entry.bridge) ^ 1n).toString(16).padStart(64, '0'));
    assert.equal(reviewedDigest(entry.file, changedReference, actual, entry.root), null, 'changed bridge digest must fail');
    assert.equal(reviewedDigest('not-reviewed.kon', reference, actual, entry.root), null);
    assert.equal(reviewedDigest(entry.file, 'error\n8\n0\n1\n0\n0\n', actual, entry.root), null, 'acceptance changes are not digest baselines');
    assert.equal(reviewedDigest(entry.file, reference, 'error\n3\n0\n1\n0\n0\n', entry.root), null);
    assert.equal(reviewedDigest(entry.file, 'error\n8\n0\n1\n0\n0\n', 'error\n3\n0\n1\n0\n0\n', entry.root), null, 'diagnostic changes must fail');
    assert.equal(reviewedDigest(entry.file, reference, actual + 'unexpected\n', entry.root), null);
    count++;
}
console.log(`${count} exact digest-pair baselines checked; altered, unlisted, acceptance and diagnostic outputs refused`);
