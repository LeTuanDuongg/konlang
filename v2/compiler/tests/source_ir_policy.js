'use strict';
// The reviewed-difference policy must accept exactly its recorded entries and nothing else.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { reviewedDigest, reviewedExtension, extensionFiles, reviewedRoots, reviewedSpanRoots, reviewedEditRoots } = require('./source_ir_digest_policy');
const baseline = require('./source_ir_digest_baseline.json');
const root = path.resolve(__dirname, '../../..');
const decimal = hex => hex.match(/.{16}/g).map(w => BigInt('0x' + w).toString()).join('\n');
const ok = hex => 'ok\n' + decimal(hex) + '\n';
// Digest pairs: exact triples only.
let checked = 0;
for (const group of baseline.groups) for (const entry of group.cases) {
    const at = entry.root;
    assert.equal(reviewedDigest(entry.file, ok(entry.bridge), ok(entry.native), at), group.id);
    assert.equal(reviewedDigest(entry.file, ok(entry.native), ok(entry.bridge), at), null, 'swapped digests');
    assert.equal(reviewedDigest(entry.file, ok(entry.bridge), ok('0'.repeat(64)), at), null, 'unrelated native digest');
    assert.equal(reviewedDigest(entry.file, ok('1'.repeat(64)), ok(entry.native), at), null, 'unrelated bridge digest');
    assert.equal(reviewedDigest(entry.file + '.other', ok(entry.bridge), ok(entry.native), at), null, 'different file');
    assert.equal(reviewedDigest(entry.file, 'error\n1\n0\n1\n0\n0\n', ok(entry.native), at), null, 'diagnostic is not a digest pair');
    // A root-bound pair never applies at another checkout root.
    if (at) assert.equal(reviewedDigest(entry.file, ok(entry.bridge), ok(entry.native), 'c:/elsewhere/other-checkout'), null, 'foreign root');
    checked++;
}
assert.equal(checked, 27 + 18 * reviewedRoots.length + 5 * reviewedSpanRoots.length + 12 * reviewedEditRoots.length);
assert.ok(reviewedRoots.length >= 1);
// Extension: the recorded file, error code, token and line prefix; native must accept.
const file = 'v2/conformance/fixtures/SYN-02-conditional-pattern.kon';
assert.deepEqual(extensionFiles, [file, 'v2/conformance/fixtures/SYN-03-raw-read.kon', 'v2/conformance/fixtures/SYN-03-raw-store.kon',
    'v2/conformance/projects/MOD-01-ring/main.kon', 'v2/conformance/fixtures/SYN-03-comparison-pair.kon']);
const source = fs.readFileSync(path.join(root, file));
const start = source.indexOf('= value');
const rejection = (code, from, to) => `error\n${code}\n${from}\n${to}\n0\n0\n`;
const native = ok('1'.repeat(64));
assert.equal(reviewedExtension(file, rejection(1, start, start + 1), native, source), 'conditional-pattern-binding');
assert.equal(reviewedExtension(file, rejection(2, start, start + 1), native, source), null, 'other error code');
assert.equal(reviewedExtension(file, rejection(1, start - 1, start), native, source), null, 'other token');
assert.equal(reviewedExtension(file, rejection(1, start, start + 1), 'error\n1\n0\n1\n0\n0\n', source), null, 'native must accept');
assert.equal(reviewedExtension(file, ok('2'.repeat(64)), native, source), null, 'reference accepted: not an extension');
assert.equal(reviewedExtension('v2/conformance/fixtures/other.kon', rejection(1, start, start + 1), native, source), null, 'unlisted file');
// The `=` must sit on an `if` line.
const other = Buffer.from('func f() {\n    let x = 1\n}\n');
assert.equal(reviewedExtension(file, rejection(1, other.indexOf('='), other.indexOf('=') + 1), native, other), null, 'not an if line');
// Raw pointer access (code 3 for a read, 8 for a store): the listed construct on an `unsafe {` line only.
for (const [name, code, construct] of [['SYN-03-raw-read', 3, '*pointer'], ['SYN-03-raw-store', 8, '*pointer = value']]) {
    const raw = 'v2/conformance/fixtures/' + name + '.kon';
    const bytes = fs.readFileSync(path.join(root, raw));
    const at = bytes.indexOf(construct);
    assert.ok(at > 0, raw);
    assert.equal(reviewedExtension(raw, rejection(code, at, at + construct.length), native, bytes), 'raw-pointer-access');
    assert.equal(reviewedExtension(raw, rejection(code + 1, at, at + construct.length), native, bytes), null, 'other error code');
    assert.equal(reviewedExtension(raw, rejection(code, at, at + construct.length - 1), native, bytes), null, 'other token');
    assert.equal(reviewedExtension(raw, rejection(code, at, at + construct.length), 'error\n1\n0\n1\n0\n0\n', bytes), null, 'native must accept');
}
// A comparison pair (`a < x && a > -y`): the reference parser's type-argument span on a `return` line only.
if (true) {
    const pair = 'v2/conformance/fixtures/SYN-03-comparison-pair.kon';
    const bytes = fs.readFileSync(path.join(root, pair));
    const construct = 'a < 0.0 && a >';
    const at = bytes.indexOf(construct);
    assert.ok(at > 0, pair);
    assert.equal(reviewedExtension(pair, rejection(8, at, at + construct.length), native, bytes), 'comparison-pair');
    assert.equal(reviewedExtension(pair, rejection(9, at, at + construct.length), native, bytes), null, 'other error code');
    assert.equal(reviewedExtension(pair, rejection(8, at, at + construct.length - 1), native, bytes), null, 'other token');
    assert.equal(reviewedExtension(pair, rejection(8, at, at + construct.length), 'error\n1\n0\n1\n0\n0\n', bytes), null, 'native must accept');
}
// An import ring is rejected by the reference graph loader before any file is read: code 11 with no span.
const ring = 'v2/conformance/projects/MOD-01-ring/main.kon';
const ringBytes = fs.readFileSync(path.join(root, ring));
assert.equal(reviewedExtension(ring, rejection(11, 0, 0), native, ringBytes), 'import-rings');
assert.equal(reviewedExtension(ring, rejection(11, 0, 1), native, ringBytes), null, 'a ring has no span');
assert.equal(reviewedExtension(ring, rejection(1, 0, 0), native, ringBytes), null, 'other error code');
assert.equal(reviewedExtension(ring, rejection(11, 0, 0), 'error\n1\n0\n1\n0\n0\n', ringBytes), null, 'native must accept');
console.log(`source-IR policy: ${checked} digest triples (${reviewedRoots.length} reviewed roots) and ${extensionFiles.length} extensions accepted exactly; swapped, unrelated, foreign and non-if and foreign-root cases rejected`);
