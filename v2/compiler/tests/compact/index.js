'use strict';
// What only an index beside the element has: random loops over each kind of thing with a model, the image, derivatives, the
// loops that take no index, a shader, the editor. The fixtures: accept-kinds each thing a loop goes over, accept-loops ways
// out and constant functions, accept-around macros, fields, async and generic functions.
// spec: 26.105/two-names, 26.105/what-the-index-is, 26.105/what-the-element-is, 26.105/what-is-refused
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');
const gpu = require('./gpu.js');
const sections = require('./sections.js');

module.exports = ({ job, run, kon, root, work, env, memory }) => {
    // Loops in loops over seven kinds of things, of numbers and of texts, with `continue` and `break` in them.
    for (let seed = 10870; seed < 10873; seed++) job(`random loops, seed ${seed}`, async () => {
        let state = seed, count = 0;
        const below = n => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 12) % n; };
        const numbers = () => Array.from({ length: below(5) + 1 }, () => below(90));
        const loop = depth => {
            const id = count++, kind = ['list', 'array', 'texts', 'temporary', 'edit', 'slice', 'cut', 'range', 'iterator', 'moved'][below(10)];
            let items = numbers();
            if (kind === 'range') items = items.map((_, i) => items[0] + i);
            if (kind === 'iterator' || kind === 'moved') items = items.map((_, i) => items.length - 1 - i);
            const one = { id, kind, items, label: below(3) === 0, before: null, after: null, inner: [] };
            // `skip` and `stop` ask the index; `stop` with a label may stand in a loop inside.
            if (below(2)) one.before = { word: below(3) ? 'continue' : 'break', at: below(5) };
            if (depth < 3) for (let i = below(3); i > 0; i--) one.inner.push(loop(depth + 1));
            if (one.label && one.inner.length) one.after = { word: below(2) ? 'continue' : 'break', at: below(4), in: below(one.inner.length) };
            return one;
        };
        const write = (one, indent, outer) => {
            const at = '    '.repeat(indent), n = one.id, list = one.items.map(x => `${x}`).join(', '), texts = one.items.map(x => `String("t${x}")`).join(', ');
            const [before, head, value] = {
                list: [`let xs${n}: List<i64> = list[${list}]\n`, `x${n} in xs${n}`, `x${n}`],
                array: [`let xs${n}: [i64; ${one.items.length}] = [${list}]\n`, `x${n} in xs${n}`, `x${n}`],
                texts: [`let xs${n} = list[${texts}]\n`, `x${n} in xs${n}`, `x${n}`],
                temporary: ['', `x${n} in list[${texts}]`, `x${n}`],
                edit: [`var xs${n}: List<i64> = list[${list}]\n`, `edit x${n} in xs${n}`, null],
                slice: [`let own${n}: List<i64> = list[7, ${list}, 7]\n${at}let xs${n} = own${n}.slice(1, ${one.items.length + 1})\n`, `x${n} in xs${n}`, `x${n}`],
                cut: [`var own${n}: List<i64> = list[${list}, 7]\n${at}var xs${n} = own${n}.editSlice(0, ${one.items.length})\n`, `edit x${n} in xs${n}`, null],
                range: ['', `x${n} in (${one.items[0]} as i64)..${one.items[0] + one.items.length}`, `x${n}`],
                iterator: [`var down${n} = Down { at: ${one.items.length} }\n`, `x${n} in edit down${n}`, `x${n}`],
                moved: ['', `x${n} in move (Pack { at: ${one.items.length} })`, `x${n}`],
            }[one.kind];
            const say = value ? `print("${n}: {i${n}} {${value}}")\n` : `x${n} += i${n} as i64\n${at}    let now${n} = x${n} + 0\n${at}    print("${n}: {i${n}} {now${n}}")\n`;
            const leave = one.before ? `${at}    if i${n} == ${one.before.at} { ${one.before.word} }\n` : '';
            const far = outer ? `${at}    if i${outer.id} + i${n} == ${outer.after.at} { ${outer.after.word} row${outer.id} }\n` : '';
            return `${before && at + before}${at}${one.label ? `row${n}: ` : ''}for i${n}, ${head} {\n${leave}${at}    ${say}${far}${one.inner.map((x, i) => write(x, indent + 1, one.after && one.after.in === i ? one : null)).join('')}${at}}\n`;
        };
        const says = [];
        const walk = (one, outer, turn) => {
            for (let i = 0; i < one.items.length; i++) {
                if (one.before && one.before.at === i) { if (one.before.word === 'break') return null; continue; }
                const x = one.items[i];
                says.push(`${one.id}: ${i} ${['texts', 'temporary'].includes(one.kind) ? `t${x}` : ['edit', 'cut'].includes(one.kind) ? x + i : x}`);
                if (outer && turn + i === outer.after.at) return outer.after.word;
                let way = null;
                for (let k = 0; k < one.inner.length && !way; k++) way = walk(one.inner[k], one.after && one.after.in === k ? one : null, i);
                if (way === 'break') break;
            }
            return null;
        };
        const functions = [];
        while (functions.length < 60) {
            const one = loop(0);
            walk(one, null, 0);
            functions.push(`func f${functions.length}() {\n${write(one, 1, null)}}\n`);
        }
        assert.ok(says.length > 800, `${says.length} lines`);
        const file = path.join(work, `loops-${seed}.kon`), out = path.join(work, `loops-${seed}.exe`);
        fs.writeFileSync(file, `struct Down implements Iterator<i64> {
    at: i64
    pub func next(edit self): Option<i64> {
        if self.at == 0 { return none }
        self.at -= 1
        return some(self.at)
    }
}
struct Pack {
    at: i64
    pub func intoIterator(take self): Down { return Down { at: self.at } }
}
${functions.join('')}func main() {
${functions.map((_, i) => `    f${i}()\n`).join('')}}
`);
        for (const flags of [[], ['--fast-dev'], ['--kon-opt'], ['--release']]) {
            const built = await run(kon, ['build', file, '-o', out, ...flags]);
            assert.equal(built.status, 0, built.output);
            assert.deepEqual((await run(out, [])).output.trim().split(/\r?\n/), says, `${flags}`);
        }
        if (memory) await memory(file);
    });
    // The index of a list costs nothing: optimised, it is the loop over the numbers that someone would write. `_` asks for none.
    job('the image', async () => {
        const program = loop => `func main(): i32 {
    var xs: List<i64> = list[]
    for k in 0..(40 as i64) { xs.add(k) }
    var sum: i64 = 0
    ${loop}
    return (sum % 100) as i32
}
`;
        const file = path.join(work, 'same.kon'), image = path.join(work, 'same.exe');
        const made = async (loop, flags) => {
            fs.writeFileSync(file, program(loop));
            // The two are spelled in two ways, and what a stop tells quotes the program (spec 26.129).
            const built = await run(kon, ['build', file, '-o', image, ...flags], { env: { ...process.env, KON_TELL: '0' } });
            assert.equal(built.status, 0, built.output);
            return { status: (await run(image, [])).status, parts: sections(fs.readFileSync(image)) };
        };
        for (const flags of [['--kon-opt'], ['--release']]) {
            const one = await made('for i, x in xs { sum += x * (i as i64) }', flags);
            const other = await made('for i in 0..xs.length { sum += xs[i] * (i as i64) }', flags);
            assert.equal(one.status, 40);
            assert.equal(other.status, 40);
            const code = made => made.parts.find(([name]) => name === '.text')[1];
            assert.equal(code(one), code(other), `${flags}`);
        }
        for (const of of ['xs', '3..(9 as i64)']) {
            const one = await made(`for _, x in ${of} { sum += x }`, []), other = await made(`for x in ${of} { sum += x }`, []);
            assert.equal(one.status, other.status);
            const without = parts => parts.filter(([name]) => name !== '.rdata' && !name.startsWith('/'));
            assert.deepEqual(without(one.parts), without(other.parts));
        }
    });
    job('derivatives', async () => {
        const file = path.join(work, 'slope.kon'), out = path.join(work, 'slope.exe');
        fs.writeFileSync(file, `@diff
func beside(xs: [f64; 6], y: f64): f64 {
    var s = y
    for i, x in xs {
        if i == 4 { continue }
        s = s * x + y * (i as f64)
        for k, z in 2..5 { s += x * (k as f64) * (z as f64) }
    }
    return s
}
@diff
func counted(xs: [f64; 6], y: f64): f64 {
    var s = y
    for i in 0..6 {
        if i == 4 { continue }
        s = s * xs[i] + y * (i as f64)
        for z in 2..5 { s += xs[i] * ((z - 2) as f64) * (z as f64) }
    }
    return s
}
func main(): i32 {
    var wrong: i32 = 0
    for i in 0..50 {
        let t = (i as f64) * 0.21 - 4.0
        let xs: [f64; 6] = [t, 0.5, t * 0.3, -1.0, 2.0, 1.0 - t]
        let a = besideGrad(xs, t)
        let b = countedGrad(xs, t)
        if a.value != b.value || a.y != b.y || a.value != beside(xs, t) { wrong += 1 }
        for k in 0..6 { if a.xs[k] != b.xs[k] { wrong += 1 } }
    }
    return wrong
}
`);
        const built = await run(kon, ['build', file, '-o', out]);
        assert.equal(built.status, 0, built.output);
        assert.equal((await run(out, [])).status, 0);
    });
    // What a loop refuses it refuses with an index too, in the same words.
    job('the same refusals', async () => {
        const file = path.join(work, 'refused.kon');
        const says = async loop => {
            fs.writeFileSync(file, `func keep(texts: List<String>) { print(texts.length) }\nfunc main() {\n    var xs = list[String("a"), String("b")]\n    var ns: List<i64> = list[1, 2]\n    var kept: List<String> = list[]\n${loop}\n}\n`);
            const made = await run(kon, ['check', file]);
            assert.notEqual(made.status, 0, loop);
            return made.output.replace(/:(\d+):\d+/g, ':$1').replaceAll('`for i, ', '`for ');
        };
        for (const [head, body] of [['x in xs', 'keep(take xs)'], ['x in xs', 'xs.clear()'], ['x in xs', 'kept.add(x)'], ['edit x in xs', 'print(xs.length)'], ['x in ns', 'x = 3'], ['edit x in ns', 'ns.add(x)'],
            ['x in ns', 'let t: String = x'], ['x in 0..ns.length', 'x += 1'], ['x in ns.length', 'print(1)'], ['x in edit ns', 'print(x)'], ['x in nobody', 'print(1)']])
            assert.equal(await says(`    for i, ${head} { ${body} }`), await says(`    for ${head} { ${body} }`), head);
    });
    // Each of these cuts one loop into parts and asks for it as it knows it.
    job('loops that are cut into parts', async () => {
        const file = path.join(work, 'parts.kon');
        for (const [text, words] of [
            ['@parallel_pure\nfunc each(xs: edit List<i64>) {\n    for i, edit x in xs { x += i as i64 }\n}\nfunc main() { }\n', /@parallel_pure: the body must be one loop, `for edit x in items` or `for i in 0\.\.items\.length`/],
            ['import "std/simd.kon" as simd\nimport "std/multi.kon" as multi\n@multi\nfunc each(out: edit List<f32>, a: view List<f32>) {\n    for k, i in 0..out.length { out[i] = a[i] }\n}\nfunc main() { }\n', /@multi: the function is one loop, `for i in 0\.\.out\.length/],
        ]) {
            fs.writeFileSync(file, text);
            const refused = await run(kon, ['check', file]);
            assert.notEqual(refused.status, 0);
            assert.match(refused.output, words);
        }
    });
    job('a shader', () => gpu({ run, kon, root, work, env }, `func value(a: f32, b: f32): f32 {
    let parts: [f32; 5] = [a, b, a * 0.5, b - 1.0, 3.0]
    var sum: f32 = 0.0
    rows: for i, part in parts {
        if i == 1 { continue }
        for k, z in 3..7 {
            if part > 2.0 && k == 2 { continue rows }
            sum += part * (k as f32) + (z as f32) * 0.25
        }
        sum += i as f32
    }
    return sum
}`));
    job('the editor', async () => {
        const text = `func main() {
    let xs: List<i64> = list[4, 5]
    for i, x in xs {
        let y = x + i as i64
        print(y)
        print(i)
    }
    for i in 0..2 { print(i) }
}
`;
        const file = path.join(work, 'names.kon');
        fs.writeFileSync(file, text);
        const { answers, diagnostics } = session(kon, env, file, text, [['definition', 3, 20], ['references', 2, 8], ['rename', 3, 20, 'at'], ['rename', 2, 11, 'item'], ['hover', 3, 20], ['definition', 3, 16]]);
        assert.deepEqual(diagnostics, []);
        const starts = found => found.map(item => [item.range.start.line, item.range.start.character]);
        assert.deepEqual(starts(answers[0]), [[2, 8]]);
        assert.deepEqual(starts(answers[1]), [[2, 8], [3, 20], [5, 14]]);
        const changed = answer => answer.documentChanges[0].edits.map(edit => [edit.range.start.line, edit.range.start.character, edit.newText]);
        assert.deepEqual(changed(answers[2]), [[2, 8, 'at'], [3, 20, 'at'], [5, 14, 'at']]);
        assert.deepEqual(changed(answers[3]), [[2, 11, 'item'], [3, 16, 'item']]);
        assert.match(JSON.stringify(answers[4]), /u64/);
        assert.deepEqual(starts(answers[5]), [[2, 11]]);
    });
};
