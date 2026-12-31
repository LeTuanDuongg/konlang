'use strict';
// What only struct patterns with short fields have: a word that is a field and a name at once, in the editor, and a shader.
// Random ones, with owned parts and without, are among the random patterns of choice.js.
// The fixtures: accept-values where they stand and what fits, accept-moves owned parts and must-use structs, accept-around the
// functions, macros and structs around them, accept-any inside `any [...]`.
// spec: 26.101/fields, 26.101/the-rest, 26.101/in-a-let, 26.101/what-moves, 26.101/a-no-drop-struct, 26.101/a-name-stands-once
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');
const gpu = require('./gpu.js');

module.exports = ({ job, run, kon, root, work, env }) => {
    job('a shader', () => gpu({ run, kon, root, work, env }, `struct Ray implements Copy {
    from: f32
    step: f32
    turns: i32
}
func ray(a: f32, b: f32): Ray { return Ray { from: a, step: b, turns: b as i32 } }
func value(a: f32, b: f32): f32 {
    var held = ray(a, b)
    match edit held { Ray { edit from, .. } => { from += 0.5 } }
    let Ray { from, step, .. } = held
    return match held {
        Ray { turns: ..0, .. } => { from }
        Ray { turns: 3 | 5, step: s, .. } => { s * 2.0 }
        Ray { from: f, step: _, turns } => { f + step * turns as f32 }
    }
}`));
    job('the editor in a struct pattern', async () => {
        const text = `struct P {
    x: i64
    y: i64
}
func f(p: P): i64 {
    let P { x, y } = p
    return x + y
}
func g(p: edit P) {
    match edit p {
        P { edit x, .. } => { x += 1 }
    }
}
func h(p: P): i64 {
    return match p {
        P { x: 0, y } | P { x: y, y: 3 } => { y }
        P { x, .. } => { x + p.y }
    }
}
func main() {
    var p = P { x: 1, y: 2 }
    g(edit p)
    let sum = f(P { x: 2, y: 3 }) + h(take p)
    print(sum)
}
`;
        const file = path.join(work, 'edit.kon');
        fs.writeFileSync(file, text);
        const lines = text.split('\n');
        const at = (line, words, skip = 0) => [line, lines[line].indexOf(words) + skip];
        // Each rename: where, the new name, and the lines that are then different.
        const renames = [
            [at(6, 'x'), 'w', { 5: '    let P { x: w, y } = p', 6: '    return w + y' }],
            [at(5, 'y'), 'w', { 5: '    let P { x, y: w } = p', 6: '    return x + w' }],
            [at(10, 'x += 1'), 'w', { 10: '        P { x: edit w, .. } => { w += 1 }' }],
            [at(15, 'y }'), 'w', { 15: '        P { x: 0, y: w } | P { x: w, y: 3 } => { w }' }],
            [at(1, 'x'), 'width', { 1: '    width: i64', 5: '    let P { width: x, y } = p', 10: '        P { width: edit x, .. } => { x += 1 }',
                15: '        P { width: 0, y } | P { width: y, y: 3 } => { y }', 16: '        P { width: x, .. } => { x + p.y }',
                20: '    var p = P { width: 1, y: 2 }', 22: '    let sum = f(P { width: 2, y: 3 }) + h(take p)' }],
        ];
        const { answers, diagnostics } = session(kon, env, file, text, [...renames.map(([[line, character], name]) => ['rename', line, character, name]),
            ['definition', 5, 12], ['references', 5, 12], ['hover', 5, 12]]);
        assert.deepEqual(diagnostics, []);
        renames.forEach(([, name, wanted], i) => {
            const changed = [...lines];
            assert.ok(answers[i].documentChanges, JSON.stringify(answers[i]));
            for (const { range, newText } of [...answers[i].documentChanges[0].edits].reverse()) {
                const line = changed[range.start.line];
                changed[range.start.line] = line.slice(0, range.start.character) + newText + line.slice(range.end.character);
            }
            assert.deepEqual(Object.fromEntries(changed.map((line, n) => [n, line]).filter(([n, line]) => line !== lines[n])), wanted, `rename to ${name}`);
        });
        const [definition, references, hover] = answers.slice(renames.length);
        const starts = found => found.map(item => [item.range.start.line, item.range.start.character]);
        assert.deepEqual(starts(definition), [[5, 12]]);
        assert.deepEqual(starts(references), [[5, 12], [6, 11]]);
        assert.match(JSON.stringify(hover.contents), /i64/);
    });
};
