'use strict';
// Spec 26.78 (X2.17): `@always` and `@within` before the `step` of a game, checked after each tick of a
// `--check-temporal` build and on a recording, and nothing of them in any other build.
//  1. every build reads them; without the flag its image has every byte of the same program without them;
//  2. a rule that breaks names its tick, stops the program there and leaves a recording that shows it, in four builds;
//  3. a recording of a build without the checks is checked by one with them;
//  4. refused with K2-RULE-001, or with the rule of the language it breaks.
// usage: node v2/compiler/tests/rules_over_time.js KON CLANG
// spec: 26.78/where-they-stand, 26.78/always-cond, 26.78/within-time-cond, 26.78/simulation-start-begin-rate-60
// spec: 26.78/read-in-every-build-kept-in-one, 26.78/a-broken-rule-stops-the-program, 26.78/old-recordings
// spec: 26.78/what-a-run-that-breaks-no-rule-has
// spec: 26.48/always-cond-within-5-s-cond-the, 26.48/simulation-start-f-rate-60-the-step
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/rules_over_time.js KON CLANG');
const kon = path.resolve(konArg);
const root = path.resolve(__dirname, '../../..');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(path.resolve(process.env.KON_TEST_DIR || path.join(root, 'target')), 'rules-'));
const env = { ...process.env, KON_CC: path.resolve(clangArg) };
const fixture = fs.readFileSync(path.join(__dirname, 'fixtures/rules/duel.kon'), 'utf8').replace(/\r\n/g, '\n');
const MODES = { O0: [], 'fast-dev': ['--fast-dev'], 'kon-opt': ['--kon-opt'], release: ['--release'] };
let checks = 0;

function run(program, args, more = {}) {
    const r = spawnSync(program, args, { cwd: work, env: { ...env, ...more }, encoding: 'utf8', timeout: 300000, windowsHide: true, maxBuffer: 64 << 20 });
    assert.ifError(r.error);
    checks++;
    return { status: r.status, out: r.stdout.replace(/\r\n/g, '\n'), err: r.stderr.replace(/\r\n/g, '\n') };
}
function write(name, text) { fs.writeFileSync(path.join(work, name), text); return name; }
function swap(text, from, to) {
    assert.equal(text.split(from).length, 2, `"${from}" stands once`);
    return text.replace(from, to);
}
function build(name, exe, ...flags) {
    const r = run(kon, ['build', name, '-o', exe, ...flags]);
    assert.equal(r.status, 0, `${name} ${flags}: ${r.out}${r.err}`);
    return path.join(work, exe);
}
const RULES = /^@(always|within|simulation).*$/gm;

// 1. The same name and the same lines, so the paths and lines of a debug build agree.
for (const [mode, flags] of Object.entries(MODES)) {
    for (const more of [[], ['--trace-failure']]) {
        const images = [];
        for (const text of [fixture, fixture.replace(RULES, '')]) {
            write('same.kon', text);
            images.push(fs.readFileSync(build('same.kon', 'same.exe', ...flags, ...more)));
        }
        // A traced image names the sources it is of, which are not the same text here.
        if (more.length) assert.equal(images[0].length, images[1].length, `${mode} traced`);
        else assert.ok(images[0].equals(images[1]), `${mode}: the rules left something in the image`);
        checks++;
    }
}
write('duel.kon', fixture);
assert.equal(run(kon, ['check', 'duel.kon']).status, 0);

