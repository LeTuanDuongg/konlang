'use strict';
// A line of the program's input, `readLine` and `ask` of std/input.kon (spec 26.119).
//  1. Through a pipe, in pieces of any size, in all four kinds of build: what the program says is compared with a model in this
//     file, for chosen inputs and for random bytes. Also a file, an input that is not there, and one that somebody else ends.
//  2. On Windows at a console whose code page is not UTF-8: fixtures/input/typed.c types the keys of a text into a console without a
//     window. Elsewhere at a pseudo terminal, when `script` is there.
//  3. The question is seen before the program waits, and what was printed before stands in front of it.
//  4. Everything once more with v2/lib/sys.c in place of the runtime in Kon (Windows), the same answers.
//  5. What is typed is data from outside: --strict-taint finds it, a package needs `process`, and neither a `@pure`
//     function nor a worker on another thread can ask.
// usage: node v2/compiler/tests/typed_input.js KON CLANG [SEED]
// spec: 26.119/what-a-line-is, 26.119/the-end, 26.119/a-question, 26.119/text, 26.119/a-console, 26.119/it-waits, 26.119/data-from-outside
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const [kon, clang] = process.argv.slice(2, 4).map(file => path.resolve(file));
assert.ok(kon && clang, 'usage: node v2/compiler/tests/typed_input.js KON CLANG [SEED]');
const seed = Number(process.argv[4] || 10940);
const root = path.resolve(__dirname, '../../..'), windows = process.platform === 'win32', exe = windows ? '.exe' : '';
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/typed-input-'));
const env = { ...process.env, KON_CC: clang };
const at = name => path.join(work, name);
function must(program, args, status = 0) {
    const done = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 240000, windowsHide: true });
    assert.ifError(done.error);
    assert.equal(done.status, status, done.stdout + done.stderr);
    return done.stdout + done.stderr;
}

