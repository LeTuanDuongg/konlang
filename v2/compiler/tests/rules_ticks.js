'use strict';
// Spec 26.78 (X2.17): `kon check FILE --ticks N` asks z3 whether some input breaks a rule over time, or stops the program,
// in the first N ticks.
//  1. a planted break is found in its first possible tick, played back, and its recording shows it;
//  2. small made-up games: what it says is what running every input says, in the four kinds of build;
//  3. what an input can be, `@requires` of inputs, traps, and what it cannot follow;
//  4. a z3 that lies, says nothing or is not there never makes a break or a "no break";
//  5. the combat of Tusk, a real game, as it is;
//  6. refused uses, and words that promise more than N ticks appear nowhere;
//  7. with `--check-overflow` a number that does not fit stops the program, and is found, in each type and calculation.
// usage: node v2/compiler/tests/rules_ticks.js KON CLANG Z3 [part,part]
// spec: 26.78/kon-check-file-ticks-n
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [konArg, clangArg, z3Arg, partArg] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/rules_ticks.js KON CLANG Z3 [part,part]');
const kon = path.resolve(konArg);
const root = path.resolve(__dirname, '../../..');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(path.resolve(process.env.KON_TEST_DIR || path.join(root, 'target')), 'ticks-'));
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_Z3: path.resolve(z3Arg) };
const fixture = fs.readFileSync(path.join(__dirname, 'fixtures/rules/duel.kon'), 'utf8').replace(/\r\n/g, '\n');
const wanted = partArg ? partArg.split(',') : null;
const part = (name, work_) => { if (!wanted || wanted.includes(name)) work_(); };
let checks = 0;

function run(program, args, more = {}) {
    const r = spawnSync(program, args, { cwd: work, env: { ...env, ...more }, encoding: 'utf8', timeout: 300000, windowsHide: true, maxBuffer: 64 << 20 });
    assert.ifError(r.error);
    checks++;
    const out = r.stdout.replace(/\r\n/g, '\n');
    assert.ok(!/proved|proven|for ever|always holds/i.test(out), `it promises too much: ${out}`);
    return { status: r.status, out, err: r.stderr.replace(/\r\n/g, '\n') };
}
const write = (name, text) => { fs.writeFileSync(path.join(work, name), text); return name; };
function swap(text, from, to) {
    assert.equal(text.split(from).length, 2, `"${from}" stands once`);
    return text.replace(from, to);
}
// How a program in `work` imports a file of the repository.
const from = name => path.relative(work, path.join(root, name)).replace(/\\/g, '/');
let made = 0;
const ON = '--check-overflow', OFF = '--no-check-overflow';
// `more` may name a z3 of its own.
function ticks(text, n, more = {}, ...flags) {
    const name = write(`p${made++}.kon`, text);
    // Numbers go round at their end here, unless a test says otherwise.
    return { name, ...run(kon, ['check', name, '--ticks', String(n), ...flags.includes(ON) ? [] : [OFF], ...flags], more) };
}
const holds = (r, n) => {
    assert.equal(r.status, 0, r.out + r.err);
    assert.equal(r.out, `no break in ${n} tick${n === 1 ? '' : 's'}, whatever the inputs of \`step\` are\n`);
};
const breaks = (r, tick, rule) => {
    assert.equal(r.status, 1, r.out + r.err);
    assert.ok(r.out.startsWith(`rule broken in tick ${tick}: ${rule}`), r.out);
};
const unknown = (r, why) => {
    assert.equal(r.status, 5, r.out + r.err);
    assert.match(r.out, why);
    assert.ok(!/^rule broken|^the program stops/m.test(r.out), r.out);
};
// A game of one struct.
const game = (fields, start, rules, step, more = '') => `struct S derive(Copy) {
    ${fields.split(', ').join('\n    ')}
}
func begin(): S { return S { ${start} } }
${more}
@deterministic
@simulation(start: begin, rate: 60)
${rules}
${step}
func main() { }
`;

