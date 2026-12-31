'use strict';
// `distinct type Even = u64 where self % 2 == 0` (spec 26.74): the programs of fixtures/refined_types, each with what must
// happen to it (expected_programs.js); then
//   random  60 conditions over a u8, i8, u16 or i64: the compiler takes exactly the constants for which JavaScript says
//           that the condition holds, and as it runs a conversion stops for exactly the others
//   same    an optimized build has no check left for a conversion behind the same test, and has one behind another test
// spec: 26.74/where-and-a-condition-after-the-integer, 26.74/the-condition, 26.74/making-a-value, 26.74/two-types
// spec: 26.74/refused, 26.74/a-condition-that-divides-by-zero-or, 26.74/after-a-test, 26.74/in-a-match
// usage: node v2/compiler/tests/refined_types.js KON CLANG [SEED]
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { programs, run, kon } = require('./expected_programs.js');
const { read } = require('./trap_table_read.js');

let state = Number(process.argv[4] || 9760);
const random = n => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 65536) % n; };
const pick = list => list[random(list.length)];
const signs = { '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b, '==': (a, b) => a === b, '!=': (a, b) => a !== b };

function condition(depth, signed) {
    const form = random(depth > 1 ? 3 : 6);
    const op = pick(Object.keys(signs));
    if (form === 0) { const c = 1 + random(100); return { text: `self ${op} ${c}`, so: n => signs[op](n, c) }; }
    if (form === 1) { const m = 2 + random(9), c = random(m); return { text: `self % ${m} ${op} ${c}`, so: n => signs[op](n % m, c) }; }
    // A bit of a negative number is another one in JavaScript's 32 bits than in 8, but the low seven are the same.
    if (form === 2) { const m = 1 + random(127), c = random(64); return { text: `(self & ${m}) ${op} ${c}`, so: n => signs[op](n & m, c) }; }
    const a = condition(depth + 1, signed);
    if (form === 3) return { text: `!(${a.text})`, so: n => !a.so(n) };
    const b = condition(depth + 1, signed);
    return form === 4 ? { text: `(${a.text}) && (${b.text})`, so: n => a.so(n) && b.so(n) } : { text: `(${a.text}) || (${b.text})`, so: n => a.so(n) || b.so(n) };
}
async function conditions(work) {
    const kinds = [['u8', 0, 127], ['i8', -127, 127], ['u16', 0, 300], ['i64', -300, 300]];
    let types = '', body = '', wanted = '';
    const outside = [];
    for (let i = 0; i < 60; i++) {
        const [ty, low, high] = kinds[i % kinds.length];
        const c = condition(0, low < 0);
        const inside = [], out = [];
        for (let k = 0; k < 200 && (inside.length < 4 || out.length < 2); k++) {
            const n = low + random(high - low + 1);
            (c.so(n) ? inside : out).push(n);
        }
        const type = `distinct type R${i} = ${ty} where ${c.text}\n`;
        types += `${type}func f${i}(n: ${ty}): ${ty} { return (n as R${i}) as ${ty} }\n`;
        for (const n of inside.slice(0, 4)) {
            body += `    let a${i}_${body.length}: R${i} = ${n}\n    print(f${i}(${n}))\n`;
            wanted += `${n}\n`;
        }
        for (const n of out.slice(0, 2)) outside.push({ ty, type, n });
    }
    const all = path.join(work, 'conditions');
    fs.writeFileSync(`${all}.kon`, `${types}func main() {\n${body}}\n`);
    for (const mode of [[], ['--kon-opt']]) {
        const made = await run(kon, ['build', `${all}.kon`, '-o', `${all}.exe`, ...mode]);
        assert.equal(made.status, 0, made.text);
        const ran = await run(`${all}.exe`, []);
        assert.equal(ran.status, 0, ran.text);
        assert.equal(ran.text, wanted);
    }
    assert.ok(outside.length > 40, `${outside.length} constants outside`);
    let at = 0;
    for (const { ty, type, n } of outside.slice(0, 48)) {
        const file = path.join(work, `outside-${at}`), what = `${n} for ${type}`;
        // Every third one as it runs.
        if (at++ % 3) {
            fs.writeFileSync(`${file}.kon`, `${type}func main() { let r: ${type.split(' ')[2]} = ${n} }\n`);
            const checked = await run(kon, ['check', `${file}.kon`]);
            assert.ok(checked.status !== 0 && checked.text.includes('K2-RANGE-001'), `${what}: ${checked.text}`);
            continue;
        }
        fs.writeFileSync(`${file}.kon`, `${type}func f(n: ${ty}): ${ty} { return (n as ${type.split(' ')[2]}) as ${ty} }\nfunc main() { print(f(${n})) }\n`);
        const made = await run(kon, ['build', `${file}.kon`, '-o', `${file}.exe`]);
        assert.equal(made.status, 0, made.text);
        const ran = await run(`${file}.exe`, []);
        assert.ok(ran.status !== 0 && /^trap: assertion failed at /m.test(ran.text), `${what}: ${ran.text}`);
    }
}
async function same(work) {
    const file = path.join(work, 'same');
    const half = (name, test) => `func ${name}(n: u64): u64 {\n    if ${test} { return ((n as Even) as u64) / 2 }\n    return 0\n}\n`;
    fs.writeFileSync(`${file}.kon`, `distinct type Even = u64 where self % 2 == 0\n${half('known', 'n % 2 == 0')}${half('open', 'n % 4 != 1')}` +
        'func main() {\n    var xs: List<u64> = list[6, 8]\n    for i in 0..xs.length { print(known(xs[i]) + open(xs[i])) }\n}\n');
    const made = await run(kon, ['build', `${file}.kon`, '-o', `${file}.exe`, '--kon-opt']);
    assert.equal(made.status, 0, made.text);
    const checks = read(`${file}.exe`).sites.filter(s => s.kind === 5 && s.trap && s.trap.path.endsWith('same.kon')).map(s => s.trap.name);
    assert.deepEqual([...new Set(checks)], ['open']);
}
programs('refined_types', [{ name: 'conditions', go: conditions }, { name: 'same', go: same }]).then(counts => {
    if (counts) console.log(`refined types: ${counts.reject} programs refused, ${counts.run} run and ${counts.stop} stopped the same in 4 kinds of build; 60 random conditions hold where they should: PASS`);
});
