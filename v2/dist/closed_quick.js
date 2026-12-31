'use strict';
// node v2/dist/closed_quick.js names|paths [PLANTED.kon]
// Two things that closed_test.js finds in a finished package, asked of the sources, so they are seen without building one:
//   names  every `pub` generic item of the packed library is named by a program that closed_test.js would build
//   paths  no text of a program or library in the package holds a path or file name of a private source
// It takes seconds and proves less: closed_test.js counts only programs that build, and reads the bytes that came out.
// PLANTED is one more library module (names) or one more source of the compiler (paths), for the control of the gate row.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const closed = require('./library/closed.js');

const root = path.resolve(__dirname, '../..');
const [what, more] = process.argv.slice(2);
assert.ok(what === 'names' || what === 'paths', 'usage: node v2/dist/closed_quick.js names|paths [PLANTED.kon]');
const planted = more && more !== 'nothing' ? path.resolve(more) : null;

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-closed-quick-'));
const names = closed.modules(work);

function checkNames() {
    if (planted) {
        const name = path.basename(planted, '.kon');
        fs.writeFileSync(path.join(work, name + '.kon'), fs.readFileSync(planted, 'utf8').replaceAll('\r\n', '\n'));
        names.push(name);
    }
    const programs = closed.programs(names);
    const { items, missing } = closed.unnamed(work, names, programs.map(([, text]) => text));
    assert.deepEqual(missing, [], 'generic items that no test names; use them in v2/dist/library/tests/more.kon');
    return `${items} generic items of ${names.length} modules are named by ${programs.length} programs`;
}

// What is in quotes in a source, and its lists of letters, which the compiler has too: [text, line it begins in, whether it
// is the name of an import].
function* texts(source) {
    let line = 1, at = 0;
    for (const { 0: said, index } of source.matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"""[\s\S]*?"""|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\b\d{1,3}(?:\s*,\s*\d{1,3})+\b/g)) {
        for (; at < index; at++) if (source[at] === '\n') line++;
        if (said.startsWith('/')) continue;
        if (/^\d/.test(said)) yield [String.fromCharCode(...said.split(',').map(Number)), line, false];
        else yield [said.replace(/\\(.)/g, (whole, c) => ({ n: '\n', r: '\r', t: '\t' })[c] ?? c), line, /^import $/m.test(source.slice(source.lastIndexOf('\n', index) + 1, index))];
    }
}

function checkPaths() {
    const replaced = new Map(closed.replaced('').map(([file, text]) => [path.resolve(file), text]));
    const read = file => replaced.get(file) ?? fs.readFileSync(file, 'utf8');
    // The program `start` and every source it imports.
    const sources = start => {
        const files = [path.resolve(root, start)];
        for (let i = 0; i < files.length; i++) {
            for (const [said, , imported] of texts(read(files[i]))) {
                if (!imported) continue;
                const name = said.slice(1, -1);
                const file = name.startsWith('std/') ? path.join(root, 'v2/lib', name.slice(4)) : path.resolve(path.dirname(files[i]), name);
                if (!files.includes(file)) files.push(file);
            }
        }
        return files;
    };
    const wrong = new Set(), seen = new Set();
    const look = (file, graph = false) => {
        seen.add(file);
        for (const [text, line, imported] of texts(read(file))) {
            if (imported) continue;
            for (const one of closed.privatePaths(text, graph)) wrong.add(`${path.relative(root, file).replaceAll('\\', '/')}:${line}: ${one}`);
        }
    };
    for (const start of ['v2/compiler/cli_v2.kon', 'v2/tools/port/anything/main.kon', 'v2/tools/web/main.kon', 'v2/tools/sandbox/main.kon', 'v2/tools/debug/main.kon', 'v2/dist/kon.kon']) sources(start).forEach(file => look(file));
    for (const file of sources('v2/tools/graph/graph.kon')) if (!seen.has(file)) look(file, true);
    for (const folder of ['v2/runtime', 'v2/runtime/kon', 'v2/runtime/web']) {
        for (const name of fs.readdirSync(path.join(root, folder))) if (/\.(kon|c|h)$/.test(name) && !/_test\./.test(name)) look(path.join(root, folder, name));
    }
    for (const name of ['lib/sys.c', 'lib/play_host.c', 'gfx/kon_gfx.c', 'tls/schannel_windows.c', 'dist/bench_allocs.c', 'dist/kon_dist.c']) look(path.join(root, 'v2', name));
    for (const name of names) look(path.join(work, name + '.kon'));
    if (planted) look(planted);
    assert.deepEqual([...wrong], [], 'a package holds these; put the text where closed.replaced() in v2/dist/library/closed.js changes it');
    return `no private path in the texts of ${seen.size} sources`;
}

try {
    console.log(`closed package, ${what}: ${what === 'names' ? checkNames() : checkPaths()}: PASS`);
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}