part('planted', () => {
    holds(ticks(fixture, 30), 30);
    // The shield goes down by a bullet of 20 ticks: tick 19 is the first that can break the rule.
    const planted = swap(fixture, '@simulation(', '@always(state.shield == 3)\n@simulation(');
    holds(ticks(planted, 19), 19);
    const r = ticks(planted, 30);
    breaks(r, 19, '@always(state.shield == 3)');
    assert.match(r.out, /^  tick 0:.* fire = true/m);
    assert.match(r.out, /^no break in the 19 ticks before it, whatever the inputs are$/m);
    // It is what the program did, not what z3 said: the program is there and stops, and its recording shows the tick.
    const stem = r.name.replace('.kon', '');
    const exe = path.join(work, '.kon/ticks', `${stem}.exe`);
    const again = run(exe, [], { KON_FAILURE_TRACE: 'again.json' });
    assert.notEqual(again.status, 0);
    assert.match(again.err, /^rule broken in tick 19: @always\(state\.shield == 3\)$/m);
    const seen = run(kon, ['replay', `.kon/ticks/${stem}.ktr`]);
    assert.equal(seen.status, 0, seen.out + seen.err);
    assert.match(seen.out, /stopped at a broken rule in tick 19: @always\(state\.shield == 3\)/);
    assert.match(seen.out, /\bshield: 2\b/);
    // Healing that does not say so.
    const quiet = swap(swap(fixture, 'state.healed = true', 'state.healed = tick < 4'), 'hp: 100', 'hp: 60');
    breaks(ticks(quiet, 30), 4, '@always(state.hp <= old(state.hp) || state.healed)');
    // `@within`: 5 ticks may be false, the sixth breaks it, and no sooner.
    const late = rule => game('up: bool', 'up: true', rule, 'func step(state: edit S, tick: u64, up: bool) { state.up = up }');
    holds(ticks(late('@within(5.ticks, state.up)'), 5), 5);
    breaks(ticks(late('@within(5.ticks, state.up)'), 9), 5, '@within(5.ticks, state.up), false for 6 ticks in a row (5 may be)');
});

