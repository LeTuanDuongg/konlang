'use strict';
// One comparison for texts of every kind. Random texts of all kinds against a model; that nothing is allocated for it; the
// editor. The fixtures: accept-pairs every kind beside every other, accept-places where a text can stand, accept-made texts that
// a call makes; reject-* what stays refused.
// spec: 26.124/every-kind-beside-every-other, 26.124/nothing-is-made, 26.124/what-is-compared, 26.124/where, 26.124/what-stays
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');

module.exports = ({ job, run, kon, work, env, memory }) => {
    const write = (name, text) => { const file = path.join(work, name); fs.writeFileSync(file, text); return file; };
    // Texts that begin alike, are empty, or hold a zero or letters of several bytes.
    const texts = ['', 'a', 'ab', 'abc', 'abd', 'abcabcabcabcabcabcabcabcabcabcabcabc', 'abcabcabcabcabcabcabcabcabcabcabcabd', 'é', 'e', 'cây cung', 'cay cung', 'a\\0b', 'a\\0c', 'a\\0'];
    for (const seed of [10877, 10878]) job(`random texts, seed ${seed}`, async () => {
        let state = seed;
        const below = n => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 12) % n; };
        // A text of each kind: what declares it, and how it is written in the comparison.
        const kinds = [
            (n, t) => [`let s${n} = String("${t}")`, `s${n}`],
            (n, t) => [`let s${n}: str = "${t}"`, `s${n}`],
            (n, t) => ['', `"${t}"`],
            (n, t) => [`let h${n} = Held { name: String("${t}"), kind: "" }`, `h${n}.name`],
            (n, t) => [`let h${n} = Held { name: String("x"), kind: "${t}" }`, `h${n}.kind`],
            (n, t) => [`let l${n} = list[String("${t}")]`, `l${n}[0]`],
            (n, t) => [`let l${n}: List<str> = list["${t}"]`, `l${n}[0]`],
            (n, t) => ['', `made("${t}")`],
            (n, t) => [`let long${n} = String("${t}!")\n    let s${n} = long${n}.sliceBytes(0, long${n}.byteLength - 1)`, `s${n}`],
            (n, t) => [`let s${n} = String("${t}")\n    let v${n} = view s${n}`, `v${n}`],
        ];
        const says = [], functions = [];
        let yes = 0;
        for (let i = 0; i < 160; i++) {
            const a = texts[below(texts.length)], b = below(3) ? texts[below(texts.length)] : a;
            const [first, x] = kinds[below(kinds.length)](1, a), [second, y] = kinds[below(kinds.length)](2, b), kind = below(4);
            const [ask, answer] = kind === 0 ? [`${x} != ${y}`, a !== b] : kind === 1 ? [`!(${x} == ${y})`, a !== b] : [`${x} == ${y}`, a === b];
            yes += answer;
            says.push(`${i} ${answer}`);
            functions.push(`func f${i}() {\n${[first, second].filter(Boolean).map(line => `    ${line}\n`).join('')}    let same = ${ask}\n    print("${i} {same}")\n}\n`);
        }
        assert.ok(yes > 40 && yes < 120, `${yes} of 160 true`);
        const file = write(`texts-${seed}.kon`, `struct Held {\n    name: String\n    kind: str\n}\nfunc made(text: str): String {\n    return String(text)\n}\n${functions.join('')}func main() {\n${functions.map((_, i) => `    f${i}()\n`).join('')}}\n`);
        for (const flags of [[], ['--fast-dev'], ['--kon-opt'], ['--release']]) {
            const out = path.join(work, `texts-${seed}.exe`), built = await run(kon, ['build', file, '-o', out, ...flags]);
            assert.equal(built.status, 0, built.output);
            assert.deepEqual((await run(out, [])).output.trimEnd().split('\n'), says, `${flags}`);
        }
        if (memory) await memory(file);
    });
    // `@noalloc` is asked of the program that is built, so a text made for the comparison would be found.
    job('nothing is made', async () => {
        const file = write('none.kon', `struct Item {
    name: String
    kind: str
}
@noalloc
func all(item: view Item, wanted: str, part: view str, names: view List<String>, words: view List<str>): i32 {
    var found: i32 = 0
    if item.name == "bow" { found += 1 }
    if "bow" == item.name { found += 1 }
    if item.name == wanted { found += 1 }
    if part == item.name { found += 1 }
    if item.name != item.kind { found += 1 }
    if wanted in names { found += 1 }
    if item.name in words { found += 1 }
    if "bow" in names { found += 1 }
    return found
}
func main() {
    let item = Item { name: String("bow"), kind: "tool" }
    let names = list[String("axe"), String("bow")]
    let words: List<str> = list["axe", "bow"]
    print(all(item, "bow", "bow", names, words))
}
`);
        const out = path.join(work, 'none.exe');
        for (const flags of [[], ['--release']]) {
            const built = await run(kon, ['build', file, '-o', out, ...flags]);
            assert.equal(built.status, 0, built.output);
            assert.equal((await run(out, [])).output, '8\n');
        }
        fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('item.name == wanted', 'item.name == String("bow")'));
        assert.match((await run(kon, ['check', file])).output, /K2-EFFECT-001: @noalloc function all reaches heap allocation/);
    });
    job('the editor', async () => {
        const text = 'func main() {\n    let name = String("bow")\n    let kind: str = "bow"\n    let same = name == kind\n    print(same)\n}\n';
        const file = write('names.kon', text);
        const { answers, diagnostics } = session(kon, env, file, text, [['hover', 3, 9]]);
        assert.deepEqual(diagnostics, []);
        assert.match(JSON.stringify(answers[0]), /bool/);
        const wrong = text.replace('name == kind', 'name < 3');
        fs.writeFileSync(file, wrong);
        const refused = session(kon, env, file, wrong, []).diagnostics;
        assert.deepEqual(refused.map(item => [item.code, item.range.start.line, item.range.start.character]), [['K2-TYPE-002', 3, 22]]);
    });
};
