'use strict';
// What only comparison chains and `in` have: random questions with a model that also says what was asked and in what order, the
// image beside the conditions written out, how long nested ones take, lanes and derivatives, a shader, proofs, the formatter,
// the editor. The fixtures: accept-order each value asked once, accept-types elements of every kind, accept-keys sets, maps
// and methods `contains`, accept-rules rules and constants, accept-around other forms beside it.
// spec: 26.115/one-direction, 26.115/asked-once, 26.115/a-range, 26.115/a-list, 26.115/what-is-learned
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');
const gpu = require('./gpu.js');
const sections = require('./sections.js');

module.exports = ({ job, run, kon, work, root, env, memory }) => {
    const write = (name, text) => { const file = path.join(work, name); fs.writeFileSync(file, text); return file; };
    const build = async (file, ...flags) => {
        const out = file.replace(/\.kon$/, '.exe');
        const built = await run(kon, ['build', file, '-o', out, ...flags]);
        assert.equal(built.status, 0, built.output);
        return out;
    };
    // `ask(n, x)` prints n and gives x, so the output is what was asked and in what order.
    for (let seed = 10892; seed < 10894; seed++) job(`random questions, seed ${seed}`, async () => {
        let state = seed, count = 0;
        const below = n => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 12) % n; };
        // [text, value as the program runs]
        const number = says => {
            const x = below(9), n = count++;
            const kind = below(6);
            if (kind < 3) return [`ask(${n}, ${x})`, () => { says.push(n); return x; }];
            if (kind === 3) return [`${x}`, () => x];
            if (kind === 4) return [`v${x}`, () => x];
            return [`(ask(${n}, ${x}) + v1 - 1)`, () => { says.push(n); return x; }];
        };
        const operators = { '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b };
        const question = (says, depth) => {
            const kind = below(depth ? 8 : 5);
            if (kind < 2) {
                const ways = below(2) ? ['<', '<='] : ['>', '>='];
                const values = Array.from({ length: 3 + below(3) }, () => number(says)), signs = values.slice(1).map(() => ways[below(2)]);
                return [values.map(([text], i) => text + (signs[i] ? ` ${signs[i]} ` : '')).join(''), () => {
                    let left = values[0][1]();
                    for (let i = 0; i < signs.length; i++) {
                        const right = values[i + 1][1]();
                        if (!operators[signs[i]](left, right)) return false;
                        left = right;
                    }
                    return true;
                }];
            }
            if (kind === 2) {
                const [x, low, high] = [number(says), number(says), number(says)];
                return [`${x[0]} in ${low[0]}..${high[0]}`, () => { const n = x[1](); return low[1]() <= n && n < high[1](); }];
            }
            if (kind === 3) {
                const x = number(says), items = Array.from({ length: 1 + below(4) }, () => number(says));
                return [`${x[0]} in ${below(2) ? '' : 'list'}[${items.map(item => item[0]).join(', ')}]`, () => { const n = x[1](); return items.map(item => item[1]()).includes(n); }];
            }
            if (kind === 4) {
                const x = number(says), n = below(4), held = [[1, 3, 5, 8], [2, 4, 7], [0, 6], []][n];
                return [`${x[0]} in ${['odd', 'three', 'lent', 'none_'][n]}`, () => held.includes(x[1]())];
            }
            const a = question(says, depth - 1), b = question(says, depth - 1);
            if (kind === 5) return [`(${a[0]}) && (${b[0]})`, () => a[1]() && b[1]()];
            if (kind === 6) return [`(${a[0]}) || (${b[0]})`, () => a[1]() || b[1]()];
            return [`!(${a[0]})`, () => !a[1]()];
        };
        const says = [], lines = [], functions = [];
        let yes = 0;
        for (let i = 0; i < 240; i++) {
            const [text, ask] = question(says, 3);
            const answer = ask();
            yes += answer;
            says.push(answer);
            functions.push(`func f${i}(odd: List<i64>, three: table.Set<i64>, lent: view List<i64>) {\n    let none_: List<i64> = list[]\n${[0, 1, 2, 3, 4, 5, 6, 7, 8].map(n => `    let v${n}: i64 = ${n}\n`).join('')}    print(${text})\n}\n`);
            lines.push(`    f${i}(odd.clone(), copy(three), lent)\n`);
        }
        assert.ok(yes > 40 && yes < 200 && says.length > 500, `${yes} of 240 true, ${says.length} lines`);
        const file = write(`questions-${seed}.kon`, `import "std/map.kon" as table
func ask(n: i64, x: i64): i64 {
    print(n)
    return x
}
func copy(from: view table.Set<i64>): table.Set<i64> {
    var out = table.set<i64>()
    for n in 0..(10 as i64) { if n in from { out.add(n) } }
    return out
}
${functions.join('')}func main() {
    let odd: List<i64> = list[1, 3, 5, 8]
    let lent: List<i64> = list[0, 6]
    var three = table.set<i64>()
    three.add(2)
    three.add(4)
    three.add(7)
${lines.join('')}}
`);
        for (const flags of [[], ['--fast-dev'], ['--kon-opt'], ['--release']]) {
            const out = await build(file, ...flags);
            assert.deepEqual((await run(out, [])).output.trim().split('\n'), says.map(String), `${flags}`);
        }
        if (memory) await memory(file);
    });
    // The short forms are the conditions and the loop that someone would write.
    job('the image', async () => {
        const code = async (name, text, flags) => {
            const out = await build(write(name, text), ...flags);
            return { status: (await run(out, [])).status, text: sections(fs.readFileSync(out)).find(([section]) => section === '.text')[1] };
        };
        const program = (inside, wide, step) => `@requires(${inside('a', '0', '100')})
func sum(xs: view List<i64>, a: i64): i64 {
    var total: i64 = a
    for i in 0..(20 as i64) {
        if ${inside('i', '0', '30')} && ${step} { total += xs[i as u64] }
        if ${wide} { total += 1 }
    }
    return total
}
func main(): i32 {
    var xs: List<i64> = list[]
    for k in 0..(40 as i64) { xs.add(k) }
    return (sum(xs, 5) % 100) as i32
}
`;
        const short = program((x, low, high) => `${low} <= ${x} < ${high}`, '3 < total <= 90', '(i as u64) in 0..xs.length');
        const long = program((x, low, high) => `${low} <= ${x} && ${x} < ${high}`, '3 < total && total <= 90', '(0 <= (i as u64) && (i as u64) < xs.length)');
        for (const flags of [[], ['--kon-opt'], ['--release']]) {
            const one = await code('same.kon', short, flags), other = await code('same.kon', long, flags);
            assert.equal(one.status, other.status);
            if (flags.length) assert.equal(one.text, other.text, `${flags}`);
        }
        const search = body => `func has(xs: view List<i64>, n: i64): bool {\n${body}\n}\nfunc main(): i32 {\n    var xs: List<i64> = list[]\n    for k in 0..(40 as i64) { xs.add(k * 3) }\n    if has(xs, 117) && !has(xs, 118) { return 7 }\n    return 1\n}\n`;
        const one = await code('search.kon', search('    return n in xs'), ['--release']);
        const other = await code('search.kon', search('    for x in xs { if x == n { return true } }\n    return false'), ['--release']);
        assert.deepEqual([one.status, other.status], [7, 7]);
        assert.equal(one.text, other.text);
    });
    // What stands in the middle is in the tree once, so a chain in a chain costs no more than its length.
    job('chains in chains', async () => {
        const nested = (turn, n) => { let text = 'x'; for (let i = 0; i < n; i++) text = `((${turn(text)}) as i64)`; return text; };
        for (const [name, turn] of [['chain', x => `0 <= ${x} < 9`], ['range', x => `${x} in 0..9`], ['list', x => `${x} in list[1, 2]`]])
            for (const where of ['plain', 'closure', 'text', 'const']) {
                if (name === 'list' && where !== 'plain' && where !== 'closure') continue;
                const e = nested(turn, 30);
                const file = write('nested.kon', {
                    plain: `func f(x: i64): i64 { return ${e} }\nfunc main() { print(f(3)) }\n`,
                    closure: `func main() {\n    let k: i64 = 1\n    let f = capture(k) func(x: i64): i64 { return k + ${e} }\n    print(f(3))\n}\n`,
                    text: `func f(x: i64) { print("{${e}}") }\nfunc main() { f(3) }\n`,
                    const: `const func f(x: i64): i64 { return ${e} }\nconst K: i64 = f(3)\nfunc main() { print(K) }\n`,
                }[where]);
                const start = Date.now();
                const made = await run(kon, ['check', file]);
                assert.equal(made.status, 0, `${name} ${where}: ${made.output}`);
                await run(kon, ['fmt', file]);
                assert.equal((await run(kon, ['fmt', '--check', file])).output, '');
                assert.ok(Date.now() - start < 30000, `${name} ${where}: ${Date.now() - start} ms`);
            }
    });
    job('lanes and derivatives', async () => {
        const text = (inside, below) => `    var x = a[i]
        if ${inside('x * 2.0', 'low', '4.0')} { x = x * 2.0 }
        if ${below('a[i]', '5.0', '7.0')} { x = 1.0 }
        out[i] = x`;
        const chain = (x, low, high) => `${low} <= ${x} < ${high}`, range = (x, low, high) => `${x} in ${low}..${high}`, both = (x, low, high) => `${low} <= ${x} && ${x} < ${high}`;
        const slope = (name, one, two) => `@diff
func ${name}(x: f64, y: f64): f64 {
    var s = x * y
    if ${one('x', '0.0', '1.0')} { s = s * x }
    if ${two('x + y', '1.0', '3.0')} { s += y * y }
    if ${one('x * 2.0', '0.0', '3.0')} { s += x }
    return s
}
`;
        const file = write('lanes.kon', `import "std/simd.kon" as simd
import "std/multi.kon" as multi
@multi
func clip(out: edit List<f32>, a: view List<f32>, low: f32) {
    for i in 0..out.length {
    ${text(chain, range)}
    }
}
func other(out: edit List<f32>, a: view List<f32>, low: f32) {
    for i in 0..out.length {
    ${text(both, both)}
    }
}
${slope('bend', chain, range)}${slope('bent', both, both)}func main(): i32 {
    var a: List<f32> = list[]
    for i in 0..37 { a.add((i as f32) * 0.25) }
    var one = List<f32>.filled(37, 0.0)
    var two = List<f32>.filled(37, 0.0)
    clip(edit one, a, 1.0)
    other(edit two, a, 1.0)
    var wrong: i32 = 0
    for i in 0..37 { if one[i] != two[i] { wrong += 1 } }
    for i in 0..60 {
        let t = (i as f64) * 0.07 - 1.0
        let p = bendGrad(t, 0.8)
        let q = bentGrad(t, 0.8)
        if p.value != q.value || p.x != q.x || p.y != q.y { wrong += 1 }
    }
    return wrong
}
`);
        assert.equal((await run(await build(file), [])).status, 0);
        assert.equal((await run(await build(file, '--release'), [])).status, 0);
    });
    job('a shader', () => gpu({ run, kon, root, work, env }, `func value(a: f32, b: f32): f32 {
    let parts: [f32; 4] = [a, b, 1.5, -2.0]
    var sum: f32 = 0.0
    if -1.0 <= a < 3.0 { sum += 1.0 }
    if a * 2.0 in b..b + 4.0 { sum += 2.0 }
    if 0.0 < a + b <= 5.0 { sum += 4.0 }
    if a in [1.5, 2.0, -1.0] { sum += 8.0 }
    if b + 0.5 in parts { sum += 16.0 }
    return sum
}`));
    // `--prove` takes what a chain and a range say. Without Z3 this says so and passes.
    if (process.env.KON_Z3) job('proofs', async () => {
        const proved = async body => {
            const file = write('proved.kon', body);
            const made = await run(kon, ['build', file, '-o', path.join(work, 'proved.exe'), '--prove']);
            return made.output;
        };
        const program = low => `@requires(0 <= at < xs.length)
@ensures(r => 0 <= r < 100)
func pick(xs: view List<i64>, at: u64): i64 {
    if xs[at] in ${low}..100 { return xs[at] }
    return 0
}
@requires(0 <= a + b < 100)
@ensures(r => r in 0..200)
func twice(a: i64, b: i64): i64 { return (a + b) * 2 }
func main() { print(pick(list[3], 0) + twice(3, 4)) }
`;
        assert.match(await proved(program(0)), /2 of 2 functions that promise something proved/);
        assert.match(await proved(program(-1)), /1 of 2 functions that promise something proved/);
    });
    job('the formatter', async () => {
        const file = write('sloppy.kon', 'func main() {\n    let x = 3\n    let xs = list[1, 2]\n    print(0<=x<10)\n    print(x   in   0..10)\n    print(!(x in xs)&&x in 1..4)\n    print((x)in(xs))\n    let f: Func<i64, bool> = (in   0..6)\n    print(f(1))\n}\n');
        assert.match((await run(kon, ['fmt', file])).output, /sloppy/);
        assert.equal(fs.readFileSync(file, 'utf8').replace(/\r/g, '').split('\n').slice(3, 9).map(line => line.trim()).join('\n'), 'print(0 <= x < 10)\nprint(x in 0..10)\nprint(!(x in xs) && x in 1..4)\nprint((x) in (xs))\nlet f: Func<i64, bool> = (in 0..6)\nprint(f(1))');
    });
    job('the editor', async () => {
        const text = `struct Span {
    from: i64
    to: i64

    pub func contains(view self, n: i64): bool { return self.from <= n < self.to }
}
func calls(n: i64): i64 { return n }
func main() {
    let x = 5
    let span = Span { from: 1, to: 6 }
    let xs = list[1, 5]
    print(x in 0..x + 1)
    print(0 < calls(x) < 10)
    print(x in span)
    print(x in xs)
}
`;
        const file = write('names.kon', text);
        const { answers, diagnostics } = session(kon, env, file, text, [['references', 8, 8], ['rename', 8, 8, 'y'], ['references', 4, 13], ['definition', 13, 12],
            ['rename', 4, 13, 'holds'], ['hover', 11, 10], ['hover', 14, 12], ['rename', 1, 4, 'low'], ['definition', 12, 15]]);
        assert.deepEqual(diagnostics, []);
        const starts = found => found.map(item => [item.range.start.line, item.range.start.character]);
        const uses = [[8, 8], [11, 10], [11, 18], [12, 20], [13, 10], [14, 10]];
        assert.deepEqual(starts(answers[0]), uses);
        const changed = answer => answer.documentChanges[0].edits.map(edit => [edit.range.start.line, edit.range.start.character]);
        assert.deepEqual(changed(answers[1]), uses);
        // `in` leads to the method it calls, and that method cannot lose the name.
        assert.deepEqual(starts(answers[2]), [[4, 13], [13, 12]]);
        assert.deepEqual(starts(answers[3]), [[4, 13]]);
        assert.ok(!answers[4].documentChanges, JSON.stringify(answers[4]));
        assert.match(JSON.stringify(answers[5]), /"i64"/);
        assert.match(JSON.stringify(answers[6]), /"bool"/);
        assert.deepEqual(changed(answers[7]), [[1, 4], [4, 61], [9, 22]]);
        assert.deepEqual(starts(answers[8]), [[6, 5]]);
    });
};
