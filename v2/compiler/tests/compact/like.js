'use strict';
// What only `..p` in a struct literal has: random updates with a model of what is worked out when, the editor, a shader.
// The fixtures: accept-values what is copied and the order, accept-moves owned fields, must-use structs and ways out,
// accept-around constants, functions, macros and loans around it.
// spec: 26.103/copies, 26.103/moves, 26.103/order, 26.103/the-type, 26.103/what-is-refused
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');
const gpu = require('./gpu.js');

module.exports = ({ job, run, kon, root, work, env, memory }) => {
    // One struct with six fields goes through functions that change some of them, in any order, from a value that moves, one that is
    // lent, or one that is made there. Each written value says that it is worked out; some leave the function.
    for (let seed = 10896; seed < 10900; seed++) job(`random updates, seed ${seed}`, async () => {
        let state = seed;
        const below = n => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 12) % n; };
        const shuffled = list => list.map(item => [below(1 << 16), item]).sort((x, y) => x[0] - y[0]).map(([, item]) => item);
        let made = 0;
        const kinds = {
            number: { copy: true, code: value => `number(${value}, edit log)`, make: () => made++ },
            word: { code: value => `word("${value}", edit log)`, make: () => `w${made++}` },
            words: { code: value => `words(${value.length}, "${value[0]}", edit log)`, make: () => Array(below(3) + 1).fill(`l${made++}`) },
            maybe: { code: value => (value === null ? 'nothing(edit log)' : `some(word("${value}", edit log))`), make: () => (below(3) ? `m${made++}` : null) },
            point: { copy: true, code: (value, from) => (from ? `Point { y: number(${value[1]}, edit log), ..${from}.at }` : `Point { x: number(${value[0]}, edit log), y: number(${value[1]}, edit log) }`), make: () => [made++, made++] },
        };
        const fields = { id: 'number', name: 'word', tags: 'words', note: 'maybe', at: 'point', hits: 'number' };
        const said = (kind, value) => (kind === 'words' ? [value[0]] : kind === 'maybe' ? [value ?? 'nothing'] : [value]);
        const fresh = k => ({ id: k, name: `n${k}`, tags: [`t${k}`], note: `o${k}`, at: [k, k + 1], hits: 0 });
        const show = item => [item.id, item.name, item.tags.length, item.tags[0], item.note ?? '-', ...item.at, item.hits].join(' ');
        const functions = [], calls = [], wanted = [];
        let now = fresh(0);
        for (let f = 0; f < 40; f++) {
            const mode = ['take', 'take', 'lent', 'made'][below(4)];
            const names = Object.keys(fields);
            let written = shuffled(names).slice(0, below(names.length));
            if (mode === 'lent') written = shuffled([...new Set([...written, 'name', 'tags', 'note'])]).slice(0, 6);
            if (written.length === names.length) written = written.filter(name => name !== 'id');
            const from = mode === 'made' ? fresh(1000 + f) : now, next = { ...from }, trace = [];
            const leaves = mode !== 'made' && written.length > 1 && below(4) === 0 ? below(written.length) : -1;
            const values = written.map((name, i) => {
                const kind = fields[name], value = kinds[kind].make();
                // A part of the value that is used up afterwards.
                const part = kind === 'point' && mode !== 'made' && below(2) === 0;
                if (part) value[0] = from.at[0];
                let code = kinds[kind].code(value, part ? 'v' : '');
                if (i === leaves) code = `if yes { return none } else { ${code} }`;
                next[name] = value;
                if (kind === 'point') trace.push(...(part ? [] : [value[0]]), value[1]); else trace.push(...said(kind, value));
                return `${name}: ${code}`;
            });
            const rest = mode === 'take' ? '..take v' : mode === 'lent' ? '..v' : `..make(${1000 + f}, edit log)`;
            functions.push(`func f${f}(v: ${mode === 'lent' && below(2) ? 'view S' : 'S'}, yes: bool, log: edit List<String>): Option<S> {\n    return some(S { ${[...values, rest].join(', ')} })\n}\n`);
            const lent = functions[f].includes('view S');
            if (leaves >= 0) {
                calls.push(`    if f${f}(make(5, edit log), true, edit log).isSome() { print("wrong") }\n`);
                const before = written.slice(0, leaves).flatMap(name => { const kind = fields[name], value = next[name]; return kind === 'point' ? null : said(kind, value); });
                if (before.includes(null)) { calls.pop(); } else wanted.push('made 5', ...before);
            }
            calls.push(`    v = f${f}(${lent ? 'view v' : 'take v'}, false, edit log).unwrap()\n    show(view v, edit log)\n`);
            wanted.push(...trace, ...(mode === 'made' ? [`made ${1000 + f}`] : []), show(next));
            now = next;
        }
        const file = path.join(work, `update-${seed}.kon`), out = path.join(work, `update-${seed}.exe`);
        fs.writeFileSync(file, `struct Point implements Copy {
    x: i64
    y: i64
}
struct S {
    id: i64
    name: String
    tags: List<String>
    note: Option<String>
    at: Point
    hits: i64
}
func number(n: i64, log: edit List<String>): i64 {
    log.add("{n}")
    return n
}
func word(text: str, log: edit List<String>): String {
    log.add(String(text))
    return String(text)
}
func words(count: i64, text: str, log: edit List<String>): List<String> {
    log.add(String(text))
    var out: List<String> = list[]
    for i in 0..count { out.add(String(text)) }
    return out
}
func nothing(log: edit List<String>): Option<String> {
    log.add(String("nothing"))
    return none
}
func make(k: i64, log: edit List<String>): S {
    log.add("made {k}")
    return fresh(k)
}
func fresh(k: i64): S { return S { id: k, name: "n{k}", tags: list["t{k}"], note: some("o{k}"), at: Point { x: k, y: k + 1 }, hits: 0 } }
func show(v: view S, log: edit List<String>) {
    let first = v.tags[0].clone()
    var note = String("-")
    if some(text) = view v.note { note = text.clone() }
    log.add("{v.id} {v.name} {v.tags.length} {first} {note} {v.at.x} {v.at.y} {v.hits}")
}
${functions.join('')}
func main() {
    var log: List<String> = list[]
    var v = fresh(0)
${calls.join('')}    for line in log { print(line) }
}
`);
        for (const flags of [[], ['--fast-dev'], ['--kon-opt'], ['--release']]) {
            const built = await run(kon, ['build', file, '-o', out, ...flags]);
            assert.equal(built.status, 0, built.output);
            assert.deepEqual((await run(out, [])).output.trim().split(/\r?\n/), wanted.map(String), `${flags}`);
        }
        if (memory) await memory(file);
    });
    job('a shader', () => gpu({ run, kon, root, work, env }, `struct Ray implements Copy {
    from: f32
    step: f32
    turns: i32
}
func value(a: f32, b: f32): f32 {
    let ray = Ray { from: a, step: b, turns: 2 }
    var next = Ray { from: b * 0.5, ..ray }
    next = Ray { turns: next.turns + 1, step: 0.25, ..next }
    return next.from + next.step * next.turns as f32 + ray.from
}`));
    job('the editor in an update', async () => {
        const text = `struct P {
    x: i64
    y: i64
}
func f(old: P): P {
    return P { x: 1, ..take old }
}
func main() {
    let p = f(P { x: 1, y: 2 })
    print(p.y)
}
`;
        const file = path.join(work, 'edit.kon');
        fs.writeFileSync(file, text);
        const { answers, diagnostics } = session(kon, env, file, text, [['definition', 5, 28], ['rename', 4, 7, 'from'], ['rename', 1, 4, 'wide'], ['hover', 5, 29], ['references', 2, 4]]);
        assert.deepEqual(diagnostics, []);
        const edits = answer => answer.documentChanges[0].edits.map(edit => [edit.range.start.line, edit.range.start.character, edit.newText]);
        assert.deepEqual([answers[0][0].range.start.line, answers[0][0].range.start.character], [4, 7]);
        assert.deepEqual(edits(answers[1]), [[4, 7, 'from'], [5, 28, 'from']]);
        assert.deepEqual(edits(answers[2]), [[1, 4, 'wide'], [5, 15, 'wide'], [8, 18, 'wide']]);
        assert.match(JSON.stringify(answers[3].contents), /P/);
        assert.deepEqual(answers[4].map(item => item.range.start.line), [2, 8, 9]);
    });
};
