'use strict';
// Random functions full of loops: how often their bodies run must stay below the steps that `kon check --costs` gives
// (spec 26.77). Each round of a loop is at least one step, so a bound that is passed is a wrong one, whatever the
// program means. The loops count up, down, by halves, by `n - at >= 16`, over ranges and lists, with breaks, continues,
// arithmetic that wraps, and counters handed to other functions; the inputs hold the ends of every integer type.
// Afterwards the same comparison has to find a bound that is made one twentieth of what it is.
// spec: 26.77/rounds
// usage: node v2/compiler/tests/costs_fuzz.js KON CLANG [SEED] [PROGRAMS]
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, seedArg = '5940', programsArg = '6'] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/costs_fuzz.js KON CLANG [SEED] [PROGRAMS]');
const kon = path.resolve(konArg), clang = path.resolve(clangArg);
const target = process.env.KON_TEST_DIR || path.join(root, 'target');
fs.mkdirSync(target, { recursive: true });
const work = fs.mkdtempSync(path.join(target, 'costs-fuzz-'));
const Cap = 4000, Functions = 60, Runs = 12;
const widths = { u64: 64n, u32: 32n, i64: 64n, i32: 32n, u8: 8n, u16: 16n };

function generator(seed) {
    let state = BigInt(seed) * 0x9e3779b97f4a7c15n + 1n;
    const mask = (1n << 64n) - 1n;
    return below => {
        state = (state + 0x9e3779b97f4a7c15n) & mask;
        let z = state;
        z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & mask;
        z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & mask;
        return Number((z ^ (z >> 31n)) % BigInt(below));
    };
}

