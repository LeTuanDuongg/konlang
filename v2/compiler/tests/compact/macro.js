'use strict';
// What only macros have: the editor, `kon expand`, what the trust report counts, and builds that keep the parts that stayed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');

module.exports = ({ job, run, kon, root, work, env, folder }) => {
    const place = (text, word, nth = 0) => {
        let found = -1;
        for (let i = 0; i <= nth; i++) found = text.indexOf(word, found + 1);
        const before = text.slice(0, found).split('\n');
        return [before.length - 1, before[before.length - 1].length];
    };
    const start = range => [range.start.line, range.start.character];
    const shapes = path.relative(work, path.join(folder, 'shapes.kon')).replace(/\\/g, '/');
    job('the editor at a macro call', async () => {
        const text = `import "${shapes}" as shapes
macro doubled(value: expr) {
    let held = value
    print(held + held)
}
func main() {
    let held: i64 = 3
    doubled!(held + 1)
    let box = shapes.box!(held, 4)
    print(shapes.grown!(view box))
}
`;
        const file = path.join(work, 'edit.kon');
        fs.writeFileSync(file, text);
        const at = (word, nth) => place(text, word, nth);
        const { answers, diagnostics } = session(kon, env, file, text, [['hover', ...at('doubled', 1)], ['definition', ...at('doubled', 1)],
            ['definition', ...at('grown')], ['hover', ...at('held', 5)], ['definition', ...at('held', 5)], ['references', ...at('held', 3)]]);
        assert.deepEqual(diagnostics, []);
        assert.equal(answers[0].contents.value, 'macro doubled(value: expr)');
        assert.deepEqual(answers[1].map(l => start(l.range)), [at('doubled')]);
        assert.match(answers[2][0].uri, /shapes\.kon$/);
        assert.equal(answers[3].contents.value, 'i64');
        assert.deepEqual(answers[4].map(l => start(l.range)), [at('held', 3)]);
        // The caller's `held` and its two uses, not the template's.
        assert.deepEqual(answers[5].map(l => start(l.range)), [at('held', 3), at('held', 4), at('held', 5)]);
    });
    job('the editor after a macro changed', async () => {
        const text = 'macro size() => 3\nfunc main() {\n    let n: i64 = size!()\n    print(n)\n}\n';
        const file = path.join(work, 'changed.kon');
        fs.writeFileSync(file, text);
        const { diagnostics } = session(kon, env, file, text, [], text.replace('=> 3', '=> "x"'));
        assert.equal(diagnostics.length, 1);
        assert.equal(diagnostics[0].range.start.line, 2);
        assert.match(diagnostics[0].message, /expected `i64`, found `str`/);
        const back = session(kon, env, file, text.replace('=> 3', '=> "x"'), [], text);
        assert.equal(back.diagnostics.length, 1);
    });
    job('kon expand', async () => {
        const file = path.join(work, 'shown.kon');
        fs.writeFileSync(file, `import "${shapes}" as shapes
macro twice(times: expr, body: block) {
    var total: i64 = 0
    while total < times {
        body
        total += 1
    }
}
func main() {
    let total = 7
    twice!(1 + 1) { print(total) }
    shapes.say!("hi")
}
`);
        const shown = await run(kon, ['expand', file]);
        assert.equal(shown.status, 0, shown.output);
        assert.equal(shown.output, `import "${shapes}" as shapes

func main() {
    let total = 7
    {
        var total__m1: i64 = 0
        while total__m1 < (1 + 1) {
            { print(total) }
            total__m1 += 1
        }
    }
    {
        words.shown("hi")
    }
}
`);
        const actor = await run(kon, ['expand', path.join(folder, '../actor/accept-account.kon')]);
        assert.match(actor.output, /struct Account implements actor\.Behavior<AccountMessage> \{/);
        const wrong = await run(kon, ['expand', path.join(folder, 'reject-itself.kon')]);
        assert.equal(wrong.status, 3);
        assert.match(wrong.output, /`kon check` says why/);
    });
    job('expansion ends', async () => {
        const check = async (name, text) => {
            const file = path.join(work, `${name}.kon`), began = Date.now();
            fs.writeFileSync(file, text);
            const said = await run(kon, ['check', file]);
            assert.ok(Date.now() - began < 20000, `${name} took ${Date.now() - began} ms`);
            return said;
        };
        const chain = (n, body) => Array.from({ length: n }, (_, i) => `macro m${i}(x: expr) => ${body(i + 1)}\n`);
        const last = n => `macro m${n}(x: expr) => x\nfunc main() { print(m0!(3)) }\n`;
        // Each one twice in the next: 2 to the 60th copies.
        const doubling = await check('doubling', chain(60, n => `m${n}!(x) + m${n}!(x)`).join('') + last(60));
        assert.equal(doubling.status, 3);
        assert.match(doubling.output, /K2-MACRO-001: macro: this expands to more than 16 MiB/);
        for (const [name, lines] of [['deep', chain(3000, n => `m${n}!(x)`)], ['deep-reversed', chain(3000, n => `m${n}!(x)`).reverse()]]) {
            const deep = await check(name, lines.join('') + last(3000));
            assert.equal(deep.status, 3);
            assert.match(deep.output, /goes through more than 100 macros/);
        }
    });
    job('unsafe at the call', async () => {
        const file = path.join(folder, 'accept-unsafe.kon'), text = fs.readFileSync(file, 'utf8');
        const report = await run(kon, ['build', file, '-o', path.join(work, 'trust.exe'), '--fast-dev', '--trust-report']);
        assert.equal(report.status, 0, report.output);
        const line = place(text, 'unsafe {', 2)[0] + 1;
        assert.ok(report.output.includes('unsafe blocks: 3'), report.output);
        assert.ok(report.output.includes(`accept-unsafe.kon:${line} unsafe`), report.output);
    });
    job('--safe-only refuses a package whose macro is unsafe', async () => {
        const deps = path.join(work, 'app/build/deps/raw'), main = path.join(work, 'app/main.kon');
        fs.mkdirSync(deps, { recursive: true });
        fs.writeFileSync(path.join(deps, 'raw.kon'), 'pub macro peek(at: expr, into: edit place) {\n    unsafe { into = *(at as *i64) }\n}\n');
        fs.writeFileSync(main, 'import "build/deps/raw/raw.kon" as raw\nfunc main() {\n    let all = list[4 as i64]\n    var n: i64 = 0\n    unsafe { raw.peek!(all.data() as u64, edit n) }\n    print(n)\n}\n');
        const out = path.join(work, 'app/app.exe');
        const free = await run(kon, ['build', main, '-o', out, '--fast-dev']);
        assert.equal(free.status, 0, free.output);
        assert.equal((await run(out, [])).output.trim(), '4');
        const held = await run(kon, ['build', main, '-o', out, '--fast-dev', '--safe-only']);
        assert.notEqual(held.status, 0);
        assert.match(held.output, /raw\.kon:2/);
    });
    job('incremental builds', async () => {
        const main = path.join(work, 'main.kon'), part = path.join(work, 'part.kon'), out = path.join(work, 'grown.exe');
        const cached = { env: { ...env, KON_UNITS: '1', KON_OBJECT_CACHE: path.join(work, 'objects') } };
        const user = say => `import "part.kon" as part\npart.kinds!(Kind)\nfunc main() {\n    let count = part.count(1)\n    print("${say} {count}")\n    print(part.more!(2))\n    print(Kind { n: 5 }.shown())\n}\n`;
        const maker = (before, more, body = 'n + 1') => `const Base: i64 = 10
pub func top(): i64 { return Base }
${before}pub macro more(n: expr) => n * ${more} + top()
pub macro kinds(Kind: name) {
    struct Kind {
        n: i64
        func shown(view self): i64 { return helper(self.n) }
    }
    func helper(n: i64): i64 { return n * 100 }
}
kinds!(Own)
pub func count(n: i64): i64 {
    let own = Own { n: n }
    return own.shown() + ${body}
}
pub func size<T>(value: T): i64 where T: Copy {
    let own = Own { n: 1 }
    return own.shown()
}
`;
        const step = async (a, b, wanted) => {
            fs.writeFileSync(main, a);
            fs.writeFileSync(part, b);
            const built = await run(kon, ['build', main, '-o', out, '--fast-dev'], cached);
            assert.equal(built.status, 0, built.output);
            assert.equal((await run(out, [])).output.replace(/\r/g, ''), wanted);
        };
        await step(user('a'), maker('', 3), 'a 102\n16\n500\n');
        await step(user('b'), maker('', 3), 'b 102\n16\n500\n');
        // Only the macro changed: what calls it in another file changes too.
        await step(user('b'), maker('', 4), 'b 102\n18\n500\n');
        await step(user('b'), maker('', 4, 'n + 2'), 'b 103\n18\n500\n');
        // One more macro call before the others, in this file and then in that one.
        await step(user('b'), maker('kinds!(First)\n', 4, 'n + 2'), 'b 103\n18\n500\n');
        await step(user('c').replace('    print(part.more', '    print(part.size(3 as i64))\n    print(part.more'), maker('kinds!(First)\n', 4, 'n + 2'), 'c 103\n100\n18\n500\n');
        await step(user('d').replace('    print(part.more', '    print(part.size(3 as i64))\n    print(part.more'), maker('', 4, 'n + 2'), 'd 103\n100\n18\n500\n');
    });
};
