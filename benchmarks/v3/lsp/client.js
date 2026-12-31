'use strict';
// A `kon lsp` process to drive from a test or benchmark: every message in order, with the time of each reply.
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
class Server {
    constructor(command, args = ['lsp'], env = process.env) {
        this.child = spawn(command, args, { windowsHide: true, env });
        this.buffer = Buffer.alloc(0);
        this.next = 1;
        this.waiting = new Map();
        this.listeners = [];
        this.stderr = '';
        // The last diagnostics published for each document.
        this.latest = new Map();
        this.child.stdout.on('data', d => this.receive(d));
        this.child.stderr.on('data', d => { this.stderr += d; });
        this.exited = new Promise(resolve => this.child.on('close', code => {
            for (const { reject } of this.waiting.values()) reject(new Error(`server exited ${code}\n${this.stderr}`));
            this.listeners.forEach(l => l.reject(new Error(`server exited ${code}\n${this.stderr}`)));
            resolve(code);
        }));
    }
    receive(data) {
        this.buffer = Buffer.concat([this.buffer, data]);
        for (;;) {
            const end = this.buffer.indexOf('\r\n\r\n');
            if (end < 0) return;
            const size = Number(/Content-Length: (\d+)/.exec(this.buffer.subarray(0, end).toString())[1]);
            if (this.buffer.length < end + 4 + size) return;
            const message = JSON.parse(this.buffer.subarray(end + 4, end + 4 + size).toString());
            this.buffer = this.buffer.subarray(end + 4 + size);
            if (message.id !== undefined) {
                const w = this.waiting.get(message.id);
                this.waiting.delete(message.id);
                if (message.error) w.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
                else w.resolve(message.result);
            } else {
                if (message.method === 'textDocument/publishDiagnostics') this.latest.set(message.params.uri, message.params.diagnostics);
                for (const l of [...this.listeners]) if (l.match(message)) { this.listeners.splice(this.listeners.indexOf(l), 1); l.resolve(message.params); }
            }
        }
    }
    send(message) {
        const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }));
        this.child.stdin.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]));
    }
    request(method, params = {}) {
        const id = this.next++;
        return new Promise((resolve, reject) => { this.waiting.set(id, { resolve, reject }); this.send({ id, method, params }); });
    }
    notify(method, params = {}) { this.send({ method, params }); }
    // The diagnostics published for this version of the document.
    diagnostics(uri, version) {
        return new Promise((resolve, reject) => {
            const late = setTimeout(() => reject(new Error(`no diagnostics for ${uri} version ${version} in 60 s`)), 60000);
            this.listeners.push({ resolve: v => { clearTimeout(late); resolve(v); }, reject: e => { clearTimeout(late); reject(e); },
                match: m => m.method === 'textDocument/publishDiagnostics' && m.params.uri === uri && m.params.version === version });
        });
    }
    async open(file, text) {
        const uri = pathToFileURL(file).href;
        const doc = { uri, version: 1, text, file };
        const published = this.diagnostics(uri, 1);
        const start = process.hrtime.bigint();
        this.notify('textDocument/didOpen', { textDocument: { uri, languageId: 'kon', version: 1, text } });
        doc.diagnostics = (await published).diagnostics;
        doc.ms = Number(process.hrtime.bigint() - start) / 1e6;
        return doc;
    }
    // Replaces `length` characters at an offset of the text, as typing does, and waits for the diagnostics.
    async edit(doc, at, length, text) {
        const position = offset => {
            const before = doc.text.slice(0, offset).split('\n');
            return { line: before.length - 1, character: before.at(-1).length };
        };
        const range = { start: position(at), end: position(at + length) };
        doc.text = doc.text.slice(0, at) + text + doc.text.slice(at + length);
        doc.version++;
        const published = this.diagnostics(doc.uri, doc.version);
        const start = process.hrtime.bigint();
        this.notify('textDocument/didChange', { textDocument: { uri: doc.uri, version: doc.version }, contentChanges: [{ range, text }] });
        doc.diagnostics = (await published).diagnostics;
        doc.ms = Number(process.hrtime.bigint() - start) / 1e6;
        return doc;
    }
    async timed(method, params) {
        const start = process.hrtime.bigint();
        const result = await this.request(method, params);
        return { result, ms: Number(process.hrtime.bigint() - start) / 1e6 };
    }
    async stop() {
        await this.request('shutdown');
        this.notify('exit');
        return this.exited;
    }
}
module.exports = { Server };
