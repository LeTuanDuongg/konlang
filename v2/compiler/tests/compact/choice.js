'use strict';
// What only alternatives and ranges have: random patterns over whole small types against a reading written here, with the values an error
// says are missing and the parts it says are never reached, and the editor.
// The fixtures: accept-values what fits, accept-many the check of all cases, accept-moves and accept-must-use owned parts,
// accept-around the body and the guard, accept-any inside `any [...]`, accept-lines the layout and `if`.
// spec: 26.100/alternatives, 26.100/names, 26.100/ranges, 26.100/every-case-is-covered
// spec: 26.100/nothing-is-written-in-vain, 26.100/the-guard, 26.100/limits
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');
const gpu = require('./gpu.js');

// The types: every value of each is tried. A value is a number, a bool or a list with the name of its variant first.
const u8 = { text: 'u8', names: ['n'], low: 0, high: 255 }, i8 = { text: 'i8', names: ['m'], low: -128, high: 127 }, bool = { text: 'bool', names: ['b'] };
const option = of => ({ text: `Option<${of.text}>`, variants: [['some', of], ['none']] });
const tuple = (...of) => ({ text: `(${of.map(part => part.text).join(', ')})`, tuple: of });
const shape = { text: 'E', variants: [['E.A', u8], ['E.B', bool, u8], ['E.C']] };
const point = { text: 'P', record: [['b', bool], ['n', u8]] };
const types = [u8, i8, option(u8), option(i8), tuple(bool, u8), tuple(i8, bool), shape, option(shape), point, tuple(option(bool), u8)];
const product = lists => lists.reduce((rows, list) => rows.flatMap(row => list.map(item => [...row, item])), [[]]);
function values(type) {
    if (type === bool) return [false, true];
    if (type.low !== undefined) return Array.from({ length: 256 }, (_, i) => type.low + i);
    if (type.tuple) return product(type.tuple.map(values));
    if (type.record) return product(type.record.map(([, of]) => values(of)));
    return type.variants.flatMap(([name, ...of]) => product(of.map(values)).map(row => [name, ...row]));
}
function shown(type, value) {
    if (type.low !== undefined || type === bool) return `${value}`;
    if (type.tuple) return `(${type.tuple.map((of, i) => shown(of, value[i])).join(', ')})`;
    if (type.record) return `P { ${type.record.map(([name, of], i) => `${name}: ${shown(of, value[i])}`).join(', ')} }`;
    const [name, ...of] = type.variants.find(([name]) => name === value[0]);
    return of.length ? `${name}(${of.map((part, i) => shown(part, value[i + 1])).join(', ')})` : name;
}

