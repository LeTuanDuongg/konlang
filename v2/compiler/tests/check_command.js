'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const compiler = path.resolve(process.argv[2]);
function check(file, extra = []) {
    const result = spawnSync(compiler, ['check', path.join(root, file), ...extra], {
        cwd: root, encoding: 'utf8', timeout: 30000,
        env: { ...process.env, KON_CC: path.join(root, 'target/no-such-c-compiler.exe') }
    });
    assert.ifError(result.error);
    return { ...result, text: result.stdout + result.stderr };
}
const library = check('v2/conformance/projects/ALIAS-02-visible/api.kon');
assert.equal(library.status, 0, library.text);
// A file in which every function is generic has no concrete one, and its bodies are checked all the same.
for (const name of ['accept-functions', 'accept-types']) {
    const generic = check(`v2/compiler/tests/fixtures/generic-only/${name}.kon`);
    assert.equal(generic.status, 0, generic.text);
}
for (const [name, code, line] of [['moved-twice', 'OWN-001', 3], ['escaping', 'BORROW-00\\d', 2], ['copy-lent', 'BORROW-003', 2],
    ['type', 'TYPE-002', 1], ['in-a-type', 'OWN-001', 6]]) {
    const generic = check(`v2/compiler/tests/fixtures/generic-only/reject-${name}.kon`);
    assert.notEqual(generic.status, 0, `${name}: ${generic.text}`);
    assert.match(generic.text, new RegExp(`K2-${code}:.*reject-${name}\\.kon:${line}:`));
}
const linuxTarget = check('v2/compiler/tests/fixtures/native-drops.kon', ['--target', 'linux-x86_64']);
assert.equal(linuxTarget.status, 0, linuxTarget.text);
const fresh = check('v2/compiler/tests/fixtures/native-fresh-take-receiver.kon');
assert.equal(fresh.status, 0, fresh.text);
const slices = check('v2/compiler/tests/fixtures/native-slice-iteration.kon');
assert.equal(slices.status, 0, slices.text);
const sliceEdit = check('v2/ownership/tests/fixtures/slice-iteration-edit.kon');
assert.equal(sliceEdit.status, 4, sliceEdit.text);
assert.match(sliceEdit.text, /K2-BORROW-002:.*slice-iteration-edit\.kon:5:23/);
const sliceMutation = check('v2/ownership/tests/fixtures/slice-iteration-owner-mutation.kon');
assert.equal(sliceMutation.status, 4, sliceMutation.text);
assert.match(sliceMutation.text, /K2-BORROW-001:.*slice-iteration-owner-mutation\.kon:6:9/);
const sliceTake = check('v2/ownership/tests/fixtures/slice-owning-element-take.kon');
assert.equal(sliceTake.status, 4, sliceTake.text);
assert.match(sliceTake.text, /K2-BORROW-002:.*slice-owning-element-take\.kon:6:13/);
const moved = check('v2/conformance/fixtures/OWN-01-transfer-receiver-unmarked-invalid.kon');
const iterator = check('v2/compiler/tests/fixtures/native-consuming-iterator.kon');
const editSlice = check('v2/compiler/tests/fixtures/native-edit-slice-construction.kon');
assert.equal(editSlice.status, 0, editSlice.text);
const editIteration = check('v2/compiler/tests/fixtures/native-edit-slice.kon');
assert.equal(editIteration.status, 0, editIteration.text);
const arrayPattern = check('v2/compiler/tests/fixtures/native-array-pattern.kon');
assert.equal(arrayPattern.status, 0, arrayPattern.text);
const recordPattern = check('v2/compiler/tests/fixtures/native-record-pattern.kon');
assert.equal(recordPattern.status, 0, recordPattern.text);
const literalPattern = check('v2/compiler/tests/fixtures/native-literal-pattern.kon');
assert.equal(literalPattern.status, 0, literalPattern.text);
const genericMethods = check('v2/compiler/tests/fixtures/native-generic-methods.kon');
assert.equal(genericMethods.status, 0, genericMethods.text);
const importedGenericRecord = check('v2/compiler/tests/fixtures/native-generic-record-import.kon');
assert.equal(importedGenericRecord.status, 0, importedGenericRecord.text);
const privateInterface = check('v2/compiler/tests/fixtures/native-private-interface.kon');
assert.equal(privateInterface.status, 0, privateInterface.text);
for (const name of ['reject-private-method', 'reject-private-generic-method']) {
    const rejected = check('v2/compiler/tests/fixtures/' + name + '.kon');
    assert.equal(rejected.status, 3, rejected.text);
    assert.match(rejected.text, new RegExp('K2-TYPE-002:.*' + name + '\\.kon:4:12'));
}
const privateLeak = check('v2/compiler/tests/fixtures/reject-private-interface-leak.kon');
assert.equal(privateLeak.status, 3, privateLeak.text);
assert.match(privateLeak.text, /K2-TYPE-002:.*reject-private-interface-leak\.kon:6:12/);
const temporaryFields = check('v2/compiler/tests/fixtures/native-temporary-fields.kon');
assert.equal(temporaryFields.status, 0, temporaryFields.text);
const editOwner = check('v2/compiler/tests/fixtures/native-edit-owner-replace.kon');
assert.equal(editOwner.status, 0, editOwner.text);
const editTransfer = check('v2/ownership/tests/fixtures/edit-owner-implicit-transfer.kon');
assert.equal(editTransfer.status, 4, editTransfer.text);
assert.match(editTransfer.text, /K2-OWN-002:.*edit-owner-implicit-transfer\.kon:7:16/);
const temporaryLoan = check('v2/ownership/tests/fixtures/temporary-field-live-loan.kon');
assert.equal(temporaryLoan.status, 4, temporaryLoan.text);
assert.match(temporaryLoan.text, /K2-BORROW-001:.*temporary-field-live-loan\.kon:7:5/);
assert.match(temporaryLoan.text, /K2-RELATED:.*temporary-field-live-loan\.kon:6:23/);
const genericMove = check('v2/ownership/tests/fixtures/generic-method-implicit-move.kon');
assert.equal(genericMove.status, 4, genericMove.text);
assert.match(genericMove.text, /K2-OWN-002:.*generic-method-implicit-move\.kon:8:29/);
const genericDuplicate = check('v2/compiler/tests/fixtures/reject-generic-method-duplicate.kon');
assert.equal(genericDuplicate.status, 3, genericDuplicate.text);
assert.match(genericDuplicate.text, /K2-ALIAS-002:.*reject-generic-method-duplicate\.kon:3:5/);
const literalCoverage = check('v2/compiler/tests/fixtures/reject-literal-pattern-incomplete.kon');
assert.equal(literalCoverage.status, 3, literalCoverage.text);
assert.match(literalCoverage.text, /K2-MATCH-001:.*reject-literal-pattern-incomplete\.kon:3:12/);
const negativePattern = check('v2/compiler/tests/fixtures/reject-negative-nonnumeric-pattern.kon');
assert.equal(negativePattern.status, 3, negativePattern.text);
assert.match(negativePattern.text, /K2-SYN-003:.*reject-negative-nonnumeric-pattern\.kon:3:26/);
const recordCoverage = check('v2/compiler/tests/fixtures/reject-record-pattern-incomplete.kon');
assert.equal(recordCoverage.status, 3, recordCoverage.text);
assert.match(recordCoverage.text, /K2-MATCH-001:.*reject-record-pattern-incomplete\.kon:8:12/);
const arrayCoverage = check('v2/compiler/tests/fixtures/reject-array-pattern-incomplete.kon');
assert.equal(arrayCoverage.status, 3, arrayCoverage.text);
assert.match(arrayCoverage.text, /K2-MATCH-001:.*reject-array-pattern-incomplete\.kon:7:12/);
const arrayLength = check('v2/compiler/tests/fixtures/reject-array-pattern-length.kon');
assert.equal(arrayLength.status, 3, arrayLength.text);
assert.match(arrayLength.text, /K2-TYPE-002:.*reject-array-pattern-length\.kon:3:27/);
for (const name of ['edit-slice-iteration-conflict', 'edit-slice-iteration-owner-mutation', 'edit-slice-live-element-loan']) {
    const rejected = check('v2/ownership/tests/fixtures/' + name + '.kon');
    assert.equal(rejected.status, 4, rejected.text);
    assert.match(rejected.text, new RegExp('K2-BORROW-001:.*' + name + '\\.kon:6:'));
    assert.match(rejected.text, /K2-RELATED:/);
}
const editCopy = check('v2/compiler/tests/fixtures/reject-edit-slice-copy.kon');
assert.equal(editCopy.status, 4, editCopy.text);
assert.match(editCopy.text, /K2-OWN-002:.*reject-edit-slice-copy\.kon:4:21/);
const editAlias = check('v2/compiler/tests/fixtures/reject-edit-slice-owner-mutation.kon');
assert.equal(editAlias.status, 4, editAlias.text);
assert.match(editAlias.text, /K2-BORROW-001:.*reject-edit-slice-owner-mutation\.kon:4:5/);
assert.equal(iterator.status, 0, iterator.text);
const iteratorMove = check('v2/ownership/tests/fixtures/iterator-use-after-move.kon');
assert.equal(iteratorMove.status, 4, iteratorMove.text);
assert.match(iteratorMove.text, /K2-OWN-001:.*iterator-use-after-move\.kon:10:11/);
const iteratorView = check('v2/compiler/tests/fixtures/reject-iterator-view-conversion.kon');
assert.equal(iteratorView.status, 3, iteratorView.text);
assert.match(iteratorView.text, /K2-IFACE-001:.*reject-iterator-view-conversion\.kon:7:23/);
assert.equal(moved.status, 4, moved.text);
assert.match(moved.text, /K2-OWN-002:.*OWN-01-transfer-receiver-unmarked-invalid\.kon:9:6/);
// Statement separators keep the spec's own codes instead of collapsing into K2-SYN-003.
const semicolon = check('v2/conformance/fixtures/SYN-01-statement-semicolon.kon');
assert.equal(semicolon.status, 3, semicolon.text);
assert.match(semicolon.text, /K2-SYN-001:.*SYN-01-statement-semicolon\.kon:2:14/);
const boundary = check('v2/conformance/fixtures/SYN-03-two-statements.kon');
assert.equal(boundary.status, 3, boundary.text);
assert.match(boundary.text, /K2-SYN-002:.*SYN-03-two-statements\.kon:2:15/);
const legacy = check('v2/conformance/fixtures/SYN-03-legacy-arrow.kon');
assert.equal(legacy.status, 3, legacy.text);
assert.match(legacy.text, /K2-SYN-003:.*SYN-03-legacy-arrow\.kon:1:13/);
const alias = check('v2/conformance/projects/ALIAS-02-private/main.kon');
assert.equal(alias.status, 3, alias.text);
assert.match(alias.text, /K2-ALIAS-002:.*api\.kon:4:19/);
const invalid = check('v2/compiler/tests/fixtures/native-fresh-take-receiver.kon', ['--shared']);
assert.equal(invalid.status, 2, invalid.text);
assert.equal(fs.existsSync(path.join(root, 'target/no-such-c-compiler.exe')), false);
console.log('kon check: libraries and fresh receivers certified without clang; statement separators keep K2-SYN-001/002/003; ownership and imported alias failures retain locations; build-only flags rejected');
