'use strict';
// What only `todo` has: where it stops and what it says, and that no program goes out with one. In fixtures/compact/todo/stops-*.kon
// each text begins with its own number, and with WHICH=N the program comes to that one; without it the program runs to its `// output:`.
// What is expected is read from the file, so a new `todo` there is checked without a word here. Then builds in parts, proofs, costs,
// other targets, a panic handler and the editor.
// spec: 26.118/checked-as-if-it-were-written, 26.118/it-has-the-type-asked-for-there, 26.118/as-a-statement, 26.118/where-it-stops
// spec: 26.118/the-text, 26.118/for-a-program, 26.118/not-in-what-is-handed-out, 26.118/a-name-of-your-own, 26.118/where-it-cannot-stand
// spec: 26.118/proofs
// Each of those programs once more with `panic` in every place of a `todo`, handed out as well.
// spec: 26.154/it-goes-the-ways-of-a-todo, 26.154/every-build-takes-it, 26.154/what-it-writes
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');
const fixtures = path.join(__dirname, '../fixtures/compact/todo');
const working = { plain: [], 'fast-dev': ['--fast-dev'], g: ['-g'], bare: ['--fast-dev', '--no-debug-traps'] };
const handedOut = [['--release'], ['--kon-opt'], ['--max-perf']];

// Every `todo("...")` of a program in the order it is written: its number, its text, its line and column. One in a macro stands where
// the macro is used.
function written(text) {
    const all = [];
    const place = at => { const before = text.slice(0, at).split('\n'); return { line: before.length, column: before.at(-1).length + 1 }; };
    for (const found of text.replace(/^\/\/.*$/gm, it => ' '.repeat(it.length)).matchAll(/\btodo\((?:"""\n([^]*?)\n( *)"""|"((?:[^"\\]|\\.)*)")\)/g)) {
        const [, block, indent, line] = found;
        const said = (block === undefined ? line.replace(/\\(.)/g, (_, c) => ({ t: '\t', n: '\n' })[c] ?? c) : block.split('\n').map(it => it.slice(indent.length)).join('\n'))
            .replace(/\{\{/g, '{').replace(/\}\}/g, '}');
        const macro = text.slice(0, found.index).match(/\nmacro (\w+)(?![^]*\n\n)/);
        const at = macro ? text.indexOf(`${macro[1]}!(`) : found.index;
        all.push({ n: Number(said.match(/^\d+/)?.[0]), said, at, ...place(at) });
    }
    return all.sort((one, two) => one.at - two.at);
}
const quoted = said => said.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\n').replace(/\t/g, '\\t');