const all = () => true;
// Random patterns. One is its text, the names it gives with their types, and `fits(value, use)`, which gives the values of the names or null;
// `use(id, k)` says whether alternative k of the choice `id` counts, and `inside` has every alternative in it.
function patterns(below) {
    const pick = list => list[below(list.length)];
    let choices = 0;
    // A struct pattern (spec 26.101): a field alone where the name is called like it, `..` for some that are not asked about, in any order.
    const fields = (type, list) => {
        const all = list.map((text, i) => ({ text, name: type.record[i][0] }));
        const left = all.filter(field => field.text !== '_' || below(2) === 0);
        const shown = left.map(field => (field.text === field.name && below(3) > 0 ? field.name : `${field.name}: ${field.text}`));
        if (below(2) === 0) shown.reverse();
        const alone = shown.some(text => !text.includes(':'));
        if (left.length < all.length && (alone || below(2) === 0)) shown.push('..');
        return shown.length ? `${type.text} { ${shown.join(', ')} }` : `${type.text} { .. }`;
    };
    const any = { text: '_', names: {}, fits: () => ({}), inside: [], ways: 1 };
    function one(type, depth, free) {
        const mine = (type.names || []).filter(name => free.includes(name));
        if (below(6) === 0) return any;
        if (mine.length && below(type.low === undefined && type !== bool ? 5 : 3) === 0 || mine.length && type.opaque) {
            const name = pick(mine);
            return { ...any, text: name, names: { [name]: type.text }, fits: value => ({ [name]: value }) };
        }
        if (type.opaque) return any;
        if (type.low !== undefined) {
            const at = () => type.low + pick(type.ends || [0, 1, 5, 9, 10, 20, 100, 127, 128, 200, 254, 255, below(256)]);
            const [a, b] = [at(), at()].sort((x, y) => x - y), kind = a === b ? 0 : below(4);
            const low = kind === 3 ? -Infinity : a, high = kind === 0 ? a + 1 : kind === 2 ? Infinity : b;
            return { ...any, text: kind === 0 ? `${a}` : kind === 1 ? `${a}..${b}` : kind === 2 ? `${a}..` : `..${b}`, fits: value => (value >= low && value < high ? {} : null) };
        }
        if (type === bool) {
            const wanted = below(2) === 0;
            return { ...any, text: `${wanted}`, fits: value => (value === wanted ? {} : null) };
        }
        const parts = (list, skip, wrap) => {
            let left = free;
            const made = list.map(of => { const part = several(of, depth + 1, left); left = left.filter(name => !(name in part.names)); return part; });
            return { text: wrap(made.map(part => part.text)), names: Object.assign({}, ...made.map(part => part.names)), inside: made.flatMap(part => part.inside),
                ways: made.reduce((ways, part) => ways * part.ways, 1),
                fits: (value, use) => made.reduce((held, part, i) => { const got = held && part.fits(value[i + skip], use); return got && { ...held, ...got }; }, {}) };
        };
        if (type.tuple) return parts(type.tuple, 0, list => `(${list.join(', ')})`);
        if (type.record) return parts(type.record.map(([, of]) => of), 0, list => fields(type, list));
        const [name, ...of] = pick(type.variants);
        const inner = parts(of, 1, list => (list.length ? `${name}(${list.join(', ')})` : name));
        return { ...inner, fits: (value, use) => (value[0] === name ? inner.fits(value, use) : null) };
    }
    function several(type, depth, free) {
        const first = one(type, depth, free);
        const wanted = depth > 1 ? 1 : 1 + below(4), key = held => JSON.stringify(Object.entries(held.names).sort());
        const list = [first];
        for (let tries = 0; list.length < wanted && tries < 40; tries++) {
            const next = one(type, depth, Object.keys(first.names));
            if (key(next) === key(first)) list.push(next);
        }
        if (list.length === 1) return first;
        const id = choices++;
        return { text: list.map(part => part.text).join(' | '), names: first.names, ways: list.reduce((ways, part) => ways + part.ways, 0),
            inside: [...list.map((_, k) => ({ id, k, around: [] })), ...list.flatMap((part, k) => part.inside.map(item => ({ ...item, around: [[id, k], ...item.around] })))],
            fits: (value, use) => { for (let k = 0; k < list.length; k++) { const got = use(id, k) && list[k].fits(value, use); if (got) return got; } return null; } };
    }
    // Only the ways through one alternative, or only those before it: an earlier alternative around it counts whole.
    const through = ({ id, k, around }) => (choice, at) => (choice === id ? at === k : around.every(([outer, place]) => outer !== choice || at === place));
    const earlier = ({ id, k, around }) => (choice, at) => (choice === id ? at < k : around.every(([outer, place]) => outer !== choice || at <= place));
    return { any, several, through, earlier };
}

