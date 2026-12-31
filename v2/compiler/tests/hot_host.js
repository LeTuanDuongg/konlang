'use strict';
// The hot-reload host in Kon (v2/runtime/kon/hot_reload.kon and tweak.kon, PURE_KON_RUNTIME.md) against the C one
// (v2/lib/hot_reload.c, tweak.c): one Kon host program runs three builds of the H3 game (fixtures/h3/game.kon) through
// a first load, a live @tweak change, a reload in place, a layout change migrated from the compiler's KHSM schema, a
// refused layout change, and close. Built once with the C files and once with --kon-opt and the Kon objects alone (no
// clang, no ld.lld), it must print the same lines, and the game's blocks must all be given back.
// usage: node v2/compiler/tests/hot_host.js KON CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [konArg, clangArg] = process.argv.slice(2);
const root = path.resolve(__dirname, '../../..');
const kon = path.resolve(konArg), clang = path.resolve(clangArg);
const work = fs.mkdtempSync(path.join(root, 'target/hot-host-'));
const env = { ...process.env, KON_CC: clang, KON_BUILD_TIMINGS: '1', KON_OBJECT_CACHE: '0' };
const run = (program, args) => spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 300000, windowsHide: true });
const at = name => path.join(work, name);
const slash = p => p.replaceAll('\\', '/');
function must(made, what) {
    assert.equal(made.status, 0, `${what}\n${made.stdout}${made.stderr}`);
    return made;
}
const noTools = (made, what) => assert.deepEqual(made.stdout.split(/\r?\n/).filter(l => /^K2-TOOL: .*(clang|lld)/i.test(l)), [], `${what} started clang or ld.lld`);

// The Kon objects: beside the compiler when it was installed with them, else made here.
const objects = {};
for (const name of ['hot_reload', 'tweak']) {
    const installed = path.join(path.dirname(kon), 'runtime', name + '.o');
    if (fs.existsSync(installed)) { objects[name] = installed; continue; }
    objects[name] = at(name + '.o');
    noTools(must(run(kon, ['build', `v2/runtime/kon/${name}.kon`, '-o', objects[name], '--kon-opt', '--no-check-overflow', '--shared']), name), name);
}

// The games: a with a live tweak, b with other code, c with another layout.
const fixture = fs.readFileSync(path.join(__dirname, 'fixtures/h3/game.kon'), 'utf8').replace(/\r\n/g, '\n').replaceAll('"../../../../lib/', '"../../v2/lib/');
const bias = [['func gain()', '@tweak(-3, 3)\nconst bias: i64 = 2\nfunc gain()'], ['gain(): i64 { return ', 'gain(): i64 { return bias + ']];
const variants = { a: bias, b: [['return 1 }', 'return 1000 }'], ['"one"', '"two"'], ...bias], c: [['    score: i64\n', '    score: i64\n    extra: i64\n'], ['score: 0,', 'score: 0, extra: 0,'], ...bias] };
const games = {};
for (const [name, edits] of Object.entries(variants)) {
    let text = fixture;
    for (const [from, to] of edits) { assert.ok(text.includes(from), from); text = text.replace(from, to); }
    fs.writeFileSync(at(`game_${name}.kon`), text);
    games[name] = at(`game_${name}.dll`);
    must(run(kon, ['build', at(`game_${name}.kon`), '--hot-reload', '--kon-opt', '-o', games[name]]), `game ${name}`);
}