// The program asks once and then says every line until the end: its bytes in hex, so nothing is lost on the way here.
fs.writeFileSync(at('lines.kon'), `import "std/input.kon" as input

func main() {
    print("before")
    print(7)
    let name = input.ask("Tên? ") ?: String("nobody")
    print("<{name}>")
    var count = 0
    while some(line) = input.readLine() {
        count += 1
        var said = "{line.byteLength}:"
        for i in 0..line.byteLength {
            let one = line.byte(i) as u64
            let part = " {one}"
            said.append(part)
        }
        print(said)
    }
    print("{count} lines")
}
`);
// Text as the program gives it: U+FFFD for what is not UTF-8, one for each beginning of a sequence that does not go on, as
// Node's decoder has it, and no mark at the start.
const decode = bytes => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
function lines(input) {
    let rest = input;
    if (rest.length >= 3 && rest[0] === 0xef && rest[1] === 0xbb && rest[2] === 0xbf) rest = rest.subarray(3);
    const all = [];
    while (rest.length) {
        const end = rest.indexOf(10);
        let line = end < 0 ? rest : rest.subarray(0, end);
        rest = end < 0 ? rest.subarray(rest.length) : rest.subarray(end + 1);
        if (end >= 0 && line.at(-1) === 13) line = line.subarray(0, -1);
        all.push(decode(line));
    }
    return all;
}
function said(input, shown = 'Tên? ') {
    const [name = 'nobody', ...rest] = lines(input);
    return `before\n7\n${shown}<${name}>\n${rest.map(line => { const b = Buffer.from(line); return `${b.length}:${[...b].map(x => ` ${x}`).join('')}\n`; }).join('')}${rest.length} lines\n`;
}
// Gives the pieces one after another, each when the one before is gone, and closes the pipe.
function feed(program, pieces, options = {}) {
    return new Promise((done, fail) => {
        const child = spawn(program, options.args || [], { cwd: work, env: { ...env, ...options.env }, windowsHide: true, stdio: options.stdio || ['pipe', 'pipe', 'pipe'] });
        const out = [], errors = [];
        const timer = setTimeout(() => { child.kill(); fail(Error(`${path.basename(program)} still waits: ${Buffer.concat(out)}`)); }, options.limit || 60000);
        child.on('error', fail);
        child.stdout.on('data', part => { out.push(part); options.heard?.(Buffer.concat(out).toString().replace(/\r\n/g, '\n'), child); });
        child.stderr.on('data', part => errors.push(part));
        child.on('close', status => { clearTimeout(timer); done({ status, text: Buffer.concat(out).toString().replace(/\r\n/g, '\n'), errors: Buffer.concat(errors).toString() }); });
        if (!child.stdin) return;
        child.stdin.on('error', () => { });
        if (options.heard) return;
        (async () => {
            for (const piece of pieces) {
                await new Promise(next => child.stdin.write(piece, next));
                if (options.slowly) await new Promise(next => setTimeout(next, 15));
            }
            child.stdin.end();
        })();
    });
}
async function same(program, input, what, pieces = [input], options = {}) {
    const ran = await feed(program, pieces, options);
    assert.deepEqual([ran.status, ran.errors], [0, ''], what);
    if (ran.text !== said(input)) assert.equal(ran.text.slice(0, 2000), said(input).slice(0, 2000), what);
}
const chosen = {
    'nothing': '', 'one line end': '\n', 'a name': 'An', 'a name and a line end': 'An\n', 'Windows line ends': 'An\r\nBình\r\n\r\nChi\r\n', 'Unix line ends': 'An\nBình\n\nChi',
    'words': 'Đặng Văn Ộ\n漢字 🎮 e\u0301\n', 'spaces stay': '  a  \n\t\n', 'a line end alone in the last line': 'a\nb\r', 'two before a line end': 'a\r\r\nb\n', 'byte 26, which is Ctrl-Z': 'a\x1ab\nc\x1a\n\x1a\nd\n', 'zero bytes': '\0\na\0b\n',
    'a mark': '\ufeffAn\n\ufeffBình\n', 'a mark alone': '\ufeff', 'a mark and a line end': '\ufeff\n', 'braces': '{name}\n{{\n',
};
const bytes = { 'not UTF-8': [0xff, 0x41, 0xc3, 10, 0xe1, 0xba, 10, 0xf0, 0x9f, 0x98, 10, 0xed, 0xa0, 0x80, 10, 0xc0, 0x80, 10, 0x80], 'half a mark': [0xef, 0xbb, 10, 0x41, 10] };
let state = seed >>> 0;
const below = n => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 12) % n; };
function random() {
    const parts = [];
    for (let left = below(400); left > 0; left--) {
        const kind = below(12);
        if (kind < 3) parts.push(Buffer.from(below(2) ? '\n' : '\r\n'));
        else if (kind < 4) parts.push(Buffer.from([below(256)]));
        else if (kind < 5) parts.push(Buffer.from('ấ🎮漢\x1a\0'.at(below(7)) || 'x'));
        else parts.push(Buffer.from('word '.repeat(below(5))));
    }
    return Buffer.concat(parts);
}
function cut(input) {
    const pieces = [];
    for (let from = 0; from < input.length;) { const to = Math.min(input.length, from + 1 + below(40)); pieces.push(input.subarray(from, to)); from = to; }
    return pieces;
}
async function piped(program, thorough) {
    for (const [what, text] of Object.entries(chosen)) await same(program, Buffer.from(text), what);
    for (const [what, list] of Object.entries(bytes)) await same(program, Buffer.from(list), what);
    // Around the size of the room it reads into, and a line of a megabyte.
    for (const size of [65534, 65535, 65536, 65537]) for (const end of ['\n', '\r\n']) await same(program, Buffer.from('x'.repeat(size) + end + 'after' + end), `a line of ${size} and ${end.length}`);
    await same(program, Buffer.from('ộ'.repeat(350000) + '\nb\n'), 'a megabyte');
    // Cut in the middle of a letter, of a line end and of the mark, one piece after the other has been read.
    const words = Buffer.from('\ufeffĐặng\r\nVăn 🎮\r\nb');
    await same(program, words, 'one byte at a time', [...words].map(byte => Buffer.from([byte])), { slowly: true });
    for (let round = 0; round < (thorough ? 40 : 6); round++) { const input = random(); await same(program, input, `random, seed ${seed}, round ${round}`, cut(input)); }
    // A file, and an input that is not there.
    fs.writeFileSync(at('in.txt'), 'An\r\nBình\nlast');
    const file = fs.openSync(at('in.txt'));
    const read = await feed(program, [], { stdio: [file, 'pipe', 'pipe'] });
    fs.closeSync(file);
    assert.equal(read.text, said(Buffer.from('An\r\nBình\nlast')), 'a file');
    assert.equal((await feed(program, [], { stdio: ['ignore', 'pipe', 'pipe'] })).text, said(Buffer.from('')), 'nothing to read');
    // The question and what stands before it are there while the program waits, and each answer is read when it comes.
    let step = 0;
    const talk = await feed(program, [], { heard(text, child) {
        if (step === 0 && text === 'before\n7\nTên? ') { step = 1; child.stdin.write('An\n'); }
        if (step === 1 && text.endsWith('<An>\n')) { step = 2; child.stdin.write('one\n'); }
        if (step === 2 && text.endsWith('3: 111 110 101\n')) { step = 3; child.stdin.end('two'); }
    }, limit: 20000 });
    assert.deepEqual([step, talk.text], [3, said(Buffer.from('An\none\ntwo'))], 'question and answer');
}
// What a person types: keys, with Enter as \n and Ctrl-Z as byte 26.
async function typed(program, typist) {
    const type = async (keys, how) => {
        const ran = spawnSync(typist, [program, how], { input: keys, encoding: 'utf8', windowsHide: true, timeout: 90000 });
        assert.ifError(ran.error);
        assert.equal(ran.status, 0, `${how}: ${ran.stdout}${ran.stderr}`);
        return ran.stdout.replace(/\r\n/g, '\n');
    };
    for (const text of ['An\n', 'Đặng Văn Ộ\none\n\nemoji 🎮 漢字\n', '\n', `long\n${'ộ'.repeat(2047)}🎮${'a'.repeat(900)}\nb\n`, 'in\x1athe middle\n'])
        assert.equal(await type(text + '\x1a\n', 'pipe'), said(Buffer.from(text)), JSON.stringify(text.slice(0, 40)));
    assert.equal(await type('An\none\n\ntwo', 'gaps'), said(Buffer.from('An\none\n\ntwo')), 'somebody writes nothing');
    // Ctrl-Z in place of the answer ends that one; the program asks again, so the second ends the list.
    assert.equal(await type('\x1a\n\x1a\n', 'pipe'), said(Buffer.from('')));
    // On the screen the question stands in front of what is typed.
    assert.equal(await type('Đặng\nhai\n\x1a\n', 'screen'), 'before\n7\nTên? Đặng\n<Đặng>\nhai\n3: 104 97 105\n^Z\n1 lines\n');
}

