'use strict';
// One run of `kon lsp` on a file: its diagnostics and the answers to `requests`, each [method, line, character] from 0,
// with the new name for a rename.
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

const frame = value => { const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...value })); return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]); };
module.exports = (kon, env, file, text, requests, typed) => {
    const uri = pathToFileURL(file).href;
    const messages = [
        { id: 'start', method: 'initialize', params: {} },
        { method: 'textDocument/didOpen', params: { textDocument: { uri, version: 1, text } } },
        ...(typed === undefined ? [] : [{ method: 'textDocument/didChange', params: { textDocument: { uri, version: 2 }, contentChanges: [{ text: typed }] } }]),
        ...requests.map(([method, line, character, newName], id) => ({ id, method: `textDocument/${method}`, params: { textDocument: { uri }, position: { line, character }, newName, context: { includeDeclaration: true } } })),
        { id: 'end', method: 'shutdown', params: {} },
        { method: 'exit' },
    ];
    const session = spawnSync(kon, ['lsp'], { env, timeout: 60000, windowsHide: true, maxBuffer: 32 << 20, input: Buffer.concat(messages.map(frame)) });
    let bytes = session.stdout;
    const answers = [], diagnostics = [];
    while (bytes.length) {
        const end = bytes.indexOf('\r\n\r\n');
        const size = Number(/Content-Length: (\d+)/.exec(bytes.subarray(0, end).toString())[1]);
        const message = JSON.parse(bytes.subarray(end + 4, end + 4 + size).toString());
        bytes = bytes.subarray(end + 4 + size);
        if (typeof message.id === 'number') answers[message.id] = message.result ?? message.error;
        if (message.method === 'textDocument/publishDiagnostics') diagnostics.push(...message.params.diagnostics);
    }
    return { answers, diagnostics, uri };
};
