'use strict';
// What a branch says of a name narrows it, in the compiler (spec 26.54) and in the optimizer (limits_v2.kon). The
// programs are in fixtures/narrowing/, each with what must happen to it (expected_programs.js); then:
//   facts   random guards over a u8 or i8 before `n as R`: a check that was left out can never fail (all 256 values)
//   limits  random comparisons after random guards, over the edges of every width: --kon-opt prints what O0 does
//   bounds  fixtures/tv/limits.kon keeps exactly the bounds checks its names say, z3 proves every step, and fault 18
//           (x <= c taken to say x < c) is refuted
// usage: node v2/compiler/tests/narrowing.js KON CLANG Z3 [SEED]
// spec: 26.54/and-between-a-name-and-anything-whose, 26.54/and-over-those-also-inside-one-condition
// spec: 26.54/it-holds-in-the-branch-taken-in, 26.54/where-a-range-type-is-asked-for
// spec: 26.54/where-a-t-is-asked-for-and, 26.54/without-the-fact-these-are-the-errors
// spec: 26.54/this-replaces-the-sentence-of-8-4
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { programs, run, kon, root } = require('./expected_programs.js');

let state = Number(process.argv[5] || 9700);
const random = n => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 65536) % n; };
const pick = list => list[random(list.length)];
const signs = ['<', '<=', '>', '>=', '==', '!='];
const holds = (a, op, b) => op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : op === '>=' ? a >= b : op === '==' ? a === b : a !== b;

