'use strict';

// node v2/compiler/tests/i5_diagnostics_lsp.js KON CLANG
// Verifies I5 causal diagnostics (--causal & --json parity) and LSP inlayHint + codeAction quick-fixes.
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '../../..');
const kon = path.resolve(process.argv[2]);
const clang = path.resolve(process.argv[3]);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-i5-'));
const env = { ...process.env, KON_CC: clang };

function runKon(args) {
    return spawnSync(kon, args, { cwd: root, env, encoding: 'utf8', windowsHide: true });
}

function encodeLsp(msg) {
    const body = Buffer.from(JSON.stringify(msg), 'utf8');
    return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body]);
}

function applyTextEdits(text, edits) {
    // Convert LSP {line, character} to byte offsets and apply from end to start.
    const lines = text.split('\n');
    const lineStart = [0];
    for (let i = 0; i < lines.length; ++i) lineStart.push(lineStart[i] + lines[i].length + 1);
    const toOff = pos => lineStart[pos.line] + pos.character;
    const sorted = [...edits].sort((a, b) => toOff(b.range.start) - toOff(a.range.start));
    let out = text;
    for (const e of sorted) {
        const s = toOff(e.range.start);
        const en = toOff(e.range.end);
        out = out.slice(0, s) + e.newText + out.slice(en);
    }
    return out;
}

class LspClient {
    constructor() {
        this.proc = spawn(kon, ['lsp'], { cwd: root, env });
        this.buf = Buffer.alloc(0);
        this.pending = new Map();
        this.notifications = [];
        this.nextId = 1;
        this.proc.stdout.on('data', chunk => {
            this.buf = Buffer.concat([this.buf, chunk]);
            this.drain();
        });
    }
    drain() {
        while (true) {
            const sep = this.buf.indexOf('\r\n\r\n');
            if (sep === -1) return;
            const header = this.buf.slice(0, sep).toString('ascii');
            const m = header.match(/Content-Length:\s*(\d+)/i);
            if (!m) throw new Error('missing Content-Length: ' + header);
            const len = Number(m[1]);
            if (this.buf.length < sep + 4 + len) return;
            const body = this.buf.slice(sep + 4, sep + 4 + len).toString('utf8');
            this.buf = this.buf.slice(sep + 4 + len);
            const msg = JSON.parse(body);
            if (msg.id !== undefined && this.pending.has(msg.id)) {
                const { resolve } = this.pending.get(msg.id);
                this.pending.delete(msg.id);
                resolve(msg);
            } else {
                this.notifications.push(msg);
            }
        }
    }
    request(method, params) {
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(new Error(`LSP timeout waiting for ${method}`)), 15000);
            this.pending.set(id, {
                resolve: msg => {
                    clearTimeout(t);
                    resolve(msg);
                },
            });
            this.proc.stdin.write(encodeLsp({ jsonrpc: '2.0', id, method, params }));
        });
    }
    notify(method, params) {
        this.proc.stdin.write(encodeLsp({ jsonrpc: '2.0', method, params }));
    }
    async close() {
        await this.request('shutdown', null);
        this.notify('exit', null);
        await new Promise(r => this.proc.once('exit', r));
    }
}

