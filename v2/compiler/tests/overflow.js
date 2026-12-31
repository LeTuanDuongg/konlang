'use strict';
// spec: 1.4/kon-build-check-overflow-in-every-kind
// `--check-overflow` (spec 1.4, docs/v3/performance/OVERFLOW_CHECKS.md): + - * and unary minus stop the program where the
// result does not fit its type.
//  1. Every whole type, operation and place to put the result, at each edge of the type and at random numbers: the program
//     stops exactly where the number arithmetic has does not fit, says so with the line, and is right everywhere else. Built
//     by Konpiler with and without inlining, and by clang. A build with `--no-check-overflow` wraps, as spec 1.4 says.
//  2. `@wraps` and a build with `--no-check-overflow` have no check. Each build here says which it is, so that nothing
//     changes with the default (overflow_words.js asks what that is).
//  3. What ranges prove has no check left (fixtures/overflow/proved.kon), and what they nearly prove keeps it (kept.kon).
//     The interpreter says of the graphs what the program does.
//  4. z3 proves the simplified graphs, and refutes the ones a planted fault broke.
//  5. The builds that cannot have the switch say so.
//  6. Bugs the switch found in std stay mended.
//  7. The hashes Kon writes itself wrap with the switch too; so do a method of a `@generator` and the closures of a function
//     that say so, and what `@schedule`, `@multi`, `@parallel_pure` and `@diff` make of such a function.
// usage: node v2/compiler/tests/overflow.js KON CLANG [--z3 Z3] [SEED [PART…]]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const words = process.argv.slice(2), z3 = words.indexOf('--z3');
if (z3 >= 0) process.env.KON_Z3 = path.resolve(words.splice(z3, 2)[1]);
const [konArg, clangArg, seedArg, ...only] = words;
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/overflow.js KON CLANG [--z3 Z3] [SEED [PART…]]');
const kon = path.resolve(konArg);
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/overflow-'));

const types = ['u8', 'u16', 'u32', 'u64', 'i8', 'i16', 'i32', 'i64'];
const ops = { add: '+', sub: '-', mul: '*' };
const bits = t => BigInt(t.slice(1));
const least = t => t[0] === 'i' ? -(1n << (bits(t) - 1n)) : 0n;
const most = t => t[0] === 'i' ? (1n << (bits(t) - 1n)) - 1n : (1n << bits(t)) - 1n;
const fits = (t, n) => n >= least(t) && n <= most(t);
// As the program prints it: the value `as u64`.
const shown = (t, n) => BigInt.asUintN(64, t[0] === 'i' ? BigInt.asIntN(Number(bits(t)), n) : BigInt.asUintN(Number(bits(t)), n)).toString();
const below64 = n => BigInt.asUintN(64, n);
const exact = { add: (a, b) => a + b, sub: (a, b) => a - b, mul: (a, b) => a * b, neg: a => -a };

// ---------- the program ----------

let text = 'import "std/text.kon" as text\n\nstruct Holder {\n' + types.map(t => `    v${t}: ${t}`).join('\n') + '\n}\n';
const calls = [];
const constant = { u8: 7, u16: 300, u32: 70000, u64: 5000000000, i8: -7, i16: 300, i32: -70000, i64: 5000000000 };
for (const t of types) {
    for (const [name, op] of Object.entries(ops)) {
        const add = (shape, body, fixed) => { text += body; calls.push({ name: `${shape}_${name}_${t}`, t, op: name, shape, fixed }); };
        add('plain', `func plain_${name}_${t}(a: ${t}, b: ${t}): ${t} { return a ${op} b }\n`);
        add('own', `func own_${name}_${t}(a: ${t}, b: ${t}): ${t} {\n    var x = a\n    x ${op}= b\n    return x\n}\n`);
        add('field', `func into_${name}_${t}(h: edit Holder, b: ${t}) { h.v${t} ${op}= b }\nfunc field_${name}_${t}(a: ${t}, b: ${t}): ${t} {\n    var h = Holder { ${types.map(o => `v${o}: ${o === t ? 'a' : 0}`).join(', ')} }\n    into_${name}_${t}(edit h, b)\n    return h.v${t}\n}\n`);
        add('item', `func item_${name}_${t}(a: ${t}, b: ${t}): ${t} {\n    var xs: List<${t}> = list[a, b]\n    xs[0] ${op}= xs[1]\n    return xs[0]\n}\n`);
        // Used in the block that makes it, and compared after.
        add('twice', `func twice_${name}_${t}(a: ${t}, b: ${t}): ${t} {\n    let x = a ${op} b\n    if x > b { return x }\n    return x\n}\n`);
        add('same', `func same_${name}_${t}(a: ${t}, b: ${t}): ${t} {\n    if b > 100 { return a ${op} a }\n    return b ${op} b\n}\n`);
        add('fixed', `func fixed_${name}_${t}(a: ${t}, b: ${t}): ${t} { return a ${op} (${constant[t]}) }\n`, BigInt(constant[t]));
        add('one', `func one_${name}_${t}(a: ${t}, b: ${t}): ${t} { return a ${op} 1 }\n`, 1n);
        add('eight', `func eight_${name}_${t}(a: ${t}, b: ${t}): ${t} { return a ${op} 8 }\n`, 8n);
        add('wraps', `@wraps\nfunc wraps_${name}_${t}(a: ${t}, b: ${t}): ${t} { return a ${op} b }\n`);
    }
    if (t[0] === 'i') {
        text += `func plain_neg_${t}(a: ${t}, b: ${t}): ${t} { return -a }\n`;
        calls.push({ name: `plain_neg_${t}`, t, op: 'neg', shape: 'plain' });
    }
}
text += `// The digits of argument \`at\`, a number as u64.
func number(at: i32): u64 {
    let given = text.argument(at)
    if given.isNone() { return 0 }
    let word = (take given).unwrap()
    var out: u64 = 0
    for i in 0..word.byteLength { out = shifted(out, word.byte(i)) }
    return out
}
@wraps
func shifted(out: u64, digit: u8): u64 { return out * 10 + (digit as u64) - 48 }
func call(which: u64, a: u64, b: u64): u64 {
${calls.map((c, i) => `    if which == ${i} { return ${c.name}(a as ${c.t}, b as ${c.t}) as u64 }`).join('\n')}
    return 0
}
func main(): i32 {
    // Three arguments a calculation.
    var at: i32 = 1
    while text.argument(at).isSome() {
        let which = number(at)
        let a = number(at + 1)
        let b = number(at + 2)
        let out = call(which, a, b)
        print("{out}")
        at += 3
    }
    return 0
}
`;
const source = path.join(work, 'every.kon');
fs.writeFileSync(source, text);
const lines = text.split('\n');