// 2. A run that keeps the rules, and one tick that breaks each of them.
const HOLD = '@within(500.ms, state.bullets == 0)';
const broken = {
    // Healing that does not say so.
    always: [swap(fixture, 'state.healed = true', 'state.healed = tick != 270'), 270, '@always(state.hp <= old(state.hp) || state.healed)', /\bhealed: false/],
    // One bullet that stays: fired at tick 253, and false for 31 ticks at 283.
    within: [swap(fixture, 'if state.fired == 20 {', 'if state.fired == 20 && (tick < 253 || tick > 300) {'), 283, `${HOLD}, false for 31 ticks in a row (30 may be)`, /\bbullets: 1\b/],
};
for (const [mode, flags] of Object.entries(MODES)) {
    const good = run(build('duel.kon', 'duel.exe', '--check-temporal', ...flags), []);
    assert.equal(good.status, 0, `${mode}: ${good.err}`);
    assert.equal(good.out, 'hp 0 shield 0\n', mode);
    assert.match(good.err, /^no break in 600 ticks: @always\(state\.hp <= old\(state\.hp\) \|\| state\.healed\)$/m, mode);
    assert.match(good.err, /^no break in 600 ticks: @always\(state\.hp >= 0 && state\.shield >= 0\)$/m, mode);
    assert.match(good.err, /^no break in 600 ticks: @within\(500\.ms, state\.bullets == 0\), false for at most 19 ticks in a row \(30 may be\)$/m, mode);
    assert.ok(!fs.existsSync(path.join(work, 'kon-failure.ktr')), 'a run that keeps the rules leaves no recording');
    for (const [name, [text, tick, said, state]] of Object.entries(broken)) {
        write('broken.kon', text);
        const exe = build('broken.kon', 'broken.exe', '--check-temporal', ...flags);
        const r = run(exe, [], { KON_FAILURE_TRACE: `${name}.json` });
        assert.notEqual(r.status, 0, `${mode} ${name}`);
        assert.ok(r.err.includes(`rule broken in tick ${tick}: ${said}\n`), `${mode} ${name}: ${r.err}`);
        assert.match(r.err, /broken\.kon:\d+/, `${mode} ${name}: where the rule stands`);
        const seen = run(kon, ['replay', `${name}.ktr`]);
        assert.equal(seen.status, 0, `${mode} ${name}: ${seen.out}${seen.err}`);
        assert.ok(seen.out.includes(`stopped at a broken rule in tick ${tick}: ${said}`), `${mode} ${name}: ${seen.out}`);
        assert.match(seen.out, state, `${mode} ${name}`);
        // The tick before it, which kept the rule.
        const before = run(kon, ['replay', `${name}.ktr`, '--back', '1']);
        assert.equal(before.status, 0, before.out + before.err);
        assert.match(before.out, new RegExp(`the end of tick ${tick - 1},`), `${mode} ${name}`);
        // 3. The same program without the checks runs to its end; its recording is checked afterwards.
        const plain = build('broken.kon', 'plain.exe', '--trace-failure', ...flags);
        const free = run(plain, [], { KON_FAILURE_TRACE: 'free.json', KON_TRACE_KEEP: '1' });
        assert.equal(free.status, 0, `${mode} ${name}: ${free.err}`);
        assert.ok(!/rule|no break/.test(free.err), free.err);
        const checked = run(kon, ['replay', 'free.ktr', '--exe', 'broken.exe']);
        assert.equal(checked.status, 1, `${mode} ${name}: ${checked.out}${checked.err}`);
        assert.ok(checked.out.includes(`a broken rule in tick ${tick}: ${said}`), `${mode} ${name}: ${checked.out}`);
        assert.match(checked.out, state, `${mode} ${name}`);
        const json = JSON.parse(run(kon, ['replay', 'free.ktr', '--exe', 'broken.exe', '--json']).out);
        assert.deepEqual([json.stopped, json.tick, json.rule], ['rule', tick, said.split(', false')[0]], `${mode} ${name}`);
    }
    // A recording that keeps the rules, of a build without them.
    build('duel.kon', 'plain.exe', '--trace-failure', ...flags);
    assert.equal(run(path.join(work, 'plain.exe'), [], { KON_FAILURE_TRACE: 'kept.json', KON_TRACE_KEEP: '1' }).status, 0);
    const kept = run(kon, ['replay', 'kept.ktr', '--exe', 'duel.exe']);
    assert.equal(kept.status, 0, `${mode}: ${kept.out}${kept.err}`);
    assert.match(kept.err, /^no break in 600 ticks: @within/m, mode);
}

// A count starts again where a tick does not follow the one before, and says so; two states are counted apart.
const COUNT = `struct S { up: bool }
@within(3.ticks, state.up)
func step(state: edit S, tick: u64, up: bool) { state.up = up }
`;
const count = (name, body) => {
    write('count.kon', `${COUNT}func main() {\n    var a = S { up: true }\n    var b = S { up: true }\n${body}}\n`);
    return run(build('count.kon', 'count.exe', '--check-temporal', '--fast-dev'), []);
};
let r = count('three', '    for t in 0..(3 as u64) { step(edit a, t, false) }\n    step(edit a, 3, true)\n    print("ok {b.up}")\n');
assert.equal(r.status, 0, r.err);
assert.match(r.err, /no break in 4 ticks: @within\(3\.ticks, state\.up\), false for at most 3 ticks in a row \(3 may be\)\n/);
r = count('four', '    for t in 0..(4 as u64) { step(edit a, t, false) }\n    print("{b.up}")\n');
assert.notEqual(r.status, 0);
assert.match(r.err, /rule broken in tick 3: /);
r = count('gap', '    for t in 0..(3 as u64) { step(edit a, t, false) }\n    for t in 9..(12 as u64) { step(edit a, t, false) }\n    print("{b.up}")\n');
assert.equal(r.status, 0, r.err);
assert.match(r.err, /; counted anew 1 times, where a tick did not follow the one before\n/);
r = count('two', '    for t in 0..(3 as u64) {\n        step(edit a, t, false)\n        step(edit b, t, true)\n    }\n    step(edit b, 3, false)\n    step(edit a, 3, false)\n');
assert.match(r.err, /rule broken in tick 3: /);
r = count('apart', '    for t in 0..(3 as u64) {\n        step(edit a, t, false)\n        step(edit b, t, false)\n    }\n    step(edit a, 3, true)\n    step(edit b, 3, true)\n');
assert.equal(r.status, 0, r.err);
assert.match(r.err, /no break in 8 ticks/);
// After the tick's `defer` blocks, and at every way out.
write('late.kon', `struct S { n: i64 }
@always(state.n == old(state.n) + 1)
func step(state: edit S, tick: u64) {
    defer { state.n += 1 }
    if tick == 3 { return }
    if tick == 5 { state.n += 1 }
}
func main() {
    var s = S { n: 0 }
    for t in 0..(9 as u64) { step(edit s, t) }
}
`);
r = run(build('late.kon', 'late.exe', '--check-temporal', '--fast-dev'), []);
assert.match(r.err, /rule broken in tick 5: /, r.err);

