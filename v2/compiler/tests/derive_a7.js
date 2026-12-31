'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

assert.equal(process.argv.length, 5, 'usage: derive_a7.js COMPILER CLANG OWN_EMIT');
const [compiler, clang, emitter] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const fixtures = path.join(__dirname, 'fixtures/derive-a7');
const work = fs.mkdtempSync(path.join(root, 'target/derive-a7-'));
const suffix = process.platform === 'win32' ? '.exe' : '';
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_LIBRARY;

function run(program, args, options = {}) {
    const result = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', windowsHide: true,
        timeout: 120_000, ...options });
    assert.ifError(result.error);
    assert.equal(result.status, options.status ?? 0, `${args.join(' ')}\n${result.stdout}${result.stderr}`);
    return result.stdout;
}

const positives = ['point', 'point-handwritten', 'struct-key', 'enum-payload', 'generic-use', 'temporary-text'];
for (const name of positives) {
    for (const mode of ['O0', 'O2']) {
        const binary = path.join(work, name + '-' + mode + suffix);
        run(compiler, ['build', path.join(fixtures, name + '.kon'), '-o', binary,
            ...(mode === 'O2' ? ['--release'] : [])]);
        assert.equal(run(binary, []), '');
    }
}

const negatives = [
    ['private-field', 'K2-IFACE-001', '2:5'],
    ['nonconforming-field', 'K2-IFACE-001', '5:21'],
    ['boxed-field', 'K2-IFACE-001', '2:22'],
    ['not-copy', 'K2-TYPE-002', '2:5'],
];
for (const [name, code, location] of negatives) {
    const file = path.join(fixtures, name + '.kon');
    const first = run(compiler, ['check', file], { status: 3 }).split(/\r?\n/)[0];
    assert(first.startsWith(`${code}:`) && first.endsWith(`${name}.kon:${location}`), first);
}

function emit(name) {
    return run(emitter, [], { env: { ...env, KON_OWN_FILE: path.join(fixtures, name + '.kon') } });
}
const derived = emit('point');
assert.match(derived, /define i32 @main\(/);
assert.equal(emit('point'), derived, 'repeated derive emits identical LLVM IR');
assert.equal(emit('point-handwritten'), derived, 'derived and handwritten methods emit identical LLVM IR');

const point = path.join(fixtures, 'point.kon');
const formatted = run(compiler, ['fmt', '--stdout', point]);
assert.match(formatted, /struct Point derive\(Copy, Show, Order\)/);
assert(!formatted.includes('func compare'), 'formatter exposes the clause and leaves synthesized methods implicit');
const copy = path.join(work, 'formatted.kon');
fs.writeFileSync(copy, formatted);
assert.equal(run(compiler, ['fmt', '--stdout', copy]), formatted);

const text = fs.readFileSync(point, 'utf8');
const uri = pathToFileURL(point).href;
const lines = text.split(/\r?\n/);
const call = lines.findIndex(line => line.includes('.compare('));
const messages = [
    { id: 1, method: 'initialize', params: {} },
    { method: 'textDocument/didOpen', params: { textDocument: { uri, version: 1, text } } },
    { id: 2, method: 'textDocument/definition', params: { textDocument: { uri, version: 1 },
        position: { line: call, character: lines[call].indexOf('compare') } } },
    { id: 3, method: 'shutdown', params: {} },
    { method: 'exit', params: {} },
];
const input = messages.map(message => {
    const body = JSON.stringify({ jsonrpc: '2.0', ...message });
    return `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
}).join('');
let output = Buffer.from(run(compiler, ['lsp'], { input }));
let definition;
while (output.length > 0) {
    const header = output.indexOf('\r\n\r\n');
    assert(header >= 0, 'missing LSP header');
    const size = Number(/^Content-Length: (\d+)$/.exec(output.subarray(0, header).toString())[1]);
    const reply = JSON.parse(output.subarray(header + 4, header + 4 + size));
    if (reply.id === 2) definition = reply.result;
    output = output.subarray(header + 4 + size);
}
assert.equal(definition?.length, 1);
assert.equal(definition[0].uri, uri);
assert.deepEqual(definition[0].range.start, { line: 0, character: lines[0].indexOf('Order') });

const accounting = run(process.execPath, [path.join(root, 'benchmarks/v3/core/tools/acct_run.js'), emitter, clang,
    ...positives.map(name => path.relative(root, path.join(fixtures, name + '.kon')))]);
for (const name of positives) {
    const line = accounting.split(/\r?\n/).find(row => row.startsWith(`${name} `));
    assert.match(line ?? '', /exit 0 .*live_blocks=0 live_bytes=0/, `allocation accounting for ${name}: ${line}`);
}
console.log(`Derive A7: ${positives.length} positives at O0/O2, ${negatives.length} pinned negatives, identical LLVM IR, formatter, LSP and allocation accounting passed`);