// Every run of 4 ticks with 6 inputs each, by the program itself, and what z3 says of the same.
part('every', () => {
    // KON_TEST_SEED and KON_TEST_ROUNDS: other games, and more of them.
    let seed = Number(process.env.KON_TEST_SEED || 20261223);
    const next = n => { seed = Math.imul(seed ^ seed >>> 15, 2246822519) + 0x9e3779b9 | 0; return ((seed ^ seed >>> 13) >>> 0) % n; };
    const statements = [
        () => `if go { state.a += ${1 + next(9)} }`,
        () => `state.a = state.a * ${2 + next(5)} % ${11 + next(90)}`,
        round => round % 4 ? `state.a = state.a / ((n as i32) - ${3 + next(4)}) + ${next(7)}` : `state.a = state.a / ${2 + next(5)}`,
        () => `state.w = state.w * ${3 + next(9)} % ${50 + next(50)} - (n as i64)`,
        () => `if state.a < ${next(5)} { state.a = 0 - state.a }`,
        () => `state.b = ((state.b ^ (n as u32)) << ${1 + next(3)}) & 255`,
        () => `state.b = state.b >> (n as u32) | ${next(16)}`,
        () => `state.f = state.f * 0.${1 + next(9)} + (n as f64)`,
        () => `if state.f > ${1 + next(3)}.5 { state.a -= ${1 + next(6)} } else { state.f += 0.25 }`,
        () => `state.f = root(state.f * state.f + ${1 + next(4)}.0)`,
        () => 'state.t[n as u64] += 1',
        () => `for i in 0..(n as u64) { state.a += state.t[i] + ${next(3)} }`,
        () => `if go && n == ${next(3)} { return }`,
        () => `state.t[${next(3)}] = state.t[n as u64] * 2 % 7`,
    ];
    // The input is a number of three by `@requires`, or a plain enum of three.
    const conditions = [
        () => `state.a != ${next(12)}`, () => `state.b != ${next(24)}`, () => `state.f < ${1 + next(4)}.5`,
        () => `state.t[${next(3)}] <= ${1 + next(4)}`, () => `state.a - old(state.a) < ${3 + next(9)}`,
        () => 'state.b <= 100 || go', () => `state.a > -${2 + next(9)}`, () => `state.w != ${next(12)}`,
    ];
    let broken = 0, kept = 0, hard = 0;
    for (let round = 0; round < Number(process.env.KON_TEST_ROUNDS || 24); round++) {
        const body = Array.from({ length: 3 + next(4) }, () => `    ${statements[next(statements.length)](round)}`).join('\n');
        const plain = round % 4 !== 0;
        const cond = conditions[next(conditions.length)]();
        const seen = cond.replace(/old\(state\./g, '(before.').replace(/\bgo\b/g, 'go');
        const text = `import "${from('v2/lib/math3d.kon')}" as math
enum Three derive(Copy) {
    A
    B
    C
}
func number(p: Three): u8 {
    match p {
        Three.A => { return 0 }
        Three.B => { return 1 }
        Three.C => { return 2 }
    }
}
struct S derive(Copy) {
    a: i32
    w: i64
    b: u32
    f: f64
    t: [i32; 3]
}
func begin(): S { return S { a: ${next(20)}, w: ${next(9)}, b: ${next(200)}, f: ${next(3)}.5, t: [0, 1, 2] } }
func root(x: f64): f64 { return math.sqrtF(x) }
@deterministic
@simulation(start: begin)
${plain ? '' : '@requires(n < 3)\n'}@always(${cond})
func step(state: edit S, tick: u64, go: bool, ${plain ? 'p: Three' : 'n: u8'}) {
${plain ? '    let n = number(p)\n' : ''}${body}
}
func main() {
    var first: u64 = 4
    for code in 0..(1296 as u64) {
        var state = begin()
        var rest = code
        for tick in 0..(4 as u64) {
            let go = rest % 2 == 1
            let n = (rest / 2 % 3) as u8
            var p = Three.A
            if n == 1 { p = Three.B } else if n == 2 { p = Three.C }
            rest = rest / 6
            let before = state
            step(edit state, tick, go, ${plain ? 'p' : 'n'})
            if !(${seen}) {
                if tick < first { first = tick }
                break
            }
        }
    }
    print("{first}")
}
`;
        const began = Date.now();
        // Its numbers are small: it is the same with the checks.
        const words = round % 3 === 1 ? [ON] : [];
        const r = ticks(text, 4, {}, ...words, ...(process.env.KON_TEST_SEED ? ['--timeout', '4'] : []));
        if (process.env.KON_TEST_TIMES) console.log(round, Date.now() - began, r.status, cond, body.replace(/\n */g, '; '));
        // With another seed z3 may find a game too hard, which is an honest answer.
        if (process.env.KON_TEST_SEED && r.status === 5 && /z3 found neither/.test(r.out)) { hard++; continue; }
        const all = run(kon, ['build', r.name, '-o', 'all.exe', ...words, ...[['--fast-dev'], ['--kon-opt'], [], ['--release']][round % 4]]);
        assert.equal(all.status, 0, `${all.out}${all.err}\n${text}`);
        const said = run(path.join(work, 'all.exe'), []);
        assert.equal(said.status, 0, `${said.err}\n${text}`);
        const first = Number(said.out);
        if (first === 4) { kept++; assert.equal(r.status, 0, `${r.out}${r.err}\n${text}`); holds(r, 4); } else {
            broken++;
            assert.equal(r.status, 1, `tick ${first} breaks: ${r.out}${r.err}\n${text}`);
            breaks(r, first, `@always(${cond})`);
        }
    }
    if (process.env.KON_TEST_SEED) console.log(`${broken} broken, ${kept} kept, ${hard} too hard`);
    assert.ok(broken >= 5 && kept >= 5, `both answers are asked for: ${broken} broken, ${kept} kept`);
});

part('inputs', () => {
    // What an input is made of, and how it is said.
    const parts = `enum Move derive(Copy) {
    Stay
    Left
    Right
}
struct Pad derive(Copy) {
    move: Move
    push: [i16; 2]
    force: f32
}
`;
    const pad = parts + game('x: i64, f: f32', 'x: 0, f: 0.0', '@always(state.x != 12 || state.f != 2.5)',
        `func step(state: edit S, tick: u64, pad: Pad) {
    state.f = pad.force
    match pad.move {
        Move.Stay =' { state.x = 0 }
        Move.Left =' { state.x = (pad.push[0] as i64) }
        Move.Right =' { state.x = (pad.push[1] as i64) + 5 }
    }
}`).replace('@deterministic', '@requires(pad.move == Move.Right)\n@deterministic').replaceAll("='", '=>');
    let r = ticks(pad, 2);
    breaks(r, 0, '@always(state.x != 12 || state.f != 2.5)');
    assert.match(r.out, /pad\.move = Right/);
    assert.match(r.out, /pad\.push\[1\] = 7\b/);
    assert.match(r.out, /pad\.force = 2\.5\b/);
    // A signed number, one that is not a number, and the smallest there is.
    r = ticks(game('n: i64', 'n: 0', '@always(state.n > -5)', 'func step(state: edit S, tick: u64, n: i64) { if n == -7 { state.n = n } }'), 3);
    breaks(r, 0, '@always(state.n > -5)');
    assert.match(r.out, /\bn = -7\b/);
    r = ticks(game('f: f64', 'f: 0.0', '@always(state.f == state.f)', 'func step(state: edit S, tick: u64, f: f64) { state.f = f }'), 3);
    breaks(r, 0, '@always(state.f == state.f)');
    // A sum goes round at its end, as Kon says it does.
    r = ticks(game('n: u64', 'n: 1', '@always(state.n > 0)', 'func step(state: edit S, tick: u64, n: u64) { state.n = n + 1 }'), 2);
    breaks(r, 0, '@always(state.n > 0)');
    assert.match(r.out, /\bn = 18446744073709551615\b/);
    // What z3 is told of a signed number that may be anything: each has an answer only when it means what the program does.
    for (const [value, ty] of [['n / 2 == -3', 'i64'], ['n % 5 == -4', 'i64'], ['n >> 1 == -7', 'i32'], ['(n as i64) == -7', 'i8'], ['n / -7 == 5 && n < 0', 'i32'], ['n * 3 == -21', 'i16']]) {
        r = ticks(game('hit: bool', 'hit: false', '@always(!state.hit)', `func step(state: edit S, tick: u64, n: ${ty}) { state.hit = ${value} }`), 1);
        breaks(r, 0, '@always(!state.hit)');
    }
    // And the same of numbers without a sign, where these cannot be.
    for (const value of ['n / 2 > 9223372036854775807', 'n % 5 > 4', 'n >> 60 > 15']) holds(ticks(game('hit: bool', 'hit: false', '@always(!state.hit)', `func step(state: edit S, tick: u64, n: u64) { state.hit = ${value} }`), 1), 1);
    // What `@requires` says of the inputs is taken as given, and only of those.
    const asked = '@requires(n < 10)\n@always(state.n < 10)';
    const add = 'func step(state: edit S, tick: u64, n: u32) { state.n = n }';
    holds(ticks(game('n: u32', 'n: 0', asked, add), 4), 4);
    breaks(ticks(game('n: u32', 'n: 0', asked.replace('< 10)\n', '< 11)\n'), add), 4), 0, '@always(state.n < 10)');
    // A later call that no input can make right does not hide an earlier break, and a run nobody can make shows nothing.
    breaks(ticks(game('n: u64', 'n: 0', '@requires(state.n < 3)\n@always(state.n != 2)', 'func step(state: edit S, tick: u64) { state.n += 1 }'), 3), 1, '@always(state.n != 2)');
    unknown(ticks(game('n: u64', 'n: 0', '@requires(state.n < 3)\n@always(state.n < 9)', 'func step(state: edit S, tick: u64) { state.n += 1 }'), 6), /^nothing was shown: no input keeps every `@requires` of `step` for 6 ticks\n$/);
    // A promise inside the game is a check, not something to assume.
    r = ticks(game('n: u64', 'n: 0', '@always(state.n < 9)', 'func step(state: edit S, tick: u64, n: u64) { state.n = small(n) }', '@requires(n < 5)\nfunc small(n: u64): u64 { return n }'), 2);
    assert.equal(r.status, 1, r.out + r.err);
    assert.match(r.out, /^the program stops in tick 0: /);
    // The program stops: an index, a division. And in the start.
    for (const [body, why] of [['state.t[n] = 1', /index|bounds/], ['state.t[0] = 5 / (n - 3)', /divi/]]) {
        r = ticks(game('t: [u64; 4]', 't: [0, 0, 0, 0]', '@always(true)', `func step(state: edit S, tick: u64, n: u64) { if tick == 2 { ${body} } }`).replace('@always', body.includes('- 3') ? '@requires(n > 2)\n@always' : '@always'), 5);
        assert.equal(r.status, 1, `${body}: ${r.out}${r.err}`);
        assert.match(r.out, /^the program stops in tick 2: /, body);
        assert.match(r.out, why, body);
    }
    r = ticks(game('n: u64', 'n: 0', '@always(true)', 'func step(state: edit S, tick: u64) { }').replace('return S { n: 0 }', 'let few: List<u64> = list[1, 2]\n    return S { n: few[5] }'), 2);
    assert.equal(r.status, 1, r.out + r.err);
    assert.match(r.out, /^the start of the simulation, `begin`, stops the program$/m);
    // Unknown, and why.
    unknown(ticks(game('n: u64', 'n: 0', '@always(true)', 'func step(state: edit S, tick: u64, name: view str) { state.n = name.byteLength }'), 2), /^unknown: the input `name` is not made of/);
    unknown(ticks(game('n: u64', 'n: 0', '@always(state.n >= 0)', 'func step(state: edit S, tick: u64, n: u64) { for i in 0..n { state.n = i } }'), 2, {}, '--timeout', '5'), /^unknown from tick 0 on: /m);
});

part('z3', () => {
    // A program in the place of z3 that says every name it is asked for is true, that it does not know, or nothing.
    const liar = path.join(work, 'liar.exe');
    write('liar.c', `#include <stdio.h>
#include <stdlib.h>
#include <string.h>
int main(int n, char **v) {
    const char *how = getenv("LIAR");
    if (!strcmp(how, "silent")) return 0;
    if (!strcmp(how, "error")) { puts("(error \\"line 1\\")\\nunsat"); return 1; }
    if (!strcmp(how, "unknown")) { puts("Q0\\nunknown"); return 0; }
    FILE *f = fopen(v[n - 1], "rb");
    static char t[1 << 24];
    t[fread(t, 1, sizeof t - 1, f)] = 0;
    char *p = strstr(t, "(get-value (");
    printf("Q0\\nsat\\n(");
    if (p) for (p = strtok(p + 12, " ()\\n"); p; p = strtok(0, " ()\\n")) printf("(%s true)\\n ", p);
    puts(")");
    return 0;
}
`);
    const cc = spawnSync(env.KON_CC, [path.join(work, 'liar.c'), '-o', liar, '-w'], { encoding: 'utf8', windowsHide: true });
    assert.equal(cc.status, 0, cc.stderr);
    const safe = game('n: u64', 'n: 0', '@always(state.n < 2)', 'func step(state: edit S, tick: u64, a: bool, b: bool) { if a && !a || b && !b && a { state.n = 7 } else if a != b { state.n = 1 } }');
    const hard = game('n: u64', 'n: 1', '@always(state.n != 3)', 'func step(state: edit S, tick: u64, n: u64) { state.n = (n ^ state.n) * (n | 1) & 1023 }');
    unknown(ticks(hard, 3, { KON_Z3: liar, LIAR: 'sat' }), /z3 named inputs that break it, and the program does not break on them/);
    for (const how of ['silent', 'error', 'unknown']) unknown(ticks(hard, 3, { KON_Z3: liar, LIAR: how }), /^unknown from tick 0 on: /m);
    unknown(ticks(hard, 3, { KON_Z3: path.join(work, 'nothing.exe') }), /^unknown from tick 0 on: z3 did not start/m);
    // Not in tick 0: an odd square is never 3 of 8.
    breaks(ticks(hard, 3), 1, '@always(state.n != 3)');
    holds(ticks(safe, 3), 3);
});

part('tusk', () => {
    const lib = name => from(`v2/games/tusk/${name}`);
    // One fighter before the training post, and its attack button.
    const bout = rules => `import "${lib('combat.kon')}" as kit
import "${lib('navigation.kon')}" as nav
struct Bout {
    ground: nav.Map
    fighter: kit.Fighter
}
func begin(): Bout { return Bout { ground: nav.Map { cells: list[], blue: true, red: true }, fighter: kit.fresh() } }
@deterministic
@simulation(start: begin, rate: 60)
${rules}
func step(state: edit Bout, tick: u64, attack: bool) {
    var request: u64 = 0
    if attack { request = 2 }
    kit.tick(view state.ground, edit state.fighter, 1.0 / 60.0, 0.0, 0.0, request, false)
}
func main() { }
`;
    holds(ticks(bout('@always(state.fighter.hp <= old(state.fighter.hp) || state.fighter.hp == kit.LIFE)\n@always(state.fighter.stacks < 4)\n@always(state.fighter.total >= old(state.fighter.total))'), 30), 30);
    const r = ticks(bout('@always(state.fighter.hits == 0)'), 30);
    breaks(r, 10, '@always(state.fighter.hits == 0)');
    assert.match(r.out, /^  tick 0: .*attack = true/m);
});

part('overflow', () => {
    // One calculation of each type and operation that just fits, whatever the inputs are, and one input more, which does not.
    const fits = [], over = [];
    for (const t of ['u8', 'u16', 'u32', 'u64', 'i8', 'i16', 'i32', 'i64']) {
        const bits = BigInt(t.slice(1)), signed = t[0] === 'i', most = signed ? (1n << bits - 1n) - 1n : (1n << bits) - 1n, least = signed ? -most - 1n : 0n;
        const said = n => n === least && signed ? `(${n + 1n} - 1)` : `(${n})`;
        // `a` is the first number past the end: above what fits, or below it.
        const both = (name, sum, above, a) => {
            const low = above ? least : a + 1n, high = above ? a - 1n : most;
            fits.push({ input: `${name}_${t}`, t, ask: x => `${x} >= ${said(low)} && ${x} <= ${said(high)}`, sum });
            over.push({ t, a, ask: `a >= ${said(above ? least : a)} && a <= ${said(above ? a : most)}`, sum: sum('a') });
        };
        both('sum', x => `${x} + 1`, true, most);
        both('rest', x => `${x} - 3`, false, least + 2n);
        both('times', x => `${x} * 7`, true, most / 7n + 1n);
        if (!signed) continue;
        both('minus', x => `-${x}`, false, least);
        both('under', x => `${x} * 7`, false, least / 7n - 1n);
        // The products of both signs have an end each: only one of them is asked about here.
        fits.splice(fits.findIndex(f => f.input === `times_${t}`), 1);
        fits.splice(fits.findIndex(f => f.input === `under_${t}`), 1);
        fits.push({ input: `times_${t}`, t, ask: x => `${x} >= ${said(least / 7n)} && ${x} <= ${said(most / 7n)}`, sum: x => `${x} * 7` });
        for (const one of over.slice(-4)) if (one.sum === 'a * 7') one.ask += one.a > 0n ? ' && a > 0' : ' && a < 0';
    }
    const step = (inputs, body) => `func step(state: edit S, tick: u64, ${inputs}) {\n${body}\n}`;
    const whole = game('n: u64', 'n: 0', `${fits.map(f => `@requires(${f.ask(f.input)})`).join('\n')}\n@always(true)`, step(fits.map(f => `${f.input}: ${f.t}`).join(', '), fits.map(f => `    state.n ^= (${f.sum(f.input)}) as u64`).join('\n')));
    holds(ticks(whole, 2, {}, ON), 2);
    // Products of two unknown numbers, and their sum, which z3 has to multiply out.
    for (const t of ['u32', 'i32', 'u64']) {
        const near = most => game('n: u64', 'n: 0', `@requires(x <= ${most} && y <= ${most}${t[0] === 'i' ? ` && x >= -${most} && y >= -${most}` : ''})\n@always(true)`, step(`x: ${t}, y: ${t}`, '    state.n = (x * x + y * y) as u64'));
        holds(ticks(near(20000), 1, {}, ON), 1);
        assert.match(ticks(near(4000000000n / (t[0] === 'i' ? 2n : 1n)), 1, {}, ON).out, /^the program stops in tick 0: .*integer overflow/m);
    }
    // Two of three in each run, others with another KON_TEST_SEED.
    const turn = Number(process.env.KON_TEST_SEED || 0);
    for (const [i, one] of over.entries()) {
        if ((i + turn) % 3 === 0) continue;
        const text = game('n: u64', 'n: 0', `@requires(${one.ask})\n@always(true)`, step(`a: ${one.t}`, `    state.n = (${one.sum}) as u64`));
        const r = ticks(text, 2, {}, ON);
        assert.equal(r.status, 1, `${one.sum}, ${one.t}: ${r.out}${r.err}`);
        assert.match(r.out, /^the program stops in tick 0: .*integer overflow/m);
        assert.match(r.out, new RegExp(`\\ba = ${one.a}\\b`), `${one.sum}, ${one.t}`);
        if (i % 4 === 0) holds(ticks(text, 2), 2);
    }
});

part('refused', () => {
    const plain = game('n: u64', 'n: 0', '@always(true)', 'func step(state: edit S, tick: u64) { }');
    for (const [text, args, why] of [
        [plain, ['--ticks', '0'], /K2-USAGE: --ticks and --timeout take a number from 1 to 100000/],
        [plain, ['--ticks', '100001'], /K2-USAGE: --ticks and --timeout take/],
        [plain, ['--ticks', 'many'], /K2-USAGE/],
        [plain, ['--ticks'], /K2-USAGE/],
        [plain, ['--timeout', '5'], /K2-USAGE: --timeout says how long/],
        [plain.replace('@deterministic\n', ''), ['--ticks', '3'], /K2-USAGE: --ticks follows only a `@deterministic`/],
        [plain.replace('start: begin, ', ''), ['--ticks', '3'], /K2-USAGE: --ticks needs a `step` in this file with `@simulation\(start: begin\)`/],
    ]) {
        const r = run(kon, ['check', write('bad.kon', text), ...args]);
        assert.equal(r.status, 2, `${args}: ${r.out}${r.err}`);
        assert.match(r.out + r.err, why, args.join(' '));
    }
    const wrong = ticks(plain.replace('@always(true)', '@always(state.m == 0)'), 3);
    assert.match(wrong.out, /^K2-TYPE-002/);
    // C's `sqrt` is always the processor's instruction, so a `@deterministic` function may take it; no other foreign code.
    const foreign = name => plain.replace('{ }\nfunc main', `{ unsafe { if ${name}(2.0) > 1.5 { state.n = 1 } } }\nextern "C" func ${name}(x: f64): f64\nfunc main`);
    holds(ticks(foreign('sqrt'), 3), 3);
    assert.match(ticks(foreign('cbrt'), 3).out, /^K2-EFFECT-001/);
    // Without rules it looks for what stops the program.
    holds(ticks(plain.replace('@always(true)\n', ''), 3), 3);
    // And the command leaves nothing behind when it found nothing.
    assert.deepEqual(fs.readdirSync(process.env.TEMP || '/tmp').filter(name => /^kon-ticks-(source|answer|none)/.test(name) && Date.now() - fs.statSync(path.join(process.env.TEMP || '/tmp', name)).mtimeMs < 2000), []);
});
if (!process.env.KON_TEST_KEEP) fs.rmSync(work, { recursive: true, force: true });
console.log(`PASS rules over the first ticks: ${checks} runs`);
