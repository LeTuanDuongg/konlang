'use strict';
// node v2/dist/closed_test.js KON_EXE COMPILER_DIR
// Opens a finished package (v2/dist/build.js) the way its user has it, and fails when it holds what is not for reading
// (docs/guide/CLOSED_PACKAGE.md) or when a program differs from the one the library's sources give. COMPILER_DIR is the
// folder the package was made from. Takes about ten minutes.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { Server } = require('../../benchmarks/v3/lsp/client.js');
const closed = require('./library/closed.js');
const { walk } = closed;

const root = path.resolve(__dirname, '../..');
const [packed, compiler] = process.argv.slice(2).map(p => p && path.resolve(p));
assert.ok(packed && compiler, 'usage: node v2/dist/closed_test.js KON_EXE COMPILER_DIR');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon closed '));
const at = (...parts) => path.join(work, ...parts);
for (const name of ['home', 'project', 'sources', 'shown', 'open/bin', 'open/std']) fs.mkdirSync(at(name), { recursive: true });
// A new machine: no compiler on PATH, none named.
const env = { SystemRoot: process.env.SystemRoot, PATH: path.join(process.env.SystemRoot, 'System32'), LOCALAPPDATA: at('home'), TEMP: work, TMP: work };
// The same as run, for several at a time.
const start = (program, args, options = {}) => new Promise((done, failed) => {
    const child = spawn(program, args, { cwd: at('project'), env, windowsHide: true, timeout: 300000, ...options });
    let said = '', wrong = '';
    child.stdout.setEncoding('utf8').on('data', text => { said += text; });
    child.stderr.setEncoding('utf8').on('data', text => { wrong += text; });
    child.on('error', failed).on('close', status => done({ status, said: said + wrong }));
});
// Calls `work` for each item, KON_TEST_JOBS (4) at a time.
async function several(items, work) {
    let next = 0;
    const worker = async () => { while (next < items.length) { const i = next++; await work(items[i], i); } };
    await Promise.all(Array.from({ length: Number(process.env.KON_TEST_JOBS || 4) }, worker));
}
const run = (program, args, options = {}) => {
    const done = spawnSync(program, args, { cwd: at('project'), env, encoding: 'utf8', timeout: 300000, maxBuffer: 64 << 20, windowsHide: true, ...options });
    assert.ifError(done.error);
    return { status: done.status, said: done.stdout + done.stderr };
};
const good = (program, args, options) => {
    const done = run(program, args, options);
    assert.equal(done.status, 0, `${path.basename(program)} ${args.join(' ')}\n${done.said}`);
    return done.said;
};
const write = (name, text) => {
    fs.mkdirSync(path.dirname(at('project', name)), { recursive: true });
    fs.writeFileSync(at('project', name), text);
    return at('project', name);
};
let checks = 0;
// KON_TEST_ONLY=PATTERN runs the checks whose names match it.
const only = process.env.KON_TEST_ONLY;
async function check(name, test) {
    if (only && !new RegExp(only).test(name)) return;
    const began = Date.now();
    const more = await test();
    checks++;
    console.log(`ok ${name}${more ? `: ${more}` : ''} (${Date.now() - began} ms)`);
}

// Every word in a text of the compiler, or written there as a list of letters. The packer leaves such a name alone, since the
// compiler may look a function up by it.
function compilerWords() {
    const words = new Set(), folder = path.join(root, 'v2/compiler');
    const add = text => { for (const word of text.match(/[A-Za-z_]\w*/g) ?? []) words.add(word); };
    for (const name of fs.readdirSync(folder)) {
        if (!name.endsWith('.kon')) continue;
        const text = fs.readFileSync(path.join(folder, name), 'utf8');
        for (const said of text.match(/"(?:[^"\\\n]|\\.)*"/g) ?? []) add(said);
        for (const list of text.match(/\b\d{1,3}(?:\s*,\s*\d{1,3})+\b/g) ?? []) add(String.fromCharCode(...list.split(',').map(Number)));
    }
    return words;
}