// ---------- running ----------

const env = { ...process.env, KON_CC: path.resolve(clangArg) };
function build(from, name, flags, more = {}) {
    const exe = path.join(work, name + '.exe');
    const r = spawnSync(kon, ['build', from, '-o', exe, ...flags], { cwd: work, env: { ...env, ...more }, encoding: 'utf8', windowsHide: true, timeout: 600000 });
    assert.equal(r.status, 0, `${name}: ${r.stdout}${r.stderr}`);
    return exe;
}
const run = (exe, args = []) => new Promise((done, fail) => {
    const child = spawn(exe, args, { cwd: work, windowsHide: true });
    let out = '', err = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', fail);
    child.on('close', status => done({ status, out, err }));
});
// The same without waiting, for builds that spend their time in z3.
const buildBeside = (from, name, flags, more) => new Promise((done, fail) => {
    const child = spawn(kon, ['build', from, '-o', path.join(work, name + '.exe'), ...flags], { cwd: work, env: { ...env, ...more }, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.on('error', fail);
    child.on('close', status => status === 0 ? done() : fail(new Error(`${name}: ${out}`)));
});
async function all(jobs, one) {
    let next = 0;
    const workers = Array.from({ length: Math.max(2, Math.min(8, os.cpus().length >> 1)) }, async () => { while (next < jobs.length) await one(jobs[next++]); });
    await Promise.all(workers);
}

// A small generator, so that a seed gives the same numbers.
let state = BigInt(seedArg ?? 10900) * 6364136223846793005n + 1n;
const random = () => {
    state = BigInt.asUintN(64, state * 6364136223846793005n + 1442695040888963407n);
    return state >> 11n;
};
const pick = list => list[Number(random() % BigInt(list.length))];
// The pairs a function is asked: at each edge, one inside it and one past it, and some of any size.
function pairs(c) {
    const { t, op, fixed } = c;
    const low = least(t), high = most(t), out = [];
    const add = (a, b) => { if (fits(t, a) && fits(t, b)) out.push([a, b]); };
    const seconds = fixed !== undefined ? [fixed] : [1n, 2n, 7n, 100n, 101n, high, high / 2n, low, low / 2n, -1n, 0n, 3037000500n, 4294967296n, 65536n].filter(b => fits(t, b));
    const chosen = fixed !== undefined ? [fixed] : [seconds[0], pick(seconds), pick(seconds), pick(seconds)];
    for (const b of chosen) {
        for (const edge of [low, high]) {
            let a;
            if (op === 'add') a = edge - b;
            else if (op === 'sub') a = edge + b;
            else if (op === 'neg') a = -edge;
            else if (b === 0n) a = edge;
            else a = edge / b;
            for (const by of [-1n, 0n, 1n]) add(a + by, b);
        }
        add(0n, b); add(b, b); add(low, b); add(high, b);
    }
    for (let i = 0; i < 3; i++) {
        const any = () => BigInt.asUintN(64, random() * 2305843009213693973n) >> (random() % 64n);
        const b = fixed ?? any() % (high - low + 1n) + low;
        add(any() % (high - low + 1n) + low, b);
    }
    return out;
}
const answer = (c, a, b) => c.shape === 'same' ? (b > 100n ? exact[c.op](a, a) : exact[c.op](b, b)) : exact[c.op](a, c.fixed ?? b);

async function compare(name, exe, stops, turn) {
    // What goes on is asked many at a time; what stops, one program each.
    const jobs = [];
    let batch = [], going = 0, stopped = 0;
    calls.forEach((c, which) => {
        let past = 0;
        for (const [a, b] of asked[which]) {
            const n = answer(c, a, b);
            const one = { c, a, b, n, args: [which, BigInt.asUintN(64, a), BigInt.asUintN(64, b)].map(String) };
            if (stops && c.shape !== 'wraps' && !fits(c.t, n)) {
                // Two of each function, others in every build.
                if ((past++ + turn * 2) % 8 < 2) jobs.push([one]);
                continue;
            }
            going++;
            batch.push(one);
            if (batch.length === 200) { jobs.push(batch); batch = []; }
        }
    });
    if (batch.length) jobs.push(batch);
    await all(jobs, async job => {
        const got = await run(exe, job.flatMap(x => x.args));
        const { c, a, b, n } = job[0];
        if (!stops || c.shape === 'wraps' || fits(c.t, n)) {
            const said = got.out.split(/\r?\n/);
            job.forEach((x, i) => assert.equal(said[i], shown(x.c.t, x.n), `${name}: ${x.c.name}(${x.a}, ${x.b}) ${got.err}`));
            assert.equal(got.status, 0, name);
            return;
        }
        stopped++;
        const what = `${name}: ${c.name}(${a}, ${b})`;
        assert.notEqual(got.status, 0, `${what} is ${n} and went on with ${got.out}`);
        // A --release program says nothing but stops.
        if (stops !== 'says') return;
        const said = /trap: integer overflow at every\.kon:(\d+)/.exec(got.err);
        assert.ok(said, `${what}: ${got.err}`);
        const wanted = c.shape === 'field' ? `func into_${c.op}_${c.t}(` : `func ${c.name}(`;
        const first = lines.findIndex(l => l.startsWith(wanted)) + 1;
        assert.ok(+said[1] >= first && +said[1] <= first + 3, `${what}: line ${said[1]}, not from ${first} on`);
    });
    console.log(`${name}: ${going} calculations are right, ${stopped} whose result does not fit stop: PASS`);
}
const asked = calls.map(pairs);

// ---------- what is left of the checks ----------

const fixture = name => path.join(root, `v2/compiler/tests/fixtures/overflow/${name}.kon`);
const OFF = '--no-check-overflow';
const apart = { KON_OPT_INLINE: '0', KON_OPT_CHECK: '1', KON_RA_CHECK: '1' };
// Of each function of a fixture, how many branches of its optimized graph lead to a trap.
function checksOf(name, flags) {
    const graph = path.join(work, `${name}.graph`);
    build(fixture(name), `${name}-graph`, ['--kon-opt', ...flags], { ...apart, KON_OPT_GRAPH: graph });
    // The image's functions are numbered as the source has them, one after another; those of a module may come before.
    const names = [...fs.readFileSync(fixture(name), 'utf8').matchAll(/^(?:pub )?func (\w+)/gm)].map(m => m[1]);
    const lines = fs.readFileSync(graph, 'utf8').split(/\r?\n/), numbers = new Set();
    for (const line of lines) { const m = /^function \d+ @f(\d+)$/.exec(line); if (m) numbers.add(+m[1]); }
    const first = [...numbers].sort((a, b) => a - b).find(n => names.every((_, k) => numbers.has(n + k)));
    assert.ok(first, `${name}.kon: its ${names.length} functions are not in the graph one after another`);
    const out = {};
    let at;
    for (const line of lines) {
        if (line.startsWith('function ')) {
            at = names[(/ @f(\d+)$/.exec(line)?.[1] ?? 0) - first];
            if (at) out[at] = 0;
        } else if (at && line.endsWith(' check')) out[at]++;
    }
    return out;
}
async function proofs() {
    const said = {};
    for (const [name, wanted] of [['proved', () => 0], ['kept', f => +(/^kept(\d)/.exec(f)?.[1] ?? 0)]]) {
        const without = checksOf(name, [OFF]), having = checksOf(name, ['--check-overflow']);
        let count = 0;
        for (const f of Object.keys(having)) {
            if (f === 'main') continue;
            assert.equal(having[f] - without[f], wanted(f), `${name}.kon, ${f}: checks of overflow left`);
            count++;
        }
        said[name] = count;
    }
    console.log(`${said.proved} functions whose arithmetic is proved to fit have no check, ${said.kept} that are nearly proved keep theirs: PASS`);
    // What is proved is right in every build, and the interpreter says the same of the graphs before and after the passes.
    const runs = path.join(work, 'proved.run');
    const expected = await run(build(fixture('proved'), 'proved-fast', ['--fast-dev', OFF]));
    assert.equal(expected.status, 0, expected.err);
    for (const [name, flags, more] of [['on', ['--kon-opt', '--check-overflow'], { KON_SSA_RUN: runs }], ['apart', ['--kon-opt', '--check-overflow'], apart], ['clang', ['--release', '--check-overflow'], {}], ['quick', ['--fast-dev', '--check-overflow'], {}]])
        assert.deepEqual(await run(build(fixture('proved'), `proved-${name}`, flags, more)), expected, name);
    for (const end of [runs, runs + '.opt']) assert.equal(fs.readFileSync(end, 'utf8').trim(), `${expected.out.trim()}\n--end exit 0`, end);
    console.log('what is proved prints the same in five builds and in the interpreter: PASS');
    // Each function of kept.kon with numbers that need its check.
    const max = 2n ** 64n - 1n;
    const needs = [[max, max], [5n, 4n], [18446744073709551n, 0n], [BigInt.asUintN(64, -46341n), 0n], [2n ** 31n, 0n], [65535n, 65535n], [max, max], [max, 0n], [2n ** 63n, 2n ** 63n - 1n]];
    const kept = build(fixture('kept'), 'kept', ['--kon-opt', '--check-overflow']);
    for (const [which, pair] of needs.entries()) {
        const got = await run(kept, [which, ...pair].map(String));
        assert.match(got.err, /^trap: integer overflow at kept\.kon:\d+\r?\n  [^\n]* does not fit [iu]\d+[^\n]*\n  kept1/, `kept.kon ${which}: ${got.out}${got.err}`);
        const fine = await run(kept, [String(which), '3', '2']);
        assert.equal(fine.status, which === 1 ? fine.status : 0, `kept.kon ${which}: ${fine.err}`);
    }
    console.log(`${needs.length} of the nearly proved stop where they do not fit: PASS`);
}
// The functions of a fixture alone, so that z3 has nothing else to prove, and for proved.kon without the three whose
// products and remainders of 64 bits are past it.
function short(name) {
    const whole = fs.readFileSync(fixture(name), 'utf8').replace(/pub func (madeOfPart|madeOfShift|madeOfSigned)\(.*\n/g, '');
    const file = path.join(work, `${name}.kon`);
    const functions = name === 'proved' ? whole.slice(0, whole.indexOf('func main()')) + 'func main(): i32 { return 0 }\n' :
        whole.slice(0, whole.indexOf('@wraps')).replace(/import .*/, '') + 'func main(): i32 {\n    var xs: List<u64> = list[]\n    for i in 0..3 { xs.add(18446744073709551615 * ((i > 0) as u64)) }\n    return (call(xs[0], xs[1], xs[2]) & 127) as i32\n}\n';
    fs.writeFileSync(file, functions);
    return file;
}
async function validated() {
    for (const [name, fault] of [['proved', '0'], ['kept', '46']]) {
        const log = path.join(work, `validate-${name}.log`), from = short(name);
        const flags = ['--check-overflow', '--no-debug-traps'], pass = { KON_DCE: '0', KON_OPT_INLINE: '0', KON_OPT_VALIDATE_PASS: 'simplify', KON_OPT_FAULT: fault };
        build(from, `validated-${name}`, ['--kon-opt-validate', ...flags], { ...pass, KON_OPT_VALIDATE_LOG: log });
        const said = fs.readFileSync(log, 'utf8').trim().split(/\r?\n/).map(l => JSON.parse(l)).filter(l => l.why !== 'unchanged');
        const bad = said.filter(l => l.status === 'refuted'), proved = said.filter(l => l.status === 'proved').length;
        if (fault === '0') {
            assert.equal(bad.length, 0, JSON.stringify(bad));
            assert.ok(proved >= 16 && proved === said.length, `${proved} of ${said.length} proved: ${JSON.stringify(said.filter(l => l.status !== 'proved'))}`);
            console.log(`z3 proves ${proved} of ${said.length} simplified graphs with their checks, and refutes none: PASS`);
        } else {
            assert.ok(bad.length > 0, JSON.stringify(said));
            const right = await run(build(from, 'right', ['--kon-opt', ...flags], { KON_OPT_INLINE: '0' }));
            const wrong = await run(build(from, 'broken', ['--kon-opt', ...flags], { ...pass, KON_OPT_VALIDATE: '1', KON_OPT_FAULT_KEEP: '1' }));
            assert.ok(right.status !== 0 && wrong.status === 0, `${right.status} ${wrong.status}`);
            console.log(`planted fault ${fault} is refuted ${bad.length} times; kept unchecked, the program goes on past its overflow: PASS`);
        }
    }
}
// Loops whose sums are asked about once in front (fits_v2.kon), and sums that go several rounds at a time with their checks
// (loops_v2.kon): where the last number just fits they go on, where it is one too many they stop, wherever in the round.
async function loops() {
    const top = 2n ** 64n - 1n, in64 = n => n >= 0n && n <= top, to = n => Array.from({ length: Number(n) }, (_, i) => BigInt(i));
    // Every number a round makes that has to fit, and what it gives.
    const walk = (n, each) => { let out = 0n; for (const i of to(n)) { const made = each(i); if (!made.every(in64)) return null; out ^= made.at(-1) ?? 0n; } return out; };
    const adds = (type, both) => (n, at, x) => { let out = 0n, all_ = 0n; for (const i of to(n)) { out += i === at ? x : 1n; all_ += out; if (!fits(type, out) || both && !fits(type, all_)) return null; } return both ? all_ : out; };
    // The same of rounds that read a list of `c` numbers, i * 7 + 1: { made, read }. 'outside' where a place is outside it first.
    const reads = (from, end, c, each) => {
        let out = 0n;
        for (let i = from; i < end; i++) {
            const { made, read } = each(i);
            for (const [k, at] of made.entries()) {
                if (!in64(at)) return null;
                if (read.includes(k)) { if (at >= c) return 'outside'; out ^= at * 7n + 1n; }
            }
        }
        return out;
    };
    const place = (a, n, c) => reads(0n, n, c, i => ({ made: [a + i], read: [0] }));
    const model = [
        (a, n) => walk(n, i => [a + i]), (a, n) => walk(n, i => [i + a, i + a + 3n]), (a, n) => walk(n, i => [i * 24n, i * 24n + a]), (y, w) => walk(w, x => [y * w, y * w + x]), (a, n) => walk(n, i => [a - i]),
        (a, n) => walk(n, i => i % 4n === 1n ? [a + i] : []), place,
        adds('u8'), adds('u32'), adds('u64'), (n, at, x) => adds('i64')(n, at, BigInt.asIntN(64, x)), adds('u32', true),
        (a, n, c) => reads(1n, n, c, i => ({ made: [a + i], read: [0] })), (a, n, c) => reads(0n, n + 9n, c, i => ({ made: [a + i], read: i < n ? [0] : [] })),
        (a, n, c) => reads(0n, n, c, i => ({ made: [a + 3n, a + 3n + i], read: [1] })), place];
    const names = ['past', 'ahead', 'steps', 'rows', 'down', 'some_', 'item', 'sumBytes', 'sumHalves', 'sumWords', 'sumSigned', 'sumBoth', 'later', 'early', 'inner', 'turned'], cases = [];
    const add = (which, a, b, c = 0n) => { cases.push({ which, args: [BigInt(which), a, b, c].map(String), out: model[which](a, b, c) }); };
    for (const n of [0n, 1n, 2n, 3n, 7n, 8n, 9n, 16n, 17n, 41n]) {
        for (const less of [-2n, -1n, 0n, 1n, 2n]) {
            for (const which of [0, 1, 5]) { const from = top - n + 1n - less - (which === 1 ? 3n : 0n); if (in64(from)) add(which, from, n); }
            const step = top - (n > 0n ? (n - 1n) * 24n : 0n) - less, row = n > 0n ? (top - n + 1n) / n - less : 5n, last = n - 1n + less;
            if (in64(step)) add(2, step, n);
            if (in64(row)) add(3, row, n);
            if (in64(last)) add(4, last, n);
        }
        for (const which of [0, 1, 2, 4, 5]) add(which, 1000n, n);
        add(3, 12n, n);
        // In a list of 60, and of fewer than there are rounds.
        for (const which of [6, 12, 13, 14, 15]) for (const c of [60n, n > 0n ? n - 1n : 0n]) for (const from of new Set([0n, 5n, c - n, c - n + 1n, c - n - 3n, c - n - 9n, top, top - 1n, top - 3n, top - n])) if (in64(from)) add(which, from, n, c);
        for (const [which, type] of [[7, 'u8'], [8, 'u32'], [9, 'u64'], [10, 'i64'], [11, 'u32']]) for (const at of new Set([0n, 1n, n / 2n, n - 2n, n - 1n])) if (at >= 0n && at < n) {
            // The number at `at` counts once in a sum, and once for each round after it in the sum of the sums.
            const often = which === 11 ? n - at : 1n, others = which === 11 ? n * (n + 1n) / 2n - often : n - 1n, whole = (most(type) - others) / often;
            for (const x of [whole - 1n, whole, whole + 1n]) if (x >= 0n && x <= most(type)) add(which, n, at, x);
            if (which === 10) for (const x of [-(2n ** 63n), -5n]) add(which, n, at, below64(x));
        }
    }
    const stops = c => c.out === null || c.out === 'outside', going = cases.filter(c => !stops(c)), stopping = cases.filter(stops);
    assert.ok(going.length > 300 && stopping.length > 150, `${going.length} ${stopping.length}`);
    // z3 gets an amount of work, not a time, so the proofs may run beside the programs.
    const proofs = process.env.KON_Z3 ? loopsProved(stopping) : null;
    for (const [name, flags, more] of [['loops', ['--kon-opt', '--check-overflow'], {}], ['loops-apart', ['--kon-opt', '--check-overflow'], { KON_OPT_INLINE: '0', KON_OPT_CHECK: '1', KON_RA_CHECK: '1' }], ['loops-quick', ['--fast-dev', '--check-overflow'], {}]]) {
        const exe = build(fixture('loops'), name, flags, more);
        const got = await run(exe, going.flatMap(c => c.args)), said = got.out.trim().split(/\r?\n/);
        going.forEach((c, i) => assert.equal(said[i], below64(c.out).toString(), `${name}: ${names[c.which]}(${c.args.slice(1)}) ${got.err}`));
        await all(stopping.filter((_, i) => name !== 'loops-quick' || i % 7 === 0), async c => {
            const one = await run(exe, c.args);
            assert.ok(one.status !== 0 && one.out === '' && (c.out === null ? /^trap: integer overflow at loops\.kon:\d+/ : /^trap: index out of bounds at loops\.kon:\d+/).test(one.err), `${name}: ${names[c.which]}(${c.args.slice(1)}) went on with ${one.out}${one.err}`);
        });
    }
    console.log(`${going.length} loops that just fit give what is exact, ${stopping.length} that do not stop: PASS`);
    await proofs;
}
// The three passes on those loops: z3 finds nothing wrong, and lets no result through that a planted fault broke.
async function loopsProved(stopping) {
    const whole = fs.readFileSync(fixture('loops'), 'utf8'), from = path.join(work, 'loops-short.kon');
    const calls = ['past(1, 2)', 'ahead(1, 2)', 'steps(1, 2)', 'rows(1, 2)', 'down(5, 2)', 'some_(1, 2)', 'item(0, 2, view w)', 'later(0, 2, view w)', 'early(0, 2, view w)', 'inner(0, 0, view w)', 'turned(0, 2, view w)', 'sumBytes(view b)', 'sumHalves(view h)', 'sumWords(view w)', 'sumSigned(view s)', 'sumBoth(view h)'];
    fs.writeFileSync(from, whole.slice(whole.indexOf('func past('), whole.indexOf('func number(')) +
        `func main() {\n    let b: List<u8> = list[1, 2]\n    let h: List<u32> = list[1, 2]\n    let w: List<u64> = list[1, 2]\n    let s: List<i64> = list[1, 2]\n${calls.map((c, i) => `    let x${i} = ${c}\n    print(x${i})\n`).join('')}}\n`);
    // Two of them take z3 three times the work a result gets otherwise.
    const flags = ['--check-overflow', '--no-debug-traps'], apart = { KON_DCE: '0', KON_OPT_INLINE: '0', KON_OPT_VALIDATE_BUDGET: '20000' }, said = [];
    const right = await run(build(from, 'loops-short', ['--fast-dev', ...flags]));
    assert.equal(right.status, 0, right.err);
    await all([['fits', '0'], ['drop', '0'], ['loops', '0'], ['fits', '45'], ['drop', '44'], ['loops', '28']], async ([pass, fault]) => {
        const log = path.join(work, `loops-${pass}-${fault}.log`);
        await buildBeside(from, `loops-${pass}-${fault}`, ['--kon-opt-validate', ...flags], { ...apart, KON_OPT_VALIDATE_PASS: pass, KON_OPT_FAULT: fault, KON_OPT_VALIDATE_LOG: log });
        assert.deepEqual(await run(path.join(work, `loops-${pass}-${fault}.exe`)), right, `${pass}, fault ${fault}: a broken result was kept`);
        const lines = fs.readFileSync(log, 'utf8').trim().split(/\r?\n/).map(l => JSON.parse(l)).filter(l => l.why !== 'unchanged');
        const proved = lines.filter(l => l.status === 'proved'), broken = lines.filter(l => l.fault && l.status !== 'proved');
        if (fault === '0') {
            assert.ok(proved.length >= 5 && lines.length - proved.length <= 2 && lines.every(l => l.status === 'proved' || l.status === 'timeout'), `${pass}: ${JSON.stringify(lines.filter(l => l.status !== 'proved'))}`);
            said.push(`${pass} ${proved.length} of ${lines.length}`);
        } else assert.ok(broken.length > 0, `${pass}, fault ${fault}: ${JSON.stringify(lines)}`);
    });
    // One question less in front, and nobody looks: a number that does not fit goes on.
    const wrong = build(fixture('loops'), 'loops-broken', ['--kon-opt', '--check-overflow'], { KON_OPT_INLINE: '0', KON_OPT_VALIDATE: '1', KON_OPT_VALIDATE_PASS: 'drop', KON_OPT_FAULT: '44', KON_OPT_FAULT_KEEP: '1' });
    let on = 0;
    await all(stopping.filter(c => c.which === 6 || c.which >= 12), async c => { if ((await run(wrong, c.args)).status === 0) on += 1; });
    assert.ok(on > 0, 'fault 44 kept unchecked changes nothing');
    console.log(`z3 proves the passes on them (${said.sort().join(', ')}), planted faults 28, 44 and 45 do not get through; with 44 unchecked ${on} go on where they have to stop: PASS`);
}
async function mended() {
    for (const flags of [['--kon-opt', OFF], ['--kon-opt', '--check-overflow'], ['--release', '--check-overflow']]) {
        const got = await run(build(fixture('font'), 'font', flags));
        // An A as it is; of a font without metrics, which moved the pen by the number in front of their table; without
        // contours, where the number in front of their list was taken for how many points there are.
        assert.deepEqual([got.status, got.out.replaceAll('\r', '')], [0, '600 71\n0 71\n600 0\n'], `${flags.join(' ')}: ${got.err}`);
    }
    console.log('two broken fonts that made std/font.kon wrap: PASS');
}
async function hashes() {
    const first = '1073228604323086481 1234656\n', words = [[], ['a'], ['a', 'b']];
    // The line that stops: the sum beside the hash, a closure that captures, one that does not. Those inside a function
    // with `@wraps` have run by then.
    const lines = [45, 32, 35], wrapped = ['5032704', '14278868556012762723', '14278868556012762723'];
    const off = build(fixture('hashes'), 'hashes-off', ['--kon-opt', OFF]), on = build(fixture('hashes'), 'hashes', ['--kon-opt', '--check-overflow']);
    const clang = build(fixture('hashes'), 'hashes-clang', ['--release', '--check-overflow']), quick = build(fixture('hashes'), 'hashes-quick', ['--fast-dev', '--check-overflow']);
    for (let i = 0; i < words.length; i++) {
        const plain = await run(off, words[i]);
        assert.deepEqual([plain.status, plain.out.replaceAll('\r', '')], [0, `${first}${wrapped[i]}\n`]);
        for (const exe of [on, quick]) {
            const checked = await run(exe, words[i]);
            assert.notEqual(checked.status, 0);
            assert.equal(checked.out.replaceAll('\r', ''), first);
            assert.match(checked.err, new RegExp(`integer overflow at .*hashes\\.kon:${lines[i]}\\b`));
        }
        // A --release program says nothing but stops.
        assert.notEqual((await run(clang, words[i])).status, 0);
    }
    console.log('the hashes Kon writes itself and what is inside a function with @wraps wrap, what stands beside them stops: PASS');
}
// `@schedule`, `@multi`, `@parallel_pure` and `@diff` move a function's arithmetic into functions of their own: `@wraps`
// goes with it, and without it each of them stops, but `@multi`: its lanes and shader would not, so it is refused.
async function made() {
    const text = fs.readFileSync(fixture('made'), 'utf8'), bare = path.join(work, 'made-bare.kon'), lanes = path.join(work, 'made-lanes.kon');
    fs.writeFileSync(bare, text.replaceAll(/@wraps\n(?!@multi)/g, ''));
    fs.writeFileSync(lanes, text.replace('@wraps\n@multi', '@multi'));
    const refused = await run(kon, ['check', lanes, '--check-overflow']);
    assert.ok(refused.status === 3 && /K2-MULTI-001: @multi: a build that checks for overflow .*put `@wraps` before the function/.test(refused.out + refused.err), refused.out + refused.err);
    assert.equal((await run(kon, ['check', lanes, OFF])).status, 0);
    for (const flags of [['--kon-opt'], ['--fast-dev'], ['--release']]) {
        const plain = await run(build(bare, 'made-plain', [...flags, OFF]));
        assert.deepEqual([plain.status, plain.out.split('\n').length], [0, 5], plain.err);
        const marked = await run(build(fixture('made'), 'made-marked', [...flags, '--check-overflow']));
        assert.deepEqual([marked.status, marked.out], [0, plain.out], `${flags}: ${marked.err}`);
        const checked = build(bare, 'made-checked', [...flags, '--check-overflow']);
        for (const words of [['a'], ['a', 'b', 'c'], ['a', 'b', 'c', 'd']]) assert.notEqual((await run(checked, words)).status, 0, `${flags}, function ${words.length}`);
    }
    console.log('what @schedule, @multi, @parallel_pure and @diff make of a function with @wraps wraps; without it @multi is refused and the others stop: PASS');
}
// Constants: what does not fit is an error where it is written, by each of the three ways the front end calculates (the
// expression itself, a `const func`, a type's argument); what fits has the exact value.
async function constants() {
    const written = (t, n) => n === least(t) && t[0] === 'i' && n < 0n ? `(${n + 1n} - 1)` : n < 0n ? `(${n})` : `${n}`;
    const good = [], wrong = [];
    for (const t of types) {
        const edge = [least(t), least(t) + 1n, 0n, 1n, 2n, 3n, most(t) / 2n, most(t) - 1n, most(t), ...(t[0] === 'i' ? [-1n, -2n] : [])];
        for (const op of ['add', 'sub', 'mul', ...(t[0] === 'i' ? ['neg'] : [])])
            for (const a of edge) for (const b of op === 'neg' ? [0n] : edge) (fits(t, exact[op](a, b)) ? good : wrong).push({ t, op, a, b, n: exact[op](a, b) });
    }
    const sum = c => c.op === 'neg' ? `-(${written(c.t, c.a)})` : `${written(c.t, c.a)} ${ops[c.op]} ${written(c.t, c.b)}`;
    const functions = types.map(t => Object.entries(ops).map(([name, op]) => `const func ${name}_${t}(a: ${t}, b: ${t}): ${t} { return a ${op} b }\n` +
        `const func own_${name}_${t}(a: ${t}, b: ${t}): ${t} {\n    var x = a\n    x ${op}= b\n    return x\n}\n`).join('') +
        (t[0] === 'i' ? `const func neg_${t}(a: ${t}, b: ${t}): ${t} { return -a }\nconst func own_neg_${t}(a: ${t}, b: ${t}): ${t} {\n    var x = -a\n    return x\n}\n` : '')).join('');
    const called = (c, own) => `${own}${c.op}_${c.t}(${written(c.t, c.a)}, ${written(c.t, c.b)})`;
    const ways = [c => sum(c), c => called(c, ''), c => called(c, 'own_')];
    const file = path.join(work, 'constants.kon');
    fs.writeFileSync(file, functions + good.map((c, i) => `const C${i}: ${c.t} = ${ways[i % 3](c)}\nconst D${i}: ${c.t} = ${ways[(i + 1) % 3](c)}`).join('\n') +
        `\nfunc main() {\n${good.map((c, i) => `    print(C${i} as u64)\n    print(D${i} as u64)`).join('\n')}\n}\n`);
    const said = (await run(build(file, 'constants', ['--fast-dev', '--check-overflow']))).out.trim().split(/\r?\n/);
    assert.deepEqual(said, good.flatMap(c => [shown(c.t, c.n), shown(c.t, c.n)]));
    // A part of the wrong ones in each run, another with each seed.
    const chosen = wrong.filter((_, i) => (i + Number(seedArg ?? 10900)) % 9 === 0), check = (name, text, more = ['--check-overflow']) => new Promise(done => {
        const at = path.join(work, `${name}.kon`);
        fs.writeFileSync(at, text);
        const child = spawn(kon, ['check', at, ...more], { cwd: work, env, windowsHide: true });
        let out = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { out += d; });
        child.on('close', status => done({ status, out }));
    });
    await all([...chosen.entries()], async ([i, c]) => {
        const way = i % 3, text = `${functions}const WRONG: ${c.t} = ${ways[way](c)}\nfunc main() { print(WRONG as u64) }\n`, what = `${ways[way](c)} as ${c.t}`;
        const got = await check(`wrong-${i}`, text);
        assert.equal(got.status, 3, `${what}: ${got.out}`);
        assert.match(got.out, /K2-CONST-001: const: this result does not fit in its type/, what);
        const line = +/\.kon:(\d+):\d+/.exec(got.out)[1], lines = text.split('\n');
        if (way === 0) assert.equal(line, lines.findIndex(l => l.startsWith('const WRONG')) + 1, `${what}: ${got.out}`);
        if (i % 10 === 0) assert.equal((await check(`right-${i}`, text, [OFF])).status, 0, `${what} without the checks`);
    });
    // Beside a plain constant: lengths, arguments of a type, bounds, a table, a method, and what `@wraps` allows.
    const refused = [
        'func main() { let xs: [u8; 18446744073709551615 + 3] = [0, 0] }',
        'struct Few<const N: u8> { x: u8 }\nfunc main() { let f = Few<250 + 10> { x: 1 } }',
        'const MOST: u8 = 255\nstruct Few<const N: u8> { x: u8 }\nfunc main() { let f = Few<MOST + 1> { x: 1 } }',
        'const TABLE: [u8; 2] = [1, 250 + 10]\nfunc main() { print(TABLE[0]) }',
        'const func table(): [u8; 3] {\n    var t: [u8; 3] = [0, 0, 0]\n    for i in 0..3 { t[i] = (i as u8) * 200 }\n    return t\n}\nconst TABLE: [u8; 3] = table()\nfunc main() { print(TABLE[0]) }',
        'const func inner(a: u8): u8 { return a + 10 }\n@wraps\nconst func outer(a: u8): u8 { return inner(a) + 1 }\nconst A: u8 = outer(250)\nfunc main() { print(A) }',
        'const func twice<T>(a: u8, b: T): u8 { return a * 2 }\nconst A: u8 = twice<u8>(200, 1)\nfunc main() { print(A) }',
    ];
    await all([...refused.entries()], async ([i, text]) => {
        const got = await check(`refused-${i}`, text + '\n');
        assert.ok(got.status !== 0 && got.out.includes('K2-CONST-001'), `${text}\n${got.status} ${got.out}`);
        const plain = await check(`plain-${i}`, text + '\n', [OFF]);
        assert.ok(plain.status === 0 || i === 0, `${text}\n${plain.out}`);
    });
    const allowed = path.join(work, 'allowed.kon');
    fs.writeFileSync(allowed, `@wraps
const func mix(a: u32): u32 {
    var x = a * 2654435761
    x += 4000000000
    return -(x as i32) as u32
}
@wraps
const func first<T>(a: u8, b: T): u8 { return a + 10 }
struct Seed {
    x: u32
    @wraps
    pub const func of(a: u32): u32 { return a * 65599 + 4000000000 }
}
struct Row<const N: u64> {
    xs: [u8; N - 1 + 1]
}
const A: u32 = mix(77777)
const B: u8 = first<u8>(250, 1)
const C: u32 = Seed.of(99999999)
const LEAST: i64 = -9223372036854775808
const func upTo(n: u8): u64 {
    var out: u64 = 0
    for i in 0..n { out += i as u64 }
    return out
}
const D: u64 = upTo(255)
func main() {
    let row = Row<2> { xs: [1, 2] }
    print(A)
    print(B)
    print(C)
    print(LEAST)
    print(D)
    print(row.xs[1])
}
`);
    const u32 = n => BigInt.asUintN(32, n), a = u32(u32(77777n * 2654435761n) + 4000000000n);
    const values = [u32(-a), 4n, u32(99999999n * 65599n + 4000000000n), least('i64'), 32385n, 2n].join('\n');
    for (const [name, flags] of [['quick', ['--fast-dev', '--check-overflow']], ['best', ['--kon-opt', '--check-overflow']], ['off', ['--fast-dev', OFF]]])
        assert.equal((await run(build(allowed, `allowed-${name}`, flags))).out.trim().replaceAll('\r', ''), values, name);
    // A call with numbers alone is made while building when it fits; when not, the program stops there.
    const calls = path.join(work, 'calls.kon');
    fs.writeFileSync(calls, 'const func add(a: u8, b: u8): u8 {\n    return a + b\n}\nfunc main() {\n    print(add(250, 5))\n    print(add(250, 10))\n}\n');
    for (const flags of [['--fast-dev'], ['--kon-opt']]) {
        const got = await run(build(calls, 'calls', [...flags, '--check-overflow']));
        assert.ok(got.status !== 0 && got.out.trim() === '255' && /integer overflow at calls\.kon:[12]\b/.test(got.err), `${flags}: ${got.out}${got.err}`);
    }
    console.log(`${good.length * 2} constants have their exact value, ${chosen.length} of ${wrong.length} that do not fit and ${refused.length} in types and tables are refused: PASS`);
}
// A build of units keeps objects from the build before: with the switch turned on or off it must not take those of the other.
async function units() {
    const more = { KON_UNITS: '1' }, file = path.join(work, 'units.kon');
    fs.copyFileSync(source, file);
    const which = String(calls.findIndex(c => c.op === 'add' && c.t === 'u8' && c.shape !== 'wraps')), args = [which, '250', '10'];
    for (const [flags, status] of [[[OFF], 0], [['--check-overflow'], 1], [[OFF], 0], [['--check-overflow'], 1]]) {
        const got = await run(build(file, 'units', ['--large-program', ...flags], more), args);
        assert.equal(got.status !== 0, status === 1, `${flags}: ${got.out}${got.err}`);
    }
    console.log('a build of units turns the checks on and off: PASS');
}
// Libraries, and WebAssembly when KON_WASM_CC names a clang that makes it. There the upper half of a product is a function
// the module has to bring.
async function others() {
    const file = path.join(work, 'library.kon'), host = path.join(work, 'host.c'), asks = path.join(work, 'host.exe');
    fs.writeFileSync(file, 'export func byte(a: u64, b: u64): u64 { return ((a as u8) + (b as u8)) as u64 }\nexport func product(a: u64, b: u64): u64 { return a * b }\n' +
        'export func turned(a: u64, b: u64): u64 { return ((a as i64) * (b as i64)) as u64 }\n');
    fs.writeFileSync(host, '#include <stdio.h>\n#include <stdlib.h>\n#include <windows.h>\nint main(int c, char **v) {\n    HMODULE l = LoadLibraryA(v[1]);\n    if (!l || c != 5) return 77;\n' +
        '    unsigned long long (*f)(unsigned long long, unsigned long long) = (void *)GetProcAddress(l, v[2]);\n    if (!f) return 78;\n    printf("%llu\\n", f(strtoull(v[3], 0, 10), strtoull(v[4], 0, 10)));\n    return 0;\n}\n');
    const made = spawnSync(env.KON_CC, [host, '-o', asks], { encoding: 'utf8', windowsHide: true });
    assert.equal(made.status, 0, made.stderr);
    const wide = 2n ** 32n, below = below64;
    const asked = [['byte', 250n, 5n, 255n], ['byte', 250n, 10n], ['product', wide, wide - 1n, wide * (wide - 1n)], ['product', wide, wide], ['product', 2n ** 64n - 1n, 1n, 2n ** 64n - 1n],
        ['turned', 3000000000n, below(-3000000000n), below(-9000000000000000000n)], ['turned', 9000000000n, below(-3000000000n)], ['turned', below(-(2n ** 63n)), below(-1n)], ['turned', below(-(2n ** 62n)), 2n, below(-(2n ** 63n))]];
    for (const flags of [['--shared'], ['--shared', '--kon-opt'], ['--shared', '--release'], ['--shared', '--fast-dev']]) {
        const dll = path.join(work, `library${flags.at(-1)}.dll`), r = spawnSync(kon, ['build', file, '-o', dll, '--check-overflow', ...flags], { cwd: work, env, encoding: 'utf8', windowsHide: true });
        assert.equal(r.status, 0, `${flags}: ${r.stdout}${r.stderr}`);
        for (const [name, a, b, answer] of asked) {
            const got = await run(asks, [dll, name, String(a), String(b)]);
            if (answer === undefined) assert.ok(got.status !== 0 && got.out === '', `${flags} ${name}(${a}, ${b}): ${got.out}`);
            else assert.equal(got.out.trim(), String(answer), `${flags} ${name}(${a}, ${b}): ${got.err}`);
        }
    }
    // A `@panic_handler` hears of it as of any failed check (code 1), with the line its function starts at.
    const heard = path.join(work, 'heard.kon');
    fs.writeFileSync(heard, 'extern "C" func exit(code: i32)\n@panic_handler\nfunc on_panic(code: u64, file: view str, line: u64) {\n    unsafe { exit((code * 100 + line) as i32) }\n}\n' +
        'func add(a: u8, b: u8): u8 {\n    return a + b\n}\nfunc main(): i32 {\n    var x: u8 = 250\n    for i in 0..3 { x = add(x, 5) }\n    return x as i32\n}\n');
    for (const flags of [['--fast-dev'], ['--kon-opt'], ['--release']]) assert.equal((await run(build(heard, 'heard', [...flags, '--check-overflow']))).status, 106, String(flags));
    // A kernel, which has nothing but itself to link with.
    const kernel = path.join(__dirname, 'fixtures/kernel3/kernel_x86'), bare = spawnSync(kon, ['build', kernel + '.kon', '--target', 'x86_64-none-elf', '--no-runtime', '--linker-script', kernel + '.ld', '--release', '--check-overflow',
        '-o', path.join(work, 'kernel.elf')], { cwd: work, env, encoding: 'utf8', windowsHide: true });
    assert.equal(bare.status, 0, bare.stdout + bare.stderr);
    if (!process.env.KON_WASM_CC) return console.log('libraries stop too: PASS (WebAssembly was not tried: KON_WASM_CC is not set)');
    for (const more of [[], ['--release']]) {
        const web = path.join(work, 'library.wasm'), r = spawnSync(kon, ['build', file, '-o', web, '--target', 'wasm32-freestanding', '--check-overflow', ...more], { cwd: work, env, encoding: 'utf8', windowsHide: true });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        const module = new WebAssembly.Module(fs.readFileSync(web));
        assert.deepEqual(WebAssembly.Module.imports(module), []);
        for (const [name, a, b, answer] of asked) {
            const call = () => BigInt.asUintN(64, new WebAssembly.Instance(module, {}).exports[name](a, b));
            if (answer === undefined) assert.throws(call, WebAssembly.RuntimeError, `${name}(${a}, ${b})`); else assert.equal(call(), answer, `${name}(${a}, ${b})`);
        }
    }
    console.log('libraries and WebAssembly stop too: PASS');
}

(async () => {
    const builds = [
        ['Konpiler', ['--kon-opt', '--check-overflow'], {}, 'says'],
        ['Konpiler, nothing inlined', ['--kon-opt', '--check-overflow'], { KON_OPT_INLINE: '0', KON_OPT_CHECK: '1', KON_RA_CHECK: '1' }, 'says'],
        ['Konpiler, nothing simplified', ['--kon-opt', '--check-overflow'], { KON_OPT_SIMPLIFY: '0', KON_OPT_INLINE: '0', KON_RA_CHECK: '1' }, 'says'],
        ['clang', ['--release', '--check-overflow'], {}, true],
        ['without the checks', ['--kon-opt', OFF], { KON_OPT_INLINE: '0' }, false],
        ['fast-dev', ['--fast-dev', '--check-overflow'], {}, 'says'],
        ['clang at -O0', ['--large-program', '--check-overflow'], {}, 'says'],
    ];
    for (const [turn, [name, flags, more, stops]] of builds.entries()) {
        if (only.length && !only.includes(String(turn))) continue;
        await compare(name, build(source, name.replaceAll(/\W+/g, '-'), flags, more), stops, turn);
    }
    if (!only.length || only.includes('proofs')) await proofs();
    if (!only.length || only.includes('validated')) await validated();
    if (!only.length || only.includes('constants')) await constants();
    if (!only.length || only.includes('others')) await others();
    if (!only.length || only.includes('units')) await units();
    if (!only.length || only.includes('mended')) await mended();
    if (!only.length || only.includes('made')) await made();
    if (!only.length || only.includes('loops')) await loops();
    if (!only.length || only.includes('hashes')) await hashes();
    fs.rmSync(work, { recursive: true, force: true });
})().catch(e => { console.error(e); process.exit(1); });
