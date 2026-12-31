'use strict';
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const path = require('node:path');
const compiler = path.resolve(process.argv[2]);
function frame(value) {
    const body = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
    return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]);
}
function session(input, status = 0) {
    const result = spawnSync(compiler, ['lsp'], {input, timeout: 10000, windowsHide: true});
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stdout.toString() + result.stderr.toString());
    assert.equal(result.stderr.length, 0);
    const messages = [];
    let bytes = result.stdout;
    while (bytes.length) {
        const end = bytes.indexOf('\r\n\r\n');
        assert(end >= 0, 'truncated response header');
        const match = /^Content-Length: (\d+)$/.exec(bytes.subarray(0, end).toString());
        assert(match, 'stdout contains non-protocol text');
        const length = Number(match[1]);
        assert(bytes.length >= end + 4 + length, 'truncated response body');
        messages.push(JSON.parse(bytes.subarray(end + 4, end + 4 + length).toString()));
        bytes = bytes.subarray(end + 4 + length);
    }
    return messages;
}
const request = (id, method, params = {}) => ({jsonrpc:'2.0', id, method, params});
const messages = session(Buffer.concat([
    frame(request(0, 'textDocument/hover')),
    frame('{'),
    frame(request('khởi tạo 🐈', 'initialize', {capabilities:{}})),
    frame({jsonrpc:'2.0', method:'initialized', params:{}}),
    frame(request(2, 'initialize')),
    frame(request(3, 'unknown/method')),
    frame(request(2147483648, 'unknown/method')),
    frame(request(1.5, 'unknown/method')),
    frame(request(4, 'shutdown')),
    frame({jsonrpc:'2.0', method:'exit'}),
]));
assert.deepEqual(messages.map(m => m.id), [0, null, 'khởi tạo 🐈', 2, 3, null, null, 4]);
assert.equal(messages[0].error.code, -32002);
assert.equal(messages[1].error.code, -32700);
assert.equal(messages[2].result.serverInfo.name, 'KonLang');
assert.equal(messages[3].error.code, -32600);
assert.equal(messages[4].error.code, -32601);
assert.equal(messages[5].error.code, -32600);
assert.equal(messages[6].error.code, -32600);
assert.equal(messages[7].result, null);
session(frame({jsonrpc:'2.0',method:'exit'}), 1);
session(Buffer.from('Content-Length: 9\r\n\r\n{}'), 2);
session(Buffer.from('Content-Length: 2\r\nContent-Length: 2\r\n\r\n{}'), 2);
session(Buffer.from('Content-Length: 18446744073709551616\r\n\r\n'), 2);
session(Buffer.concat([Buffer.from('Content-Length: 1\r\n\r\n'),Buffer.from([255])]), 2);
console.log('LSP transport: byte framing, UTF-8 IDs, lifecycle, parse errors and invalid/truncated frames passed');
const uri = process.platform === 'win32' ? 'file:///C:/kon-lsp-fixture.kon' : 'file:///tmp/kon-lsp-fixture.kon';
const notification = (method, params) => frame({jsonrpc:'2.0', method, params});
const edited = session(Buffer.concat([
    frame(request(1, 'initialize')),
    notification('textDocument/didOpen', {textDocument:{uri,languageId:'kon',version:1,
        text:'// 🐈\r\nfunc main():i32 {\r\n    return 1; return 0\r\n}\r\n'}}),
    notification('textDocument/didChange', {textDocument:{uri,version:1},contentChanges:[{text:'invalid'}]}),
    notification('textDocument/didChange', {textDocument:{uri,version:2},contentChanges:[{text:'func main():i32 { return 0 }\n'}]}),
    frame(request(5, 'textDocument/formatting', {textDocument:{uri,version:1},options:{tabSize:4,insertSpaces:true}})),
    frame(request(6, 'textDocument/formatting', {textDocument:{uri,version:2},options:{tabSize:4,insertSpaces:true}})),
    notification('textDocument/didClose', {textDocument:{uri}}),
    frame(request(2, 'shutdown')),
    notification('exit', {}),
]));
assert.equal(edited[0].result.capabilities.textDocumentSync.change, 2);
const diagnostics = edited.filter(m => m.method === 'textDocument/publishDiagnostics');
assert.equal(diagnostics.length, 3, 'stale document versions must not replace the overlay');
assert.equal(diagnostics[0].params.uri, uri);
assert.equal(diagnostics[0].params.version, 1);
assert.equal(diagnostics[0].params.diagnostics[0].code, 'K2-SYN-001');
assert.deepEqual(diagnostics[0].params.diagnostics[0].range.start, {line:2, character:12});
assert.deepEqual(diagnostics[1].params.diagnostics, []);
assert.equal(diagnostics[1].params.version, 2);
assert.deepEqual(diagnostics[2].params.diagnostics, []);
assert.equal(edited.find(m => m.id === 5).error.code, -32801);
const edits = edited.find(m => m.id === 6).result;
assert.equal(edits.length, 1);
assert.deepEqual(edits[0].range, {start:{line:0,character:0},end:{line:1,character:0}});
assert.equal(edits[0].newText, 'func main(): i32 { return 0 }\n');
console.log('LSP document sync: unsaved CRLF/UTF-8 source, real parser diagnostics, stale versions and close passed');
console.log('LSP formatting: shared formatter checks hold; stale-version edits rejected');
const limited = session(Buffer.concat([
    frame(request(1,'initialize')),
    notification('textDocument/didOpen',{textDocument:{uri,version:1,text:'//'+ 'x'.repeat(8388607)}}),
    frame(request(2,'textDocument/formatting',{textDocument:{uri}})),
    notification('textDocument/didClose',{textDocument:{uri}}),
    frame(request(3,'shutdown')), notification('exit',{}),
]));
assert.equal(limited[1].params.diagnostics[0].code, 'K2-FRONTEND-001');
assert.equal(limited[2].error.code, -32803);
assert.deepEqual(limited[3].params.diagnostics, []);
console.log('LSP resource limits: oversized source diagnosed; formatting refused; close clears diagnostics');
const incremental = session(Buffer.concat([
    frame(request(1,'initialize')),
    notification('textDocument/didOpen',{textDocument:{uri,version:1,text:'// 😀\r\nfunc main():i32 { return 0 }\r\n'}}),
    notification('textDocument/didChange',{textDocument:{uri,version:2},contentChanges:[
        {range:{start:{line:0,character:4},end:{line:0,character:5}},text:'broken surrogate'},
    ]}),
    // Invalid ranges must leave both source and version intact; version 2 is still usable.
    notification('textDocument/didChange',{textDocument:{uri,version:2},contentChanges:[
        {range:{start:{line:0,character:3},end:{line:0,character:5}},text:'🐈'},
        {range:{start:{line:1,character:25},end:{line:1,character:25}},text:';'},
    ]}),
    notification('textDocument/didChange',{textDocument:{uri,version:3},contentChanges:[
        {range:{start:{line:1,character:25},end:{line:1,character:26}},text:''},
        {range:{start:{line:90,character:0},end:{line:90,character:0}},text:'bad'},
    ]}),
    // A multi-edit notification is atomic: its first edit must not survive a bad second range.
    notification('textDocument/didChange',{textDocument:{uri,version:3},contentChanges:[
        {range:{start:{line:1,character:25},end:{line:1,character:26}},text:''},
    ]}),
    frame(request(2,'shutdown')),notification('exit',{}),
]));
assert.equal(incremental[0].result.capabilities.textDocumentSync.change,2);
const changes=incremental.filter(m=>m.method==='textDocument/publishDiagnostics');
assert.deepEqual(changes.map(m=>m.params.version),[1,2,3]);
assert.deepEqual(changes[0].params.diagnostics,[]);
assert.equal(changes[1].params.diagnostics[0].code,'K2-SYN-001');
assert.deepEqual(changes[1].params.diagnostics[0].range.start,{line:1,character:25});
assert.deepEqual(changes[2].params.diagnostics,[]);
console.log('LSP incremental edits: UTF-16 surrogate boundaries, sequential edits and atomic invalid-range rejection passed');
const fs = require('node:fs');
const unicodeScenario = JSON.parse(fs.readFileSync(path.join(__dirname,'../../conformance/scenarios/TOOL-01-utf16.json'),'utf8'));
const unicodeSource = fs.readFileSync(path.join(__dirname,'../../conformance/fixtures/TOOL-01-utf16.kon'),'utf8');
const unicodeMessages = session(Buffer.concat([
    frame(request(1,'initialize')),
    notification('textDocument/didOpen',{textDocument:{uri,version:1,text:unicodeSource}}),
    ...unicodeScenario.steps.filter(s=>s.operation==='didChange').map(s=>notification('textDocument/didChange',{
        textDocument:{uri,version:s.version},contentChanges:[{range:s.range,text:s.text}],
    })),
    frame(request(3,'textDocument/formatting',{textDocument:{uri,version:2}})),
    notification('textDocument/didClose',{textDocument:{uri}}),
    frame(request(2,'shutdown')),notification('exit',{}),
]));
const unicodeDiagnostics=unicodeMessages.filter(m=>m.method==='textDocument/publishDiagnostics');
assert.deepEqual(unicodeDiagnostics.map(m=>m.params.version),[1,2,2]);
assert.equal(unicodeDiagnostics[0].params.diagnostics[0].code,'K2-TEXT-001');
assert.deepEqual(unicodeDiagnostics[0].params.diagnostics[0].range,unicodeScenario.initial_diagnostics[0].range);
assert.deepEqual(unicodeDiagnostics[1].params.diagnostics,[]);
assert.deepEqual(unicodeDiagnostics[2].params.diagnostics,[]);
assert(Array.isArray(unicodeMessages.find(m=>m.id===3).result));
console.log('TOOL-01 UTF-16 scenario: source-derived text diagnostic, incremental correction, stale-version rejection, formatting and close passed');
const envelope = session(Buffer.concat([
    frame('[' + '0,'.repeat(262144) + '0]'),
    frame(request(1,'initialize')), frame(request(2,'shutdown')), notification('exit',{}),
]));
assert.equal(envelope[0].error.code, -32600);
assert.match(envelope[0].error.message, /resource limit/);
assert.equal(envelope[1].id, 1, 'server must recover without allocating an unbounded JSON tree');
