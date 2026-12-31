'use strict';
// What only a method with a body in an interface has: random interfaces with a model of whose method answers, the editor,
// `unsafe` in a body, units that are built apart.
// The fixtures: accept-simple who has a body, accept-files names of two files, accept-derived what comes before it,
// accept-around loops, macros, contexts and effects in a body.
// spec: 26.108/one-body, 26.108/what-a-body-may-use, 26.108/who-has-it, 26.108/before-it, 26.108/two-of-one-name
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');

module.exports = ({ job, run, kon, root, work, env, memory }) => {
    for (let seed = 10888; seed < 10892; seed++) job(`random interfaces, seed ${seed}`, async () => {
        let state = seed;
        const below = n => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 12) % n; };
        // Interface i has methods m0 to m5, each asked for, or with a body that calls an earlier one of its own.
        const interfaces = Array.from({ length: 5 }, (_, i) => {
            const methods = [];
            for (let m = 0; m < 6; m++) {
                if (m > 0 && below(3) === 0) continue;
                const calls = methods.length && below(3) > 0 ? methods[below(methods.length)].m : null;
                methods.push({ m, body: m > 0 && below(3) > 0 ? { add: i * 100 + m, calls } : null });
            }
            return methods;
        });
        const text = interfaces.map((methods, i) => `interface I${i} {\n${methods.map(({ m, body }) => `    func m${m}(view self, log: edit List<i64>): String${body ? ` {\n        log.add(${body.add})\n${body.calls === null ? `        return String("${body.add}")` : `        let one = self.m${body.calls}(edit log)\n        return "${body.add}-{one}"`}\n    }` : ''}\n`).join('')}}\n`);
        const calls = [], wanted = [];
        for (let t = 0; t < 40; t++) {
            const has = interfaces.map((_, i) => i).filter(() => below(2) === 1);
            if (!has.length) has.push(t % 5);
            const own = new Map(), from = new Map();
            for (const i of has) for (const { m, body } of interfaces[i]) if (body) from.set(m, [...(from.get(m) || []), { i, body }]);
            for (const i of has) for (const { m } of interfaces[i]) if ((from.get(m) || []).length !== 1 || below(4) === 0) own.set(m, 1000 + t * 10 + m);
            const generic = below(3) === 0;
            const lines = [...own].map(([m, n]) => `    pub func m${m}(view self, log: edit List<i64>): String {\n        log.add(${n})\n        return "${n}{self.name}"\n    }\n`);
            text.push(`struct T${t}${generic ? '<T>' : ''} implements ${has.map(i => `I${i}`).join(', ')} {\n    name: String\n${generic ? '    held: List<T>\n' : ''}${lines.join('')}}\n`);
            const answer = (m, log) => {
                if (own.has(m)) { log.push(own.get(m)); return `${own.get(m)}n${t}`; }
                const { body } = from.get(m)[0];
                log.push(body.add);
                return body.calls === null ? `${body.add}` : `${body.add}-${answer(body.calls, log)}`;
            };
            calls.push(`    let t${t} = T${t}${generic ? '<String>' : ''} { name: String("n${t}")${generic ? ', held: list[]' : ''} }\n`);
            for (const i of has) for (const { m } of interfaces[i]) {
                const log = [], says = answer(m, log);
                wanted.push(`${says} ${log.join(' ')}`);
                const way = below(generic ? 2 : 3);
                calls.push(way === 0 ? `    show(t${t}.m${m}(edit log), edit log)\n` : `    show(${way === 1 ? `by_${i}_${m}(t${t}` : `dyn_${i}_${m}(view t${t} as dyn I${i}`}, edit log), edit log)\n`);
            }
        }
        interfaces.forEach((methods, i) => methods.forEach(({ m }) => text.push(`func by_${i}_${m}<T>(x: view T, log: edit List<i64>): String where T: I${i} { return x.m${m}(edit log) }\nfunc dyn_${i}_${m}(x: view dyn I${i}, log: edit List<i64>): String { return x.m${m}(edit log) }\n`)));
        const file = path.join(work, `given-${seed}.kon`), out = path.join(work, `given-${seed}.exe`);
        fs.writeFileSync(file, `${text.join('')}func show(says: String, log: edit List<i64>) {
    var line = take says
    for n in log.slice(0, log.length) {
        let one = " {n}"
        line.append(one)
    }
    log.clear()
    print(line)
}
func main() {
    var log: List<i64> = list[]
${calls.join('')}}
`);
        for (const flags of [[], ['--fast-dev'], ['--kon-opt'], ['--release']]) {
            const built = await run(kon, ['build', file, '-o', out, ...flags]);
            assert.equal(built.status, 0, built.output);
            assert.deepEqual((await run(out, [])).output.trim().split(/\r?\n/), wanted, `${flags}`);
        }
        if (memory) await memory(file);
    });
    job('the editor in a body', async () => {
        const text = `interface Named {
    func name(view self): String
    func greeting(view self, times: u64): String {
        let who = self.name()
        return if times > 1 { take who } else { String("") }
    }
}
struct Guest implements Named {
    first: String

    func name(view self): String { return "{self.first}" }
}
func main() {
    let guest = Guest { first: String("An") }
    print(guest.greeting(2))
}
`;
        const file = path.join(work, 'edit.kon');
        fs.writeFileSync(file, text);
        const { answers, diagnostics } = session(kon, env, file, text, [['definition', 14, 18], ['hover', 14, 18], ['rename', 3, 13, 'they'], ['definition', 4, 19], ['documentSymbol', 0, 0], ['completion', 14, 16], ['hover', 4, 19]]);
        assert.deepEqual(diagnostics, []);
        assert.deepEqual([answers[0][0].range.start.line, answers[0][0].range.start.character], [2, 9]);
        assert.match(JSON.stringify(answers[1]), /Func<view Guest, u64, String>/);
        assert.deepEqual(answers[2].documentChanges[0].edits.map(edit => [edit.range.start.line, edit.range.start.character]), [[3, 12], [4, 35]]);
        assert.deepEqual([answers[3][0].range.start.line, answers[3][0].range.start.character], [2, 29]);
        // The function made of the body has a name that no one sees.
        for (const at of [1, 4, 5, 6]) assert.doesNotMatch(JSON.stringify(answers[at]), /__g/);
        assert.match(JSON.stringify(answers[5]), /greeting/);
    });
    const raw = 'pub interface Peeks {\n    func at(view self): u64\n    func peek(view self): i64 {\n        unsafe { return *(self.at() as *i64) }\n    }\n}\n';
    const user = from => `import "${from}" as raw
struct Held implements raw.Peeks {
    all: List<i64>

    pub func at(view self): u64 { unsafe { return self.all.data() as u64 } }
}
struct Other implements raw.Peeks {
    all: List<i64>

    pub func at(view self): u64 { unsafe { return self.all.data() as u64 } }
}
func main() {
    let n = Held { all: list[4 as i64] }.peek() + Other { all: list[5 as i64] }.peek()
    print(n)
}
`;
    job('--trust-report counts an unsafe body once', async () => {
        fs.writeFileSync(path.join(work, 'raw.kon'), raw);
        const main = path.join(work, 'trust.kon');
        fs.writeFileSync(main, user('raw.kon'));
        const report = await run(kon, ['build', main, '-o', path.join(work, 'trust.exe'), '--fast-dev', '--trust-report']);
        assert.equal(report.status, 0, report.output);
        assert.ok(report.output.includes('unsafe blocks: 3'), report.output);
        assert.ok(report.output.includes('raw.kon:4 unsafe'), report.output);
    });
    job('--safe-only refuses a package whose interface has an unsafe body', async () => {
        const deps = path.join(work, 'app/build/deps/raw'), main = path.join(work, 'app/main.kon'), out = path.join(work, 'app/app.exe');
        fs.mkdirSync(deps, { recursive: true });
        fs.writeFileSync(path.join(deps, 'raw.kon'), raw);
        fs.writeFileSync(main, user('build/deps/raw/raw.kon'));
        const free = await run(kon, ['build', main, '-o', out, '--fast-dev']);
        assert.equal(free.status, 0, free.output);
        assert.equal((await run(out, [])).output.trim(), '9');
        const held = await run(kon, ['build', main, '-o', out, '--fast-dev', '--safe-only']);
        assert.notEqual(held.status, 0);
        assert.match(held.output, /raw\.kon:4/);
    });
    job('incremental builds', async () => {
        const main = path.join(work, 'main.kon'), part = path.join(work, 'part.kon'), out = path.join(work, 'grown.exe');
        const cached = { env: { ...env, KON_UNITS: '1', KON_OBJECT_CACHE: path.join(work, 'objects') } };
        const program = say => `import "part.kon" as part
struct Here implements part.Sized {
    n: i64

    pub func size(view self): i64 { return self.n }
}
func ask(x: view dyn part.Sized): i64 { return x.more() }
func main() {
    let here = Here { n: 3 }.more()
    let there = part.There { n: 4 }.more()
    let last = Here { n: 5 }
    let asked = ask(view last as dyn part.Sized)
    print("${say} {here} {there} {asked}")
}
`;
        const maker = (more, base, own = '') => `const Base: i64 = ${base}
func add(n: i64): i64 { return n + Base }
pub interface Sized {
    func size(view self): i64
    func more(view self): i64 { return ${more} }
}
pub struct There implements Sized {
    pub n: i64

    pub func size(view self): i64 { return self.n * 10 }
${own}}
`;
        const step = async (a, b, wanted) => {
            fs.writeFileSync(main, a);
            fs.writeFileSync(part, b);
            const built = await run(kon, ['build', main, '-o', out, '--fast-dev'], cached);
            assert.equal(built.status, 0, built.output);
            assert.equal((await run(out, [])).output.trim(), wanted);
        };
        await step(program('a'), maker('add(self.size())', 1), 'a 4 41 6');
        await step(program('b'), maker('add(self.size())', 1), 'b 4 41 6');
        // The body, what the body calls, and a type that writes the method after all.
        await step(program('b'), maker('add(self.size()) * 2', 1), 'b 8 82 12');
        await step(program('b'), maker('add(self.size()) * 2', 2), 'b 10 84 14');
        await step(program('b'), maker('add(self.size()) * 2', 2, '    pub func more(view self): i64 { return 7 }\n'), 'b 10 7 14');
        await step(program('b'), maker('add(self.size()) * 2', 2), 'b 10 84 14');
    });
};
