'use strict';
const assert = require('node:assert/strict');
const baseline = require('./source_ir_digest_baseline.json');
assert.equal(baseline.version, 1);
function normalRoot(root) { return String(root).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase(); }
const { editCopyFiles } = require('./source_ir_edit_copy');
const cases = new Map();
for (const group of baseline.groups) {
    assert.ok(group.id && group.reason);
    for (const entry of group.cases) {
        // `root` binds an entry to one checkout: digests include absolute source identity.
        const keys = Object.keys(entry).sort();
        assert.ok(JSON.stringify(keys) === JSON.stringify(['bridge', 'file', 'native']) ||
            JSON.stringify(keys) === JSON.stringify(['bridge', 'file', 'native', 'root']), 'unexpected baseline fields');
        if (entry.root !== undefined) assert.equal(entry.root, normalRoot(entry.root), 'root must be normalized');
        assert.ok(entry.file.startsWith('v2/') && !entry.file.includes('..'));
        assert.match(entry.bridge, /^[0-9a-f]{64}$/);
        assert.match(entry.native, /^[0-9a-f]{64}$/);
        assert.notEqual(entry.bridge, entry.native);
        const key = (entry.root || '*') + '|' + entry.file;
        assert.ok(!cases.has(key), 'duplicate digest baseline: ' + key);
        cases.set(key, { ...entry, group: group.id });
    }
}
// Counts are pinned per group so an entry cannot be added or moved silently; every entry is
// additionally bound to an exact (file, bridge digest, native digest) triple below.
assert.deepEqual(Object.fromEntries(baseline.groups.map(g => [g.id, g.cases.length])), baseline.groupCounts, 'group counts differ from the pinned baseline');
// Track B pairs are recorded once per reviewed checkout root; each root holds the same 18 files.
const trackB = [...cases.values()].filter(e => e.group.startsWith('track-b-'));
const trackFiles = new Map();
for (const e of trackB) { assert.ok(e.root, 'Track B entries are root-bound'); (trackFiles.get(e.root) || trackFiles.set(e.root, new Set()).get(e.root)).add(e.file); }
const fileSets = [...trackFiles.values()].map(set => [...set].sort().join('\n'));
assert.ok(fileSets.every(set => set === fileSets[0]) && fileSets[0].split('\n').length === 18, 'every reviewed root must cover exactly the same 18 Track B files');
const spanCases = [...cases.values()].filter(e => e.group === 'advanced-source-span-reindexing');
const spanFiles = new Map();
for (const entry of spanCases) {
    assert(trackFiles.has(entry.root), 'advanced source-span entries require a reviewed Track B root');
    if (!spanFiles.has(entry.root)) spanFiles.set(entry.root, new Set());
    spanFiles.get(entry.root).add(entry.file);
}
const spanSets = [...spanFiles.values()].map(set => [...set].sort().join('\n'));
assert(spanSets.length > 0 && spanSets[0].split('\n').length === 5 && spanSets.every(set => set === spanSets[0]),
    'each advanced root must cover exactly the same five source-span cases');
const editCases = [...cases.values()].filter(e => e.group === 'inferred-edit-pointee-copy');
const editRoots = [...new Set(editCases.map(e => e.root))];
for (const at of editRoots) {
    assert(trackFiles.has(at), 'edit-copy entries require a reviewed root');
    assert.deepEqual(editCases.filter(e => e.root === at).map(e => e.file).sort(), [...editCopyFiles].sort());
}
// The held view temporary's digests also depend on the checkout root: other reviewed roots record their own pair.
const heldCases = [...cases.values()].filter(e => e.group === 'held-view-temporaries' && e.root !== undefined);
for (const entry of heldCases) {
    assert(trackFiles.has(entry.root), 'held-view entries for a root require a reviewed Track B root');
    assert.equal(entry.file, 'v2/conformance/fixtures/CALL-01-held-temporary.kon');
}
// 26 reviewed before spec 26.14, and CALL-01-held-temporary (held-view-temporaries) since.
assert.equal(cases.size - trackB.length - spanCases.length - editCases.length - heldCases.length, 27, 'the 27 canonical reviewed cases are unchanged');
function acceptedDigest(snapshot) {
    const lines = snapshot.trimEnd().split('\n');
    if (lines.length !== 5 || lines[0] !== 'ok') return null;
    const words = lines.slice(1);
    if (!words.every(word => /^\d+$/.test(word) && BigInt(word) <= 0xffffffffffffffffn)) return null;
    return words.map(word => BigInt(word).toString(16).padStart(16, '0')).join('');
}
function reviewedDigest(file, reference, actual, root) {
    const entry = (root ? cases.get(normalRoot(root) + '|' + file) : null) || cases.get('*|' + file);
    if (!entry || acceptedDigest(reference) !== entry.bridge || acceptedDigest(actual) !== entry.native) return null;
    return entry.group;
}
// A reviewed language extension: the reference frontend rejects the construct, the native frontend
// accepts it. Resolved only for an explicitly listed file, only for the listed syntax error at the
// listed token on a line with the listed prefix. Never applies to other categories or files.
const extensions = new Map((baseline.extensions || []).map(entry => {
    assert.ok(entry.file.startsWith('v2/') && !entry.file.includes('..') && entry.group && entry.reason);
    assert.equal(typeof entry.bridgeErrorCode, 'number');
    return [entry.file, entry];
}));
function reviewedExtension(file, reference, actual, sourceBytes) {
    const entry = extensions.get(file);
    if (!entry) return null;
    const fields = reference.trimEnd().split('\n');
    if (fields[0] !== 'error' || Number(fields[1]) !== entry.bridgeErrorCode) return null;
    if (!actual.startsWith('ok\n') || acceptedDigest(actual) === null) return null;
    const start = Number(fields[2]), end = Number(fields[3]);
    // A rejection of the module graph itself (an import ring) has no span in the file.
    if (entry.graph === true) return start === 0 && end === 0 && entry.construct === '' ? entry.group : null;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start >= end || end > sourceBytes.length) return null;
    if (sourceBytes.subarray(start, end).toString('utf8') !== entry.construct) return null;
    const lineStart = sourceBytes.lastIndexOf(10, start - 1) + 1;
    if (!sourceBytes.subarray(lineStart, start).toString('utf8').trimStart().startsWith(entry.lineStartsWith)) return null;
    return entry.group;
}
module.exports = { reviewedDigest, reviewedExtension, extensionFiles: [...extensions.keys()], normalRoot,
    reviewedRoots: [...trackFiles.keys()], reviewedSpanRoots: [...spanFiles.keys()], reviewedEditRoots: editRoots };
