'use strict';
// Calls in a text. Random calls in calls against a model that also says what was called and in what order; what they cost beside
// a name on the line before; macros of another file; builds that keep units; the tools and the editor. The fixtures: accept-kinds
// what a call may give, accept-forms a form after it, accept-order from left to right, accept-made what it makes is freed,
// accept-around macros, async and generic functions, closures; reject-* what does more than look.
// spec: 26.125/what-may-be-called, 26.125/it-looks, 26.125/order, 26.125/what-it-costs, 26.125/what-it-gives, 26.125/in-a-macro,
// spec: 26.125/what-stays-outside
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');
const sections = require('./sections.js');

module.exports = ({ job, run, kon, work, env, memory }) => {
    const write = (name, text) => { const file = path.join(work, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
    const build = async (file, ...flags) => {
        const out = file.replace(/\.kon$/, '.exe');
        const built = await run(kon, ['build', file, '-o', out, ...flags]);
        assert.equal(built.status, 0, built.output);
        return out;
    };
    // `num`, `made`, `said` and `Dot.at` print what they are called with, so the output is what ran and in what order.
    for (const seed of [10875, 10876]) job(`random calls, seed ${seed}`, async () => {
        let state = seed, count = 0;
        const below = n => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 12) % n; };
        const number = (says, depth) => {
            const n = count++, kind = below(depth ? 6 : 2);
            if (kind === 0) return [`${n % 10}`, () => n % 10];
            if (kind === 1) return ['v', () => 7];
            const a = number(says, depth - 1), b = depth > 1 ? number(says, depth - 1) : ['1', () => 1];
            if (kind === 2) return [`num(${a[0]}, ${b[0]})`, () => { const x = a[1](), y = b[1](); says.push(`num ${x} ${y}`); return x + y; }];
            if (kind === 3) return [`num(a: ${a[0]}, b: ${b[0]})`, () => { const x = a[1](), y = b[1](); says.push(`num ${x} ${y}`); return x + y; }];
            if (kind === 4) { const t = text(says, depth - 1); return [`(${t[0]}.byteLength as i64)`, () => t[1]().length]; }
            return [`dot.at(${a[0]})`, () => { const x = a[1](); says.push(`at ${x}`); return x * 2; }];
        };
        const text = (says, depth) => {
            const kind = below(depth ? 3 : 1), a = number(says, depth ? depth - 1 : 0);
            if (kind === 1) { const t = text(says, depth - 1); return [`joined(${t[0]}, ${a[0]})`, () => { const x = t[1](), n = a[1](); says.push(`joined ${x} ${n}`); return `${x}+${n}`; }]; }
            return [`made(${a[0]})`, () => { const n = a[1](); says.push(`made ${n}`); return `<${n}>`; }];
        };
        const says = [], functions = [];
        for (let i = 0; i < 120; i++) {
            const parts = Array.from({ length: 1 + below(3) }, () => {
                const kind = below(5), depth = below(4);
                const [write_, value] = kind < 2 ? number(says, depth) : kind < 4 ? text(says, depth) : ['', null];
                if (kind === 4) { const [w, v] = number(says, 1); return [`{word(${w})}`, () => { const n = v(); says.push(`word ${n}`); return n % 2 ? 'odd' : 'even'; }]; }
                if (below(4) === 0) return [`{${write_}:>9}`, () => `${value()}`.padStart(9)];
                if (below(6) === 0) return [`{${write_}=}`, () => `${write_}=${value()}`];
                return [`{${write_}}`, () => `${value()}`];
            });
            const between = [' ', '-', ''][below(3)];
            functions.push(`func f${i}(v: i64, dot: view Dot) {\n    print("${parts.map(([w]) => w).join(between)}")\n}\n`);
            says.push(parts.map(([, value]) => value()).join(between));
        }
        const file = write(`calls-${seed}.kon`, `struct Dot {
    x: i64
    func at(view self, n: i64): i64 {
        print("at {n}")
        return self.x * n
    }
}
func num(a: i64, b: i64): i64 {
    print("num {a} {b}")
    return a + b
}
func made(n: i64): String {
    print("made {n}")
    return "<{n}>"
}
func joined(text: view String, n: i64): String {
    print("joined {text} {n}")
    return "{text}+{n}"
}
func word(n: i64): str {
    print("word {n}")
    return if n % 2 == 0 { "even" } else { "odd" }
}
${functions.join('')}func main() {
    let dot = Dot { x: 2 }
${functions.map((_, i) => `    f${i}(7, dot)\n`).join('')}}
`);
        assert.ok(says.length > 300, `${says.length} lines`);
        for (const flags of [[], ['--fast-dev'], ['--kon-opt'], ['--release']]) assert.deepEqual((await run(await build(file, ...flags), [])).output.trimEnd().split('\n'), says, `${flags}`);
        if (memory) await memory(file);
    });
    // The call costs what a name on the line before costs: the same code where nothing is freed, as many allocations where
    // something is, and one less for a text that is the call alone, which a name would copy.
    const program = line => `func mood(n: i64): str {
    return if n < 30 { "weak" } else { "strong" }
}
func made(n: i64): String {
    return "<{n}>"
}
func half(n: i64): f64 {
    return n as f64 / 2.0
}
func show(n: i64): u64 {
    ${line}
    return t.byteLength
}
func main(): i32 {
    var sum: u64 = 0
    for i in 0..(40 as i64) { sum += show(i) }
    return (sum % 100) as i32
}
`;
    job('the image', async () => {
        const code = async (line, flags) => {
            const out = await build(write('image.kon', program(line)), ...flags);
            return [(await run(out, [])).status, sections(fs.readFileSync(out)).find(([name]) => name === '.text')[1]];
        };
        for (const flags of [['--kon-opt'], ['--release']]) for (const [short, long] of [
            ['let t = "a {mood(n)} b"', 'let one = mood(n)\n    let t = "a {one} b"'],
            ['let t = "{half(n)} {mood(n + 5)}"', 'let one = half(n)\n    let two = mood(n + 5)\n    let t = "{one} {two}"'],
            ['let t = "{made(n)}"', 'let t = made(n)'],
        ]) assert.deepEqual(await code(short, flags), await code(long, flags), `${short} ${flags}`);
    });
    if (memory) job('the allocations', async () => {
        const count = async line => Number(/allocs=(\d+)/.exec(await memory(write('count.kon', program(line).replace('main(): i32', 'main()').replace('return (sum % 100) as i32', 'print(sum)'))))[1]);
        assert.equal(await count('let t = "a {made(n)} b {made(n + 1)}"'), await count('let one = made(n)\n    let two = made(n + 1)\n    let t = "a {one} b {two}"'));
        const alone = await count('let t = "{made(n)}"');
        assert.equal(alone, await count('let t = made(n)'));
        assert.equal(alone + 40, await count('let one = made(n)\n    let t = "{one}"'));
    });
    // The names in a macro's text are those of the file that has the macro.
    job('a macro of another file', async () => {
        // `parts` is one file to the macro and another to its caller.
        for (const [name, says] of [['theirs', 'their'], ['mine', 'my']]) write(`far/${name}.kon`, `pub func part(n: i64): String {\n    return "${says} part {n}"\n}\n`);
        const macro = `import "theirs.kon" as parts
pub func helper(n: i64): String {
    return "theirs {n}"
}
pub macro tell(value: expr) {
    let kept = value
    print("{helper(kept)} {helper(n: kept).byteLength} {textOf(value)} {parts.part(kept)}")
}
`;
        write('far/told.kon', macro);
        const main = `import "told.kon" as told
import "mine.kon" as parts
func helper(n: i64): String {
    return "mine {n}"
}
func kept(n: i64): i64 {
    return n + 1
}
func main() {
    let n: i64 = 3
    told.tell!(kept(n))
    print("{helper(n)} {parts.part(n)}")
}
`;
        const file = write('far/main.kon', main);
        assert.equal((await run(await build(file, '--fast-dev'), [])).output, 'theirs 4 8 kept(n) their part 4\nmine 3 my part 3\n');
        write('far/told.kon', macro.replace('pub func helper', 'func helper'));
        const refused = await run(kon, ['check', file]);
        assert.match(refused.output, /K2-MACRO-00\d: macro: `helper` is not `pub`, and this macro is for other files/);
    });
    job('builds that keep units', async () => {
        const out = path.join(work, 'units/main.exe'), main = write('units/main.kon', 'import "part.kon" as part\nfunc main() {\n    print("{part.text(2)}, {part.text(3)}")\n}\n');
        const more = { env: { ...env, KON_UNITS: '1', KON_OBJECT_CACHE: path.join(work, 'units/cache') } };
        for (const [part, says] of [
            ['pub func text(n: i64): String {\n    return "{more(n)}"\n}\nfunc more(n: i64): i64 {\n    return n + 1\n}\n', '3, 4'],
            ['pub func text(n: i64): String {\n    return "{more(n)}"\n}\nfunc more(n: i64): i64 {\n    return n + 2\n}\n', '4, 5'],
            ['pub func text(n: i64): String {\n    return "{more(n)}!"\n}\nfunc more(n: i64): i64 {\n    return n + 2\n}\n', '4!, 5!'],
            ['pub func text(n: i64): i64 {\n    return more(n)\n}\nfunc more(n: i64): i64 {\n    return n + 2\n}\n', '4, 5'],
            ['pub func text(n: i64): str {\n    return if n == 2 { "two" } else { "more" }\n}\n', 'two, more'],
        ]) {
            write('units/part.kon', part);
            const built = await run(kon, ['build', main, '--large-program', '-o', out], more);
            assert.equal(built.status, 0, built.output);
            assert.equal((await run(out, [])).output.trimEnd(), says, part);
        }
    });
    // A function or an import that only a text uses is used.
    job('the tools', async () => {
        const text = `import "part.kon" as part
func shown(n: i64): i64 {
    return n
}
func main() {
    let one: i64 = 1
    print("{shown(one)} {part.text(one)}")
}
`;
        write('tools/part.kon', 'pub func text(n: i64): String {\n    return "{n}"\n}\n');
        const file = write('tools/main.kon', text);
        const lint = await run(kon, ['lint', file]);
        assert.equal(lint.status, 0, lint.output);
        assert.equal(lint.output.trim().replace(/^.*no findings.*$/i, ''), '', lint.output);
        assert.equal((await run(kon, ['fmt', '--stdout', file])).output, text);
        // `@noalloc` sees what the call makes, and `@pure` what it does.
        const effects = write('effects.kon', '@noalloc\nfunc size(n: i64): u64 {\n    return "{made(n)}".byteLength\n}\nfunc made(n: i64): String {\n    return "<{n}>"\n}\nfunc main() {\n    print(size(1))\n}\n');
        assert.match((await run(kon, ['check', effects])).output, /K2-EFFECT-001: @noalloc function size reaches heap allocation/);
    });
    job('the editor', async () => {
        const text = `struct Dot {
    x: i64
    func far(view self): i64 {
        return self.x * 2
    }
}
func twice(n: i64): i64 {
    return n * 2
}
func main() {
    let dot = Dot { x: 4 }
    let n: i64 = 5
    print("{twice(n)} and {dot.far()}")
    print(twice(n))
}
`;
        const file = write('names.kon', text);
        const { answers, diagnostics } = session(kon, env, file, text, [['references', 6, 5], ['rename', 6, 5, 'double'], ['definition', 12, 13], ['references', 2, 9], ['rename', 2, 9, 'away'], ['hover', 12, 13], ['definition', 12, 32]]);
        assert.deepEqual(diagnostics, []);
        const starts = found => found.map(item => [item.range.start.line, item.range.start.character]);
        const changed = answer => answer.documentChanges[0].edits.map(edit => [edit.range.start.line, edit.range.start.character]);
        assert.deepEqual(starts(answers[0]), [[6, 5], [12, 12], [13, 10]]);
        assert.deepEqual(changed(answers[1]), [[6, 5], [12, 12], [13, 10]]);
        assert.deepEqual(starts(answers[2]), [[6, 5]]);
        assert.deepEqual(starts(answers[3]), [[2, 9], [12, 31]]);
        assert.deepEqual(changed(answers[4]), [[2, 9], [12, 31]]);
        assert.match(JSON.stringify(answers[5]), /Func<i64, i64>/);
        assert.deepEqual(starts(answers[6]), [[2, 9]]);
        // What is wrong in the braces stands there.
        const wrong = text.replace('{twice(n)}', '{twice("a")}');
        fs.writeFileSync(file, wrong);
        const refused = session(kon, env, file, wrong, []).diagnostics;
        assert.deepEqual(refused.map(item => [item.code, item.range.start.line, item.range.start.character]), [['K2-TYPE-002', 12, 18]]);
    });
};
