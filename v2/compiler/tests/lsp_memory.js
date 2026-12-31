'use strict';
// node v2/compiler/tests/lsp_memory.js KON [SEEDS]
// The language server itself built twice with KON: once with AddressSanitizer, and once on the counting allocator
// (benchmarks/v3/core/tools/acct.c). Both go through the editor and session suites, and the counted one must end a long
// session with no live block. Set KON_CC to clang. Building takes about two minutes.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { Server } = require('../../../benchmarks/v3/lsp/client.js');

const root = path.resolve(__dirname, '../../..');
const kon = path.resolve(process.argv[2]);
const seeds = process.argv[3] || '2';
const work = fs.mkdtempSync(path.join(root, 'target/lsp-memory-'));
// A compiler finds `std` in the folder beside it.
fs.mkdirSync(path.join(work, 'std'));
for (const name of fs.readdirSync(path.join(root, 'v2/lib'))) if (name.endsWith('.kon')) fs.copyFileSync(path.join(root, 'v2/lib', name), path.join(work, 'std', name));
const links = ['v2/compiler/cli_host.c', 'v2/lib/sys.c', 'v2/runtime/path_bridge.c', 'v2/runtime/host_files.c'];
const env = { ...process.env, KON_UNITS: '0', ASAN_OPTIONS: 'detect_leaks=0:halt_on_error=1' };
function build(name, flags, extra) {
    const output = path.join(work, `${name}.exe`);
    const built = spawnSync(kon, ['build', 'v2/compiler/cli_v2.kon', '-o', output, '--release', ...flags, '--link', ...links, ...extra, ...(process.platform === 'win32' ? ['-lshell32'] : [])],
        { cwd: root, env, encoding: 'utf8', windowsHide: true });
    assert.equal(built.status, 0, built.stdout + built.stderr);
    return output;
}
function suite(name, args) {
    const ran = spawnSync(process.execPath, [path.join(__dirname, name), ...args], { cwd: root, env, encoding: 'utf8', windowsHide: true });
    assert.equal(ran.status, 0, ran.stdout + ran.stderr);
}
// A session on the compiler's own sources: every query, good and bad edits, documents opened and closed.
async function session(exe) {
    const server = new Server(exe, ['lsp'], env);
    await server.request('initialize', { initializationOptions: { strictTaint: true } });
    const file = name => path.join(root, 'v2/compiler', name);
    const read = name => fs.readFileSync(file(name), 'utf8');
    const main = await server.open(file('lexer.kon'), read('lexer.kon'));
    const doc = await server.open(file('semantic_index_v2.kon'), read('semantic_index_v2.kon'));
    assert.deepEqual([main.diagnostics, doc.diagnostics], [[], []]);
    const of = { textDocument: { uri: doc.uri } };
    for (let i = 0; i < 6; i++) {
        const at = doc.text.indexOf('{\n', doc.text.indexOf('\nfunc ')) + 2;
        const typed = [`    let typed${i} = ${i}\n`, `    let typed${i}: u32 = "x"\n`, `    let typed${i} = (\n`][i % 3];
        await server.edit(doc, at, 0, typed);
        const line = doc.text.slice(0, at).split('\n').length - 1;
        const position = { line, character: 9 };
        const context = { diagnostics: doc.diagnostics };
        for (const [method, params] of [['hover', { position }], ['definition', { position }], ['completion', { position }], ['semanticTokens/full', {}], ['formatting', { options: {} }],
            ['inlayHint', { range: { start: { line: 0, character: 0 }, end: { line: 400, character: 0 } } }], ['codeAction', { range: { start: position, end: position }, context }],
            ['references', { position, context: { includeDeclaration: true } }], ['rename', { position, newName: `renamed${i}` }]]) {
            await server.request(`textDocument/${method}`, { ...of, ...params }).catch(error => assert.ok([-32803, -32602].includes(error.code), `${method}: ${error.message}`));
        }
        await server.edit(doc, at, typed.length, '');
    }
    server.notify('textDocument/didClose', { textDocument: { uri: main.uri } });
    await server.request('kon/stats');
    assert.equal(await server.stop(), 0);
    return server.stderr;
}
(async () => {
    try {
        const checked = build('asan', ['--sanitize=address'], []);
        suite('lsp_editor.js', [checked]);
        suite('lsp_session.js', [checked, seeds]);
        assert.equal(await session(checked), '');
        console.log(`lsp under AddressSanitizer: editor suite, ${seeds} session seeds and the compiler's own sources: PASS`);
        const counted = build('counted', [], ['benchmarks/v3/core/tools/acct.c']);
        const found = /ACCT allocs=(\d+) frees=(\d+) live_blocks=(\d+) live_bytes=(\d+) peak_bytes=(\d+)/.exec(await session(counted));
        assert.ok(found, 'no accounting');
        assert.deepEqual([found[1], found[3], found[4]], [found[2], '0', '0']);
        console.log(`lsp accounting: ${found[1]} blocks, 0 live at exit, peak ${(found[5] / 1048576).toFixed(0)} MiB: PASS`);
    } finally { fs.rmSync(work, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