class Program {
    constructor(next, index, type, before) {
        Object.assign(this, { next, index, type, before, names: 0, fixed: ['a', 'b'], budget: 3 + next(12) });
        this.places = ['v0', 'v1', 'v2'];
        this.wide = type === 'u64';
    }
    pick(...all) { return all[this.next(all.length)]; }
    chance(percent) { return this.next(100) < percent; }
    fresh() { return ++this.names; }
    literal() { return this.pick('0', '1', '1', '2', '3', '4', '8', '10', '16', '100'); }
    length() { return this.wide ? this.pick('xs.length', 'out.length') : `(xs.length as ${this.type})`; }
    atom() {
        const x = this.next(100);
        return x < 45 ? this.pick(...this.places) : x < 65 ? this.pick(...this.fixed) : x < 80 ? this.length() : this.literal();
    }
    value(depth = 2) {
        const x = this.next(100), more = () => this.value(depth - 1);
        if (depth === 0 || x < 45) return this.atom();
        if (x < 60) return `(${more()} + ${more()})`;
        if (x < 72) return `(${more()} - ${more()})`;
        if (x < 78) return `(${more()} * ${this.literal()})`;
        if (x < 86) return `(${more()} / ${this.pick('2', '3', '8')})`;
        if (x < 92) return `(${more()} % ${this.pick('2', '5', '16')})`;
        return this.type[0] === 'u' ? this.pick(`(${more()} >> 1)`, `(${more()} & 15)`) : this.atom();
    }
    compared() {
        const x = this.next(100), v = this.pick(...this.places), w = this.value(1);
        if (x < 45) return `${v} < ${w}`;
        if (x < 52) return `${v} <= ${w}`;
        if (x < 62) return `${v} > ${this.pick('0', '0', this.literal(), w)}`;
        if (x < 67) return `${v} != 0`;
        if (x < 75) return `${v} + ${this.literal()} <= ${w}`;
        if (x < 82) return `${this.pick(...this.fixed, ...this.places, this.length())} - ${v} >= ${this.literal()}`;
        if (x < 86) return `${v} >= ${this.literal()}`;
        if (x < 90 && this.wide) return `${this.pick(...this.places)} - ${v} > 1`;
        return `${w} ${this.pick('<', '>', '<=', '>=')} ${v}`;
    }
    condition() {
        const x = this.next(100);
        return x < 12 ? `${this.compared()} && ${this.compared()}` : x < 16 ? `${this.compared()} || ${this.compared()}` : this.compared();
    }
    change(v = this.pick(...this.places)) {
        const x = this.next(100), w = this.pick(...this.places), k = this.pick('1', '2', '8');
        if (x < 32) return `${v} += ${this.pick('1', '1', this.literal())}`;
        if (x < 42) return `${v} -= ${this.pick('1', this.literal())}`;
        if (x < 50) return `if ${v} >= ${k} { ${v} -= ${k} }`;
        if (x < 55) return `${v} = ${v} / 2`;
        if (x < 60) return `${v} = ${v} ${this.pick('* 2', '<< 1', '<< 8')}`;
        if (x < 65) return `if ${v} <= ${w} { ${v} = ${w} - ${v} }`;
        if (x < 70) return `${v} = ${w} + ${this.literal()}`;
        return `${v} = ${this.value()}`;
    }
    tick() { return ['ticks += 1', `if ticks > ${Cap} { return 0 }`]; }
    block(depth, loop) {
        const out = [];
        for (let i = this.next(3); i >= 0; i--) out.push(...this.statement(depth, loop));
        return out;
    }
    around(head, body) { return [`${head} {`, ...body.map(l => '    ' + l), '}']; }
    // A loop whose variable the body may read.
    over(name, head, depth) {
        this.fixed.push(name);
        const out = this.around(head, [...this.tick(), ...this.block(depth - 1, true)]);
        this.fixed.pop();
        return out;
    }
    statement(depth, loop) {
        const x = this.next(100);
        if (--this.budget <= 0 || depth === 0 || x < 34) return [this.change()];
        if (x < 48) {
            const out = this.around(`if ${this.condition()}`, this.block(depth - 1, loop));
            return this.chance(50) ? [...out.slice(0, -1), ...this.around('} else', this.block(depth - 1, loop))] : out;
        }
        if (x < 52 && loop) return [`if ${this.condition()} { ${this.pick('break', 'continue')} }`];
        if (x < 56 && this.wide) return [`out.add(${this.value()})`];
        if (x < 59) return [`let g${this.fresh()} = out.pop()`];
        if (x < 64 && this.before.length) return [`let r${this.fresh()} = ${this.pick(...this.before)}(${this.value(1)}, ${this.value(1)}, xs, edit ${this.pick(...this.places)}, edit ticks)`];
        if (x < 74) {
            const name = `i${this.fresh()}`, low = this.pick('0', '0', '0', this.atom()), high = this.value();
            return this.over(name, `for ${name} in ${low}..${/[a-z]/.test(high) ? high : `(${high} as ${this.type})`}`, depth);
        }
        if (x < 79 && this.wide) { const name = `x${this.fresh()}`; return this.over(name, `for ${name} in xs`, depth); }
        if (x < 82) return this.around('while out.length > 0', [...this.tick(), ...(this.chance(50) ? this.block(depth - 1, true) : []), `let g${this.fresh()} = out.pop()`]);
        if (x < 86 && this.wide) return this.search();
        return this.counted(depth);
    }
    // A search between two places, which halves what is between them.
    search() {
        const at = this.next(3), low = this.places[at], high = this.places[(at + 1 + this.next(2)) % 3], middle = `m${this.fresh()}`, apart = this.chance(40);
        return [...(this.chance(80) ? [`${low} = ${this.pick('0', '0', this.atom())}`] : []),
            ...this.around(apart ? `while ${high} - ${low} > 1` : `while ${low} < ${high}`, [...this.tick(),
                `let ${middle} = ${this.pick(`(${low} + ${high}) / 2`, `${low} + (${high} - ${low}) / 2`)}`,
                `if ${this.condition()} { ${low} = ${middle}${apart ? '' : ' + 1'} } else { ${high} = ${middle} }`])];
    }
    // A `while` with, most of the time, a step of its own.
    counted(depth) {
        const y = this.next(100), v = this.pick(...this.places), begin = [];
        let head, step;
        if (y < 50) {
            if (this.chance(70)) begin.push(`${v} = ${this.pick('0', '1', this.atom())}`);
            head = `${v} ${this.pick('<', '<', '<', '<=')} ${this.value(1)}`;
            step = `${v} += ${this.pick('1', '1', '1', '2', '4', this.atom())}`;
        } else if (y < 60) {
            const k = this.pick('2', '4', '8');
            begin.push(`${v} = 0`);
            head = `${v} + ${k} <= ${this.atom()}`;
            step = `${v} += ${k}`;
        } else if (y < 68) {
            head = `${v} > 0`;
            step = `${v} = ${this.pick(`${v} / 2`, `${v} - 1`, `(${v} - 1) / 2`, `${v} >> ${this.pick('1', '3', '8', '32')}`)}`;
        } else if (y < 76) {
            const k = this.pick('1', '4', '16');
            begin.push(`${v} = ${this.pick('0', '0', k)}`);
            head = `${this.pick(...this.fixed, this.length())} - ${v} >= ${k}`;
            step = `${v} += ${k}`;
        } else if (y < 82) {
            begin.push(`${v} = ${this.pick('1', '0')}`);
            head = `${v} < ${this.pick(this.atom(), this.literal(), `(${this.atom()} / 8)`)}`;
            step = `${v} = ${v} ${this.pick('* 2', '* 2', '* 3', '* 16', '<< 1', '<< 4', '<< 8')}`;
        } else {
            head = this.condition();
            step = this.change(v);
        }
        if (this.chance(20)) head += ` && ${this.compared()}`;
        const body = this.chance(75) ? this.block(depth - 1, true) : [];
        return [...begin, ...this.around(`while ${head}`, [...this.tick(), ...(this.chance(30) ? [step, ...body] : [...body, step])])];
    }
    text() {
        const out = ['    var out: List<u64> = list[]', ...this.places.map(v => `    var ${v}: ${this.type} = ${this.pick('0', '1', 'a', 'b', this.literal(), 'far')}`)];
        for (let i = this.next(3); i >= 0; i--) out.push(...this.statement(3, false).map(l => '    ' + l));
        if (this.chance(40)) out.push(`    far = ${this.pick(...this.places)}`);
        if (this.chance(30)) out.push('    far += 1');
        return [`@wraps\nfunc f${this.index}(a: ${this.type}, b: ${this.type}, xs: view List<u64>, far: edit ${this.type}, ticks: edit u64): u64 {`, ...out, '    return out.length', '}'];
    }
}

