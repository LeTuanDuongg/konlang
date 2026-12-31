'use strict';
// What only `assert` has: what it says. fixtures/compact/assert/says-*.kon hold one `if which == N { assert(...) }` after another and
// after it, as comments, the parts and their values; here the text and the JSON of each are compared in all four builds. Then
// random conditions with a model of the rules, the same verdicts as `if`, builds in parts, proofs, costs, other targets and the editor.
// spec: 26.116/in-every-build, 26.116/worked-out-once, 26.116/what-is-shown, 26.116/what-is-not-shown
// spec: 26.116/for-a-program, 26.116/what-is-learned, 26.116/where-it-is-less
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');
const own = path.join(__dirname, '../fixtures/compact/assert');
const modes = { plain: [], 'fast-dev': ['--fast-dev'], 'kon-opt': ['--kon-opt'], release: ['--release'], bare: ['--kon-opt', '--no-debug-traps'] };

// `a = [1, 2] (40 items)` as { part, value, items }.
function valueOf(line) {
    const bool = line.match(/^(.*) is (true|false)$/);
    if (bool) return { part: bool[1], value: bool[2] === 'true' };
    const whole = line.match(/^(.*?) = ((some|ok|err|[A-Z]\w*)\(.*|none|[[(].*)$/);
    const at = whole ? whole[1].length : line.lastIndexOf(' = ', line.search(/ = ("|\[|-?[0-9]|nan$|-?inf$|[A-Z]\w*$)[^=]*$/) + 2);
    const said = { part: line.slice(0, at) };
    let shown = line.slice(at + 3);
    const cut = shown.match(/^(.*) \((\d+) (bytes|items)\)$/);
    if (cut) shown = cut[1];
    // A value that holds others is one text in JSON; a list of numbers or texts is a list there.
    if (/^(some\(|none$|ok\(|err\(|\(|\[[[(\]]|\[(some|ok|err|"[^"]*": |[A-Z]\w*\()|[A-Z]\w*\()/.test(shown) && shown !== '[]') return { ...said, value: line.slice(at + 3) };
    if (/^(-?inf|nan|[A-Z]\w*)$/.test(shown)) shown = `"${shown}"`;
    // Numbers beyond 2^53 are compared as they are spelled.
    said.value = /^-?[0-9]{16,}$/.test(shown) ? shown : JSON.parse(shown.replace(/\b([A-Z]\w*)\b(?=[^"]*$)/g, '"$1"'));
    if (cut) said[cut[3]] = Number(cut[2]);
    return said;
}
const spelled = json => JSON.parse(json.replace(/([:[ ])(-?[0-9]{16,})(?=[,\]}])/g, '$1"$2"'));

module.exports = ({ job, run, kon, work, root, env, memory }) => {
    const write = (name, text) => { const file = path.join(work, name); fs.writeFileSync(file, text); return file; };
    const build = async (file, ...flags) => {
        const out = path.join(work, `${path.basename(file, '.kon')}${flags.join('')}.exe`);
        const built = await run(kon, ['build', file, '-o', out, ...flags]);
        assert.equal(built.status, 0, built.output);
        return out;
    };
    // The program stops at case `n`: its text and its JSON say `parts`, and nothing else comes before the trap's line.
    const says = async (exe, n, name, line, condition, parts, before = '') => {
        const text = await run(exe, [], { env: { ...env, WHICH: String(n) } });
        assert.notEqual(text.status, 0, `${condition} must not hold`);
        const report = `${before}assert failed: ${condition}\n${parts.map(part => `  ${part}\n`).join('')}trap: assertion failed at ${name}:${line}\n`;
        assert.equal(text.output.slice(0, report.length), report);
        const data = await run(exe, [], { env: { ...env, WHICH: String(n), KON_ASSERT_JSON: '1' } });
        assert.ok(data.output.startsWith(before), data.output);
        const [json, trap] = data.output.slice(before.length).split('\n');
        assert.deepEqual(spelled(json), { assert: condition, file: name, line, values: parts.map(valueOf) });
        assert.equal(trap, `trap: assertion failed at ${name}:${line}`);
    };
    for (const name of fs.readdirSync(own).filter(name => name.startsWith('says-'))) {
        const file = path.join(own, name), lines = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').split('\n');
        const cases = [];
        lines.forEach((text, i) => {
            const found = text.match(/^    if which == (\d+) \{$/);
            // A condition over several lines is said in one.
            const asked = found && lines.slice(i + 1, lines.indexOf('    }', i)).join(' ').replace(/ +/g, ' ').match(/^ assert\((.*)\)$/);
            if (found) cases.push({ n: Number(found[1]), line: i + 2, condition: asked[1], parts: [] });
            else if (cases.length && /^ *\/\/ /.test(text)) cases.at(-1).parts.push(text.trim().slice(3));
        });
        assert.ok(cases.length > 15, `${name}: ${cases.length} cases`);
        for (const [mode, flags] of Object.entries(modes)) job(`${name} (${mode})`, async () => {
            const exe = await build(file, ...flags);
            const held = await run(exe, []);
            assert.deepEqual([held.status, held.output], [0, 'held\n']);
            const wrong = [];
            for (const it of cases) await says(exe, it.n, name, it.line, it.condition, it.parts).catch(error => wrong.push(`${it.condition}\n${error.message}`));
            assert.equal(wrong.join('\n\n'), '');
        });
    }
    // Random conditions with a model of rule 4: `ask(n, x)` counts n and gives x, so what ran, and how often, is in the output.
    for (let seed = 10880; seed < 10892; seed++) job(`random conditions, seed ${seed}`, async () => {
        let state = seed, count = 0;
        const below = n => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 12) % n; };
        // `walk` notes the parts in their order, `ask` gives the value as the program runs, notes the calls in `says` and each value in `held`.
        let says = [];
        const names = { a: 3, b: 7, c: -2 }, lists = { xs: [4, 9, 2], ys: [1, 0, 5] };
        // Names are shown always, everything else when it is asked; both keep the place of the first time they are written.
        const plan = [];
        const seen = text => { if (!plan.includes(text)) plan.push(text); };
        const number = depth => {
            const kind = below(depth ? 7 : 4);
            if (kind === 0) { const n = below(9); return { text: `${n}`, written: true, walk() {}, ask: () => n }; }
            if (kind === 1 || kind === 2) { const name = 'abc'[below(3)]; return { text: name, walk() { seen(name); }, ask: () => names[name] }; }
            if (kind === 3) { const n = count++, x = below(9), text = `ask(${n}, ${x})`; return { text, walk() { seen(text); }, ask: () => { says.push(n); hold(text, x); return x; } }; }
            if (kind === 4) { const name = ['xs', 'ys'][below(2)], at = below(3), text = `${name}[${at}]`; return { text, walk() { seen(name); seen(text); }, ask: () => { hold(text, lists[name][at]); return lists[name][at]; } }; }
            const [sign, turn] = [['+', (x, y) => x + y], ['-', (x, y) => x - y], ['*', (x, y) => x * y]][below(3)];
            const one = number(depth - 1), two = number(depth - 1);
            const [left, right] = [one, two].map(side => /^[\w]+$|^\w+\(\d+, \d+\)$|^\w+\[\d\]$/.test(side.text) ? side.text : `(${side.text})`);
            const text = `${left} ${sign} ${right}`;
            const written = one.written && two.written;
            return { text, written, walk() { one.walk(); two.walk(); if (!written) seen(text); }, ask: () => { const x = turn(one.ask(), two.ask()); hold(text, x); return x; } };
        };
        const held = new Map(), hold = (text, value) => { if (!held.has(text)) held.set(text, value); };
        const compare = { '<': (x, y) => x < y, '<=': (x, y) => x <= y, '>': (x, y) => x > y, '==': (x, y) => x === y, '!=': (x, y) => x !== y };
        const question = depth => {
            const kind = below(depth ? 7 : 3);
            if (kind < 3) {
                const one = number(2), two = number(2), sign = Object.keys(compare)[below(5)], text = `${one.text} ${sign} ${two.text}`;
                const written = one.written && two.written;
                return { text, written, sign: '<', walk(top) { one.walk(); two.walk(); if (!top && !written) seen(text); }, ask: () => { const x = compare[sign](one.ask(), two.ask()); hold(text, x); return x; } };
            }
            if (kind === 6) {
                const inner = question(depth - 1), text = `!(${inner.text})`;
                return { text, written: inner.written, sign: '!', walk(top) { inner.walk(); if (!top && !inner.written) seen(text); }, ask: () => { const x = !inner.ask(); hold(text, x); return x; } };
            }
            const sign = kind < 5 ? '&&' : '||';
            const one = question(depth - 1), two = question(depth - 1);
            const side = (it, right) => it.sign === '&&' && sign === '||' || it.sign === '<' || it.sign === '!' || it.sign === sign && !right ? it.text : `(${it.text})`;
            const text = `${side(one)} ${sign} ${side(two, true)}`;
            // `a && b && c` is one chain: its inner halves are not listed. In parentheses a half is listed.
            const written = one.written && two.written;
            return { text, written, sign, walk(top) { one.walk(one.sign === sign); two.walk(); if (!top && !written) seen(text); },
                ask: () => { const x = sign === '&&' ? one.ask() && two.ask() : one.ask() || two.ask(); hold(text, x); return x; } };
        };
        const cases = [];
        let held_ = 0;
        while (cases.length < 120) {
            says = []; held.clear(); plan.length = 0;
            const it = question(3), start = count;
            it.walk(true);
            for (const [name, value] of Object.entries(names)) held.set(name, value);
            for (const [name, value] of Object.entries(lists)) held.set(name, `[${value.join(', ')}]`);
            const answer = it.ask();
            const lines = plan.slice(0, 32).filter(text => held.has(text)).map(text => `${text}${typeof held.get(text) === 'boolean' ? ' is ' : ' = '}${held.get(text)}`);
            if (it.text.length > 158) continue;
            held_ += answer;
            cases.push({ text: it.text, says: says.join(' '), lines, answer });
        }
        assert.ok(held_ > 20 && held_ < 100, `${held_} hold`);
        const text = `import "std/sys.kon" as sys
func ask(n: i64, x: i64): i64 {
    print(n)
    return x
}
func main() {
    var given: List<u8> = list[]
    var which: i64 = 0
    if sys.environment("WHICH", edit given) { for i in 0..given.length { which = which * 10 + (given[i] as i64 - 48) } }
    let a: i64 = 3
    let b: i64 = 7
    let c: i64 = -2
    let xs: List<i64> = list[4, 9, 2]
    let ys: List<i64> = list[1, 0, 5]
${cases.map((it, i) => `    if which == ${i} { assert(${it.text}) }\n`).join('')}    print("held")
}
`;
        const file = write(`conditions-${seed}.kon`, text), first = text.split('\n').findIndex(line => line.includes('which == 0 ')) + 1;
        for (const flags of [[], ['--kon-opt'], ['--release']]) {
            const exe = await build(file, ...flags), wrong = [];
            for (let i = 0; i < cases.length; i++) {
                const it = cases[i], before = it.says ? it.says.replace(/ /g, '\n') + '\n' : '';
                if (it.answer) { const ran = await run(exe, [], { env: { ...env, WHICH: String(i) } }); if (ran.output !== `${before}held\n`) wrong.push(`${it.text}\n${ran.output}`); continue; }
                await says_(exe, i, path.basename(file), first + i, it, before).catch(error => wrong.push(`${it.text}\n${error.message}`));
            }
            assert.equal(wrong.slice(0, 3).join('\n\n'), '', `${wrong.length} wrong`);
        }
    });
    // `assert(c)` takes what `if c { }` takes and refuses what it refuses, with the same words.
    job('the same conditions as `if`', async () => {
        const conditions = ['n == 3', 'n', 'm == some(3)', 'm.isSome()', 'm', 's == "a"', 's == t', 's == String("a")', 'h == h', 'h.name == "x"', 'xs == xs', 'n = 3', 'n == 2.5', 'n & 1 == 1', '!n', '!(n == 3)', 'eat(take t)',
            'eat(t)', 'n == f', 'xs[0] == 1', 'xs[n] == 1', 'xs[0]', 'up(edit n) == 4', 'up(n) == 4', 'n in 0..9', 'n in xs', '0 < n < 5', '0 < n > 5', 'nobody == 1', 'h.nobody == 1', 'say(n)', 'some(n) == m', 'n == n as i32', 'true',
            'm ?: 3 == 4', '(if n > 2 { n } else { 0 }) == 0', 'match m { some(x) => x > 3, none => false }', 'xs.length > 0 && xs[0] > 1', 'n > 0 || t.byteLength > 1', 'list[1, 2]', 'f(n) == 2.0', 'let y = 3', 'return'];
        const program = line => `struct Hero {
    name: String
}
func eat(s: String): bool { return s == "x" }
func up(n: edit i64): i64 {
    n = n + 1
    return n
}
func say(n: i64) { print(n) }
func f(n: i64): f64 { return n as f64 }
func main() {
    var n: i64 = 3
    let m: Option<i64> = some(3)
    let s = "a"
    var t = String("b")
    let h = Hero { name: String("x") }
    let xs: List<i64> = list[1, 2]
    ${line}
    print(n)
    print(t)
}
`;
        const verdict = async line => { const got = await run(kon, ['check', write('condition.kon', program(line))]); return [got.status, got.output.split('\n')[0].replace(/ at .*$/, '')].join(' '); };
        let taken = 0;
        for (const condition of conditions) {
            const mine = await verdict(`assert(${condition})`), theirs = await verdict(`if ${condition} { print("") }`);
            taken += mine.startsWith('0');
            assert.equal(mine, theirs, condition);
        }
        assert.ok(taken > 15 && taken < conditions.length - 10, `${taken} taken`);
    });
    // A program that has no `assert` holds nothing of it; one that has allocates nothing for it.
    job('the image', async () => {
        const ir = async (name, text, ...flags) => {
            const file = path.join(work, `${name}.ll`), out = path.join(work, `${name}.exe`);
            const built = await run(kon, ['build', write(`${name}.kon`, text), '-o', out, ...flags], { env: { ...env, KON_SAVE_IR: file } });
            return { built, out, text: fs.readFileSync(file, 'utf8') };
        };
        const program = line => `func main() {\n    let n: i64 = 3\n    ${line}\n    print(n)\n}\n`;
        assert.ok(!(await ir('without', program('if n == 4 { print("") }'))).text.includes('kon.assert'));
        const held = await ir('held', program('assert(n == 3 && n < 5)'));
        assert.match(held.text, /define internal .*@kon\.assert/);
        // Where nothing can be written the program stops with the bare trap.
        for (const target of ['wasm32-wasi', 'wasm32-web', 'wasm32-freestanding']) {
            const { text } = await ir(target, program('assert(n == 4)'), '--target', target);
            assert.ok(!text.includes('kon.assert') && !/@_?write\(/.test(text) && text.includes('llvm.trap'), target);
        }
        for (const target of ['linux-x86_64', 'macos-arm64', 'android-aarch64']) {
            const { text } = await ir(target, program('assert(n == 4)'), '--target', target);
            assert.ok(text.includes('call i64 @write(i32 2') && text.includes('define internal'), target);
        }
    });
    // A handler of the program's own hears of it as of a failed bounds check: code 1 and the line of the function.
    job('a panic handler', async () => {
        const text = fs.readFileSync(path.join(own, '../../attributes/panic-run.kon'), 'utf8').replace(/\r\n/g, '\n');
        const file = write('handler.kon', text.replace('    return items[at]\n', '    assert(at < items.length)\n    return items[at]\n'));
        assert.ok(fs.readFileSync(file, 'utf8').includes('assert('));
        for (const mode of ['release', 'kon-opt']) {
            const exe = path.join(work, `handler-${mode}.exe`);
            assert.equal((await run(kon, ['build', file, '-o', exe, ...modes[mode]])).status, 0, mode);
            const ran = await run(exe, []);
            assert.equal(ran.status, 111, mode);
            assert.match(ran.output, /^assert failed: at < items\.length\n  at = 7\n  items = \[1, 2, 3\]\n/);
        }
    });
    // Builds in parts keep the line and the words right when only one of them changed.
    job('builds in parts', async () => {
        const exe = path.join(work, 'units.exe');
        const parts = { 'units.kon': 'import "part.kon" as part\nfunc main() {\n    print("one")\n    print(part.check(3))\n}\n', 'part.kon': 'pub func check(n: i64): i64 {\n    let twice = n * 2\n    assert(twice != 6)\n    return twice\n}\n' };
        const step = async (report, change) => {
            if (change) parts[change[0]] = parts[change[0]].replaceAll(change[1], change[2]);
            for (const [name, text] of Object.entries(parts)) write(name, text);
            const built = await run(kon, ['build', path.join(work, 'units.kon'), '-o', exe, '--large-program'], { env: { ...env, KON_UNITS: '1', KON_BUILD_TIMINGS: '1' } });
            assert.equal(built.status, 0, built.output);
            assert.ok((await run(exe, [])).output.includes(report), report);
            return built.output.match(/K2-UNITS: lowering (\d+)\/2/)[1];
        };
        assert.equal(await step('one\nassert failed: twice != 6\n  twice = 6\ntrap: assertion failed at part.kon:3\n'), '2');
        assert.equal(await step('two\nassert failed: twice != 6\n', ['units.kon', '"one"', '"two"']), '1');
        assert.equal(await step('assert failed: twice != 6\n  twice = 6\ntrap: assertion failed at part.kon:4\n', ['part.kon', 'pub func', '// a line\npub func']), '1');
        assert.equal(await step('assert failed: double != 6\n  double = 6\n', ['part.kon', 'twice', 'double']), '1');
        assert.equal(await step('assert failed: double == 7\n  double = 6\n', ['part.kon', '!= 6', '== 7']), '1');
    });
    job('derivatives', async () => {
        const file = write('slope.kon', `@diff
func energy(x: f64, y: f64): f64 {
    assert(x > 0.0)
    assert(x * y < 100.0 && y != 3.0)
    return x * x * y
}
func main() {
    let g = energyGrad(2.0, 5.0)
    print("{g.x} {g.y}")
    print(energyGrad(30.0, 5.0).x)
}
`);
        for (const flags of [[], ['--release']]) {
            const ran = await run(await build(file, ...flags), []);
            assert.notEqual(ran.status, 0);
            // A release build that stops with the bare trap says nothing, not even what waited to be printed.
            if (!flags.length) assert.match(ran.output, /^20 4\ntrap: assertion failed at slope\.kon:4\n/);
            assert.ok(!ran.output.includes('300'), ran.output);
        }
    });
    job('a shader', async () => {
        const file = write('shader.kon', '@compute(64, 1, 1)\nfunc main(gid: u32, a: ViewSlice<f32>, out: EditSlice<f32>) {\n    var o = take out\n    let i = gid as u64\n    assert(i < 64)\n    if i < o.length { o[i] = a[i] }\n}\n');
        const got = await run(kon, ['build', file, '--target', 'spirv', '-o', path.join(work, 'shader.spv')]);
        assert.notEqual(got.status, 0);
        assert.match(got.output, /^K2-SPIRV-010: a shader has nothing to stop or to write with, so `assert` cannot stand in one.*shader\.kon:5:5/);
    });
    job('what it costs', async () => {
        const steps = async line => {
            const got = await run(kon, ['check', write('cost.kon', `func f(n: i64): i64 {\n    ${line}\n    return n + 1\n}\nfunc main() { print(f(3)) }\n`), '--costs']);
            return Number(got.output.match(/^f at .*\n  steps (\d+)/m)[1]);
        };
        const [nothing, asked, chosen] = [await steps('let m = n'), await steps('assert(n < 9)'), await steps('if n < 9 { return 0 }')];
        assert.ok(asked - nothing <= chosen - nothing + 4, `${nothing} ${asked} ${chosen}`);
        const promise = bound => run(kon, ['check', write('promise.kon', `@alloc_at_most(${bound})\nfunc f(n: i64): i64 {\n    assert(n * 2 < 9)\n    return n + 1\n}\nfunc main() { print(f(3)) }\n`)]);
        assert.equal((await promise(0)).output, '');
    });
    // What an `assert` says helps a proof, and `kon ai-prove` says which of them can fail. Without Z3 this says so and passes.
    if (process.env.KON_Z3) job('proofs', async () => {
        const text = low => `@requires(n > 0 && n < 1000)
@ensures(r => r > 0)
func twice(n: i64): i64 {
    assert(n * 2 > n${low})
    return n * 2
}
@ensures(r => r >= 0)
func open(n: i64): i64 {
    assert(n >= 0)
    return n
}
func main() { print(twice(3) + open(4)) }
`;
        const made = await run(kon, ['build', write('proved.kon', text('')), '-o', path.join(work, 'proved.exe'), '--prove']);
        assert.match(made.output, /2 of 2 functions that promise something proved/);
        // The `*` and the `+` are asked too, whether they go past the end of `i64`; the bounds of `n` say no.
        const checks = async low => JSON.parse((await run(kon, ['ai-prove', write('asked.kon', text(low)), 'twice'])).output).results[0].checks;
        assert.deepEqual([await checks(''), await checks(' + 1')], [{ total: 3, never_trap: 3 }, { total: 4, never_trap: 3 }]);
        // Whatever bytes a decoder is given, an `assert` in it holds, or the build says that it may not.
        const decoder = async least => (await run(kon, ['build', write('decoder.kon', `pub func second(bytes: view List<u8>): u64 {
    if bytes.length < 2 { return 0 }
    assert(bytes.length > ${least} && bytes[0] as u64 + 1 > 0)
    return bytes[1] as u64
}
func main() { print(second(list[1, 2])) }
`), '-o', path.join(work, 'decoder.exe'), '--prove=decoder'])).output;
        assert.match(await decoder(1), /1 of 1 decoders proved never to stop/);
        const open = await decoder(2);
        assert.match(open, /K2-PROVE-002: second may stop: a contract may be broken at .*decoder\.kon:3/);
        assert.ok(!open.includes('kon.assert'), open);
    });
    job('the formatter and the editor', async () => {
        const sloppy = write('sloppy.kon', 'func main() {\n    let n=3\n    assert( n==3&&n<4 )\n}\n');
        await run(kon, ['fmt', sloppy]);
        assert.equal(fs.readFileSync(sloppy, 'utf8').replace(/\r/g, '').split('\n')[2], '    assert(n == 3 && n < 4)');
        const text = 'func half(n: i64): i64 { return n / 2 }\nfunc main() {\n    let life = 7\n    assert(half(life) == 3)\n    print(life)\n}\n';
        const file = write('names.kon', text);
        const { answers, diagnostics } = session(kon, env, file, text, [['references', 2, 8], ['rename', 2, 8, 'left'], ['definition', 3, 12], ['hover', 3, 17]]);
        assert.deepEqual(diagnostics, []);
        const starts = found => found.map(item => [item.range.start.line, item.range.start.character]);
        assert.deepEqual(starts(answers[0]), [[2, 8], [3, 16], [4, 10]]);
        assert.deepEqual(starts(answers[1].documentChanges[0].edits), [[2, 8], [3, 16], [4, 10]]);
        assert.deepEqual(starts(answers[2]), [[0, 5]]);
        assert.match(JSON.stringify(answers[3]), /"i64"/);
        const wrong = session(kon, env, write('wrong.kon', 'func main() {\n    assert(3)\n}\n'), 'func main() {\n    assert(3)\n}\n', []);
        assert.equal(wrong.diagnostics.length, 1);
        assert.match(wrong.diagnostics[0].message, /expected `bool`/);
    });
    const says_ = (exe, n, name, line, it, before) => says(exe, n, name, line, it.text, it.lines, before);
};
