'use strict';
// What only the parts of a vector have: a read is the call of the method, and the editor finds the method behind the letters.
// The fixtures: accept-forms and accept-module say what may stand before the letters, trap-index which line an index stops at.
// spec: 26.88/reading, 26.88/writing, 26.88/not-a-place, 26.88/own-names-come-first
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');

const vectors = `struct Vec2 derive(Copy, Swizzle) {
    x: f32
    y: f32
}
struct Vec3 derive(Copy, Swizzle) {
    x: f32
    y: f32
    z: f32
}
`;
module.exports = ({ job, run, kon, work, env }) => {
    job('the same code as the methods', async () => {
        const code = async (name, text) => {
            const file = path.join(work, name, 'same.kon'), ir = path.join(work, name, 'same.ll');
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, text);
            const built = await run(kon, ['build', file, '-o', path.join(work, name, 'same.exe')], { env: { ...env, KON_SAVE_IR: ir } });
            assert.equal(built.status, 0, built.output);
            return fs.readFileSync(ir, 'utf8').replaceAll(name, '').split('\n').filter(line => !line.startsWith('!')).join('\n').replace(/column: \d+/g, '');
        };
        const text = call => `${vectors}func size(v: view Vec2): f32 {
    return v.x * v.x + v.y * v.y
}
func main() {
    let v = Vec3 { x: 1.0, y: 2.0, z: 3.0 }
    let vs: List<Vec3> = list[v.zyx${call}]
    print(size(v.xz${call}) + vs[0].yy${call}.x + v.xyz${call}.zy${call}.y)
}
`;
        const letters = await code('swz1', text(''));
        assert.ok(letters.includes('define'), letters.slice(0, 200));
        assert.equal(letters, await code('swz2', text('()')));
    });
    job('the editor on the parts', async () => {
        const text = `${vectors}func main() {
    var v = Vec3 { x: 1.0, y: 2.0, z: 3.0 }
    let part = v.zx
    v.xy = Vec2 { x: part.y, y: 4.0 }
    print(v.x)
}
`;
        const file = path.join(work, 'edit.kon');
        fs.writeFileSync(file, text);
        const at = (word, more = 0) => {
            const before = text.slice(0, text.indexOf(word) + more).split('\n');
            return [before.length - 1, before[before.length - 1].length];
        };
        const starts = found => found.map(item => [item.range.start.line, item.range.start.character]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        const { answers, diagnostics } = session(kon, env, file, text, [['hover', ...at('v.zx', 2)], ['definition', ...at('v.zx', 2)],
            ['hover', ...at('v.xy', 2)], ['definition', ...at('v.xy', 2)], ['hover', ...at('part')], ['references', ...at('v.x)', 2)],
            ['references', ...at('var v', 4)]]);
        assert.deepEqual(diagnostics, []);
        assert.equal(answers[0].contents.value, 'Func<view Vec3, Vec2>');
        assert.deepEqual(starts(answers[1]), [[4, 25]]);
        assert.equal(answers[2].contents.value, 'Func<view Vec3, Vec2>');
        assert.deepEqual(starts(answers[3]), [[4, 25]]);
        assert.equal(answers[4].contents.value, 'Vec2');
        // The field `x` of Vec3: declared, in the literal, and read. Not the `x:` of the Vec2 that is written.
        assert.deepEqual(starts(answers[5]), [[5, 4], [10, 19], [13, 12]]);
        assert.deepEqual(starts(answers[6]), [[10, 8], [11, 15], [12, 4], [13, 10]]);
    });
};