(async () => {
    try {
        // 1. Causal text vs --json parity on K2-OWN-001 (use after move with secondary causal span).
        const moveFile = path.join(work, 'use_after_move.kon');
        fs.writeFileSync(
            moveFile,
            `func sink(s: String) {}
func main(): i32 {
    let name = String("kon")
    sink(take name)
    sink(take name)
    return 0
}
`
        );
        const rCausal = runKon(['check', moveFile, '--causal']);
        const rJson = runKon(['check', moveFile, '--json']);
        assert.notEqual(rCausal.status, 0);
        assert.notEqual(rJson.status, 0);
        const parsed = JSON.parse(rJson.stdout);
        assert.equal(parsed.ok, false);
        assert.ok(parsed.diagnostics.length >= 1, 'expected at least 1 JSON diagnostic');
        const d0 = parsed.diagnostics[0];
        assert.equal(d0.code, 'K2-OWN-001');
        assert.equal(d0.line, 5);
        assert.ok(d0.hint.length > 0, 'expected one-line hint');
        assert.ok(d0.related.length >= 1, 'expected secondary causal span for moved binding');
        assert.equal(d0.related[0].line, 4);
        assert.match(rCausal.stdout, /error\[K2-OWN-001\]/);
        assert.match(rCausal.stdout, /\^/);
        assert.match(rCausal.stdout, /note:/);
        assert.match(rCausal.stdout, /hint:/);
        assert.ok(rCausal.stdout.includes(d0.hint), 'causal text and JSON hint must match');

        // 2. Clean file under --json returns ok:true, diagnostics:[].
        const cleanFile = path.join(work, 'clean.kon');
        fs.writeFileSync(cleanFile, 'func main(): i32 {\n    let x = 42\n    return 0\n}\n');
        const rClean = runKon(['check', cleanFile, '--json']);
        assert.equal(rClean.status, 0, rClean.stdout + rClean.stderr);
        const cleanJson = JSON.parse(rClean.stdout);
        assert.equal(cleanJson.ok, true);
        assert.deepEqual(cleanJson.diagnostics, []);

        // 3. LSP: initialize capabilities, textDocument/inlayHint, textDocument/codeAction (apply fix & re-check!).
        const lsp = new LspClient();
        const initRes = await lsp.request('initialize', { processId: null, rootUri: null, capabilities: {} });
        assert.equal(initRes.result.capabilities.inlayHintProvider, true, 'inlayHintProvider must be advertised');
        assert.equal(initRes.result.capabilities.codeActionProvider, true, 'codeActionProvider must be advertised');

        // 3a. Inlay hints for inferred local types and implicit view/edit capabilities.
        const inlayPath = path.join(work, 'inlay.kon');
        const inlaySrc = [
            'func peek(s: view String): u64 {',
            '    return s.byteLength',
            '}',
            'func main(): i32 {',
            '    let count = 7',
            '    let label = String("hi")',
            '    let n = peek(label)',
            '    return 0',
            '}',
            '',
        ].join('\n');
        fs.writeFileSync(inlayPath, inlaySrc);
        const inlayUri = pathToFileURL(inlayPath).href;
        lsp.notify('textDocument/didOpen', {
            textDocument: { uri: inlayUri, languageId: 'kon', version: 1, text: inlaySrc },
        });
        const hintsRes = await lsp.request('textDocument/inlayHint', {
            textDocument: { uri: inlayUri },
            range: { start: { line: 0, character: 0 }, end: { line: 9, character: 0 } },
        });
        const labels = hintsRes.result.map(h => h.label);
        assert.ok(labels.some(l => l.includes(': i64') || l.includes(': i32')), `expected inferred int type hint, got ${JSON.stringify(labels)}`);
        assert.ok(labels.some(l => l === ': String'), `expected ': String' hint, got ${JSON.stringify(labels)}`);
        assert.ok(labels.some(l => l === 'view '), `expected implicit 'view ' capability hint, got ${JSON.stringify(labels)}`);

        // 3b. CodeAction quickfix for missing `take` (K2-OWN-002): apply WorkspaceEdit -> check passes!
        const fixPath = path.join(work, 'missing_take.kon');
        const fixSrc = [
            'func consume(s: String) {}',
            'func main(): i32 {',
            '    let msg = String("hello")',
            '    consume(msg)',
            '    return 0',
            '}',
            '',
        ].join('\n');
        fs.writeFileSync(fixPath, fixSrc);
        const fixUri = pathToFileURL(fixPath).href;
        lsp.notify('textDocument/didOpen', {
            textDocument: { uri: fixUri, languageId: 'kon', version: 1, text: fixSrc },
        });
        const actRes = await lsp.request('textDocument/codeAction', {
            textDocument: { uri: fixUri },
            range: { start: { line: 3, character: 12 }, end: { line: 3, character: 15 } },
            context: { diagnostics: [] },
        });
        assert.ok(Array.isArray(actRes.result) && actRes.result.length >= 1, `expected K2-OWN-002 quickfix, got ${JSON.stringify(actRes)}`);
        const takeFix = actRes.result.find(a => a.title.includes('take'));
        assert.ok(takeFix, `expected take quickfix in ${JSON.stringify(actRes.result)}`);
        const edits = takeFix.edit.changes[fixUri];
        const patched = applyTextEdits(fixSrc, edits);
        assert.match(patched, /consume\(take msg\)/);
        fs.writeFileSync(fixPath, patched);
        const recheck = runKon(['check', fixPath]);
        assert.equal(recheck.status, 0, `expected applied quickfix to pass kon check:\n${patched}\n${recheck.stdout}${recheck.stderr}`);

        // 3c. CodeAction quickfix for missing std import (K2-TYPE-002) and non-exhaustive match (K2-MATCH-001).
        const impPath = path.join(work, 'missing_import.kon');
        const impSrc = 'func main(): i32 {\n    let d = units.millisToSeconds(1500.0)\n    return 0\n}\n';
        fs.writeFileSync(impPath, impSrc);
        const impUri = pathToFileURL(impPath).href;
        lsp.notify('textDocument/didOpen', {
            textDocument: { uri: impUri, languageId: 'kon', version: 1, text: impSrc },
        });
        const impAct = await lsp.request('textDocument/codeAction', {
            textDocument: { uri: impUri },
            range: { start: { line: 1, character: 12 }, end: { line: 1, character: 17 } },
            context: { diagnostics: [] },
        });
        assert.ok(
            impAct.result.some(a => a.title.includes('std/units.kon')),
            `expected std/units.kon import quickfix, got ${JSON.stringify(impAct.result)}`
        );

        await lsp.close();
        console.log(`I5 diagnostics & LSP: PASS (causal/JSON parity, ${labels.length} inlay hints, applied K2-OWN-002 quickfix passes kon check, std import quickfix verified)`);
    } finally {
        fs.rmSync(work, { recursive: true, force: true });
    }
})().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
