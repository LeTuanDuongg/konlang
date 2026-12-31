'use strict';
// What only numbers with units have: nothing of a unit is left in the machine code, and the editor follows a unit to its mark.
// The fixtures: accept-edges what stands around the number, accept-constants the constants, accept-module a unit of another file.
// spec: 26.89/meaning, 26.89/where-a-unit-is-known, 26.89/only-a-number-written-out-has-a-unit, 26.89/whole-numbers-and-fractions
// spec: 26.89/constants, 26.89/the-mark
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');

module.exports = ({ job, run, kon, work, env, root }) => {
    job('the same code as plain numbers', async () => {
        const code = async (name, text) => {
            const file = path.join(work, name, 'same.kon'), ir = path.join(work, name, 'same.ll');
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, text);
            const built = await run(kon, ['build', file, '-o', path.join(work, name, 'same.exe'), '--release'], { env: { ...env, KON_SAVE_IR: ir } });
            assert.equal(built.status, 0, built.output);
            // A distinct type has a number of its own, which the names of the helpers show: here they count by first use.
            const seen = new Map();
            return fs.readFileSync(ir, 'utf8').replaceAll(name, '').split('\n').filter(line => !line.startsWith('!')).join('\n').replace(/column: \d+/g, '')
                .replace(/\b(t|drop|list[a-z]+)(\d+)\b/g, (_, word, id) => `${word}#${seen.get(id) ?? (seen.set(id, seen.size), seen.size - 1)}`);
        };
        const text = (types, wait, size) => `${types}func step(t: Millis, by: Millis = ${wait}): Millis {
    return t + by * 2.0
}
func main() {
    let times = list[${wait}, step(${wait})]
    var sum = times[0]
    for t in times { sum += step(t) }
    print(sum as f64)
    let size: Kilo = ${size}
    print((size * 2) as u64)
}
`;
        const units = await code('unit1', text('@unit("ms")\ndistinct type Millis = f64\n@unit("kb")\ndistinct type Kilo = u64\n', '16.ms', '4.kb'));
        assert.ok(units.includes('define'), units.slice(0, 200));
        assert.equal(units, await code('unit2', text('type Millis = f64\ntype Kilo = u64\n\n\n', '16.0', '4')));
    });
    job('the editor on a unit', async () => {
        const text = `@unit("ms")
distinct type Millis = f64
func main() {
    let frame = 16.ms
    let more = frame + 2.5.ms
    print(more as f64)
}
`;
        const file = path.join(work, 'edit.kon');
        fs.writeFileSync(file, text);
        const at = (word, more = 0) => {
            const before = text.slice(0, text.indexOf(word) + more).split('\n');
            return [before.length - 1, before[before.length - 1].length];
        };
        const starts = found => found.map(item => [item.range.start.line, item.range.start.character]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        const { answers, diagnostics } = session(kon, env, file, text, [['hover', ...at('16.ms', 3)], ['definition', ...at('16.ms', 3)],
            ['references', ...at('2.5.ms', 4)], ['hover', ...at('frame')], ['references', ...at('Millis')]]);
        assert.deepEqual(diagnostics, []);
        assert.equal(answers[0].contents.value, 'f64');
        assert.deepEqual(starts(answers[1]), [[0, 7]]);
        assert.deepEqual(starts(answers[2]), [[0, 7], [3, 19], [4, 27]]);
        assert.equal(answers[3].contents.value, 'f64');
        assert.deepEqual(starts(answers[4]), [[1, 14]]);
    });
    job('an import used through a unit alone is used', async () => {
        const file = path.join(work, 'only.kon');
        const units = path.relative(work, path.join(root, 'v2/lib/units.kon')).replace(/\\/g, '/');
        fs.writeFileSync(file, `import "${units}" as units\nfunc main() {\n    print(90.deg as f64 + 5.m as f64 + 2.px as f64 + 1.rad as f64 + 3.s as f64 + 16.ms as f64)\n    print(4.pages as u64 + 100.bytes as u64)\n}\n`);
        const lint = await run(kon, ['lint', file]);
        assert.equal(lint.status, 0, lint.output);
        assert.doesNotMatch(lint.output, /unused/, lint.output);
        // An import beside units of the file's own is still found.
        const own = path.join(work, 'own.kon');
        fs.writeFileSync(own, `import "${units}" as units\n@unit("min")\ndistinct type Minutes = i64\nfunc main() {\n    print("{3.min} 16.ms")\n    print(5.min as i64)\n}\n`);
        assert.match((await run(kon, ['lint', own])).output, /unused-import: `units`/);
        const text = path.join(work, 'text.kon');
        fs.writeFileSync(text, `import "${units}" as units\nfunc main() {\n    print("{3.ms}")\n}\n`);
        assert.doesNotMatch((await run(kon, ['lint', text])).output, /unused/);
        const out = path.join(work, 'only.exe');
        const built = await run(kon, ['build', file, '-o', out, '--fast-dev']);
        assert.equal(built.status, 0, built.output);
        assert.equal((await run(out, [])).output, '117\n104\n');
    });
};