const lists = [[], [7n], [3n, 0n, 5n, 2n, 9n], [(1n << 64n) - 1n, 1n, 1n << 63n, 4n, 0n, 12n, 12n, 13n]];
function values(type) {
    const signed = type[0] === 'i', top = 1n << (widths[type] - (signed ? 1n : 0n));
    const all = [0n, 1n, 2n, 3n, 5n, 9n, 17n, 40n, 100n, top - 1n, top - 2n, top / 2n];
    return signed ? [...all, -1n, -5n, -top] : all;
}
const written = v => v >= 0n ? String(v) : `(0 - ${-v - 1n} - 1)`;
// The bound for one run. A number below zero is no size.
function limit(bound, run) {
    const size = name => {
        const of = { a: run.a, b: run.b, far: run.far, 'xs.length': BigInt(lists[run.list].length), 'each(xs)': lists[run.list].reduce((x, y) => x > y ? x : y, 0n) };
        assert.ok(name in of, `${bound}: ${name}?`);
        return of[name] > 0n ? of[name] : 0n;
    };
    return bound.split(' + ').reduce((sum, product) => sum + product.split(' * ').reduce((all, factor) => {
        if (/^\d+$/.test(factor)) return all * BigInt(factor);
        if (factor === '(very many)') return all * 10n ** 30n;
        const log = /^log\((.*)\)$/.exec(factor);
        if (!log) return all * size(factor);
        const inner = size(log[1]);
        return all * BigInt(inner === 0n ? 0 : inner.toString(2).length);
    }, 1n), 0n);
}
function start(exe, args) {
    const made = spawnSync(exe, args, { cwd: root, env: { ...process.env, KON_CC: clang }, encoding: 'utf8', timeout: 180000, maxBuffer: 1 << 26, windowsHide: true });
    assert.ifError(made.error);
    assert.equal(made.status, 0, `${path.basename(exe)} ${args[0] ?? ''}: ${(made.stdout + made.stderr).slice(0, 600)}`);
    return made.stdout.replace(/\r\n/g, '\n');
}