(async () => {
    const modes = { plain: [], 'fast-dev': ['--fast-dev'], 'kon-opt': ['--kon-opt'], release: ['--release'] };
    const programs = {};
    for (const [mode, flags] of Object.entries(modes)) must(kon, ['build', at('lines.kon'), '-o', programs[mode] = at(`${mode}${exe}`), ...flags]);
    if (windows) {
        // The bridge in C, which other systems have: its object comes before the runtime's.
        must(clang, ['-std=c11', '-O2', '-Wall', '-Wextra', '-Werror', '-D_CRT_SECURE_NO_WARNINGS', '-c', 'v2/lib/sys.c', '-o', at('sys.o')]);
        must(kon, ['build', at('lines.kon'), '-o', programs.c = at('c.exe'), '--release', '--link', at('sys.o')]);
        must(clang, ['-municode', '-O1', '-Wall', '-Wextra', '-Werror', path.join(__dirname, 'fixtures/input/typed.c'), '-o', at('typed.exe')]);
    }
    for (const [mode, program] of Object.entries(programs)) {
        await piped(program, mode === 'kon-opt' || mode === 'c').catch(error => { error.message = `${mode}: ${error.message}`; throw error; });
        if (windows) await typed(program, at('typed.exe')).catch(error => { error.message = `${mode}, console: ${error.message}`; throw error; });
    }
    // Lines read and printed again are not shown one by one: what waits goes out only when the program waits too.
    fs.writeFileSync(at('echo.kon'), 'import "std/input.kon" as input\nfunc main() {\n    while some(line) = input.readLine() { print(line) }\n}\n');
    must(kon, ['build', at('echo.kon'), '-o', at('echo' + exe), '--kon-opt']);
    const many = Array.from({ length: 50000 }, (_, i) => `line ${i} ${'·'.repeat(i % 30)}\n`).join('');
    assert.equal((await feed(at('echo' + exe), [many])).text, many);
    // Data from outside.
    const taint = body => { fs.writeFileSync(at('taint.kon'), `import "std/input.kon" as input\nimport "std/text.kon" as text\nfunc main() {\n    let name = ${body}\n    let done = text.writeFileAt(view name, view name)\n}\n`);
        return spawnSync(kon, ['check', at('taint.kon'), '--strict-taint'], { cwd: root, env, encoding: 'utf8', windowsHide: true }); };
    for (const body of ['input.readLine() ?: String("a")', 'input.ask("Name: ") ?: String("a")']) {
        const got = taint(body);
        assert.notEqual(got.status, 0, body);
        assert.match(got.stdout + got.stderr, /K2-TAINT-001:/, body);
    }
    const clean = taint('String("a")');
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    fs.mkdirSync(at('build/deps/asker'), { recursive: true });
    fs.mkdirSync(at('src'), { recursive: true });
    fs.writeFileSync(at('build/deps/asker/asker.kon'), 'import "std/input.kon" as input\npub func ask(): bool {\n    return input.readLine().isSome()\n}\n');
    fs.writeFileSync(at('src/main.kon'), 'import "../build/deps/asker/asker.kon" as asker\nfunc main() { print(asker.ask()) }\n');
    for (const [list, status] of [['asker=fs,net\n', 12], ['asker=process\n', 0]]) {
        fs.writeFileSync(at('caps.txt'), list);
        const got = must(kon, ['check', at('src/main.kon'), '--capabilities', at('caps.txt')], status);
        if (status) assert.match(got, /^K2-CAP-001: package asker may not use process at /);
    }
    fs.writeFileSync(at('worker.kon'), 'import "std/input.kon" as input\nfunc work(one: edit bool) { one = input.readLine().isSome() }\nfunc main() {\n    var all = list[true, false]\n    parallelFor(edit all, 2, work)\n}\n');
    assert.match(must(kon, ['check', at('worker.kon')], 3), /^K2-IFACE-001: worker: /);
    fs.writeFileSync(at('pure.kon'), 'import "std/input.kon" as input\n@pure\nfunc quiet(): bool { return input.readLine().isSome() }\nfunc main() { print(quiet()) }\n');
    const pure = spawnSync(kon, ['check', at('pure.kon')], { cwd: root, env, encoding: 'utf8', windowsHide: true });
    assert.match(pure.stdout + pure.stderr, /^K2-EFFECT-001: /);
    // The example of the specification.
    const spec = fs.readFileSync(path.join(root, 'docs/KON_V2_SPEC.md'), 'utf8').replace(/\r\n/g, '\n');
    fs.writeFileSync(at('example.kon'), spec.split('### 26.119 ')[1].split('```kon\n')[1].split('```')[0]);
    must(kon, ['build', at('example.kon'), '-o', at('example' + exe), '--fast-dev']);
    assert.equal((await feed(at('example' + exe), ['An\n3\nx\n4\n'])).text, 'Your name: Hello, An\nNumbers, one on each line:\nx is not a number\nThe sum is 7\n');
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
    console.log(`typed input: ${Object.keys(chosen).length + Object.keys(bytes).length} chosen inputs and random ones (seed ${seed}) through a pipe in ${Object.keys(programs).length} programs, ` +
        `${windows ? 'the same typed at a console in code page 437' : 'no console here'}, 5 uses of it refused: PASS`);
})().catch(error => { console.error(error.stack); console.error(`work in ${work}`); process.exit(1); });
