'use strict';

// H3: entry and state checks, layout fingerprints, and repeated reloads that keep the state.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/h3-'));
const env = { ...process.env, KON_CC: clang, PATH: path.dirname(clang) + path.delimiter + process.env.PATH };
const exe = process.platform === 'win32' ? '.exe' : '';
const dll = process.platform === 'win32' ? '.dll' : '.so';
const at = name => path.join(work, name);
function run(program, args, options = {}) {
    const result = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 180000, windowsHide: true, ...options });
    assert.ifError(result.error);
    return result;
}
const fixture = fs.readFileSync(path.join(__dirname, 'fixtures/h3/game.kon'), 'utf8').replace(/\r\n/g, '\n')
    .replaceAll('"../../../../lib/', '"../../v2/lib/');
function library(name, edits, flags = []) {
    let text = fixture;
    for (const [from, to] of edits) { assert.ok(text.includes(from), from); text = text.replace(from, to); }
    fs.writeFileSync(at(name + '.kon'), text);
    const result = run(kon, ['build', at(name + '.kon'), '--hot-reload', '-o', at(name + dll), ...flags]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return at(name + dll);
}

// Two behaviours of one layout, and layouts that must be refused.
const second = [['return 1 }', 'return 1000 }'], ['"one"', '"two"']];
for (const [mode, flags, host] of [['debug', [], []], ['fast-dev', ['--fast-dev'], []], ['kon-opt', ['--kon-opt', '--no-check-overflow'], ['-O2']], ['overflow', ['--kon-opt', '--check-overflow'], ['-O2']], ['release', ['--release'], ['-O2']], ['asan', ['--sanitize=address'], ['-fsanitize=address']]]) {
    // Both images must keep the override (zero) instead of their default (-1).
    const bias = [['func gain()', '@tweak(-1, 1)\nconst bias: i64 = -1\nfunc gain()'], ['gain(): i64 { return ', 'gain(): i64 { return bias + ']];
    const a = library('a-' + mode, bias, flags), b = library('b-' + mode, [...second,...bias], flags);
    const other = library('c-' + mode, [['    score: i64\n', '    score: i64\n    extra: i64\n'], ['score: 0,', 'score: 0, extra: 0,']], flags);
    const program = at('host-' + mode + exe);
    const built = run(clang, [...host, '-g', path.join(__dirname, 'fixtures/h3/host.c'), '-o', program, ...(process.platform === 'win32' ? [] : ['-ldl'])]);
    assert.equal(built.status, 0, built.stderr);
    const result = run(program, [at('live ' + mode + ' đ' + dll).replace(' đ', ''), a, b, other, '100']);
    assert.equal(result.status, 0, mode + ' ' + result.stdout + result.stderr);
    const lines = result.stdout.trim().split(/\r?\n/);
    // 100 rounds with ten extra steps: code A earns 1 per step and code B 1000, starting with A.
    let score = 0, tick = 0;
    // The superseded load kept A alive. The next poll picked up B.
    const expected = [['one', 1, 1], ['two', 2, 1001]];
    const loaded = i => i % 2 ? 1000 : 1;
    for (let i = 1; i <= 100; ++i) {
        score += loaded(i - 1); ++tick;
        if (i % 25 === 0) expected.push([loaded(i - 1) === 1 ? 'one' : 'two', tick, score]);
        if (i % 10 === 0) { score += loaded(i - 1); ++tick; }
    }
    expected.push(['one', tick + 1, score + 1], ['one', 1, 1]);
    assert.deepEqual(lines.map(line => { const w = line.split(' '); return [w[0], +w[2], +w[3]]; }), expected, result.stdout);
    assert.deepEqual(fs.readdirSync(work).filter(name => name.includes('.hot-')), [], 'private copies left behind');
}

// The fingerprint follows meaning, not source text.
function print(name, edits) {
    const file = library(name, edits);
    const program = at('print' + exe);
    if (!fs.existsSync(program)) {
        fs.writeFileSync(at('print.c'), `#include <stdio.h>\n#include "${path.join(root, 'v2/lib/tweak.c').replaceAll('\\', '/')}"\n#include "${path.join(root, 'v2/lib/hot_reload.c').replaceAll('\\', '/')}"
void *kon_v2_alloc(uint64_t n) { return malloc(n); }\nvoid *kon_v2_realloc(void *p, uint64_t n) { return realloc(p, n); }\nvoid kon_v2_free(void *p) { free(p); }
int main(int c, char **v) { (void)c; for (const char *p = v[1]; *p; ++p) kon_hot_path_byte((uint8_t)*p); int s = kon_hot_load();
for (int i = 0; i < 4; ++i) printf("%016llx", (unsigned long long)kon_hot_layout_word(0, i)); kon_hot_close(); return s ? 1 : 0; }\n`);
        const built = run(clang, [at('print.c'), '-o', program, ...(process.platform === 'win32' ? [] : ['-ldl'])]);
        assert.equal(built.status, 0, built.stderr);
    }
    const result = run(program, [file]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^[0-9a-f]{64}$/);
    return result.stdout;
}
const base = print('p0', []);
assert.equal(print('p1', second), base, 'code changes keep the layout');
assert.equal(print('p2', [['func gain()', 'struct Unused {\n    a: List<u8>\n}\nfunc spare(x: List<f64>): u64 { return x.length }\nfunc gain()']]), base, 'unrelated types keep the layout');
const changed = [
    print('p3', [['    tick: u64\n    score: i64\n', '    score: i64\n    tick: u64\n']]),
    print('p4', [['    Calm\n    Angry(i64)\n', '    Angry(i64)\n    Calm\n']]),
    print('p5', [['    Angry(i64)\n', '    Angry(i64)\n    Asleep\n']]),
    print('p6', [['grid: [i32; 4]', 'grid: [i32; 5]'], ['grid: [1, 2, 3, 4]', 'grid: [1, 2, 3, 4, 5]']]),
    print('p7', [['near: Option<Box<i64>>', 'near: Option<Box<u64>>'], ['some(Box(world.score))', 'some(Box(world.tick))']]),
    print('p8', [['score: i64', 'points: i64'], ['score: 0', 'points: 0'], ['world.score += gain()', 'world.points += gain()'],
        ['Mood.Angry(world.score)', 'Mood.Angry(world.points)'], ['some(Box(world.score))', 'some(Box(world.points))'], ['{world.score}', '{world.points}']]),
];
assert.equal(new Set([base, ...changed]).size, changed.length + 1, 'every layout change has its own fingerprint');

// Rejections: the message and the line it points at.
const shell = (state, before = '', value = 'State { a: 0 }') =>
    `${before}pub struct State {\n    ${state}\n}\npub func init(): State { return ${value} }\npub func step(state: edit State, dt: f64) { }\npub func render(state: view State) { }\n`;
const rejects = [
    ['str', shell('a: str', '', 'State { a: "x" }'), 2, /because of `a`: a `str` points into the library; use String/],
    ['function', shell('a: Func<i64, i64>', 'func f(x: i64): i64 { return x }\n', 'State { a: f }'), 3, /function value/],
    ['pointer', shell('a: *u8', 'extern "C" func p(): *u8\nfunc q(): *u8 { unsafe { return p() } }\n', 'State { a: q() }'), 4, /raw pointer/],
    ['nested', shell('a: List<Option<Inner>>', 'struct Inner {\n    label: str\n}\n', 'State { a: list[] }'), 2, /because of `label`/],
    ['boxed', shell('a: Box<str>', '', 'State { a: Box("x") }'), 2, /`str`/],
    ['payload', shell('a: Kind', 'enum Kind {\n    Quiet\n    Named(str)\n}\n', 'State { a: Kind.Quiet }'), 3, /because of `Named`/],
    ['no-init', 'pub func step(state: edit u64, dt: f64) { }\n', 1, /needs `pub func init\(\): State`; there is no `init`/],
    ['no-step', shell('a: i64').replace(/pub func step.*\n/, ''), 1, /there is no `step`/],
    ['no-render', shell('a: i64').replace(/pub func render.*\n/, ''), 1, /there is no `render`/],
    ['init-scalar', shell('a: i64').replace('init(): State { return State { a: 0 } }', 'init(): i64 { return 0 }'), 4, /State is a struct/],
    ['init-argument', shell('a: i64').replace('init()', 'init(seed: i64)'), 4, /State is a struct/],
    ['step-view', shell('a: i64').replace('state: edit State', 'state: view State'), 5, /must be `pub func step/],
    ['step-f32', shell('a: i64').replace('dt: f64', 'dt: f32'), 5, /must be `pub func step/],
    ['step-result', shell('a: i64').replace('dt: f64) { }', 'dt: f64): i64 { return 0 }'), 5, /must be `pub func step/],
    ['render-edit', shell('a: i64').replace('render(state: view', 'render(state: edit'), 6, /must be `pub func render/],
];
for (const [name, text, line, message] of rejects) {
    const file = at(name + '.kon');
    fs.writeFileSync(file, text);
    const result = run(kon, ['build', file, '--hot-reload', '-o', at(name + dll)]);
    const output = result.stdout + result.stderr;
    assert.equal(result.status, 3, name + ': ' + output);
    assert.match(output, /^K2-HOT-001: /, name + ': ' + output);
    assert.match(output, message, name);
    assert.match(output, new RegExp(name.replace('.', '\\.') + '\\.kon:' + line + ':'), name + ': ' + output);
    assert.ok(!fs.existsSync(at(name + dll)), name);
    // The same file is an ordinary module without the flag.
    if (!name.startsWith('no-')) assert.equal(run(kon, ['check', file]).status, 0, name);
}

for (const flags of [['--release', '--lto'], ['--max-perf'], ['--release', '--pgo-gen'], ['--target', 'wasm32-wasi'], ['--hot-reload']]) {
    assert.equal(run(kon, ['build', at('p0.kon'), '--hot-reload', ...flags, '-o', at('x' + dll)]).status, 2, flags.join(' '));
}
// Tweaks: values live in the host, survive a reload, and yield to new bounds.
const tuned = (text, speed) => { fs.writeFileSync(at('tuned.kon'), `import "../../v2/lib/tweak.kon" as tweak
pub struct State {
    at: f64
}
pub func init(): State { return State { at: 0.0 } }
pub func step(state: edit State, dt: f64) { state.at += ${speed} * dt }
pub func render(state: view State) { print("${text} {state.at}") }
`);
    const result = run(kon, ['build', at('tuned.kon'), '--hot-reload', '-o', at(text + dll), '--link', 'v2/lib/tweak.c']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return at(text + dll); };
const speeds = [tuned('slow', 'tweak.number("speed", 1.0, 0.0, 10.0)'), tuned('twice', '2.0 * tweak.number("speed", 3.0, 0.0, 10.0)'), tuned('tight', 'tweak.number("speed", 1.0, 0.0, 5.0)')];
const slash = p => p.replaceAll('\\', '/');
fs.writeFileSync(at('tuner.kon'), `import "../../v2/lib/hot_reload.kon" as hot
import "../../v2/lib/tweak.kon" as tweak
import "../../v2/lib/sys.kon" as sys
func swap(path: str): bool {
    var bytes: List<u8> = list[]
    if !sys.readFile(path, edit bytes) || !sys.writeFile("${slash(at('tuned-live' + dll))}", view bytes) { return false }
    return true
}
func frame() {
    hot.step(1.0)
    hot.render()
}
func main(): i32 {
    if !swap("${slash(speeds[0])}") || hot.start("${slash(at('tuned-live' + dll))}").isErr() { return 1 }
    if tweak.count() != 0 { return 2 }
    frame()
    if tweak.setNumber("speed", 7.0).isErr() || tweak.setNumber("speed", 11.0).isOk() || tweak.setInteger("speed", 2).isOk() { return 3 }
    frame()
    sys.sleepMillis(20)
    if !swap("${slash(speeds[1])}") || hot.reload().isNone() { return 4 }
    frame()
    sys.sleepMillis(20)
    if !swap("${slash(speeds[2])}") || hot.reload().isNone() { return 5 }
    frame()
    hot.close()
    return 0
}
`);
assert.equal(run(kon, ['build', at('tuner.kon'), '-o', at('tuner' + exe), '--link', 'v2/lib/hot_reload.c', 'v2/lib/tweak.c', 'v2/lib/sys.c']).stdout, '');
const tuner = run(at('tuner' + exe), []);
assert.equal(tuner.status, 0, tuner.stdout + tuner.stderr);
// 1, then 7 live, then 2 * 7 in new code, then back to the default of 1 because 7 is above the new bound.
assert.deepEqual(tuner.stdout.trim().split(/\r?\n/), ['slow 1', 'slow 8', 'twice 22', 'tight 23']);

// An ordinary library is not a game.
assert.equal(run(kon, ['build', at('p0.kon'), '--shared', '-o', at('plain' + dll)]).status, 0);
assert.equal(run(at('print' + exe), [at('plain' + dll)]).status, 1);
// The declarations must bind before init, even for unused values. No
// manual tweak library calls or extra link flags in the game DLL.
const annotated = `import "settings.kon" as cfg
@tweak(-2.0, 10.0)
const speed: f64 = 1.0
@tweak(false, true)
const moving: bool = true
@tweak(-128, 127)
const delta: i8 = 1
@tweak(0, 18446744073709551615)
const top: u64 = 1
pub struct State { at: f64 }
pub func init(): State { return State { at: 0.0 } }
pub func step(state: edit State, dt: f64) {
    if moving { state.at += speed * dt + (delta as f64) + (cfg.rate as f64) }
    if top == 18446744073709551615 { state.at += 100.0 }
}
pub func render(state: view State) { print("{state.at}") }
`;
fs.writeFileSync(at('settings.kon'),'@tweak(0.0, 4.0)\npub const rate: f32 = 0.0\n');
const gameFile = at('annotated.kon');
const app = at('annotated' + dll);
for (const bad of ['const SIZE: u64 = top','const func value(): u64 { return top }',
    'func unsafeLength() { let a: [i32; top] = [1] }']) {
    fs.writeFileSync(gameFile, annotated+bad+'\n');
    const control = run(kon,['check',gameFile]);
    assert.equal(control.status,0,control.stdout+control.stderr);
    const rejected = run(kon,['build',gameFile,'--hot-reload','-o',app]);
    assert.equal(rejected.status,3,rejected.stdout+rejected.stderr);
    assert.match(rejected.stdout+rejected.stderr,/K2-(TYPE|NAME|CONST)/);
}
fs.writeFileSync(gameFile,annotated+'@pure\nfunc observe(): f64 { return speed }\n');
const effect = run(kon,['build',gameFile,'--hot-reload','-o',app]);
assert.equal(effect.status,4,effect.stdout+effect.stderr);
assert.match(effect.stdout+effect.stderr,/K2-EFFECT-001: @pure function observe/);
fs.writeFileSync(gameFile,annotated);
fs.writeFileSync(at('adjust.kon'),`import "../../v2/lib/hot_reload.kon" as hot
import "../../v2/lib/tweak.kon" as tweak
func frame() {
    hot.step(1.0)
    hot.render()
}
func main(): i32 {
    if hot.start("${slash(app)}").isErr() { return 1 }
    if tweak.count() != 5 { return 2 }
    frame()
    if tweak.setNumber("unknown", 1.0).isOk() || tweak.setNumber("speed", 7.0).isErr() { return 3 }
    if tweak.setNumber("speed", 11.0).isOk() || tweak.setInteger("speed", 2).isOk() { return 4 }
    if tweak.setNumber("rate", 1.5).isErr() || tweak.setInteger("delta", -2).isErr() { return 5 }
    if tweak.setInteger("delta", -129).isOk() || tweak.setInteger("top", -1).isOk() { return 6 }
    frame()
    if tweak.setFlag("moving", false).isErr() { return 7 }
    if tweak.setUnsigned("top", 18446744073709551615).isErr() { return 8 }
    frame()
    var seen = false
    for i in (0 as u64)..tweak.count() {
        match tweak.valueAt(i) {
            some(value) => {
                match value {
                    tweak.TweakValue.Unsigned(low, high, first, now) => {
                        if low != 0 || high != 18446744073709551615 || first != 1 || now != high { return 10 }
                        seen = true
                    }
                    _ => {}
                }
            }
            none => { return 11 }
        }
    }
    if !seen { return 12 }
    tweak.reset("top")
    tweak.reset("moving")
    frame()
    hot.close()
    if tweak.count() != 0 || tweak.setNumber("speed", 1.0).isOk() { return 9 }
    return 0
}
`);
for (const flags of [[],['--release'],['--sanitize=address']]) {
    const built = run(kon,['build',gameFile,'--hot-reload','-o',app,...flags],
        {env:{...env,KON_BUILD_TIMINGS:'1'}});
    const log = built.stdout+built.stderr;
    assert.equal(built.status,0,log);
    assert.match(log,/K2-TIME: frontend /);
    assert.match(log,/K2-TIME: clang_compile /);
    // Only plain debug builds omit the IR round trip.
    assert.equal(log.includes('K2-TIME: optimize '),flags.length>0,log);
    const host = at('adjust'+exe);
    const linked = run(kon,['build',at('adjust.kon'),'-o',host,...flags,'--link','v2/lib/hot_reload.c','v2/lib/tweak.c']);
    assert.equal(linked.status,0,linked.stdout+linked.stderr);
    const changed = run(host,[]);
    assert.equal(changed.status,0,changed.stdout+changed.stderr);
    assert.deepEqual(changed.stdout.trim().split(/\r?\n/),['2','8.5','108.5','115']);
}
fs.rmSync(work, { recursive: true });
console.log('H3 hot reload: state kept through 100 swaps at O0, --fast-dev, --kon-opt, O2 and ASan with zero live blocks; refused superseded loads, layouts and bad files; typed @tweak cells kept across reloads; ' +
    `${changed.length} layout changes distinguished; ${rejects.length} pinned rejections`);