let bounded = 0, functions = 0, compared = 0, tighter = 0;
const failed = [];
for (let seed = Number(seedArg); seed < Number(seedArg) + Number(programsArg); seed++) {
    const next = generator(seed), source = [], main = lists.map((l, i) => `    let l${i}: List<u64> = list[${l.join(', ')}]`), runs = [], byType = {};
    for (let index = 0; index < Functions; index++) {
        const type = ['u64', 'u64', 'u64', 'u64', 'u64', 'u64', 'u32', 'i64', 'i32', 'u8', 'u16'][next(11)], before = byType[type] ??= [];
        source.push(...new Program(next, index, type, before).text());
        before.push(`f${index}`);
        for (let i = 0; i < Runs; i++) {
            const all = values(type), one = { index, a: all[next(all.length)], b: all[next(all.length)], far: all[next(all.length)], list: next(4) };
            source.push(`func c${runs.length}(l: view List<u64>) {`, '    var ticks: u64 = 0', `    var far: ${type} = ${written(one.far)}`,
                `    let a: ${type} = ${written(one.a)}`, `    let b: ${type} = ${written(one.b)}`, `    let r = f${index}(a, b, l, edit far, edit ticks)`, '    print("{ticks}")', '}');
            main.push(`    c${runs.length}(view l${one.list})`);
            runs.push(one);
        }
    }
    const file = path.join(work, `s${seed}.kon`), exe = path.join(work, `s${seed}.exe`);
    fs.writeFileSync(file, [...source, 'func main() {', ...main, '}'].join('\n') + '\n');
    const bounds = {};
    for (const [, index, steps] of start(kon, ['check', file, '--costs']).matchAll(/^f(\d+) at .*\n  steps (.*)$/gm)) bounds[index] = steps;
    start(kon, ['build', file, '-o', exe, '--kon-opt']);
    const ticks = start(exe, []).trim().split('\n').map(BigInt);
    assert.equal(ticks.length, runs.length);
    functions += Functions;
    bounded += Object.values(bounds).filter(b => !b.startsWith('unknown')).length;
    runs.forEach((one, i) => {
        const bound = bounds[one.index];
        assert.ok(bound, `f${one.index} is not listed`);
        if (bound.startsWith('unknown')) return;
        compared++;
        const most = limit(bound, one);
        if (ticks[i] > most) failed.push(`seed ${seed}, f${one.index}(${one.a}, ${one.b}, list ${one.list}, ${one.far}): ${ticks[i]} rounds, ${most} steps (${bound})`);
        if (ticks[i] * 20n > most) tighter++;
    });
}
if (failed.length) {
    console.error(`AssertionError: ${failed.length} runs pass their bound\n${failed.slice(0, 8).join('\n')}\nprograms: ${work}`);
    process.exit(1);
}
fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
assert.ok(bounded * 3 > functions, `only ${bounded} of ${functions} functions have a bound`);
assert.ok(tighter > 0, 'a bound of one twentieth would pass too');
console.log(`costs fuzz: ${compared} runs of ${bounded} functions with a bound (of ${functions}) stay below it; a twentieth of it is passed ${tighter} times: PASS`);
