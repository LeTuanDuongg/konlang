'use strict';
// What only a `while` with a pattern has: the image of the long form, the editor, a shader.
// The fixtures: accept-values the turns and the questions, accept-moves owned parts and ways out of a turn, accept-around the
// functions and blocks around the loop.
// spec: 26.102/each-turn, 26.102/ways-out, 26.102/the-pattern, 26.102/what-moves
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');
const gpu = require('./gpu.js');
const sections = require('./sections.js');

module.exports = ({ job, run, kon, root, work, env }) => {
    // The same lines, so that traps name the same places.
    job('the image of the long form', async () => {
        const program = (open, close) => `func one(xs: edit List<String>): Option<String> { return xs.pop() }
func main(): i32 {
    var xs = list[String("a"), String("bb"), String("stop"), String("ccc")]
    var sizes = [0, 0, 0, 0]
    ${open('some(text)', 'one(edit xs)')}
        if text == "stop" { continue }
        sizes[text.byteLength] += 1
        if text.byteLength == 1 { return sizes[2] as i32 }
    ${close}
    return 2
}
`;
        const file = path.join(work, 'same.kon');
        const images = [];
        for (const [name, text] of [['short', program((pattern, value) => `while ${pattern} = ${value} {`, '}')],
            ['long', program((pattern, value) => `while true { match ${value} { ${pattern} => {`, '} _ => { break } } }')]]) {
            fs.writeFileSync(file, text);
            const image = path.join(work, 'same.exe');
            const built = await run(kon, ['build', file, '-o', image]);
            assert.equal(built.status, 0, built.output);
            assert.equal((await run(image, [])).status, 1);
            images.push(sections(fs.readFileSync(image)));
        }
        assert.deepEqual(images[0], images[1]);
    });
    job('a shader', () => gpu({ run, kon, root, work, env }, `func value(a: f32, b: f32): f32 {
    var left = (a * 8.0) as i32
    var sum = b
    var turns = 0
    while 1.. = left {
        turns += 1
        left -= 1
        if turns == 3 { continue }
        sum += 0.5
        if turns > 9 { break }
    }
    return sum
}`));
    job('the editor in the loop', async () => {
        const text = `func main() {
    var xs = list[1, 2]
    while some(x) = xs.pop() {
        print(x)
    }
}
`;
        const file = path.join(work, 'loop.kon');
        fs.writeFileSync(file, text);
        const { answers, diagnostics } = session(kon, env, file, text, [['definition', 3, 14], ['references', 2, 15], ['hover', 3, 14], ['rename', 3, 14, 'one'], ['references', 2, 20]]);
        assert.deepEqual(diagnostics, []);
        const starts = found => found.map(item => [item.range.start.line, item.range.start.character]);
        assert.deepEqual(starts(answers[0]), [[2, 15]]);
        assert.deepEqual(starts(answers[1]), [[2, 15], [3, 14]]);
        assert.match(JSON.stringify(answers[2].contents), /i64/);
        assert.deepEqual(answers[3].documentChanges[0].edits.map(edit => [edit.range.start.line, edit.newText]), [[2, 'one'], [3, 'one']]);
        assert.deepEqual(starts(answers[4]), [[1, 8], [2, 20]]);
        // Half written, it is one mistake and the editor goes on.
        const half = session(kon, env, file, text, [], text.replace(' = xs.pop()', ''));
        assert.ok(half.diagnostics.length > 0);
    });
};
