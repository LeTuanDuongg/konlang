'use strict';
// What only `a.f(b)` for a free function has: the machine code of `f(a, b)`, the editor and lint, and the work of a long chain.
// The fixtures: accept-method-wins what comes first, accept-module and accept-private whose function it is, accept-chain the types.
// spec: 26.90/meaning, 26.90/a-method-comes-first, 26.90/one-file, 26.90/the-value-is-written-as-a-first-argument
// spec: 26.90/in-a-generic-function, 26.90/the-type-of-the-value
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');

module.exports = ({ job, run, kon, work, env }) => {
    const write = (name, text) => {
        const file = path.join(work, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
        return file;
    };
    job('the same code as the long form', async () => {
        const code = async (name, body) => {
            const file = write(`${name}/same.kon`, `struct P { x: i64 }
func grow(p: edit P, by: i64) { p.x += by }
func size(p: view P): i64 { return p.x * 3 }
func same<T>(x: T): T where T: Copy { return x }
func eat(p: P): i64 { return p.x }
func main() {
    var p = P { x: 2 }
    ${body}
}
`), ir = path.join(work, name, 'same.ll');
            const built = await run(kon, ['build', file, '-o', path.join(work, name, 'same.exe'), '--release'], { env: { ...env, KON_SAVE_IR: ir } });
            assert.equal(built.status, 0, built.output);
            return fs.readFileSync(ir, 'utf8').replaceAll(name, '').split('\n').filter(line => !line.startsWith('!')).join('\n').replace(/column: \d+/g, '');
        };
        const dotted = await code('free1', '(edit p).grow(4)\n    print(p.size().same())\n    print((take p).eat())');
        assert.ok(dotted.includes('define'), dotted.slice(0, 200));
        assert.equal(dotted, await code('free2', 'grow(edit p, 4)\n    print(same(size(p)))\n    print(eat(take p))'));
    });
    job('the editor on a function after a dot', async () => {
        const text = `struct P { x: i64 }
func size(p: view P): i64 {
    return p.x
}
func other(n: i64): i64 {
    return n
}
func main() {
    let p = P { x: 1 }
    print(p.size())
    print(size(p))
}
`;
        const file = write('edit.kon', text);
        const starts = found => found.map(item => [item.range.start.line, item.range.start.character]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        const { answers, diagnostics } = session(kon, env, file, text, [['definition', 9, 13], ['references', 9, 13], ['hover', 9, 13], ['hover', 10, 11]]);
        assert.deepEqual(diagnostics, []);
        assert.deepEqual(starts(answers[0]), [[1, 5]]);
        assert.deepEqual(starts(answers[1]), [[1, 5], [9, 12], [10, 10]]);
        assert.deepEqual(answers[2].contents, answers[3].contents);
        const offered = session(kon, env, file, text, [['completion', 9, 12]], text.replace('p.size()', 'p.')).answers[0];
        const names = offered.items.map(item => item.label);
        assert.ok(names.includes('x') && names.includes('size') && !names.includes('other'), names.join(' '));
    });
    job('completion offers what an import has for the value', async () => {
        write('parts/lib.kon', 'pub struct R {\n    pub w: i64\n    pub func area(view self): i64 {\n        return 1\n    }\n}\npub func area(r: view R): i64 {\n    return 2\n}\npub func wide(r: view R): bool {\n    return true\n}\nfunc own(r: view R): i64 {\n    return 3\n}\n');
        const text = 'import "parts/lib.kon" as lib\nfunc main() {\n    let r = lib.R { w: 1 }\n    print(r.wide())\n}\n';
        const file = write('offer.kon', text);
        const offered = session(kon, env, file, text, [['completion', 3, 12]], text.replace('r.wide()', 'r.')).answers[0];
        const names = offered.items.map(item => item.label).sort();
        assert.deepEqual(names, ['area', 'w', 'wide']);
    });
    job('an import used through a dot alone is used', async () => {
        write('parts/used.kon', 'pub func half(n: i64): i64 {\n    return n / 2\n}\n');
        write('parts/idle.kon', 'pub func third(n: i64): i64 {\n    return n / 3\n}\n');
        const file = write('used.kon', 'import "parts/used.kon" as used\nimport "parts/idle.kon" as idle\nfunc main() {\n    let n = 8\n    print(n.half())\n}\n');
        const lint = await run(kon, ['lint', file]);
        assert.match(lint.output, /unused-import: `idle`/);
        assert.doesNotMatch(lint.output, /`used`/, lint.output);
        assert.equal((await run(kon, ['lint', '--fix', file])).status, 0);
        assert.equal(fs.readFileSync(file, 'utf8'), 'import "parts/used.kon" as used\nfunc main() {\n    let n = 8\n    print(n.half())\n}\n');
    });
    job('each step of a chain costs the same', async () => {
        // Were the type of a step read again by each step after it, 60 steps would not end.
        const steps = ['.next()', '.same()', '.next(1)'], chain = Array.from({ length: 60 }, (_, i) => steps[i % 3]).join('');
        const file = write('chain.kon', `func next(n: i64): i64 {\n    return n + 1\n}\nfunc next(n: i64, by: i64): i64 {\n    return n + by\n}\nfunc same<T>(x: T): T where T: Copy {\n    return x\n}\nfunc main() {\n    let n = 0\n    print(n${chain})\n}\n`);
        const out = path.join(work, 'chain.exe');
        const built = await run(kon, ['build', file, '-o', out, '--fast-dev']);
        assert.equal(built.status, 0, built.output);
        assert.equal((await run(out, [])).output, '40\n');
    });
};