const host = `
import "../../v2/lib/hot_reload.kon" as hot
import "../../v2/lib/sys.kon" as sys
import "../../v2/lib/tweak.kon" as tweak

func publish(source: str, target: str, pad: u64): bool {
    var bytes: List<u8> = list[]
    if !sys.readFile(source, edit bytes) { return false }
    for i in 0..pad { bytes.add(0 as u8) }
    return sys.writeFile(target, view bytes)
}
func tweaks() {
    for i in 0..tweak.count() {
        let name = tweak.nameAt(i)
        if some(value) = tweak.valueAt(i) { print("tweak {name}") }
    }
}

func main(): i32 {
    let live = "${slash(at('live.dll'))}"
    if !publish("${slash(games.a)}", live, 1) || hot.start(live).isErr() { return 1 }
    tweaks()
    for i in 0..(3 as u64) { hot.step(1.0) }
    hot.render()
    if tweak.setInteger("bias", 3).isErr() { return 2 }
    if tweak.setInteger("bias", 9).isOk() { return 3 }
    hot.step(1.0)
    hot.render()
    if !publish("${slash(games.b)}", live, 2) { return 4 }
    if some(first) = hot.reloadLive() {
        if first.isErr() || (take first).unwrap() != hot.ReloadOutcome.InPlace { return 5 }
    } else { return 6 }
    hot.step(1.0)
    hot.render()
    if !publish("${slash(games.c)}", live, 3) { return 7 }
    // Refused without migration, then migrated from the schema.
    if some(refused) = hot.reload() {
        if refused.isOk() { return 8 }
    } else { return 9 }
    hot.render()
    // The refused file counts as seen: migrate takes it on purpose.
    if hot.migrate().isErr() { return 10 }
    hot.step(1.0)
    hot.render()
    tweaks()
    let layout = hot.layout(false)
    let known = layout[0] != 0
    print("layout {known}")
    hot.close()
    let blocks = hot.liveBlocks()
    let running = hot.isRunning()
    print("blocks {blocks} running {running}")
    return 0
}
`;
fs.writeFileSync(at('host.kon'), host);
const hosts = [
    ['C', ['--fast-dev', '--link', 'v2/lib/hot_reload.c', 'v2/lib/tweak.c', 'v2/lib/sys.c']],
    ['Kon', ['--kon-opt', '--link', objects.hot_reload, objects.tweak]],
];
const outputs = [];
for (const [name, flags] of hosts) {
    const exe = at(`host_${name}.exe`);
    const made = must(run(kon, ['build', at('host.kon'), '-o', exe, ...flags]), `${name} host`);
    if (name === 'Kon') noTools(made, 'the Kon host');
    fs.rmSync(at('live.dll'), { force: true });
    const ran = run(exe, []);
    assert.equal(ran.status, 0, `${name} host\n${ran.stdout}${ran.stderr}`);
    outputs.push(ran.stdout.trim().split(/\r?\n/));
}
// The host and the game library print through buffers of their own, so only each one's order is compared.
const own = lines => lines.filter(l => /^(tweak|layout|blocks) /.test(l));
const game = lines => lines.filter(l => !/^(tweak|layout|blocks) /.test(l));
assert.deepEqual(own(outputs[1]), own(outputs[0]), 'the Kon host differs from the C one');
assert.deepEqual(game(outputs[1]), game(outputs[0]), 'the game under the Kon host differs from the C one');
assert.deepEqual(game(outputs[0]).length, 5, outputs[0].join('\n'));
assert.ok(outputs[0].includes('blocks 0 running false'), outputs[0].join('\n'));
assert.ok(outputs[0].some(l => /^tweak /.test(l)), outputs[0].join('\n'));
assert.deepEqual(fs.readdirSync(work).filter(name => name.includes('.hot-')), [], 'private copies left behind');
// A field under a new name keeps its value (`@renamedFrom`); the same old name twice is refused.
const renamed = path.join(__dirname, 'fixtures/h3');
for (const name of ['before', 'after']) must(run(kon, ['build', path.join(renamed, name + '.kon'), '--hot-reload', '--kon-opt', '-o', at(name + '.dll')]), name);
must(run(kon, ['build', path.join(renamed, 'rename_host.kon'), '-o', at('rename.exe'), '--kon-opt', '--link', objects.hot_reload, objects.tweak]), 'rename host');
const moved = spawnSync(at('rename.exe'), [], { cwd: work, env, encoding: 'utf8', timeout: 60000, windowsHide: true });
assert.equal(moved.status, 0, `rename host\n${moved.stdout}${moved.stderr}`);
assert.match(moved.stdout, /^52\r?$/m, 'score 41, one step of 1, one of 10');
assert.notEqual(run(kon, ['check', path.join(renamed, 'reject-rename.kon')]).status, 0, 'two fields from one');
fs.rmSync(work, { recursive: true, force: true });
console.log(`hot host: the Kon host (hot_reload.kon, tweak.kon, --kon-opt, no clang) prints what the C one does through a tweak, a reload in place, a refused and a migrated layout change (${outputs[0].length} lines): PASS`);