// What a program's intermediate code says, whatever its functions, types and constants are called and wherever they stand: from
// what it shows outside, each gets the next number when it is first named, and what is never named is left out. The compiler
// numbers types as it meets them, so with fewer unused declarations the same function has another number and another place.
function canonical(code) {
    const parts = new Map(), roots = [], order = [], given = new Map();
    let whole = null;
    for (const line of code.split('\n')) {
        if (whole) {
            whole.push(line);
            if (line === '}') whole = null;
            continue;
        }
        const name = /^([%@!#](?:"[^"]*"|[\w.$-]+)) = /.exec(line)?.[1] ?? /^(?:define|declare|attributes) .*?([@#](?:"[^"]*"|[\w.$-]+))/.exec(line)?.[1];
        if (!name) continue;
        const part = [line];
        parts.set(name, part);
        if (line.startsWith('define ')) whole = part;
        const inner = /^(define|@\S+ =) (internal|private) /.test(line) || /^[%!#]|^declare|^attributes/.test(line);
        if (!inner) roots.push(name);
        if (!inner || line.startsWith('declare ')) given.set(name, name);
    }
    const seen = new Set();
    const number = name => {
        if (!seen.has(name)) {
            seen.add(name);
            order.push(name);
            if (!given.has(name)) given.set(name, name[0] + '_' + order.length);
        }
        return given.get(name);
    };
    roots.sort().forEach(number);
    assert.ok(roots.includes('@main'));
    let out = '';
    for (let i = 0; i < order.length; i++) {
        out += parts.get(order[i]).join('\n').replace(/c"[^"]*"|[%@!#](?:"[^"]*"|[\w.$-]+)/g, word => parts.has(word) ? number(word) : word) + '\n';
    }
    return out;
}

async function main() {
    fs.copyFileSync(packed, at('kon.exe'));
    write('hello.kon', 'func main(): i32 {\n    print("hello")\n    return 0\n}\n');
    assert.match(good(at('kon.exe'), ['run', 'hello.kon']), /hello/);
    const toolchains = at('home', 'Kon/toolchain');
    const inside = path.join(toolchains, fs.readdirSync(toolchains)[0]);
    const kon = path.join(inside, 'bin/kon.exe');
    const library = path.join(inside, 'std/std.konlib');
    const names = closed.modules(at('sources'));

    // ---- What the package holds ----
    // Everything but LLVM, the C headers and mingw-w64 is Kon's.
    const theirs = /^(include|lib|x86_64-w64-mingw32)\/|^licenses\/(LLVM|mingw|winpthreads|Unicode)|^bin\/(clang|ld\.lld|llvm-|lib)|\.cfg$/;
    // For their readers: what kon new, kon build --web and kon anything copy.
    const templates = /^std\/templates\//;
    const files = [...walk(inside)];
    const own = files.filter(name => !theirs.test(name));

    await check('no source files but the templates', () => {
        const sources = own.filter(name => /\.(kon|c|cc|cpp|h|hpp|s|js|ts|py|ps1|pdb|map)$/i.test(name) && !templates.test(name));
        // Declarations of malloc, memcpy ... for C in a WebAssembly program.
        assert.deepEqual(sources.sort(), ['bin/runtime/web/stdlib.h', 'bin/runtime/web/string.h']);
        assert.deepEqual(files.filter(name => name.endsWith('.kon') && !templates.test(name)), []);
        assert.ok(own.includes('std/std.konlib') && own.includes('bin/kon.exe') && own.includes('bin/kon-graph.exe'));
        return `${own.length} files of Kon's among ${files.length}`;
    });

    const contents = new Map(own.map(name => [name, fs.readFileSync(path.join(inside, name))]));
    // The launcher around them; what it carries is compressed.
    contents.set('kon.exe', fs.readFileSync(packed));

    await check('no path or name of the machine it was made on', () => {
        const words = new Set([root, os.userInfo().username, os.hostname(), path.basename(os.homedir()), 'kon-dist-', path.basename(root)]);
        for (const folder of [root, os.homedir(), os.tmpdir(), compiler]) for (const form of [folder, folder.replaceAll('\\', '/')]) words.add(form);
        for (const [name, bytes] of contents) {
            const text = bytes.toString('latin1').toLowerCase();
            for (const word of words) {
                // A name of one to three letters is in any file by chance.
                if (word.length < 4) continue;
                assert.ok(!text.includes(word.toLowerCase()), `${name} holds ${word}`);
                if (name !== 'kon.exe') assert.ok(!text.includes(Buffer.from(word.toLowerCase(), 'utf16le').toString('latin1')), `${name} holds ${word} in UTF-16`);
            }
            assert.doesNotMatch(text, /[a-z]:[\\/]+users[\\/]/, name);
        }
    });

    await check('no path of a private source', () => {
        for (const [name, bytes] of contents) {
            // The launcher holds the rest compressed, where a few letters may stand together by chance.
            const found = closed.privatePaths(bytes.toString('latin1'), name === 'bin/kon-graph.exe').filter(one => name !== 'kon.exe' || one.endsWith('.kon'));
            assert.deepEqual(found, [], name);
            // The messages of the launcher are in UTF-16. A copy, since Node 24 dies on some texts that begin at an odd address.
            for (const from of [0, 1]) assert.deepEqual(closed.privatePaths(Buffer.from(bytes.subarray(from)).toString('utf16le')), [], `${name}, in UTF-16`);
        }
    });

    // ---- Lines of Kon's own sources and comments, by their first 28 bytes ----
    const LENGTH = 28;
    const hashOf = (bytes, from) => { let h = 0; for (let i = 0; i < LENGTH; i++) h = (Math.imul(h, 257) + bytes[from + i]) >>> 0; return h; };
    const pow = (() => { let p = 1; for (let i = 0; i < LENGTH; i++) p = Math.imul(p, 257) >>> 0; return p; })();
    const lines = new Map();
    // Every text in quotes, as a program says it: code that the compiler or kon anything writes for its user is meant to be there.
    const written = [];
    const unquoted = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\' };
    const shipped = new Set();
    for (const name of own.filter(name => templates.test(name) || name.startsWith('bin/runtime/web/'))) {
        for (const line of contents.get(name).toString('utf8').split(/\r?\n/)) shipped.add(line.trim());
    }
    for (const name of walk(path.join(root, 'v2'))) {
        if (!/\.(kon|c|h)$/.test(name) || /(^|\/)(vendor|node_modules|build|target)\//.test(name)) continue;
        const source = fs.readFileSync(path.join(root, 'v2', name), 'utf8');
        for (const [, quoted] of source.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)) {
            if (quoted.length >= LENGTH) written.push(quoted.replace(/\\(.)/g, (whole, c) => unquoted[c] ?? whole).replaceAll('{{', '{').replaceAll('}}', '}'));
        }
        for (const [, quoted] of source.matchAll(/"""([\s\S]*?)"""/g)) written.push(quoted);
        for (const line of source.split(/\r?\n/)) {
            const text = line.trim();
            const bytes = Buffer.from(text);
            const start = bytes.subarray(0, LENGTH).toString();
            // Not a line of figures, a drawing, or one long name, which may be that of a function of the system.
            if (bytes.length < LENGTH || shipped.has(text) || /^["'0-9]/.test(text) || !/[a-z]{3}/.test(start) || /^\w+$/.test(start) || /\s{8}/.test(start)) continue;
            const key = hashOf(bytes, 0);
            if (!lines.has(key)) lines.set(key, []);
            lines.get(key).push([bytes.subarray(0, LENGTH), text, name]);
        }
    }
    const documented = new Set();
    for (const name of names) for (const line of fs.readFileSync(at('sources', name + '.kon'), 'utf8').split('\n')) if (line.trim().startsWith('///')) documented.add(line.trim());

    await check('no line of a source and no comment', () => {
        const found = [];
        const said = written.join('\0').replaceAll('\r', '');
        const documentation = [...documented].join('\n');
        for (const [name, bytes] of contents) {
            if (templates.test(name) || name.startsWith('bin/runtime/web/') || bytes.length < LENGTH) continue;
            let h = hashOf(bytes, 0);
            for (let i = 0; ; i++) {
                const all = lines.get(h);
                if (all) {
                    for (const [start, text, from] of all) {
                        if (start.equals(bytes.subarray(i, i + LENGTH)) && !said.includes(start.toString()) &&
                            !(name === 'std/std.konlib' && documentation.includes(start.toString()))) { found.push(`${name}: ${text.slice(0, 90)} (${from})`); break; }
                    }
                }
                if (i + LENGTH >= bytes.length) break;
                h = (Math.imul(h, 257) + bytes[i + LENGTH] - Math.imul(pow, bytes[i])) >>> 0;
            }
        }
        assert.deepEqual([...new Set(found)], []);
        return `${lines.size} different lines looked for`;
    });

    // ---- The library ----
    const show = at('show.exe');
    good(path.join(compiler, 'kon.exe'), ['build', 'v2/dist/library/tests/show.kon', '-o', show, '--kon-opt'], { cwd: root, env: process.env });
    good(show, [library, at('shown')]);
    await check('the library: no comments but the documentation of pub items, no local names, few private ones', () => {
        assert.deepEqual([...walk(at('shown'))].sort(), names.map(name => name + '.kon').sort());
        let locals = 0, kept = 0, functions = 0, keptFunctions = 0, documents = 0;
        const words = compilerWords(), odd = [], oddLocals = [];
        for (const name of names) {
            const before = fs.readFileSync(at('sources', name + '.kon'), 'utf8').split('\n');
            const after = fs.readFileSync(at('shown', name + '.kon'), 'utf8').split('\n');
            assert.equal(after.length, before.length, name + ': a line in the library is the line of the source');
            // Names of fields, parameters and labels, which programs write; a local that has one keeps it.
            const fields = new Set([...before.join('\n').matchAll(/\b(\w+): |\.(\w+)/g)].map(match => match[1] ?? match[2]));
            for (let i = 0; i < after.length; i++) {
                const line = after[i].trim();
                const comment = line.indexOf('//');
                if (line.startsWith('///')) {
                    assert.equal(line, before[i].trim(), name);
                    documents++;
                } else if (comment >= 0) assert.ok(line.slice(0, comment).includes('"') || line.slice(0, comment).includes("'"), `${name}:${i + 1}: ${line}`);
                const local = /^(?:let|var) (\w+)\b/.exec(line);
                if (local) {
                    locals++;
                    if (!/^v\d+$/.test(local[1])) {
                        kept++;
                        if (!fields.has(local[1])) oddLocals.push(`${name}.${local[1]}`);
                    }
                }
                const own = /^func (\w+)\b/.exec(line);
                if (own && /^func /.test(before[i])) {
                    functions++;
                    if (/^f\d+$/.test(own[1])) continue;
                    keptFunctions++;
                    if (!words.has(own[1])) odd.push(`${name}.${own[1]}`);
                }
            }
        }
        assert.ok(oddLocals.length * 100 < locals, `names of locals that stay though no field has them: ${oddLocals}`);
        assert.ok(odd.length * 50 < functions, `names of private functions that stay though the compiler does not write them: ${odd}`);
        return `${kept} of ${locals} locals keep their names, all but ${oddLocals.length} those of a field; ${keptFunctions} of ${functions} private functions, all but ${odd.length} a word in a text of the compiler; ${documents} lines of documentation`;
    });

    // ---- The same programs as from the sources ----
    // The twin: the same compiler reading the library's sources.
    for (const name of ['kon.exe', 'kon-crt.a']) fs.copyFileSync(path.join(compiler, name), at('open/bin', name));
    fs.copyFileSync(path.join(inside, 'bin/kon-runtime.a'), at('open/bin/kon-runtime.a'));
    for (const name of names) fs.copyFileSync(at('sources', name + '.kon'), at('open/std', name + '.kon'));
    const open = at('open/bin/kon.exe');

    const programs = closed.programs(names);

    const used = [];
    await check('programs from the package are the same as from the sources, and run', async () => {
        const left = [], wrong = [];
        let same = 0;
        // The same words and lines, wherever the library is. It keeps no indentation, so columns in it differ.
        const first = said => said.split('\n')[0].trim().replace(/(?:\\\\\?\\)?[A-Za-z]:\\.*[\\/]std[\\/](\w+\.kon:\d+):\d+/, 'std/$1');
        // The twin has no Clang to link with, so the package gets none here.
        const alone = extra => ({ env: { ...env, KON_CC: at('no-clang.exe'), ...extra } });
        let bytes = 0;
        await several(programs, async ([file, text], i) => {
            const source = write(`p${i}.kon`, text);
            const made = [];
            for (const [k, program] of [open, kon].entries()) {
                const output = at('project', `p${i}-${k}.exe`), code = output + '.ll';
                made.push({ ...await start(program, ['build', source, '-o', output, '--kon-opt', '--no-debug-traps'], alone({ KON_SAVE_IR: code })), output, code });
            }
            const [a, b] = made;
            if (b.status !== a.status) return void wrong.push(`${file}: exit ${a.status} with the sources: ${first(a.said)}; ${b.status} from the package: ${first(b.said)}`);
            // Not a program by itself, or one that needs a C file: the same words from both.
            if (a.status !== 0) {
                if (first(a.said) !== first(b.said)) wrong.push(`${file}: ${first(a.said)}; from the package: ${first(b.said)}`);
                left.push(`${file}: ${first(a.said)}`);
                return;
            }
            if (fs.readFileSync(a.output).equals(fs.readFileSync(b.output))) bytes++;
            if (canonical(fs.readFileSync(a.code, 'utf8')) !== canonical(fs.readFileSync(b.code, 'utf8'))) wrong.push(`${file}: another program than from the sources`);
            same++;
            used.push(text);
            fs.rmSync(a.output);
            if (/^v2\/(lib|dist)\/|every module/.test(file)) {
                // As a user builds it.
                const again = await start(kon, ['build', source, '-o', b.output, '--kon-opt']);
                if (again.status !== 0) return void wrong.push(`${file}: ${again.said.slice(0, 200)}`);
                // Tests of the library write files of fixed names, so each runs in a folder of its own.
                const folder = at('project', `run${i}`);
                fs.mkdirSync(path.join(folder, 'target'), { recursive: true });
                if (text.includes('v2/lib/testdata/')) fs.cpSync(path.join(root, 'v2/lib/testdata'), path.join(folder, 'v2/lib/testdata'), { recursive: true });
                const { status, said } = await start(b.output, [], { cwd: folder, timeout: 120000 });
                if (status !== 0) wrong.push(`${file}: exit ${status} ${said.slice(0, 200)}`);
            }
            for (const file of [b.output, a.code, b.code]) fs.rmSync(file);
        });
        if (process.env.KON_TEST_LIST) console.log(left.join('\n'));
        assert.deepEqual(wrong.sort(), []);
        return `${same} programs, ${bytes} of them in the same order too; ${left.length} refused alike`;
    });

    await check('every generic item of every module is used by one of them', () => {
        const { items, missing } = closed.unnamed(at('sources'), names, used);
        assert.deepEqual(missing, []);
        return `${items} items`;
    });

    // ---- A library that is not the one this compiler came with ----
    const small = write('small.kon', 'import "std/json.kon" as json\nfunc main(): i32 {\n    let doc = json.parse("[1, 2]")\n    if !doc.isValid() { return 1 }\n    return 0\n}\n');
    const original = fs.readFileSync(library);
    const refused = /K2-FRONTEND-001: .*std\.konlib, is missing, damaged or of another version; install Kon again/;
    const build = () => run(kon, ['build', small, '-o', at('project/small.exe'), '--kon-opt']);
    const head = 12 + original.readUInt32LE(8);
    await check('a damaged library is refused, wherever the damage is', () => {
        // The module the program uses, by the place its bytes have after the head.
        const place = name => {
            let i = 12;
            const number = () => { let value = 0, shift = 0; for (;;) { const byte = original[i++]; value += (byte & 127) * 2 ** shift; if (byte < 128) return value; shift += 7; } };
            for (let left = number(); left > 0; left--) {
                const length = number();
                const word = original.toString('latin1', i, i += length);
                const [start, size] = [number(), number()];
                number(), number();
                i += 32;
                if (word === name) return [head + start, size];
            }
            return assert.fail(name);
        };
        const [start, size] = place('json');
        const spots = [0, 7, 8, 11, 12, 40, head - 1, start, start + size - 1];
        // A fixed seed, so a failure can be made again.
        let seed = 10900;
        const next = below => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed % below; };
        for (let i = 0; i < 30; i++) spots.push(start + next(size), next(head));
        for (const spot of spots) {
            const bytes = Buffer.from(original);
            bytes[spot] ^= 1 << next(8);
            fs.writeFileSync(library, bytes);
            const done = build();
            assert.equal(done.status, 3, `byte ${spot}: ${done.said}`);
            assert.match(done.said, refused);
        }
        for (const length of [0, 5, 12, head - 1, head, start + 1]) {
            fs.writeFileSync(library, original.subarray(0, length));
            assert.match(build().said, refused, `cut to ${length} bytes`);
        }
        fs.rmSync(library);
        assert.match(build().said, refused);
        fs.writeFileSync(library, original);
        assert.equal(build().status, 0);
        return `${spots.length} changed bytes, 6 cuts`;
    });

    await check('a forged library, whole and with digests of its own, is refused', () => {
        // The packer finds "std/future.kon", as crew.kon writes it, in the std folder beside itself.
        fs.cpSync(at('sources'), at('std'), { recursive: true });
        const file = at('std/json.kon');
        const text = fs.readFileSync(file, 'utf8');
        fs.writeFileSync(file, text + '\npub func hidden(at: *u8): u8 {\n    unsafe { return *at }\n}\n');
        closed.pack(compiler, work, at('std'), at('forged.konlib'));
        fs.copyFileSync(at('forged.konlib'), library);
        for (const args of [['build', small, '-o', at('project/small.exe'), '--kon-opt'], ['check', small, '--safe-only'], ['build', small, '-o', at('project/small.exe'), '--trust-report']]) {
            const done = run(kon, args);
            assert.equal(done.status, 3, done.said);
            assert.match(done.said, refused);
        }
        const graph = run(path.join(inside, 'bin/kon-graph.exe'), ['find', '--type', '(f64): f64', '--root', at('project')]);
        assert.notEqual(graph.status, 0);
        assert.match(graph.said, /K2-GRAPH: .*std\.konlib, is missing, damaged or of another version/);
        fs.writeFileSync(library, original);
    });

    await check('a file beside the library is not part of it', () => {
        fs.writeFileSync(path.join(inside, 'std/json.kon'), 'pub func parse(text: str): i32 { return 0 }\n');
        fs.writeFileSync(path.join(inside, 'std/extra.kon'), 'pub func one(): i32 { return 1 }\n');
        assert.equal(build().status, 0);
        const extra = write('extra.kon', 'import "std/extra.kon" as extra\nfunc main(): i32 { return extra.one() }\n');
        const done = run(kon, ['check', extra]);
        assert.equal(done.status, 3);
        assert.match(done.said, /cannot find this file to import/);
        for (const name of ['json', 'extra']) fs.rmSync(path.join(inside, `std/${name}.kon`));
    });

    // ---- The same checks ----
    await check('--safe-only and the trust report say what they say with the sources', () => {
        write('build/deps/raw/raw.kon', 'pub func read(): i32 {\n    unsafe { return 1 }\n}\n');
        write('deps.kon', 'import "std/json.kon" as json\nimport "build/deps/raw/raw.kon" as raw\nfunc main(): i32 { return raw.read() }\n');
        const said = [open, kon].map(program => run(program, ['check', 'deps.kon', '--safe-only']));
        assert.notEqual(said[1].status, 0);
        assert.deepEqual(said[1], said[0]);
        assert.match(said[1].said, /K2-CAP-002/);
        write('trust.kon', 'import "std/json.kon" as json\nimport "std/sys.kon" as sys\nfunc main(): i32 {\n    let doc = json.parse("1")\n    return sys.argumentCount() - 1\n}\n');
        const reports = [[open, at('open')], [kon, inside]].map(([program, folder]) => good(program, ['build', 'trust.kon', '-o', 'trust.exe', '--kon-opt', '--trust-report'])
            .replaceAll(folder.replaceAll('\\', '/'), 'KON').replace(/compiler sha256: .*/, ''));
        assert.match(reports[1], /std \(trusted base\): \d+ unsafe blocks, \d+ extern declarations/);
        assert.equal(reports[1], reports[0]);
    });

    await check('a folder named std of the program is the program\'s in the trust report', () => {
        write('mine/std/helper.kon', 'pub func one(): i32 {\n    unsafe { return 1 }\n}\n');
        write('mine/main.kon', 'import "std/helper.kon" as helper\nfunc main(): i32 { return helper.one() - 1 }\n');
        const report = good(kon, ['build', 'mine/main.kon', '-o', 'mine.exe', '--kon-opt', '--trust-report']);
        assert.match(report, /unsafe blocks: 1\r?\n.*helper\.kon:2 unsafe/);
        assert.match(report, /std \(trusted base\): 0 unsafe blocks/);
    });

    await check('errors and traps read as with the sources', () => {
        const wrong = {
            name: 'import "std/json.kon" as json\nfunc main(): i32 {\n    let doc = json.prase("1")\n    return 0\n}\n',
            type: 'import "std/json.kon" as json\nfunc main(): i32 {\n    let doc = json.parse(5)\n    return 0\n}\n',
            missing: 'import "std/json.kon" as json\nimport "std/nothing.kon" as nothing\nfunc main(): i32 { return 0 }\n',
            bound: 'import "std/iter.kon" as iter\nstruct P { x: i32 }\nfunc main(): i32 {\n    var list_: List<P> = list[P { x: 1 }]\n    let doubled = iter.sum(view list_)\n    return 0\n}\n',
        };
        for (const [name, text] of Object.entries(wrong)) {
            const file = write(`wrong-${name}.kon`, text);
            const said = [open, kon].map(program => run(program, ['check', file]));
            assert.equal(said[0].status, 3, said[0].said);
            assert.deepEqual(said[1], said[0], name);
        }
        write('traps.kon', 'import "std/refs.kon" as refs\nfunc main(): i32 {\n    var pool = refs.Pool<u64> { items: list[], owners: list[], places: list[], generations: list[], spare: list[] }\n' +
            '    let one = pool.add(5)\n    if pool.remove(one) { return pool[one] as i32 }\n    return 0\n}\n');
        const said = [open, kon].map((program, i) => {
            good(program, ['build', 'traps.kon', '-o', `traps${i}.exe`, '--kon-opt']);
            return run(at('project', `traps${i}.exe`), []);
        });
        assert.match(said[1].said, /trap: index out of bounds at std\/refs\.kon:\d+/);
        // The names of private functions are not in it, and the lines are the same.
        assert.equal(said[1].said.split('\n')[1], said[0].said.split('\n')[1]);
        assert.equal(said[1].status, said[0].status);
    });

    // ---- The editor, kon mcp and kon graph ----
    const uses = 'import "std/json.kon" as json\nfunc main(): i32 {\n    let doc = json.parse("1")\n    if doc.isValid() { return 0 }\n    return 1\n}\n';
    await check('the editor: types on hover, completion, no place to go to in the library, no renaming it', async () => {
        const file = write('editor.kon', uses);
        const answers = [];
        for (const program of [open, kon]) {
            const server = new Server(program, ['lsp'], env);
            await server.request('initialize', {});
            const doc = await server.open(file, uses);
            const of = { textDocument: { uri: doc.uri }, position: { line: 2, character: 20 } };
            const hover = await server.request('textDocument/hover', of);
            const completion = await server.request('textDocument/completion', { textDocument: { uri: doc.uri }, position: { line: 2, character: 19 } });
            const definition = await server.request('textDocument/definition', of);
            const references = await server.request('textDocument/references', { ...of, context: { includeDeclaration: true } });
            const rename = await server.request('textDocument/rename', { ...of, newName: 'other' }).then(() => 'done', error => error.message);
            answers.push({ diagnostics: doc.diagnostics, hover, completion, definition, references, rename });
            assert.equal(await server.stop(), 0);
        }
        const [a, b] = answers;
        assert.deepEqual(b.diagnostics, []);
        assert.ok(b.hover.contents.value.length > 3);
        assert.deepEqual(b.hover, a.hover);
        assert.deepEqual(b.completion, a.completion);
        assert.equal(a.definition.length, 1);
        assert.deepEqual(b.definition, []);
        assert.ok(b.references.length >= 1 && b.references.every(place => place.uri.endsWith('editor.kon')), JSON.stringify(b.references));
        assert.match(b.rename, /belongs to the standard library/);
    });

    await check('kon mcp: the documentation of a pub item', async () => {
        const file = write('ask.kon', 'import "std/codec.kon" as codec\nfunc main(): i32 {\n    let _text = codec.base64Decode("QQ==")\n    return 0\n}\n');
        const answers = [];
        for (const program of [open, kon]) {
            const child = spawn(program, ['mcp'], { cwd: at('project'), env, windowsHide: true });
            let text = '';
            const said = new Promise(resolve => child.stdout.on('data', part => { text += part; if (text.includes('"id":2')) resolve(); }));
            child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
            child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'kon_symbol_info', arguments: { path: file, line: 3, column: 23 } } }) + '\n');
            await said;
            child.stdin.end();
            await new Promise(resolve => child.on('close', resolve));
            const answer = JSON.parse(text.trim().split('\n').find(line => line.includes('"id":2')));
            answers.push(JSON.parse(answer.result.content[0].text));
        }
        const [a, b] = answers;
        assert.equal(b.name, 'base64Decode');
        assert.equal(b.definitionFile, 'std/codec.kon');
        assert.ok(b.doc.length > 10, JSON.stringify(b));
        assert.deepEqual({ ...b, definitionColumn: 0 }, { ...a, definitionColumn: 0 });
    });

    await check('kon graph finds a function of the library by its type', () => {
        const said = good(path.join(inside, 'bin/kon-graph.exe'), ['find', '--type', '(f64, f64): f64', '--root', at('project')]);
        assert.match(said, /std\/math3d\.kon:\d+ pub func minF\(a: f64, b: f64\): f64/);
        const lines = said.split('\n').filter(line => line.startsWith('std/'));
        assert.ok(lines.every(line => line.includes(' pub func ')), said);
    });

    // ---- The parts that were C files ----
    await check('kon bench --allocs, --hot-reload and --trace-failure link the parts that came as objects', () => {
        write('benches/lists_bench.kon', 'func main(): i32 {\n    var values: List<u64> = list[]\n    values.add(1)\n    return 0\n}\n');
        const counted = JSON.parse(good(at('kon.exe'), ['bench', 'benches', '--iterations', '2', '--allocs', '--json']));
        assert.ok(counted[0].allocs?.allocations > 0 || JSON.stringify(counted).includes('alloc'), JSON.stringify(counted));
        good(kon, ['build', 'hello.kon', '-o', 'traced.exe', '--kon-opt', '--trace-failure']);
        assert.equal(run(at('project/traced.exe'), []).status, 0);
    });

    await check('kon play builds its host and a game', () => {
        good(at('kon.exe'), ['new', 'game', '--game2d']);
        good(at('kon.exe'), ['play', 'game', '--headless', '--ticks', '3'], { timeout: 600000 });
    });

    // These need a Clang for WebAssembly or Android, which a package does not bring.
    const ndk = process.env.ANDROID_NDK_HOME;
    if (ndk && own.includes('bin/runtime/wasm32-web/kon_web.o')) await check('programs for a browser, the sandbox and Android link the parts that came as objects', () => {
        // Windows makes no AppContainer for the sandbox in a program that has no ProgramData, and then nothing is run.
        const more = { env: { ...env, ANDROID_NDK_HOME: ndk, ProgramData: process.env.ProgramData } };
        write('page.kon', fs.readFileSync(path.join(root, 'v2/compiler/tests/fixtures/web/orbit.kon'), 'utf8').replace(/"[./]*lib\/web\.kon"/, '"std/web.kon"'));
        good(at('kon.exe'), ['build', '--target', 'wasm32', '--web', 'page.kon', '-o', 'site', '--release'], more);
        assert.ok(WebAssembly.validate(fs.readFileSync(at('project/site/app.wasm'))));
        const answer = JSON.parse(good(at('kon.exe'), ['sandbox', 'run', 'hello.kon', '--json'], more));
        assert.deepEqual([answer.status, answer.stdout], ['ok', 'hello\n']);
        const forAndroid = { env: { ...more.env, KON_CC: path.join(ndk, 'toolchains/llvm/prebuilt/windows-x86_64/bin/clang.exe') } };
        for (const [target, machine] of [['android-aarch64', 183], ['android-x86_64', 62]]) {
            good(kon, ['build', 'hello.kon', '--target', target, '--shared', '-o', target + '.so'], forAndroid);
            const image = fs.readFileSync(at('project', target + '.so'));
            assert.deepEqual([image.toString('latin1', 1, 4), image.readUInt16LE(18)], ['ELF', machine]);
        }
    });

    await check('a program for Linux by Konpiler; a target the package came without is refused in words', () => {
        // Konpiler needs no more than the package has; clang needs the system's libraries.
        good(kon, ['build', 'hello.kon', '-o', 'hello.elf', '--target', 'linux-x86_64']);
        const image = fs.readFileSync(at('project', 'hello.elf'));
        assert.deepEqual([image.toString('latin1', 1, 4), image.readUInt16LE(18)], ['ELF', 62]);
        const done = run(kon, ['build', 'hello.kon', '-o', 'hello-release.elf', '--target', 'linux-x86_64', '--release']);
        if (files.some(name => name.startsWith('bin/runtime/linux-x86_64/'))) return 'it has linux-x86_64';
        assert.notEqual(done.status, 0);
        assert.match(done.said, /K2-TARGET: this Kon came without the runtime for linux-x86_64/);
    });

    console.log(`${checks} checks; package ${(fs.statSync(packed).size / 1048576).toFixed(1)} MB, library ${original.length} bytes, sha256 ${crypto.createHash('sha256').update(original).digest('hex')}`);
}

main().then(() => fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 }), error => {
    console.error(error.message);
    console.error('kept: ' + work);
    process.exitCode = 1;
});
