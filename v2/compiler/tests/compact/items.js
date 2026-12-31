'use strict';
// What only `if` and `..xs` in a list literal have: random literals with a model of what is worked out when, one allocation
// where the lengths are known, the editor, a macro.
// The fixtures: accept-numbers what `..` takes, accept-owned what it moves, accept-order the order and the ways out,
// accept-arrays arrays of a known length, accept-around constants, functions, macros and async functions around it.
// spec: 26.107/items, 26.107/copies, 26.107/moves, 26.107/order, 26.107/room, 26.107/arrays, 26.107/by-hand
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');

module.exports = ({ job, run, kon, root, work, env, memory }) => {
    for (let seed = 10875; seed < 10879; seed++) job(`random lists, seed ${seed}`, async () => {
        let state = seed;
        const below = n => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 12) % n; };
        const functions = [], calls = [], wanted = [];
        let made = 0;
        for (let f = 0; f < 60; f++) {
            const owned = below(2) === 1, trace = [], result = [];
            let leaves = below(6) === 0, left = false;
            const type = owned ? 'String' : 'i64';
            const shown = v => (owned ? `w${v}` : `${v}`);
            // What the function is given: a list to use up, one that is lent, and in the numbers a slice, an array and a loan to change.
            const given = Array.from({ length: below(4) }, () => made++);
            const kept = Array.from({ length: below(4) }, () => made++);
            const array = [made++, made++];
            let used = false;
            const one = live => {
                const v = made++;
                if (live && !left) { trace.push(shown(v)); result.push(v); }
                return owned ? `word(${v}, edit log)` : `number(${v}, edit log)`;
            };
            const several = live => {
                const add = list => { if (live && !left) result.push(...list); };
                const kind = below(owned ? 3 : 6);
                if (kind === 0) {
                    const from = made, count = below(4);
                    made += count;
                    if (live && !left) trace.push(`some ${from}`);
                    add(Array.from({ length: count }, (_, i) => from + i));
                    return `..some_(${from}, ${count}, edit log)`;
                }
                if (owned) {
                    if (used) return one(live);
                    used = true;
                    add(given);
                    return '..take given';
                }
                if (kind === 1) { add(kept); return '..kept'; }
                if (kind === 2) { add(kept.slice(0, kept.length - (kept.length ? 1 : 0))); return '..kept.slice(0, less(kept.length))'; }
                if (kind === 3) { add(array); return '..array'; }
                if (kind === 4) { add(given); return '..given'; }
                add([array[1], array[0]]);
                return '..[array[1], array[0]]';
            };
            const item = (live, depth) => {
                const what = below(depth > 2 ? 5 : 9);
                if (what < 3) return one(live);
                if (what < 5) return several(live);
                const asked = made++, yes = below(2) === 1, runs = live && !left;
                if (runs) trace.push(`ask ${asked}`);
                let code = `if ask(${asked}, ${yes}, edit log) { `;
                if (leaves && depth === 0 && what === 5) {
                    leaves = false;
                    code += 'return none ';
                    if (runs && yes) left = true;
                } else code += `${item(runs && yes, depth + 1)} `;
                if (below(2) === 1) return `${code}} else { ${item(runs && !yes, depth + 1)} }`;
                return `${code}}`;
            };
            const items = Array.from({ length: below(6) + 1 }, () => item(true, 0));
            const parameters = owned ? 'given: List<String>' : 'given: view List<i64>, kept: view List<i64>, array: [i64; 2]';
            functions.push(`func f${f}(${parameters}, log: edit List<String>): Option<List<${type}>> {\n    let all: List<${type}> = list[${items.join(', ')}]\n    return some(take all)\n}\n`);
            const list = values => (values.length ? `list[${values.map(v => (owned ? `String("w${v}")` : v)).join(', ')}]` : `none_${owned ? 'words' : 'numbers'}()`);
            const args = owned ? list(given) : `${list(given)}, ${list(kept)}, [${array.join(', ')}]`;
            calls.push(`    show_${owned ? 'words' : 'numbers'}(f${f}(${args}, edit log), edit log)\n`);
            wanted.push(...trace, left ? 'left' : `[${result.map(shown).join(' ')}]`);
        }
        const file = path.join(work, `items-${seed}.kon`), out = path.join(work, `items-${seed}.exe`);
        const part = (type, name, code) => `func show_${name}(all: Option<List<${type}>>, log: edit List<String>) {
    match take all {
        some(all) => {
            var line = String("[")
            for i, x in all {
                if i > 0 { line.append(" ") }
                ${code}
            }
            line.append("]")
            log.add(take line)
        }
        none => { log.add(String("left")) }
    }
}
func none_${name}(): List<${type}> { return list[] }
`;
        fs.writeFileSync(file, `func number(n: i64, log: edit List<String>): i64 {
    log.add("{n}")
    return n
}
func word(n: i64, log: edit List<String>): String {
    log.add("w{n}")
    return "w{n}"
}
func ask(n: i64, answer: bool, log: edit List<String>): bool {
    log.add("ask {n}")
    return answer
}
func less(n: u64): u64 { return if n == 0 { 0 } else { n - 1 } }
${part('i64', 'numbers', 'let one = "{x}"\n                line.append(one)')}${part('String', 'words', 'line.append(view x)')}func some_numbers(from_: i64, count: i64, log: edit List<String>): List<i64> {
    log.add("some {from_}")
    var out: List<i64> = list[]
    for i in 0..count { out.add(from_ + i) }
    return out
}
func some_words(from_: i64, count: i64, log: edit List<String>): List<String> {
    log.add("some {from_}")
    var out: List<String> = list[]
    for i in 0..count { out.add("w{from_ + i}") }
    return out
}
${functions.map(code => code.replaceAll('some_(', code.includes('Option<List<String>>') ? 'some_words(' : 'some_numbers(')).join('')}
func main() {
    var log: List<String> = list[]
${calls.join('')}    for line in log { print(line) }
}
`);
        for (const flags of [[], ['--fast-dev'], ['--kon-opt'], ['--release']]) {
            const built = await run(kon, ['build', file, '-o', out, ...flags]);
            assert.equal(built.status, 0, built.output);
            assert.deepEqual((await run(out, [])).output.trim().split(/\r?\n/), wanted, `${flags}`);
        }
        if (memory) await memory(file);
    });
    // The form asks for memory as often as the lines a person would write, with room made once.
    const literals = [['list[1, ..xs, 2, ..xs.slice(0, 9), 3]', 'out.reserve(xs.length + 3)\n    out.add(1)\n    out.addAll(xs.slice(0, xs.length))\n    out.add(2)\n    out.addAll(xs.slice(0, 9))\n    out.add(3)'],
        ['list[..xs, ..three, 4]', 'out.reserve(xs.length + 4)\n    out.addAll(xs.slice(0, xs.length))\n    for x in three { out.add(x) }\n    out.add(4)'],
        ['list[twice(3), ..xs, twice(4), if xs.length > 90 { 7 }, ..three]', 'out.reserve(xs.length + 5)\n    out.add(6)\n    out.addAll(xs.slice(0, xs.length))\n    out.add(8)\n    if xs.length > 90 { out.add(7) }\n    for x in three { out.add(x) }']];
    if (memory) literals.forEach(([literal, lines], i) => job(`room, ${literal}`, async () => {
        const counts = [];
        for (const [name, body] of [['form', `return ${literal}`], ['hand', `var out: List<i64> = list[]\n    ${lines}\n    return out`]]) {
            const file = path.join(work, `room-${i}-${name}.kon`);
            fs.writeFileSync(file, `func twice(n: i64): i64 { return n * 2 }
func filled(xs: view List<i64>, three: [i64; 3]): List<i64> {
    ${body}
}
func main() {
    var xs: List<i64> = list[]
    for i in 0..100 { xs.add(i) }
    let all = filled(xs, [1, 2, 3])
    print("{all.length} {all[1]} {all[all.length - 1]}")
}
`);
            counts.push(/allocs=(\d+)/.exec(await memory(file))[1]);
        }
        assert.equal(counts[0], counts[1]);
    }));
    job('the editor in a list', async () => {
        const text = `func f(old: List<String>, sale: bool): List<String> {
    let more = String("b")
    return list[..take old, if sale { take more }]
}
func main() {
    let all = f(list[String("a")], true)
    print("{all.length}")
}
`;
        const file = path.join(work, 'edit.kon');
        fs.writeFileSync(file, text);
        const { answers, diagnostics } = session(kon, env, file, text, [['definition', 2, 23], ['rename', 0, 7, 'from'], ['rename', 1, 8, 'last'], ['hover', 2, 31], ['references', 0, 26]]);
        assert.deepEqual(diagnostics, []);
        const edits = answer => answer.documentChanges[0].edits.map(edit => [edit.range.start.line, edit.range.start.character, edit.newText]);
        assert.deepEqual([answers[0][0].range.start.line, answers[0][0].range.start.character], [0, 7]);
        assert.deepEqual(edits(answers[1]), [[0, 7, 'from'], [2, 23, 'from']]);
        assert.deepEqual(edits(answers[2]), [[1, 8, 'last'], [2, 43, 'last']]);
        assert.match(JSON.stringify(answers[3]), /bool/);
        assert.equal(answers[4].length, 2);
    });
};
