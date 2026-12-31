'use strict';
// Decode the shared serializer schema; report field differences, not opaque hashes.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { verifyEditCopy, editCopyFiles } = require('./source_ir_edit_copy');
const root = path.resolve(__dirname, '../../..');
const [bridge, native] = process.argv.slice(2);
assert.ok(bridge && native, 'usage: source_ir_trace.js BRIDGE NATIVE');
const schema = fs.readFileSync(path.join(root, 'v2/ir/model.kon'), 'utf8');
const records = new Map([...schema.matchAll(/pub struct (\w+)\s*\{([^}]*)\}/g)].map(m =>
    [m[1], m[2].split(',').map(s => s.trim()).filter(Boolean).map(s => s.split(':').map(x => x.trim()))]));
function resolvedSpans(value, spans, key = '') {
    if (key === 'span') return value === '0' ? null : spans[Number(value) - 1];
    if (Array.isArray(value)) return value.map(v => resolvedSpans(v, spans));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([k]) => k !== 'spans')
        .map(([k, v]) => [k, resolvedSpans(v, spans, k)]));
    return value;
}
function decode(output) {
    const lines = output.trim().split(/\r?\n/);
    assert.equal(lines[0], 'ok');
    const values = lines.slice(5).map(Number);
    assert.ok(values.every(n => Number.isInteger(n) && n >= 0 && n <= 255), 'invalid serialized byte');
    const bytes = Buffer.from(values);
    const digest = createHash('sha256').update(bytes).digest();
    for (let i = 0; i < 4; i++) assert.equal(digest.readBigUInt64BE(i * 8).toString(), lines[i + 1], 'trace does not match module fingerprint');
    let offset = 0;
    function read(type) {
        const vector = /^Vec<(.+)>$/.exec(type);
        if (vector) {
            const length = Number(read('u64'));
            assert.ok(length <= bytes.length / 8, 'invalid vector length');
            return Array.from({ length }, () => read(vector[1]));
        }
        if (records.has(type)) return Object.fromEntries(records.get(type).map(([key, field]) => [key, read(field)]));
        const value = bytes.readBigUInt64BE(offset).toString();
        offset += 8;
        return value;
    }
    const result = read('Module');
    assert.equal(offset, bytes.length, 'serializer/schema mismatch');
    return result;
}
const corpus = JSON.parse(fs.readFileSync(path.join(root, 'target/source-ir-equivalence.json')));
const report = [];
const groups = {};
let validatedAnnotations = 0;
function constantBits(module, id) {
    const constant = module.constants[Number(id) - 1];
    assert.equal(constant.kind, '1', 'index annotation must refer to a value constant');
    const start = Number(constant.bytes.start), count = Number(constant.bytes.count);
    let bits = 0n;
    for (let i = count - 1; i >= 0; i--) bits = (bits << 8n) | BigInt(module.bytes[start + i]);
    return bits;
}
function verifyLiteralFolding(original, actual) {
    const before = structuredClone(original);
    const removed = new Set(), removedSpans = new Set(), folded = new Map();
    for (let i = 0; i < before.nodes.length; i++) {
        const node = before.nodes[i];
        if (node.kind !== '20' || node.op !== '6') continue; // Unary Negate
        const child = before.nodes[Number(node.a) - 1];
        if (child.kind !== '1') continue;
        const type = before.types[Number(child.ty) - 1];
        if (type.kind !== '3' && type.kind !== '4') continue;
        const span = before.spans[Number(child.span) - 1];
        const replacement = actual.nodes.find(n => n.kind === '1' && n.ty === node.ty &&
            JSON.stringify(actual.spans[Number(n.span) - 1]) === JSON.stringify(span));
        if (!replacement) continue;
        const bits = constantBits(before, child.a), width = BigInt(type.bits);
        const expected = type.kind === '4' ? bits ^ (1n << (width - 1n)) : BigInt.asUintN(Number(width), -bits);
        assert.equal(constantBits(actual, replacement.a), expected, 'folded literal must preserve arithmetic value and signed zero');
        assert.equal(child.a, replacement.a, 'folding must retain the constant identity');
        const constant = before.constants[Number(child.a) - 1];
        for (let byte = 0; byte < Number(constant.bytes.count); byte++) {
            before.bytes[Number(constant.bytes.start) + byte] = ((expected >> BigInt(byte * 8)) & 255n).toString();
        }
        removed.add(Number(node.a));
        removedSpans.add(Number(node.span));
        folded.set(i + 1, { ...child });
    }
    assert.ok(folded.size, 'literal group must contain a proved fold');
    const ids = new Map();
    let next = 0;
    for (let i = 1; i <= before.nodes.length; i++) if (!removed.has(i)) ids.set(i, (++next).toString());
    const remap = value => {
        if (value === '0') return value;
        assert.ok(ids.has(Number(value)), 'removed literal must not have another live use');
        return ids.get(Number(value));
    };
    before.nodes = before.nodes.flatMap((originalNode, i) => {
        if (removed.has(i + 1)) return [];
        const node = folded.get(i + 1) || originalNode;
        const kind = Number(node.kind);
        if ([10, 11, 13, 16, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27].includes(kind) || kind === 8 && node.call_target === '3') node.a = remap(node.a);
        if ([6, 7, 10, 11, 12, 21, 24, 26].includes(kind)) node.b = remap(node.b);
        if ([8, 10, 12].includes(kind)) node.c = remap(node.c);
        return [node];
    });
    before.node_inputs = before.node_inputs.map(remap);
    for (const f of before.functions) f.body = remap(f.body);
    for (const p of before.projections) p.index_node = remap(p.index_node);
    for (const c of before.constants) c.expression = remap(c.expression);
    for (const arm of before.arms) { arm.guard = remap(arm.guard); arm.body = remap(arm.body); }
    assert.ok(JSON.stringify(before.spans.filter((_, i) => !removedSpans.has(i + 1))) === JSON.stringify(actual.spans),
        'only folded operand spans may disappear');
    assert.ok(JSON.stringify(resolvedSpans(before, before.spans)) === JSON.stringify(resolvedSpans(actual, actual.spans)),
        'unrelated IR must remain identical after proved literal folding');
}
for (const entry of corpus.groups.digest) {
    const run = executable => {
        const result = spawnSync(path.resolve(executable), [entry.file, '--trace'], { cwd: root, encoding: 'utf8', timeout: 60000, maxBuffer: 128 << 20 });
        assert.ifError(result.error);
        assert.equal(result.status, 0, result.stderr);
        const fingerprint = result.stdout.replace(/\r\n/g, '\n').split('\n').slice(0, 5).join('\n') + '\n';
        assert.equal(fingerprint, executable === bridge ? entry.reference.stdout : entry.actual.stdout,
            'source or snapshot changed since the full equivalence run');
        return decode(result.stdout);
    };
    const before = run(bridge), after = run(native);
    const differences = [];
    function compare(a, b, location) {
        if (JSON.stringify(a) === JSON.stringify(b)) return;
        if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) {
            differences.push({ location: location + '.length', before: a.length, after: b.length });
            return;
        }
        if (a && b && typeof a === 'object' && typeof b === 'object') {
            for (const key of Object.keys(a)) compare(a[key], b[key], location + '.' + key);
        } else differences.push({ location, before: a, after: b });
    }
    compare(before, after, 'module');
    const validatedBefore = validatedAnnotations;
    let group = 'unclassified';
    if (differences.every(d => /^module\.projections\.\d+\.constant$/.test(d.location))) group = 'constant-index-metadata';
    else if (differences.some(d => d.location === 'module.interface_constraints.length')) group = 'interface-bound-metadata';
    else if (differences.some(d => /^module\.parameters\.\d+\.capability$/.test(d.location))) group = 'builtin-scalar-parameter-lowering';
    else if (differences.some(d => d.location === 'module.parameters.length') && differences.some(d => d.location === 'module.imported_summaries.length')) group = 'builtin-scalar-parameter-lowering';
    else if (differences.some(d => /^module\.bytes\.\d+$/.test(d.location))) group = 'literal-representation';
    else if (differences.every(d => /^module\.(locals|places)\.\d+\.ty$/.test(d.location))) group = 'pattern-binding-copy-types';
    else if (differences.some(d => d.location === 'module.locals.length')) group = 'temporary-materialization';
    // Track B (approved): instantiated generic nominals with all-Copy fields are Copy.
    if (group === 'unclassified' && differences.length && differences.every(d => /^module\.types\.\d+\.copy$/.test(d.location) ||
        /^module\.nodes\.\d+\.(kind|op|flags)$/.test(d.location)) && differences.some(d => /\.copy$/.test(d.location))) group = 'generic-instance-copy';
    // Track B: interning the prelude word `Copy` adds one name (4 bytes) and shifts later name/byte indices.
    else if (group === 'unclassified' && differences.length && differences.every(d => /^module\.(names|bytes)\.length$/.test(d.location) ||
        /\.name$/.test(d.location) || /\.bytes\.start$/.test(d.location))) group = 'prelude-name-interning';
    else if (group === 'unclassified' && differences.some(d => d.location === 'module.spans.length') &&
        differences.every(d => d.location === 'module.spans.length' || /\.span$/.test(d.location))) group = 'source-span-reindexing';
    let verifiedCorrection = false;
    if (editCopyFiles.includes(entry.file)) {
        verifyEditCopy(before, after);
        group = 'inferred-edit-pointee-copy';
        verifiedCorrection = true;
    } else if (group === 'constant-index-metadata') {
        for (const difference of differences) {
            assert.equal(difference.before, '0', 'only previously absent annotations may be enriched');
            const index = Number(difference.location.split('.')[2]);
            const projection = after.projections[index];
            assert.equal(projection.kind, '2', 'annotation must belong to an index projection');
            const node = after.nodes[Number(projection.index_node) - 1];
            assert.equal(node.kind, '1', 'annotated index must be a literal');
            assert.equal(projection.constant, node.a, 'annotation must identify the actual index constant');
            const selected = constantBits(after, projection.constant);
            // Find this projection's array owner through each referring place.
            const places = after.places.filter(place => index >= Number(place.projections.start) && index < Number(place.projections.start) + Number(place.projections.count));
            assert.ok(places.length, 'annotated projection must be reachable from a place');
            for (const place of places) {
                let owner = after.locals[Number(place.root) - 1].ty;
                for (let i = Number(place.projections.start); i < index; i++) owner = after.projections[i].ty;
                let type = after.types[Number(owner) - 1];
                while (type.kind === '13' || type.kind === '14') type = after.types[Number(type.element) - 1];
                assert.equal(type.kind, '16', 'constant index proof requires a fixed array');
                assert.ok(selected < constantBits(after, type.length), 'annotated index must be in bounds');
            }
        }
        validatedAnnotations++;
    } else if (group === 'pattern-binding-copy-types') {
        for (const difference of differences) {
            const previous = before.types[Number(difference.before) - 1];
            const current = after.types[Number(difference.after) - 1];
            assert.equal(previous.kind, '13', 'only a borrowed binding may be shortened');
            assert.equal(previous.element, difference.after, 'Copy binding must retain its element type');
            assert.equal(current.copy, '1', 'only Copy payloads may become owned bindings');
        }
        validatedAnnotations++;
    } else if (group === 'generic-instance-copy') {
        for (const difference of differences.filter(d => /.copy$/.test(d.location))) {
            assert.equal(difference.before, '2', 'only Affine may be promoted');
            assert.equal(difference.after, '1', 'promotion target is Copy');
            const type = after.types[Number(difference.location.split('.')[2])];
            // An instance over types, const values or both (spec 26.23).
            assert.ok(Number(type.arguments.count) + Number(type.value_arguments.count) > 0, 'only instantiated generic nominals');
        }
        validatedAnnotations++;
    } else if (group === 'prelude-name-interning') {
        assert.equal(after.names.length, before.names.length + 1, 'exactly one name is added');
        assert.equal(after.bytes.length, before.bytes.length + 4, 'the added name is four bytes (Copy)');
        validatedAnnotations++;
    } else if (group === 'literal-representation') {
        verifyLiteralFolding(before, after);
        validatedAnnotations++;
    } else if (group === 'source-span-reindexing') {
        assert.deepEqual(resolvedSpans(after, after.spans), resolvedSpans(before, before.spans),
            'every referenced source span and all non-span IR must be identical');
        const oldSpans = new Set(before.spans.map(span => JSON.stringify(span)));
        const newSpans = new Set(after.spans.map(span => JSON.stringify(span)));
        assert([...oldSpans].every(span => newSpans.has(span)), 'original source spans must remain present');
        for (const { source, start, end } of after.spans) {
            assert(BigInt(start) <= BigInt(end), 'source span is inverted');
            if (source !== '0') {
                const file = after.sources[Number(source) - 1];
                assert(file && BigInt(end) <= BigInt(file.bytes), 'source span lies outside its file');
            }
        }
        validatedAnnotations++;
    } else if (group === 'interface-bound-metadata') {
        assert.ok(after.interface_constraints.length > before.interface_constraints.length, 'bounds must only be added');
        assert.deepEqual(after.interface_constraints.slice(0, before.interface_constraints.length), before.interface_constraints);
        for (const constraint of after.interface_constraints.slice(before.interface_constraints.length)) {
            const declaration = after.declarations[Number(constraint.declaration) - 1];
            assert.equal(declaration.kind, '5', 'new bound must name an interface');
            const types = constraint.type_arguments, values = constraint.value_arguments;
            assert.ok(Number(types.start) + Number(types.count) <= after.type_inputs.length);
            assert.ok(Number(values.start) + Number(values.count) <= after.constant_inputs.length);
        }
        const previous = resolvedSpans(before, before.spans), current = resolvedSpans(after, after.spans);
        current.interface_constraints = previous.interface_constraints;
        assert.ok(JSON.stringify(previous) === JSON.stringify(current), 'only extra resolved bounds and their source spans may differ');
        validatedAnnotations++;
    }
    (groups[group] ||= []).push(entry.file);
    report.push({ file: entry.file, group, verifiedTransformation: validatedAnnotations > validatedBefore, verifiedCorrection, differences });
}
// These are investigation groups, never exemptions from the parity gate.
for (const [group, files] of Object.entries(groups)) console.log(`${group}: ${files.length}`);
console.log(`Validated structural transformations: ${validatedAnnotations}`);
fs.writeFileSync(path.join(root, 'target/source-ir-trace.json'), JSON.stringify({ groups, cases: report }, null, 2));
