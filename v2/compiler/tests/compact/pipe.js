'use strict';
// What only a pipe has: the same code as the call it stands for, and the editor on a stage, also while it is typed. The
// fixtures: accept-forms and accept-owned hold what may stand on both sides, trap-place which line a stage has.
// spec: 26.87/meaning, 26.87/a-stage-is-one-call, 26.87/lines, 26.87/precedence
// spec: 26.87/what-the-call-refuses, 26.87/an-async-function
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');

const program = (first, second) => `struct Doc {
    seen: i64
    func find(view self, at: i64, by: i64): Result<i64, String> {
        return ok(at + by + self.seen)
    }
}
func add(x: i64, y: i64): i64 {
    return x + y
}
func work(doc: edit Doc, n: i64): Result<i64, String> {
    let r = ${first}
    return ok(r)
}
func main() {
    var doc = Doc { seen: 0 }
    let r = work(edit doc, 3)
    let xs: List<i64> = list[4, 1, 3]
    ${second}
    print((take r).unwrap() + doc.seen)
}
`;
module.exports = ({ job, run, kon, work, env }) => {
    job('the same code as the calls', async () => {
        const code = async (name, text) => {
            const file = path.join(work, name, 'same.kon'), ir = path.join(work, name, 'same.ll');
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, text);
            const built = await run(kon, ['build', file, '-o', path.join(work, name, 'same.exe')], { env: { ...env, KON_SAVE_IR: ir } });
            assert.equal(built.status, 0, built.output);
            // Only columns differ.
            return fs.readFileSync(ir, 'utf8').replaceAll(name, '').split('\n').filter(line => !line.startsWith('!')).join('\n').replace(/column: \d+/g, '');
        };
        const piped = await code('piped', program('n + 1 |> try doc.find(2) |> add(5) |> try doc.find(1)', 'xs[0] |> add(xs[1]) |> print'));
        const called = await code('called', program('try doc.find(add(try doc.find(n + 1, 2), 5), 1)', 'print(add(xs[0], xs[1]))'));
        assert.ok(piped.includes('define'), piped.slice(0, 200));
        assert.equal(piped, called);
    });
    job('the editor on a pipe', async () => {
        const text = `func add(x: i64, y: i64): i64 {
    return x + y
}
func main() {
    let held = 3
    let r = held
        |> add(1)
        |> add(held)
    print(r)
}
`;
        const file = path.join(work, 'edit.kon');
        fs.writeFileSync(file, text);
        const at = (word, nth = 0) => {
            let found = -1;
            for (let i = 0; i <= nth; i++) found = text.indexOf(word, found + 1);
            const before = text.slice(0, found).split('\n');
            return [before.length - 1, before[before.length - 1].length];
        };
        const start = range => [range.start.line, range.start.character];
        const { answers, diagnostics } = session(kon, env, file, text, [['hover', ...at('add', 1)], ['definition', ...at('add', 2)],
            ['references', ...at('add', 1)], ['definition', ...at('held', 1)], ['references', ...at('held')], ['hover', ...at('r)', 0)]]);
        assert.deepEqual(diagnostics, []);
        assert.equal(answers[0].contents.value, 'Func<i64, i64, i64>');
        assert.deepEqual(start(answers[1][0].range), at('add'));
        assert.equal(answers[2].length, 3);
        assert.deepEqual(start(answers[3][0].range), at('held'));
        assert.equal(answers[4].length, 3);
        assert.equal(answers[5].contents.value, 'i64');
        // A stage that is being typed: the functions of the file are offered.
        const typed = text.replace('|> add(held)', '|> a');
        const offered = session(kon, env, file, text, [['completion', 7, 12]], typed).answers[0];
        const labels = (offered.items ?? offered).map(item => item.label);
        assert.ok(labels.includes('add'), labels.join(' '));
    });
};
