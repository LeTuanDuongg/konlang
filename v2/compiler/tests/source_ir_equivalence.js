'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { reviewedDigest, reviewedExtension } = require('./source_ir_digest_policy');
const preallocation = require('./source_ir_preallocation');
const root = path.resolve(__dirname, '../../..');
const [bridge, native, focused] = process.argv.slice(2);
assert.ok(bridge && native, 'usage: source_ir_equivalence.js BRIDGE NATIVE [FILE]');
const files = [];
if (focused) files.push(path.resolve(focused));
else {
    for (const dir of ['v2/compiler/tests/fixtures', 'v2/ownership/tests/fixtures', 'v2/conformance/fixtures']) {
        for (const name of fs.readdirSync(path.join(root, dir))) {
            if (name.endsWith('.kon')) files.push(path.join(root, dir, name));
        }
    }
    for (const name of fs.readdirSync(path.join(root, 'v2/conformance/projects'))) {
        const file = path.join(root, 'v2/conformance/projects', name, 'main.kon');
        if (fs.existsSync(file)) files.push(file);
    }
}
const groups = { execution: [], 'native-rejection': [], 'bridge-rejection': [], diagnostics: [], digest: [] };
function validSnapshot(output) {
    const lines = output.trimEnd().split('\n');
    if (!lines.slice(1).every(line => /^\d+$/.test(line))) return false;
    if (lines[0] === 'ok') return lines.length === 5;
    if (lines[0] !== 'error' || lines.length < 6) return false;
    const pathIndex = 5 + Number(lines[4]) * 2;
    return pathIndex < lines.length && lines.length === pathIndex + 1 + Number(lines[pathIndex]);
}
let matched = 0;
let reviewedDigests = 0;
let reviewedExtensions = 0;
for (const file of files.sort()) {
    const run = executable => {
        const result = spawnSync(path.resolve(executable), [file], { cwd: root, encoding: 'utf8', timeout: 60000, maxBuffer: 8 << 20,
            env: { ...process.env, KON_OWN_FILE: file } });
        return { status: result.status, error: result.error?.message,
            stdout: (result.stdout || '').replace(/\r\n/g, '\n'), stderr: result.stderr };
    };
    const reference = run(bridge), actual = run(native);
    let group;
    if (reference.status !== 0 || actual.status !== 0 || reference.error || actual.error ||
        !validSnapshot(reference.stdout) || !validSnapshot(actual.stdout)) group = 'execution';
    else if (reference.stdout === actual.stdout) { matched++; continue; }
    else if (actual.stdout.startsWith('error\n') && reference.stdout.startsWith('ok\n')) group = 'native-rejection';
    else if (reference.stdout.startsWith('error\n') && actual.stdout.startsWith('ok\n')) group = 'bridge-rejection';
    else if (reference.stdout.startsWith('error\n') && actual.stdout.startsWith('error\n')) group = 'diagnostics';
    else group = 'digest';
    const relative = path.relative(root, file).replace(/\\/g, '/');
    // Only an exact reviewed accepted/accepted pair can resolve a digest delta.
    // Retain the raw mismatch and never apply this policy to other categories.
    const baselineGroup = group === 'digest' ? reviewedDigest(relative, reference.stdout, actual.stdout, root) : null;
    if (baselineGroup) reviewedDigests++;
    const extensionGroup = group === 'bridge-rejection' ? reviewedExtension(relative, reference.stdout, actual.stdout, fs.readFileSync(file)) : null;
    if (extensionGroup) reviewedExtensions++;
    groups[group].push({ file: relative, reference, actual, baselineGroup, extensionGroup });
}
const projected = groups['bridge-rejection'].filter(e => preallocation.isPreallocation(e.file,e.reference.stdout));
if (projected.length) {
    preallocation.verify(bridge, native, projected);
    for (const entry of projected) {
        entry.extensionGroup = preallocation.group;
        reviewedExtensions++;
    }
}
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const unresolved = files.length - matched - reviewedDigests - reviewedExtensions;
fs.writeFileSync(path.join(root, 'target/source-ir-equivalence.json'), JSON.stringify({ total: files.length, matched, reviewedDigests, reviewedExtensions, unresolved, groups }, null, 2));
console.log(`${matched}/${files.length} exact source outputs match`);
for (const [group, cases] of Object.entries(groups)) console.log(`${group}: ${cases.length}`);
console.log(`reviewed digest pairs: ${reviewedDigests}; reviewed language extensions (no reference IR, not equivalence): ${reviewedExtensions}; unresolved mismatches: ${unresolved}`);
console.log('Details: target/source-ir-equivalence.json');
process.exitCode = unresolved === 0 ? 0 : 1;