module.exports = ({ job, run, kon, work, root, env, memory }) => {
    const write = (name, text) => { const file = path.join(work, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
    const build = async (file, ...flags) => {
        const out = path.join(work, `${path.basename(file, '.kon')}${flags.join('')}.exe`);
        const built = await run(kon, ['build', file, '-o', out, ...flags]);
        assert.equal(built.status, 0, built.output);
        return out;
    };
    // `kon build` with each mode for handing out names exactly `places` and leaves the program that is there as it is.
    const refused = async (file, places) => {
        const name = path.basename(file), out = path.join(work, `${path.basename(file, '.kon')}-out.exe`);
        for (const flags of handedOut) {
            fs.writeFileSync(out, 'the last program');
            const built = await run(kon, ['build', file, '-o', out, ...flags]);
            assert.equal(built.status, 3, built.output);
            const lines = built.output.trimEnd().split('\n');
            assert.equal(lines.pop(), 'hint: write what is missing there; until then build without `--release`, `--max-perf` and `--kon-opt`, as `kon run` does');
            assert.deepEqual(lines.map(line => line.replace(/ at \S*[\\/]([^\\/]*)$/, ' at $1')),
                places.map(it => `K2-TODO-001: todo: "${quoted(it.said)}" is not written yet at ${it.file || name}:${it.line}:${it.column}`));
            assert.equal(fs.readFileSync(out, 'utf8'), 'the last program');
        }
        fs.rmSync(out);
    };
    for (const name of fs.readdirSync(fixtures).filter(name => name.startsWith('stops-'))) {
        const file = path.join(fixtures, name), text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
        const cases = written(text), held = text.match(/^\/\/ output: (.*)$/m)[1].split('|');
        assert.deepEqual(cases.map(it => it.n).sort((a, b) => a - b), cases.map((_, i) => i), `${name}: the numbers of its cases`);
        assert.equal(cases.length, text.replace(/^\/\/.*$/gm, '').match(/\btodo\(/g).length, name);
        for (const [mode, flags] of Object.entries(working)) job(`${name} (${mode})`, async () => {
            const exe = await build(file, ...flags);
            const whole = await run(exe, [], { env: { ...env, WHICH: '99' } });
            assert.deepEqual([whole.status, whole.output], [0, held.join('\n') + '\n']);
            const wrong = [];
            for (const it of cases) try {
                for (const json of [false, true]) {
                    const ran = await run(exe, [], { env: { ...env, WHICH: String(it.n), ...json && { KON_ASSERT_JSON: '1' } } });
                    assert.notEqual(ran.status, 0);
                    const report = json ? JSON.stringify({ todo: it.said, file: name, line: it.line }) : `todo: ${it.said}`;
                    const end = ran.output.indexOf(report);
                    assert.ok(end >= 0, ran.output);
                    // What was printed before is the beginning of what the whole program prints.
                    const before = ran.output.slice(0, end).split('\n').slice(0, -1);
                    assert.deepEqual(before, held.slice(0, before.length));
                    const [trap, ...trace] = ran.output.slice(end + report.length + 1).trimEnd().split('\n');
                    assert.equal(trap, `trap: not written yet at ${name}:${it.line}`);
                    assert.ok(trace.every(line => /^  \S+ at \S+\.kon:\d+$/.test(line)), ran.output);
                    if (mode === 'plain') assert.ok(trace.length > 0 && trace[0].endsWith(` at ${name}:${it.line}`), ran.output);
                }
            } catch (error) { wrong.push(`${it.said}\n${error.message}`); }
            assert.equal(wrong.join('\n\n'), '');
        });
        job(`${name} (not handed out)`, () => refused(file, cases));
        job(`${name} (lint)`, async () => { const lint = await run(kon, ['lint', file]); assert.equal(lint.status, 0, lint.output); });
        if (memory) job(`${name} (allocations and ASan)`, () => memory(file));
    }
    for (const name of fs.readdirSync(fixtures).filter(name => name.startsWith('stops-'))) {
        const text = fs.readFileSync(path.join(fixtures, name), 'utf8').replace(/\r\n/g, '\n');
        const cases = written(text), held = text.match(/^\/\/ output: (.*)$/m)[1].split('|'), file = write(`panic/${name}`, text.replace(/\btodo\(/g, 'panic('));
        for (const flags of [[], ['--fast-dev'], ['--kon-opt'], ['--release']]) job(`${name} (panic${flags.join('')})`, async () => {
            const exe = await build(file, ...flags);
            const whole = await run(exe, [], { env: { ...env, WHICH: '99' } });
            assert.deepEqual([whole.status, whole.output], [0, held.join('\n') + '\n']);
            for (const it of cases) for (const json of [false, true]) {
                const ran = await run(exe, [], { env: { ...env, WHICH: String(it.n), ...json && { KON_ASSERT_JSON: '1' } } });
                assert.notEqual(ran.status, 0);
                const report = json ? JSON.stringify({ panic: it.said, file: name, line: it.line }) : `panic: ${it.said}`;
                assert.ok(ran.output.includes(`${report}\ntrap: stopped by the program at ${name}:${it.line}\n`), `${it.said}\n${ran.output}`);
            }
        });
    }
    // Every place, also where nothing calls it, in what nobody made an instance of, and in another file; and all of it as data.
    job('places nobody comes to', async () => {
        const part = 'pub func half(n: i64): i64 {\n    if n == 1 {\n        todo("odd")\n    }\n    return n / 2\n}\n';
        const text = `import "part.kon" as part

struct Bag<T> {
    items: List<T>
    func best(view self): view T from self {
        todo("which is best")
    }
}

func never() {
    todo("never called")
}

func pick<T>(a: T, b: T): T {
    return todo("no instance")
}

func keep<T>(a: T): T {
    if false {
        return todo("two instances")
    }
    return take a
}

func main() {
    let later = func(): i64 {
        todo("in a closure")
    }
    print(part.half(4) + keep(1))
    print(keep("a"))
}
`;
        write('nobody/part.kon', part);
        const file = write('nobody/nobody.kon', text);
        const places = [...written(text), ...written(part).map(it => ({ ...it, file: 'part.kon' }))];
        assert.equal(places.length, 6);
        const ran = await run(await build(file, '--fast-dev'), []);
        assert.deepEqual([ran.status, ran.output], [0, '3\na\n']);
        // The files are in the order the program takes them in; inside a file, the order of its lines.
        const built = await run(kon, ['build', file, '-o', path.join(work, 'nobody.exe'), '--release', '--json']);
        assert.equal(built.status, 3);
        const { ok, diagnostics } = JSON.parse(built.output);
        assert.equal(ok, false);
        const seen = diagnostics.map(it => ({ file: path.basename(it.path), code: it.code, message: it.message, line: it.line, column: it.column }));
        for (const from of ['nobody.kon', 'part.kon'])
            assert.deepEqual(seen.filter(it => it.file === from), places.filter(it => (it.file || 'nobody.kon') === from)
                .map(it => ({ file: from, code: 'K2-TODO-001', message: `todo: "${it.said}" is not written yet`, line: it.line, column: it.column })));
        assert.equal(seen.length, places.length);
    });
    // A `todo` that is written away leaves nothing behind: the same image as if it had never been there.
    job('the image', async () => {
        const ir = async (name, line, ...flags) => {
            const file = path.join(work, `${name}.ll`);
            const built = await run(kon, ['build', write(`${name}.kon`, `func main() {\n    let n: i64 = 3\n    ${line}\n    print(n)\n}\n`), '-o', path.join(work, `${name}.exe`), ...flags], { env: { ...env, KON_SAVE_IR: file } });
            assert.ok(fs.existsSync(file), built.output);
            return fs.readFileSync(file, 'utf8');
        };
        assert.ok(!(await ir('without', 'if n == 4 { print("") }')).includes('kon.assert'));
        const held = await ir('held', 'if n == 4 { todo("four") }');
        assert.match(held, /define internal .*@kon\.assert\.todo/);
        // Where nothing can be written the program stops with the bare trap.
        for (const target of ['wasm32-wasi', 'wasm32-web', 'wasm32-freestanding']) {
            const text = await ir(target, 'if n == 4 { todo("four") }', '--target', target);
            assert.ok(!text.includes('kon.assert') && !/@_?write\(/.test(text) && text.includes('llvm.trap'), target);
        }
        for (const target of ['linux-x86_64', 'macos-arm64', 'android-aarch64']) {
            const text = await ir(target, 'if n == 4 { todo("four") }', '--target', target);
            assert.ok(text.includes('call i64 @write(i32 2') && text.includes('@kon.assert.todo'), target);
        }
    });
    // A handler of the program's own hears of it as of a failed `assert`.
    job('a panic handler', async () => {
        const text = fs.readFileSync(path.join(fixtures, '../../attributes/panic-run.kon'), 'utf8').replace(/\r\n/g, '\n');
        const file = write('handler.kon', text.replace('    return items[at]\n', '    if at >= items.length {\n        todo("past the end")\n    }\n    return items[at]\n'));
        assert.ok(fs.readFileSync(file, 'utf8').includes('todo('));
        for (const flags of [['--fast-dev'], []]) {
            const ran = await run(await build(file, ...flags), []);
            assert.equal(ran.status, 111, ran.output);
            assert.match(ran.output, /^todo: past the end\n/);
        }
    });
    // Builds in parts keep the line and the words right when only one of them changed.
    job('builds in parts', async () => {
        const exe = path.join(work, 'units.exe');
        const parts = { 'units.kon': 'import "part.kon" as part\nfunc main() {\n    print("one")\n    print(part.check(3))\n}\n', 'part.kon': 'pub func check(n: i64): i64 {\n    let twice = n * 2\n    todo("first")\n}\n' };
        const step = async (report, change) => {
            if (change) parts[change[0]] = parts[change[0]].replaceAll(change[1], change[2]);
            for (const [name, text] of Object.entries(parts)) write(`units/${name}`, text);
            const built = await run(kon, ['build', path.join(work, 'units/units.kon'), '-o', exe, '--large-program'], { env: { ...env, KON_UNITS: '1', KON_BUILD_TIMINGS: '1' } });
            assert.equal(built.status, 0, built.output);
            const ran = await run(exe, []);
            assert.ok(ran.output.includes(report), `${report}\n${ran.output}`);
            return built.output.match(/K2-UNITS: lowering (\d+)\/2/)[1];
        };
        assert.equal(await step('one\ntodo: first\ntrap: not written yet at part.kon:3\n'), '2');
        assert.equal(await step('two\ntodo: first\n', ['units.kon', '"one"', '"two"']), '1');
        assert.equal(await step('todo: first\ntrap: not written yet at part.kon:4\n', ['part.kon', 'pub func', '// a line\npub func']), '1');
        assert.equal(await step('todo: second\ntrap: not written yet at part.kon:4\n', ['part.kon', 'first', 'second']), '1');
        assert.equal(await step('two\n6\n', ['part.kon', 'todo("second")', 'return twice']), '1');
    });
    job('a shader', async () => {
        const file = write('shader.kon', '@compute(64, 1, 1)\nfunc main(gid: u32, a: ViewSlice<f32>, out: EditSlice<f32>) {\n    var o = take out\n    let i = gid as u64\n    if i < o.length { o[i] = a[i] }\n    todo("the rest")\n}\n');
        const got = await run(kon, ['build', file, '--target', 'spirv', '-o', path.join(work, 'shader.spv')]);
        assert.notEqual(got.status, 0);
        assert.match(got.output, /^K2-SPIRV-010: .*`todo`.*shader\.kon:6:5/);
    });
    // It allocates nothing, so it stands in a function that promises that too.
    job('promises of cost', async () => {
        const got = await run(kon, ['check', write('promise.kon', '@alloc_at_most(0)\nfunc f(n: i64): i64 {\n    if n > 3 {\n        todo("large ones")\n    }\n    return n + 1\n}\nfunc main() { print(f(3)) }\n')]);
        assert.deepEqual([got.status, got.output], [0, '']);
    });
    // Nothing that comes to a `todo` counts as proved, and a proof does not refuse the program. Without Z3 this is left out.
    if (process.env.KON_Z3) job('proofs', async () => {
        const text = body => `@requires(n > 0 && n < 1000)
@ensures(r => r > 0)
func twice(n: i64): i64 {
    ${body}
}
@ensures(r => r >= 0)
func whole(n: i64): i64 {
    if n < 0 { return 0 }
    return n
}
func main() { print(twice(3) + whole(4)) }
`;
        const proved = async (name, body) => (await run(kon, ['build', write(`${name}.kon`, text(body)), '-o', path.join(work, `${name}.exe`), '--prove'])).output;
        assert.match(await proved('done', 'return n * 2'), /2 of 2 functions that promise something proved/);
        for (const [name, body] of [['all', 'todo("twice")'], ['part', 'if n > 5 { todo("large") }\n    return n * 2']])
            assert.match(await proved(name, body), /1 of 2 functions that promise something proved/, name);
        const decoder = async line => (await run(kon, ['build', write('decoder.kon', `pub func first(bytes: view List<u8>): u64 {
    if bytes.length == 0 { return 0 }
    ${line}
    return bytes[0] as u64
}
func main() { print(first(list[1, 2])) }
`), '-o', path.join(work, 'decoder.exe'), '--prove=decoder'])).output;
        assert.match(await decoder('let n = 1'), /1 of 1 decoders proved never to stop/);
        assert.match(await decoder('if bytes[0] == 9 { todo("nine") }'), /0 of 1 decoders proved never to stop/);
        const law = async line => (await run(kon, ['check', write('law.kon', `struct Level implements Order derive(Equal) {
    n: i32
    func compare(view self, other: view Level): i32 {
        if self.n < other.n { return -1 }
        if self.n > other.n { return 1 }
        ${line}
        return 0
    }
}
func main() { print(1) }
`), '--prove'])).output;
        assert.match(await law('let m = 1'), /K2-LAW: 2 of 2 laws proved/);
        const open = await law('if self.n == 7 { todo("sevens") }');
        assert.match(open, /tried, not proved: Level .*\(unsupported: it comes to a `todo`, which is not written yet\)/);
        assert.match(open, /K2-LAW: 0 of 2 laws proved, 2 tried with generated values/);
    });
    job('the formatter and the editor', async () => {
        const sloppy = write('sloppy.kon', 'func main() {\n    let n:i64=todo(  "a  b" )\n    todo( "c" )\n}\n');
        await run(kon, ['fmt', sloppy]);
        assert.deepEqual(fs.readFileSync(sloppy, 'utf8').replace(/\r/g, '').split('\n').slice(1, 3), ['    let n: i64 = todo("a  b")', '    todo("c")']);
        const text = 'func half(n: i64): i64 {\n    todo("half of it")\n}\nfunc main() {\n    let life = half(7)\n    print(life)\n}\n';
        const { answers, diagnostics } = session(kon, env, write('names.kon', text), text, [['definition', 4, 16], ['hover', 5, 11]]);
        assert.deepEqual(diagnostics, []);
        assert.equal(answers[0][0].range.start.line, 0);
        assert.match(JSON.stringify(answers[1]), /"?i64/);
        const wrong = session(kon, env, write('wrong.kon', 'func main() {\n    let n = todo("a")\n}\n'), 'func main() {\n    let n = todo("a")\n}\n', []);
        assert.equal(wrong.diagnostics.length, 1);
        assert.match(wrong.diagnostics[0].message, /nothing here says of which type/);
    });
};