// 4. Misuses.
const STEP = 'func step(state: edit S, tick: u64, n: i64) { state.a = n }\n';
const program = (marks, step = STEP) => `struct S { a: i64 }\nfunc begin(): S { return S { a: 0 } }\n${marks}\n${step}func main() { }\n`;
const refused = [
    [program('@always(state.a >= 0)', 'func tick(state: edit S, tick: u64) { }\n'), 'K2-RULE-001', 3],
    [program('@always(state.a >= 0)', 'func step(state: edit S, dt: f64) { }\n'), 'K2-RULE-001', 3],
    [program('@always(tick >= 0)', 'func step(state: view S, tick: u64) { }\n'), 'K2-RULE-001', 3],
    [program('@always(tick >= 0)', 'func step(state: edit S, tick: u64): i64 { return 1 }\n'), 'K2-RULE-001', 3],
    [program('@always(tick >= 0)', 'func step<T>(state: edit T, tick: u64) { }\n'), 'K2-RULE-001', 3],
    [`struct S {\n    a: i64\n    @always(self.a >= 0)\n    func step(edit self, tick: u64) { self.a = 1 }\n}\nfunc main() { }\n`, 'K2-RULE-001', 3],
    ['@always(true)\nstruct S { a: i64 }\nfunc main() { }\n', 'K2-RULE-001', 1],
    [program('@always'), 'K2-RULE-001', 3],
    [program('@within(5.s, state.a >= 0)'), 'K2-RULE-001', 3],
    [program('@within(5, state.a >= 0)'), 'K2-RULE-001', 3],
    [program('@within(5.m, state.a >= 0)'), 'K2-RULE-001', 3],
    [program('@within(0.ticks, state.a >= 0)'), 'K2-RULE-001', 3],
    [program('@simulation(rate: 30) @within(50.ms, state.a >= 0)'.replace(') @', ')\n@')), 'K2-RULE-001', 4],
    [program('@simulation(rate: 0)'), 'K2-RULE-001', 3],
    [program('@simulation()'), 'K2-RULE-001', 3],
    [program('@simulation(start: nobody)'), 'K2-RULE-001', 3],
    [program('@simulation(start: main)'), 'K2-RULE-001', 3],
    [program('@simulation(speed: 3)'), 'K2-SYN-003', 3],
    [program('@simulation(rate: 60)\n@simulation(rate: 30)'), 'K2-ATTR', 4],
    [program('@always(state.a)'), 'K2-TYPE', 3],
    [program('@always(state.b == 1)'), 'K2-TYPE-002', 3],
    [program('@always(old(old(state.a)) == 1)'), 'K2-CONTRACT-001', 3],
    [program('@always(change(1))', `${STEP}func change(n: i64): bool {\n    print(n)\n    return true\n}\n`), 'K2-CONST', 3],
];
for (const [text, code, line] of refused) {
    write('bad.kon', text);
    const r = run(kon, ['check', 'bad.kon']);
    assert.notEqual(r.status, 0, `accepted:\n${text}`);
    assert.ok(r.out.startsWith(code), `${code} expected for\n${text}\n${r.out}${r.err}`);
    assert.match(r.out, new RegExp(`bad\\.kon:${line}:`), `${code} at line ${line} of\n${text}\n${r.out}`);
}
write('duel.kon', fixture);
for (const flags of [['--hot-reload'], ['--shared'], ['--race'], ['--no-debug-traps', '--fast-dev'], ['--check-temporal']]) {
    const r = run(kon, ['build', 'duel.kon', '-o', 'no.exe', '--check-temporal', ...flags]);
    assert.notEqual(r.status, 0, `${flags}`);
    assert.ok(!fs.existsSync(path.join(work, 'no.exe')), `${flags}`);
}
r = run(kon, ['build', 'duel.kon', '-o', 'no.exe', '--large-program'], { KON_UNITS: '1' });
assert.notEqual(r.status, 0);
assert.match(r.out + r.err, /K2-RULE-001/);
if (!process.env.KON_TEST_KEEP) fs.rmSync(work, { recursive: true, force: true });
console.log(`PASS rules over time: ${checks} runs`);