function guard(depth, constants) {
    const form = random(depth > 2 ? 2 : 6);
    if (form < 2) {
        const c = pick(constants), op = pick(signs);
        return form ? { text: `n ${op} ${c}`, so: n => holds(n, op, c) } : { text: `${c} ${op} n`, so: n => holds(c, op, n) };
    }
    const a = guard(depth + 1, constants);
    if (form === 2) return { text: `!(${a.text})`, so: n => !a.so(n) };
    const b = guard(depth + 1, constants);
    return form < 5 ? { text: `(${a.text}) && (${b.text})`, so: n => a.so(n) && b.so(n) } : { text: `(${a.text}) || (${b.text})`, so: n => a.so(n) || b.so(n) };
}
async function facts(work) {
    const cases = [];
    let text = '';
    for (let i = 0; i < 400; i++) {
        const signed = random(2) === 1;
        const from = signed ? -128 : 0;
        const low = from + random(200), high = low + 1 + random(from + 256 - low - 1);
        const near = [low - 1, low, low + 1, high - 1, high, high + 1, low + random(9), 0].filter(c => c >= from && c < from + 256);
        const g = guard(0, near);
        const form = random(3);
        const cast = `let s = n as R${i}`;
        text += `distinct type R${i} = ${signed ? 'i8' : 'u8'} in ${low}..${high}\nfunc f${i}(n: ${signed ? 'i8' : 'u8'}) {\n` +
            (form === 0 ? `    if ${g.text} { ${cast} }\n` : form === 1 ? `    if ${g.text} { return }\n    ${cast}\n` : `    if ${g.text} { print("a") } else { ${cast} }\n`) + '}\n';
        cases.push({ from, low, high, reached: n => g.so(n) === (form === 0), text: g.text });
    }
    text += 'func main() {\n' + cases.map((c, i) => `    f${i}(${c.low})\n`).join('') + '}\n';
    const file = path.join(work, 'facts.kon'), ir = path.join(work, 'facts.ll');
    fs.writeFileSync(file, text);
    const made = await run(kon, ['build', file, '-o', path.join(work, 'facts.exe')], { more: { KON_SAVE_IR: ir } });
    assert.equal(made.status, 0, made.text);
    const bodies = [...fs.readFileSync(ir, 'utf8').matchAll(/^define internal \S+ @f(\d+)\([\s\S]*?^}/gm)].sort((a, b) => a[1] - b[1]);
    assert.ok(bodies.length >= cases.length, `${bodies.length} functions`);
    let free = 0, could = 0;
    cases.forEach((c, i) => {
        const checked = /label %range/.test(bodies[i][0]);
        let fits = true;
        for (let n = c.from; n < c.from + 256; n++) if (c.reached(n) && !(n >= c.low && n < c.high)) fits = false;
        if (fits) could++;
        if (!checked) { free++; assert.ok(fits, `the check was left out after ${c.text}, for ${c.low}..${c.high}`); }
    });
    assert.ok(free * 2 > could && free > 30, `only ${free} of ${could} checks that cannot fail were left out`);
}
async function limits(work) {
    const kinds = [['u8', 0n, 255n], ['i8', -128n, 127n], ['u16', 0n, 65535n], ['i16', -32768n, 32767n], ['u32', 0n, 4294967295n],
        ['i32', -2147483648n, 2147483647n], ['u64', 0n, 18446744073709551615n], ['i64', -9223372036854775807n, 9223372036854775807n]];
    let text = '', calls = '';
    for (let i = 0; i < 240; i++) {
        const [ty, least, most] = kinds[i % kinds.length];
        const middle = BigInt(random(100));
        const edges = [least, least + 1n, middle, middle + 1n, middle + 2n, most - 1n, most, 0n, 1n];
        const g = guard(0, edges), h = guard(2, edges);
        text += `func f${i}(n: ${ty}): u64 {\n    if ${g.text} {\n        if ${h.text} { return 1 }\n        return 2\n    }\n    if ${guard(2, edges).text} { return 3 }\n    return 4\n}\n`;
        calls += `    for n in list<${ty}>[${edges.join(', ')}] { sum = (sum * 5 + f${i}(n)) % 1000000007 }\n    print("${i} {sum}")\n`;
    }
    const file = path.join(work, 'limits.kon');
    fs.writeFileSync(file, `${text}func main() {\n    var sum: u64 = 0\n${calls.replace(/list<(\w+)>(\[.*?\])/g, 'edges_$1($2)')}}\n`
        .replace(/edges_(\w+)\((\[.*?\])\)/g, (_, ty, list) => `(list${list.replace('[', '[(').replace(',', `) as ${ty},`)})`));
    const outputs = [];
    for (const mode of [[], ['--kon-opt']]) {
        const exe = path.join(work, `limits${mode.join('')}.exe`);
        const made = await run(kon, ['build', file, '-o', exe, ...mode]);
        assert.equal(made.status, 0, made.text);
        outputs.push(await run(exe, []));
    }
    assert.equal(outputs[0].status, 0, outputs[0].text);
    assert.deepEqual(outputs[1], outputs[0]);
}
async function bounds(work) {
    const source = path.join(root, 'v2/compiler/tests/fixtures/tv/limits.kon');
    const names = [...fs.readFileSync(source, 'utf8').matchAll(/^func (\w+)/gm)].map(m => m[1]);
    const build = async (name, args, more) => {
        const exe = path.join(work, `${name}.exe`);
        // z3 is asked for 2 to 4 minutes when the build is validated, by what else the machine does.
        const made = await run(kon, ['build', source, '-o', exe, ...args], { more, timeout: 1800000 });
        assert.equal(made.status, 0, made.text);
        const ran = await run(exe, []);
        assert.equal(ran.status, 0, ran.text);
        return { made: made.text, ran: ran.text };
    };
    const graph = path.join(work, 'limits.graph'), log = path.join(work, 'limits.log');
    const plain = await build('bounds', []);
    const fast = await build('bounds-fast', ['--kon-opt'], { KON_OPT_GRAPH: graph });
    assert.equal(fast.ran, plain.ran);
    // Each function ends in at least one trap when it keeps its check.
    const stop = /^pub const Stop: u64 = (\d+)/m.exec(fs.readFileSync(path.join(root, 'v2/compiler/ssa_v2.kon'), 'utf8'))[1];
    const trap = new RegExp(`\\bop${stop}\\b`), stops = {};
    let f = '';
    for (const line of fs.readFileSync(graph, 'utf8').split(/\r?\n/)) {
        const named = /^function \d+ @(\w+)/.exec(line);
        if (named) { f = named[1]; stops[f] = 0; } else if (trap.test(line)) stops[f]++;
    }
    names.forEach((name, i) => {
        if (name === 'main') return;
        assert.ok(`f${i + 1}` in stops, `${name} is not in the dump: ${Object.keys(stops)}`);
        assert.equal(stops[`f${i + 1}`] > 0, name.startsWith('keeps'), `${name}: ${stops[`f${i + 1}`]} traps`);
    });
    // The second build asks what the first did, but for the results the fault is in.
    const z3 = { ...process.env, KON_CC: path.resolve(process.argv[3]), KON_Z3: path.resolve(process.argv[4]) };
    const asked = require('./z3_once')(kon, z3, work);
    const budget = { KON_BUILD_TIMINGS: '1', KON_OPT_VALIDATE_BUDGET: '3000', KON_Z3: z3.KON_Z3, KON_Z3_REAL: z3.KON_Z3_REAL, KON_Z3_KEPT: z3.KON_Z3_KEPT };
    const checked = await build('bounds-checked', ['--kon-opt-validate'], budget);
    assert.match(checked.made, /K2-OPT-VALIDATE: .*refuted 0,.*vacuous 0;/);
    const broken = await build('bounds-broken', ['--kon-opt-validate'], { ...budget, KON_OPT_FAULT: '18', KON_OPT_VALIDATE_LOG: log });
    assert.equal(broken.ran, plain.ran);
    const said = fs.readFileSync(log, 'utf8').split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l));
    assert.ok(said.some(l => l.fault && l.status === 'refuted'), 'fault 18 was not refuted');
    console.log(`narrowing: ${asked()}`);
}
programs('narrowing', [{ name: 'facts', go: facts }, { name: 'limits', go: limits }, { name: 'bounds', go: bounds }]).then(counts => {
    if (counts) console.log(`narrowing: ${counts.reject} programs refused, ${counts.run} run and ${counts.stop} stopped the same in 4 kinds of build; no check that can fail was left out: PASS`);
});
