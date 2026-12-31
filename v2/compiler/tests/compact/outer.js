'use strict';
// What only loops with names have: random nests with a model of every way out, the image, derivatives, pure loops, a shader,
// the editor. The fixtures: accept-loops each kind of loop, accept-leaves what a way out passes, accept-around the functions
// and blocks around it.
// spec: 26.104/the-name, 26.104/what-is-passed, 26.104/where-it-goes, 26.104/what-is-refused
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');
const gpu = require('./gpu.js');
const sections = require('./sections.js');

module.exports = ({ job, run, kon, root, work, env, memory }) => {
    // Loops in loops in loops, of five kinds, with owned values and `defer`s in each body. Every `break` and `continue` asks a
    // counter; what the program says is compared with the same tree walked here.
    for (let seed = 10880; seed < 10883; seed++) job(`random nests, seed ${seed}`, async () => {
        let state = seed;
        const below = n => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 12) % n; };
        let count = 0;
        const body = (depth, around) => {
            const items = [];
            if (below(2)) items.push({ kind: 'defer', id: count++ });
            if (below(3) === 0) items.push({ kind: 'own', id: count++ });
            for (let i = below(3) + 1; i > 0; i--) {
                const pick = below(depth < 3 ? 6 : 3);
                if (pick === 0) items.push({ kind: 'say', id: count++ });
                else if (pick < 3 && around.length) {
                    const to = below(around.length + 1) - 1, name = to < 0 ? null : around[to].name;
                    const target = name === null ? around[around.length - 1] : around[to];
                    const by = below(4) + 2;
                    items.push({ kind: 'leave', word: below(2) ? 'break' : 'continue', name, target: target.id, by, rest: below(by), inside: below(3) === 0 ? { kind: 'defer', id: count++ } : null });
                } else if (depth < 3) items.push(loop(depth, around));
            }
            return items;
        };
        const loop = (depth, around) => {
            const id = count++, name = below(4) ? `loop${id}` : null;
            const one = { kind: 'loop', id, name, turns: below(3) + 1, form: ['range', 'while', 'list', 'pattern', 'edit'][below(5)] };
            one.body = body(depth + 1, [...around, one]);
            return one;
        };
        const write = (items, indent) => items.map(item => {
            const at = '    '.repeat(indent);
            if (item.kind === 'say') return `${at}log.add("s${item.id}")\n`;
            if (item.kind === 'defer') return `${at}defer { log.add("d${item.id}") }\n`;
            if (item.kind === 'own') return `${at}let own${item.id} = list["o{tick}", String("a longer text that needs memory")]\n${at}log.add(own${item.id}[0].clone())\n`;
            if (item.kind === 'leave') {
                const word = `${item.word}${item.name ? ` ${item.name}` : ''}`;
                return `${at}tick += 1\n${at}if tick % ${item.by} == ${item.rest} {\n${item.inside ? write([item.inside], indent + 1) : ''}${at}    log.add("${word}")\n${at}    ${word}\n${at}}\n`;
            }
            const name = item.name ? `${item.name}: ` : '', n = `n${item.id}`;
            const [before, head, first] = {
                range: ['', `for ${n} in 0..(${item.turns} as i64)`, ''],
                while: [`var ${n}: i64 = 0\n`, `while ${n} < ${item.turns}`, `${n} += 1\n`],
                list: [`let xs${item.id} = list[${Array(item.turns).fill('String("x")').join(', ')}]\n`, `for ${n} in xs${item.id}`, `log.add(${n}.clone())\n`],
                pattern: [`var xs${item.id} = list[${Array(item.turns).fill('String("p")').join(', ')}]\n`, `while some(${n}) = xs${item.id}.pop()`, `log.add(take ${n})\n`],
                edit: [`var xs${item.id} = List<i64>.filled(${item.turns}, 5)\n`, `for edit ${n} in xs${item.id}`, `${n} += 1\n${at}    let now${item.id} = ${n} + 0\n${at}    log.add("e{now${item.id}}")\n`],
            }[item.form];
            return `${before && at + before}${at}${name}${head} {\n${first && at + '    ' + first}${write(item.body, indent + 1)}${at}}\n${at}log.add("end${item.id}")\n`;
        }).join('');
        const walk = (items, world) => {
            const later = [];
            let way = null;
            for (const item of items) {
                if (item.kind === 'say') world.log.push(`s${item.id}`);
                else if (item.kind === 'defer') later.unshift(`d${item.id}`);
                else if (item.kind === 'own') world.log.push(`o${world.tick}`);
                else if (item.kind === 'leave') {
                    world.tick++;
                    if (world.tick % item.by !== item.rest) continue;
                    world.log.push(`${item.word}${item.name ? ` ${item.name}` : ''}`);
                    if (item.inside) world.log.push(`d${item.inside.id}`);
                    way = item;
                    break;
                } else {
                    for (let turn = 0; turn < item.turns; turn++) {
                        if (item.form === 'list') world.log.push('x');
                        if (item.form === 'pattern') world.log.push('p');
                        if (item.form === 'edit') world.log.push('e6');
                        const left = walk(item.body, world);
                        if (left && left.target !== item.id) { way = left; break; }
                        if (left && left.word === 'break') break;
                    }
                    if (way) break;
                    world.log.push(`end${item.id}`);
                }
            }
            world.log.push(...later);
            return way;
        };
        const functions = [], world = { log: [], tick: 0 };
        let far = 0;
        while (functions.length < 60) {
            const start = count, tree = [loop(0, [])];
            const text = write(tree, 1);
            if (count - start < 6) continue;
            far += (text.match(/(break|continue) loop/g) || []).length;
            walk(tree, world);
            functions.push(`func f${functions.length}(log: edit List<String>, given: i64): i64 {\n    var tick = given\n${text}    return tick\n}\n`);
        }
        assert.ok(far > 40, `${far} ways out by name`);
        assert.ok(world.log.length > 1000, `${world.log.length} lines`);
        const file = path.join(work, `nests-${seed}.kon`), out = path.join(work, `nests-${seed}.exe`);
        fs.writeFileSync(file, `${functions.join('')}func main() {
    var log: List<String> = list[]
    var tick: i64 = 0
${functions.map((_, i) => `    tick = f${i}(edit log, tick)\n`).join('')}    for line in log { print(line) }
}
`);
        for (const flags of [[], ['--fast-dev'], ['--kon-opt'], ['--release']]) {
            const built = await run(kon, ['build', file, '-o', out, ...flags]);
            assert.equal(built.status, 0, built.output);
            assert.deepEqual((await run(out, [])).output.trim().split(/\r?\n/), world.log, `${flags}`);
        }
        if (memory) await memory(file);
    });
    // A name costs nothing: the innermost loop left by its name is the loop left without one.
    job('the image without the name', async () => {
        const program = (label, name) => `func main(): i32 {
    var sum: i64 = 0
    ${label}for i in 0..(9 as i64) {
        if i == 2 { continue${name} }
        if i == 6 { break${name} }
        sum += i
    }
    return sum as i32
}
`;
        const file = path.join(work, 'same.kon'), image = path.join(work, 'same.exe'), images = [];
        for (const text of [program('', ''), program('outer: ', ' outer')]) {
            fs.writeFileSync(file, text);
            const built = await run(kon, ['build', file, '-o', image]);
            assert.equal(built.status, 0, built.output);
            assert.equal((await run(image, [])).status, 13);
            images.push(sections(fs.readFileSync(image)));
        }
        assert.deepEqual(images[1], images[0]);
    });
    // The gradient of a function with names, and of the same function with a variable for each way.
    job('derivatives', async () => {
        const file = path.join(work, 'slope.kon'), out = path.join(work, 'slope.exe');
        fs.writeFileSync(file, `@diff
func named(x: f64, y: f64): f64 {
    var s = x
    outer: for i in 0..6 {
        s += y * (i as f64)
        for k in 0..5 {
            s = s * 1.25 + x
            if s > 40.0 { break outer }
            if k == 3 && s > 3.0 { continue outer }
            for z in 0..3 {
                if s < -20.0 { continue outer }
                s -= y * 0.5
            }
        }
        s = s - x * y
    }
    return s
}
@diff
func noted(x: f64, y: f64): f64 {
    var s = x
    var way: i64 = 0
    for i in 0..6 {
        way = 0
        s += y * (i as f64)
        for k in 0..5 {
            s = s * 1.25 + x
            if s > 40.0 {
                way = 2
                break
            }
            if k == 3 && s > 3.0 {
                way = 1
                break
            }
            for z in 0..3 {
                if s < -20.0 {
                    way = 1
                    break
                }
                s -= y * 0.5
            }
            if way != 0 { break }
        }
        if way == 2 { break }
        if way == 1 { continue }
        s = s - x * y
    }
    return s
}
func main(): i32 {
    var wrong: i32 = 0
    var sum: f64 = 0.0
    for i in 0..40 {
        for k in 0..40 {
            let x = (i as f64) * 0.35 - 6.0
            let y = (k as f64) * 0.27 - 5.0
            let a = namedGrad(x, y)
            let b = notedGrad(x, y)
            if a.value != b.value || a.x != b.x || a.y != b.y { wrong += 1 }
            if a.value != named(x, y) { wrong += 1 }
            if a.x > 1.0 { sum += 1.0 }
        }
    }
    if sum < 100.0 { return 99 }
    return wrong
}
`);
        const built = await run(kon, ['build', file, '-o', out]);
        assert.equal(built.status, 0, built.output);
        assert.equal((await run(out, [])).status, 0);
    });
    // The loop that is cut into parts is gone on with from a loop inside it; it cannot be left.
    job('pure loops', async () => {
        const file = path.join(work, 'pure.kon'), out = path.join(work, 'pure.exe');
        const program = leave => `struct Cell implements Copy {
    n: i64
    sum: i64
}
@parallel_pure
func each(cells: edit List<Cell>) {
    outer: for edit c in cells {
        for k in 0..(9 as i64) {
            for z in 0..(2 as i64) {
                if c.n * z == 4 { ${leave} outer }
                if k > c.n { continue outer }
                c.sum += k
            }
        }
        c.sum += 1000
        if c.n == 11 { continue outer }
        c.sum += 1000
    }
}
func main() {
    var cells: List<Cell> = list[]
    for i in 0..(5000 as i64) { cells.add(Cell { n: i % 13, sum: 0 }) }
    each(edit cells)
    var sum: i64 = 0
    for c in cells { sum += c.sum * (c.n + 1) }
    print(sum)
}
`;
        const says = [];
        for (const text of [program('continue'), program('continue').replace('@parallel_pure\n', '')]) {
            fs.writeFileSync(file, text);
            const built = await run(kon, ['build', file, '-o', out]);
            assert.equal(built.status, 0, built.output);
            const ran = await run(out, []);
            assert.equal(ran.status, 0, ran.output);
            says.push(ran.output.trim());
        }
        assert.match(says[0], /^\d{6,}$/);
        assert.equal(says[0], says[1]);
        fs.writeFileSync(file, program('break'));
        const refused = await run(kon, ['check', file]);
        assert.notEqual(refused.status, 0);
        assert.match(refused.output, /pure\.kon:10:35/);
    });
    job('a shader', () => gpu({ run, kon, root, work, env }, `func value(a: f32, b: f32): f32 {
    var sum = b
    var turns = 0
    first: while turns < 40 {
        turns += 1
        second: for i in 0..5 {
            third: while true {
                sum += 0.5
                turns += 1
                if turns % 7 == 3 { continue second }
                if sum > a + 6.0 { break first }
                if turns % 5 == 1 { continue first }
                for k in 0..3 {
                    if k + i == 4 { break second }
                    if sum < a { continue third }
                    if turns % 11 == 5 { break first }
                }
                if turns > 30 { break }
            }
            sum += 0.25
        }
        sum -= 1.0
    }
    return sum + (turns as f32)
}`));
    job('the editor', async () => {
        const text = `func main() {
    outer: for i in 0..(3 as i64) {
        let outer = i
        while true {
            if outer == 1 { continue outer }
            break outer
        }
    }
}
`;
        const file = path.join(work, 'names.kon');
        fs.writeFileSync(file, text);
        const { answers, diagnostics } = session(kon, env, file, text, [['definition', 5, 20], ['references', 1, 6], ['rename', 5, 20, 'rows'], ['rename', 4, 16, 'n'], ['hover', 5, 20]]);
        assert.deepEqual(diagnostics, []);
        const starts = found => found.map(item => [item.range.start.line, item.range.start.character]);
        assert.deepEqual(starts(answers[0]), [[1, 4]]);
        assert.deepEqual(starts(answers[1]), [[1, 4], [4, 37], [5, 18]]);
        const changed = answer => answer.documentChanges[0].edits.map(edit => [edit.range.start.line, edit.range.start.character, edit.newText]);
        assert.deepEqual(changed(answers[2]), [[1, 4, 'rows'], [4, 37, 'rows'], [5, 18, 'rows']]);
        // The variable of the same name is another thing.
        assert.deepEqual(changed(answers[3]), [[2, 12, 'n'], [4, 15, 'n']]);
        assert.match(JSON.stringify(answers[4] ?? null), /outer|null/);
        const half = session(kon, env, file, text, [], text.replace('break outer', 'break oute'));
        assert.equal(half.diagnostics.length, 1);
        assert.match(half.diagnostics[0].message, /no loop around here is named `oute`/);
    });
};
