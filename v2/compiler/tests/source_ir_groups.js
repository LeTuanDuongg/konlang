'use strict';
// Group all mismatches by the rejected source construct or decoded IR field.
// Classification is evidence for review, never permission to bypass equivalence.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const report = JSON.parse(fs.readFileSync(path.join(root, 'target/source-ir-equivalence.json')));
const traces = JSON.parse(fs.readFileSync(path.join(root, 'target/source-ir-trace.json')));
const rules = [
    ['allocator-source-APIs', /^Arena(\b|<)/],
    ['edit-slices', /EditSlice<|\.editSlice$/],
    ['slice-iteration', /\.slice$/],
    ['consuming-iterators', /^Iterator</],
    ['generic-interfaces', /^(pub )?interface \w+</],
    ['generic-methods', /^func \w+</],
    ['function-values', /^Func</],
    ['const-generics', /^const \w+:/],
    ['const-range-inference', /^0\.\./],
    ['collection-core-API', /^(Map<|Set<)|^self\.values\.get$/],
    ['ordering-core-API', /^Order$|^[A-Za-z_]\w*\.compare$/],
    ['comparison-types', /^[A-Za-z_]\w*\s*(?:==|!=)\s*[A-Za-z_]\w*$/],
    ['static-origins', /^static$/],
    ['text-show-and-interpolation', /^Show$|^".*\{/s],
    ['array-patterns', /^\[/],
    ['record-patterns', /^\w+\s*\{/],
    ['signed-literal-patterns', /^-$|^-\s*\d/],
    ['temporary-field-and-receiver', /\)\)?\.\w+$/],
    ['conditional-pattern-binding', /^=$/],
    ['raw-pointer-access', /^\*[A-Za-z_]/],
    // The reference parser pairs `<` and `>` across `&&`/`||` as type arguments (a comparison pair).
    ['comparison-pair', /^[A-Za-z_]\w*\s*<[^>]*(&&|\|\|)[^>]*>$/],
];
const groups = {};
function add(group, entry, evidence) {
    (groups[group] ||= []).push({ file: entry.file, evidence });
}
function rejection(output) {
    const fields = output.trim().split('\n');
    assert.equal(fields[0], 'error');
    const related = Number(fields[4]), index = 5 + related * 2;
    const length = Number(fields[index]);
    assert.equal(fields.length, index + 1 + length, 'invalid diagnostic snapshot');
    return { code: Number(fields[1]), start: Number(fields[2]), end: Number(fields[3]),
        file: Buffer.from(fields.slice(index + 1).map(Number)).toString('utf8') };
}
for (const entry of report.groups['bridge-rejection']) {
    const error = rejection(entry.reference.stdout);
    const file = error.file || path.join(root, entry.file);
    const source = fs.readFileSync(file, 'utf8');
    const construct = Buffer.from(source).subarray(error.start, error.end).toString('utf8');
    const rule = rules.find(([, pattern]) => pattern.test(construct));
    let group = rule?.[0] || 'unclassified-extension';
    if (entry.extensionGroup === 'ownership-list-preallocation') group = entry.extensionGroup;
    if (error.code === 22) group = 'aggregate-FFI';
    // An import ring is rejected by the reference source graph before any file is read (spec 26.9).
    if (error.code === 11 && error.start === 0 && error.end === 0) group = 'import-rings';
    if (error.code === 13 && /where\s+\w+:/.test(source)) group = 'checked-interface-contracts';
    if (error.code === 1 && /\.kon$/.test(file) && /CaptureMode\.Copy/.test(source.slice(error.start - 20, error.end + 20))) group = 'qualified-keyword-members';
    add(group, entry, { bridgeError: error, construct, native: 'frontend accepted; checker/native proof required' });
}
for (const entry of report.groups['native-rejection']) {
    const error = rejection(entry.actual.stdout);
    add('stricter-diagnostic-' + error.code, entry, error);
}
for (const entry of report.groups.diagnostics) {
    const before = rejection(entry.reference.stdout), after = rejection(entry.actual.stdout);
    add('diagnostic-' + before.code + '-to-' + after.code, entry, { before, after });
}
for (const entry of traces.cases) add(entry.group, entry, entry.differences);
for (const entry of report.groups.execution) add('execution-failure', entry, entry);
assert.equal(Object.values(groups).reduce((sum, entries) => sum + entries.length, 0), report.total - report.matched);
fs.writeFileSync(path.join(root, 'target/source-ir-groups.json'), JSON.stringify(groups, null, 2));
for (const [group, entries] of Object.entries(groups)) console.log(`${group}: ${entries.length}`);
process.exitCode = Object.keys(groups).some(group => group.startsWith('unclassified') || group === 'execution-failure') ? 1 : 0;
