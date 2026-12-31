'use strict';
// What only short functions have: the same code as the long form, the editor on parameters nobody gave a type, and names that
// belong to one function. The fixtures: accept-forms and accept-generic hold what a place can say, accept-capture what is
// captured, and the reject files what is refused.
// spec: 26.86/the-types-come-from-the-place, 26.86/the-result-may-be-left-to-the-body, 26.86/captures-are-written-out
// spec: 26.86/1-is-a-number-and-p-reads-a, 26.86/k2-short-001-is-a-short-function
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');

const program = (sum, less, twice, big, add) => `func fold(xs: view List<i64>, start: i64, f: Func<i64, i64, i64>): i64 {
    var out = start
    for x in xs { out = f(out, x) }
    return out
}
func on<T, U>(x: T, f: Func<T, U>): U where T: Copy {
    return f(x)
}
func main() {
    let xs: List<i64> = list[4, 1, 3]
    print(fold(view xs, 0, ${sum}))
    print(fold(view xs, 9, ${less}))
    print(on(3, ${twice}))
    print(on(3, ${big}))
    var n = 0
    var add = capture(edit n) ${add}
    add()
    print(n)
}
`;
module.exports = ({ job, run, kon, work, env }) => {
    // spec: 26.86/it-is-checked-like-the-long-form, 26.86/forms
    job('the same code as the long form', async () => {
        const code = async (name, text) => {
            const file = path.join(work, name, 'same.kon'), ir = path.join(work, name, 'same.ll');
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, text);
            const built = await run(kon, ['build', file, '--no-check-overflow', '-o', path.join(work, name, 'same.exe')], { env: { ...env, KON_SAVE_IR: ir } });
            assert.equal(built.status, 0, built.output);
            // A stop tells the words of its own line, which differ, so there is none here. Types are numbered as they are met,
            // columns differ with the text, and a debugger shows the parameters of a section as `(` and `)`; nothing else may
            // differ.
            return fs.readFileSync(ir, 'utf8').replaceAll(name, '').split('\n').filter(line => !line.startsWith('!') && !/^%t\d+ = type/.test(line))
                .join('\n').replace(/column: \d+/g, '').replace(/%t\d+/g, '%t').replace(/name: "\\[0-9A-F]{2}"/g, 'name');
        };
        // The folders' names are taken out of the text, so they must not be words of the emitter's own (`%short`).
        const short = await code('short-form', program('(+)', '(a, b) => a - b', '(* 2)', 'x => { return x > 2 }', '() => { n += 1 }'));
        const long = await code('long-form', program('func(a: i64, b: i64): i64 => a + b', 'func(a: i64, b: i64): i64 => a - b', 'func(x: i64): i64 => x * 2',
            'func(x: i64): bool { return x > 2 }', 'func() { n += 1 }'));
        assert.ok(short.includes('define'), short.slice(0, 200));
        assert.equal(short, long);
    });
    job('the editor in a short function', async () => {
        const text = `struct Body {
    speed: f32
}
func each(xs: edit List<Body>, f: Func<edit Body, i64, unit>) {
}
func main() {
    let b = 1
    var xs: List<Body> = list[]
    each(edit xs, (b, i) => { b.speed += i as f32 })
    each(edit xs, (b, i) => { b.speed = 0.0 })
    print(b)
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
        const { answers, diagnostics } = session(kon, env, file, text, [['hover', ...at('b.speed')], ['definition', ...at('b.speed')],
            ['references', ...at('b.speed')], ['hover', ...at('i as f32')], ['definition', ...at('b)', 0)]]);
        assert.deepEqual(diagnostics, []);
        assert.match(answers[0].contents.value, /Body$/);
        const first = at('(b, i)');
        assert.deepEqual(start(answers[1][0].range), [first[0], first[1] + 1]);
        assert.equal(answers[2].length, 2);
        assert.equal(answers[3].contents.value, 'i64');
        assert.deepEqual(start(answers[4][0].range), at('b = 1'));
    });
};