module.exports = ({ job, run, kon, root, work, env, memory }) => {
    job('a shader', () => gpu({ run, kon, root, work, env }, `enum Step implements Copy {
    Flat(f32)
    Up(f32, i32)
    Stop
}
func step(a: f32, b: f32): Step {
    return match a as i32 {
        ..0 => { Step.Stop }
        0 | 2 | 4..6 => { Step.Flat(b) }
        _ => { Step.Up(a, b as i32) }
    }
}
func value(a: f32, b: f32): f32 {
    let scale: f32 = match b {
        ..-1.0 | 15.5.. => { 0.5 }
        _ => { 2.0 }
    }
    return match step(a, b) {
        Step.Flat(x) | Step.Up(x, 3 | 5..9) => { x * scale }
        Step.Up(x, n) => { x - n as f32 }
        Step.Stop => { scale }
    }
}`));
    job('`edit` in the alternatives of a shader', async () => {
        const file = path.join(work, 'edit-shader.kon');
        fs.writeFileSync(file, `enum E implements Copy {
    A(f32)
    B(f32)
}
@compute(64, 1, 1)
func main(gid: u32, a: ViewSlice<f32>, out: EditSlice<f32>) {
    var o = take out
    var e = E.A(a[gid as u64])
    match edit e {
        E.A(edit x) | E.B(edit x) => { x += 1.0 }
    }
    o[gid as u64] = match e { E.A(x) | E.B(x) => { x } }
}
`);
        const got = await run(kon, ['check', file, '--target', 'spirv']);
        assert.match(got.output, /^K2-SPIRV-010: .*:10:/);
    });
    const modes = [[], ['--fast-dev'], ['--kon-opt'], ['--release']];
    for (let seed = 10883; seed < 10891; seed++) job(`random patterns, seed ${seed}`, async () => {
        let state = seed;
        const below = n => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 12) % n; };
        const pick = list => list[below(list.length)];

        const { any, several, through, earlier } = patterns(below);
        const functions = [], calls = [], wanted = [];
        let refused = 0, missed = 0;
        const check = async (text, code) => {
            const file = path.join(work, `asked-${seed}.kon`);
            fs.writeFileSync(file, text);
            const got = await run(kon, ['check', file]);
            assert.match(got.output, new RegExp(`^${code}: `), `${text}\n${got.output}`);
            return got.output;
        };
        const header = 'enum E {\n    A(u8)\n    B(bool, u8)\n    C\n}\nstruct P {\n    b: bool\n    n: u8\n}\n';
        for (let f = 0; f < 12; f++) {
            const type = types[(f + seed) % types.length], every = values(type);
            const written = (arms, name) => `func ${name}(v: ${type.text}): i64 {\n    match v {\n${arms.map((arm, i) => {
                const parts = Object.entries(arm.names).sort().map(([key, of], at) => (of === 'bool' ? (at ? ' + 0' : ' + 0') : ` + ${key} as i64 * 7`));
                const flag = 'b' in arm.names ? `            if b { return ${1000 * (i + 1) + 500}${parts.join('')} }\n` : '';
                return `        ${arm.text} => {\n${flag}            return ${1000 * (i + 1)}${parts.join('')}\n        }\n`; }).join('')}    }\n}\n`;
            const arms = [];
            const open = () => every.filter(value => !arms.some(arm => arm.fits(value, all)));
            for (let tries = 0; tries < 12 && arms.length < 5; tries++) {
                const arm = several(type, 0, ['n', 'm', 'b']);
                const left = open();
                if (!left.length) break;
                // The compiler judges only when a range or an alternative stands somewhere in the arms.
                const judged = [...arms, arm].some(one => one.text.includes('|') || one.text.includes('..'));
                const deadArm = !left.some(value => arm.fits(value, all));
                const dead = arm.inside.filter(item => !left.some(value => arm.fits(value, through(item)) && !arm.fits(value, earlier(item))));
                if (deadArm || dead.length) {
                    if (judged && refused < 14) {
                        const said = await check(header + written([...arms, arm, any], 'f') + 'func main() {}\n', 'K2-MATCH-002');
                        assert.match(said, deadArm ? /the arms before this one take/ : /what stands before this alternative/, said);
                        refused++;
                    }
                    continue;
                }
                arms.push(arm);
            }
            const left = open();
            if (left.length) {
                // What the error says is missing is a pattern: it takes a value that is left, and none of those that are taken.
                const said = await check(header + written(arms, 'f') + 'func main() {}\n', 'K2-MATCH-001');
                const named = /nothing takes `(.*)`;/.exec(said);
                missed++;
                if (named) {
                    const other = every.find(value => arms.some(arm => arm.fits(value, all)));
                    const probe = `${header}func f(v: ${type.text}): i64 {\n    match v {\n        ${named[1]} => { return 1 }\n        _ => { return 0 }\n    }\n}\n`;
                    const lists = [left.slice(0, 600), other === undefined ? [] : every.filter(value => arms.some(arm => arm.fits(value, all))).slice(0, 600)];
                    const file = path.join(work, `missing-${seed}-${f}.kon`), out = path.join(work, `missing-${seed}-${f}.exe`);
                    const sums = lists.map((list, i) => `    var sum${i}: i64 = 0\n${list.map(value => `    sum${i} += f(${shown(type, value)})\n`).join('')}    print(sum${i})\n`);
                    fs.writeFileSync(file, `${probe}func main() {\n${sums.join('')}}\n`);
                    const built = await run(kon, ['build', file, '-o', out, '--fast-dev']);
                    assert.equal(built.status, 0, `${named[1]}\n${built.output}`);
                    const [inside, outside] = (await run(out, [])).output.trim().split(/\s+/).map(Number);
                    assert.ok(inside > 0 && outside === 0, `nothing takes ${named[1]}: ${inside} left, ${outside} taken\n${written(arms, 'f')}`);
                }
                arms.push(any);
            }
            functions.push(written(arms, `f${f}`));
            const tried = every.length <= 260 ? every : every.filter(() => below(every.length) < 260);
            calls.push(`    sum = 0\n${tried.map(value => `    sum = (sum * 31 + f${f}(${shown(type, value)})) % 1000003\n`).join('')}    print(sum)\n`);
            wanted.push(tried.reduce((sum, value) => {
                const i = arms.findIndex(arm => arm.fits(value, all)), held = arms[i].fits(value, all);
                return (sum * 31 + 1000 * (i + 1) + (held.b ? 500 : 0) + 7 * ((held.n || 0) + (held.m || 0)) + 1000003 * 10) % 1000003;
            }, 0));
        }
        assert.ok(refused > 2 && missed > 0, `${refused} refused, ${missed} missing`);
        const file = path.join(work, `random-${seed}.kon`), out = path.join(work, `random-${seed}.exe`);
        fs.writeFileSync(file, `${header}${functions.join('\n')}\nfunc main() {\n    var sum: i64 = 0\n${calls.join('')}}\n`);
        const built = await run(kon, ['build', file, '-o', out, ...modes[seed % 4]]);
        assert.equal(built.status, 0, built.output);
        assert.deepEqual((await run(out, [])).output.trim().split(/\s+/).map(text => (Number(text) + 1000003) % 1000003), wanted);
    });
    // Owned parts: which name takes which part, what the others leave, and that each is freed once.
    for (let seed = 10891; seed < 10895; seed++) job(`random owned parts, seed ${seed}`, async () => {
        let state = seed;
        const below = n => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 12) % n; };
        const pick = list => list[below(list.length)];
        const { any, several, through, earlier } = patterns(below);
        const text = { text: 'String', names: ['s', 't'], opaque: true }, list = { text: 'List<String>', names: ['l'], opaque: true };
        const number = { text: 'i64', names: ['n'], low: 0, ends: [0, 1, 2, 3] };
        const key = { text: 'K', variants: [['K.A', text], ['K.B', text, text], ['K.C', list, text], ['K.D', number], ['K.F', { text: 'Option<String>', variants: [['some', text], ['none']] }], ['K.G', number, text], ['K.H']] };
        const card = { text: 'Card', record: [['key', key], ['t', text]] };
        const types = [key, card, { text: 'Option<K>', variants: [['some', key], ['none']] }, { text: '(K, String)', tuple: [key, text] }, { text: '(K, K)', tuple: [key, key] }];
        // A text or a list is one value to a pattern; a number is below, one of 0 to 3, or above.
        const values = type => (type === number ? [-1, 0, 1, 2, 3, 4] : type.names ? ['x'] : type.variants ? type.variants.flatMap(([name, ...of]) => product(of.map(values)).map(row => [name, ...row])) : product((type.tuple || type.record.map(([, of]) => of)).map(values)));
        let made = 0;
        const fill = (type, value) => (type === number ? value : type === text ? `w${made++}` : type === list ? Array.from({ length: below(3) }, () => `w${made++}`)
            : type.variants ? [value[0], ...type.variants.find(([name]) => name === value[0]).slice(1).map((of, i) => fill(of, value[i + 1]))] : (type.tuple || type.record.map(([, of]) => of)).map((of, i) => fill(of, value[i])));
        const code = (type, value) => (type === number ? `${value}` : type === text ? `String("${value}")` : type === list ? (value.length ? `list[${value.map(item => `String("${item}")`).join(', ')}]` : 'empty()')
            : type.variants ? (value.length > 1 ? `${value[0]}(${type.variants.find(([name]) => name === value[0]).slice(1).map((of, i) => code(of, value[i + 1])).join(', ')})` : value[0])
                : type.tuple ? `(${type.tuple.map((of, i) => code(of, value[i])).join(', ')})` : `Card { ${type.record.map(([name, of], i) => `${name}: ${code(of, value[i])}`).join(', ')} }`);
        const functions = [], calls = [], wanted = [], bag = [];
        for (let f = 0; f < 16; f++) {
            const type = types[f % types.length], every = values(type), arms = [], open = () => every.filter(value => !arms.some(arm => arm.fits(value, all)));
            for (let tries = 0; tries < 10 && arms.length < 4; tries++) {
                const arm = several(type, 0, ['s', 't', 'l', 'n']);
                const left = open(), dead = arm.inside.some(item => !left.some(value => arm.fits(value, through(item)) && !arm.fits(value, earlier(item))));
                if (arm.ways <= 64 && !dead && left.some(value => arm.fits(value, all))) arms.push(arm);
            }
            if (open().length) arms.push(any);
            const lends = below(4) === 0;
            for (const arm of arms) arm.does = Object.keys(arm.names).sort().map(name => [name, name === 'n' ? pick(['show', 'none']) : pick(lends ? ['show', 'none'] : ['show', 'keep', 'keep', 'none', 'some'])]);
            const body = (arm, i) => `        ${arm.text} => {\n${arm.does.map(([name, does]) => (does === 'show' ? `            print(${name === 'l' ? 'l.length' : name})\n`
                : does === 'keep' || does === 'some' ? `            ${does === 'some' ? 'if yes { ' : ''}${name === 'l' ? 'keep(edit bag, take l)' : `bag.add(take ${name})`}${does === 'some' ? ' }' : ''}\n` : '')).join('')}            print(${i})\n        }\n`;
            functions.push(`func f${f}(v: ${type.text}, bag: edit List<String>, yes: bool) {\n    match ${lends ? 'view v' : pick(['take v', 'same(take v)'])} {\n${arms.map(body).join('')}    }\n}\n`);
            for (const value of every.length > 24 ? every.filter(() => below(every.length) < 24) : every) {
                const full = fill(type, value), yes = below(2) === 0, i = arms.findIndex(arm => arm.fits(value, all)), held = arms[i].fits(full, all);
                calls.push(`    f${f}(${code(type, full)}, edit bag, ${yes})\n`);
                for (const [name, does] of arms[i].does) {
                    if (does === 'show') wanted.push(name === 'l' ? held.l.length : held[name]);
                    if (does === 'keep' || (does === 'some' && yes)) bag.push(...[held[name]].flat());
                }
                wanted.push(i);
            }
        }
        const file = path.join(work, `owned-${seed}.kon`), out = path.join(work, `owned-${seed}.exe`);
        fs.writeFileSync(file, `enum K {\n    A(String)\n    B(String, String)\n    C(List<String>, String)\n    D(i64)\n    F(Option<String>)\n    G(i64, String)\n    H\n}
struct Card {\n    key: K\n    t: String\n}
func same<T>(v: T): T { return take v }
func empty(): List<String> { return list[] }
func keep(bag: edit List<String>, more: List<String>) {\n    for item in more { bag.add(item.clone()) }\n}
${functions.join('\n')}
func main() {\n    var bag: List<String> = list[]\n${calls.join('')}    for item in bag { print(item) }\n}\n`);
        for (const flags of [['--fast-dev'], ['--kon-opt'], ['--release']]) {
            const built = await run(kon, ['build', file, '-o', out, ...flags]);
            assert.equal(built.status, 0, built.output);
            assert.deepEqual((await run(out, [])).output.trim().split(/\r?\n/), [...wanted, ...bag].map(String), `${flags}`);
        }
        if (memory) await memory(file);
    });
    job('the editor in alternatives', async () => {
        const text = `enum Key {
    Digit(i64)
    Pad(i64, bool)
}
func read(key: Key): i64 {
    return match key {
        Key.Digit(n) | Key.Pad(n, _) => { n + n }
    }
}
func main() {
    print(read(Key.Pad(7, true)))
}
`;
        const file = path.join(work, 'edit.kon');
        fs.writeFileSync(file, text);
        const starts = found => found.map(item => [item.range.start.line, item.range.start.character]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        const { answers, diagnostics } = session(kon, env, file, text, [['definition', 6, 42], ['references', 6, 18], ['references', 6, 31], ['hover', 6, 31]]);
        assert.deepEqual(diagnostics, []);
        assert.deepEqual(starts(answers[0]), [[6, 18]]);
        assert.deepEqual(starts(answers[1]), [[6, 18], [6, 31], [6, 42], [6, 46]]);
        assert.deepEqual(starts(answers[2]), [[6, 18], [6, 31], [6, 42], [6, 46]]);
        assert.match(JSON.stringify(answers[3].contents), /i64/);
    });
};
