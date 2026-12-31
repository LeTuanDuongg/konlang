'use strict';
// Saved state brought up to date step by step (spec 26.96, docs/v3/language/SAVED_STATE.md).
//  1. fixtures/saved/reject-*.kon: a chain that misses a step, has two steps from one version, ends elsewhere or names what is
//     no step is refused at the word that is wrong; so are states that cannot be saved and versions no save could tell apart.
//  2. v2/lib/saved_test.kon in four build modes and under AddressSanitizer: there and back, older versions, and every changed,
//     cut, foreign and newer file refused.
//  3. Three programs, each built from its own source: the files of the older two are read by the newest, and the newest's are
//     refused by the others with the reason. The files are the same bytes in every build mode.
//  4. A frozen image (std/hot_image.kon) of an older library goes through the steps too. Live reloads are in reload_matrix.js.
//  5. Faults planted in the library must be noticed by its test.
// usage: node v2/compiler/tests/saved_state.js KON CLANG [--only PATTERN]
// spec: 26.48/saved-steps-struct-older-saves-are-brought
// spec: 26.96/the-chain-is-checked, 26.96/two-functions-are-declared, 26.96/a-save-s-version-is-its-table
// spec: 26.96/reloads-and-images, 26.96/value-as-t
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const [kon, clang] = process.argv.slice(2, 4).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: saved_state.js KON CLANG [--only PATTERN]');
const only = process.argv[4] === '--only' ? new RegExp(process.argv[5]) : null;
const root = path.resolve(__dirname, '../../..');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/saved-state-'));
const at = name => path.join(work, name);
const env = { ...process.env, KON_CC: clang, PATH: path.dirname(clang) + path.delimiter + process.env.PATH };
function run(program, args, more = {}) {
    const done = spawnSync(program, args, { cwd: work, env: { ...env, ...more }, encoding: 'utf8', timeout: 600000, windowsHide: true });
    assert.ifError(done.error);
    return { status: done.status, text: (done.stdout + done.stderr).replaceAll('\r', '') };
}
function good(program, args, more) {
    const done = run(program, args, more);
    assert.equal(done.status, 0, args.join(' ') + '\n' + done.text);
    return done.text;
}
const modes = [[], ['--fast-dev'], ['--kon-opt'], ['--release']];
const lib = path.relative(work, path.join(root, 'v2/lib')).replaceAll('\\', '/');
const test = path.join(root, 'v2/lib/saved_test.kon');
const said = 'saved: 200 states there and back, two older versions brought up, every changed, cut, foreign and newer file refused\n';
const parts = {};

parts.refused = () => {
    const folder = path.join(__dirname, 'fixtures/saved');
    const files = fs.readdirSync(folder).filter(n => n.startsWith('reject-'));
    for (const file of files) {
        const [, line, words] = /^\/\/ expect: (\d+) (.*)$/m.exec(fs.readFileSync(path.join(folder, file), 'utf8').replaceAll('\r', ''));
        for (const command of ['check', 'build']) {
            const done = run(kon, command === 'check' ? ['check', path.join(folder, file)] : ['build', path.join(folder, file), '-o', at('refused.exe')]);
            assert.notEqual(done.status, 0, file);
            assert.ok(done.text.includes(`${file}:${line}:`), `${file} ${command}, line ${line}: ${done.text}`);
            assert.ok(done.text.includes(words), `${file}: ${done.text}`);
            if (words) assert.match(done.text, /^K2-SAVED-001: /, file);
        }
    }
    return `${files.length} programs refused`;
};

parts.library = () => {
    for (const mode of [...modes, ['--sanitize=address']]) {
        good(kon, ['build', test, '-o', at('test.exe'), ...mode]);
        assert.equal(good(at('test.exe'), []), said, mode.join(' '));
    }
    return 'the library in four modes and under ASan';
};

// One game, three times: gold; then coins; then coins and a list of things, each with a weight.
const program = (types, steps, state, make, show) => `import "${lib}/saved.kon" as saved
import "${lib}/sys.kon" as sys
${types}
@saved(${steps})
struct State {
${state}
}
func main(): i32 {
    var what: List<u8> = list[]
    var file: List<u8> = list[]
    if !sys.argument(1, edit what) || !sys.argument(2, edit file) { return 9 }
    if what[0] == 119 {
        let state = ${make}
        let bytes = keepState(view state).unwrap()
        if !sys.writeFileAt(view file, view bytes) { return 8 }
        return 0
    }
    var bytes: List<u8> = list[]
    if !sys.readFileAt(view file, edit bytes) { return 7 }
    let opened = openState(view bytes)
    if err(why) = opened {
        print(saved.why(why))
        return 5
    }
    let state = (take opened).unwrap()
    ${show}
    return 0
}
`;
const versions = [
    program('', '', '    gold: i64\n    names: List<String>', 'State { gold: 42, names: list[String("An")] }', 'print("{state.gold} {state.names[0]}")'),
    program('struct State1 {\n    gold: i64\n    names: List<String>\n}\nfunc renamed(old: State1): State { return State { coins: old.gold, names: take old.names } }', 'renamed',
        '    coins: i64\n    names: List<String>', 'State { coins: 43, names: list[String("Bo")] }', 'print("{state.coins} {state.names[0]}")'),
    program('struct State1 {\n    gold: i64\n    names: List<String>\n}\nstruct State2 {\n    coins: i64\n    names: List<String>\n}\nstruct Thing {\n    name: String\n    weight: f64\n}\n' +
        'func renamed(old: State1): State2 { return State2 { coins: old.gold, names: take old.names } }\n' +
        'func weighed(old: State2): State {\n    var things: List<Thing> = list[]\n    var names = take old.names\n    while names.length > 0 { things.add(Thing { name: names.remove(0), weight: 1.5 }) }\n    return State { coins: old.coins, things: take things }\n}',
        'renamed, weighed', '    coins: i64\n    things: List<Thing>', 'State { coins: 44, things: list[Thing { name: String("Cy"), weight: 2.5 }] }', 'print("{state.coins} {state.things[0].name} {state.things[0].weight}")'),
];
parts.programs = () => {
    const files = [];
    for (const mode of modes) {
        const games = versions.map((text, i) => {
            fs.writeFileSync(at(`game${i + 1}.kon`), text);
            good(kon, ['build', at(`game${i + 1}.kon`), '-o', at(`game${i + 1}.exe`), ...mode]);
            good(at(`game${i + 1}.exe`), ['write', at(`${i + 1}.save`)]);
            return at(`game${i + 1}.exe`);
        });
        files.push(versions.map((_, i) => fs.readFileSync(at(`${i + 1}.save`)).toString('hex')).join());
        const read = (game, save) => run(games[game - 1], ['read', at(`${save}.save`)]);
        assert.equal(read(3, 1).text, '42 An 1.5\n');
        assert.equal(read(3, 2).text, '43 Bo 1.5\n');
        assert.equal(read(3, 3).text, '44 Cy 2.5\n');
        assert.equal(read(2, 1).text, '42 An\n');
        for (const [game, save] of [[1, 2], [1, 3], [2, 3]]) {
            const done = read(game, save);
            assert.equal(done.status, 5, done.text);
            assert.equal(done.text, 'the save is from a newer version of this program\n');
        }
    }
    assert.equal(new Set(files).size, 1, 'the build modes write other files');
    return 'three programs read each other in four modes';
};

// A saved type may have any number among the program's types (until 2026-12-23 every second hundred was refused as `contract`).
parts.numbers = () => {
    for (let more = 0; more < 200; more += 40) {
        let text = `import "${lib}/saved.kon" as saved\n`, used = '';
        for (let i = 0; i < more; i++) { text += `struct Other${i} {\n    n: u64\n}\n`; used += `    let other${i} = Other${i} { n: ${i} }\n    sum += other${i}.n\n`; }
        text += `@saved\nstruct State {\n    gold: i64\n}\nfunc main(): i32 {\n    var sum: u64 = 0\n${used}    let state = State { gold: 1 }\n    let bytes = keepState(view state).unwrap()\n    return 0\n}\n`;
        fs.writeFileSync(at('numbers.kon'), text);
        good(kon, ['check', at('numbers.kon')]);
    }
    return 'any number of types before the saved one';
};

// std/hot_reload.kon and std/hot_image.kon: the library of today resumes an image of an older one.
parts.images = () => {
    if (process.platform !== 'win32') return 'images skipped: Windows only';
    const game = (types, steps, field) => `import "${lib}/saved.kon" as saved\n${types}${steps}pub struct World {\n    ${field}: i64\n    names: List<String>\n}\n` +
        `pub func init(): World { return World { ${field}: 1, names: list[] } }\npub func step(world: edit World, dt: f64) {\n    world.${field} += 41\n    world.names.add(String("tick"))\n}\n` +
        `pub func render(world: view World) { print("${field} {world.${field}} {world.names.length}") }\n`;
    const make = (name, text) => {
        fs.writeFileSync(at(name + '.kon'), text);
        good(kon, ['build', at(name + '.kon'), '--hot-reload', '--kon-opt', '-o', at(name + '.dll')]);
        return at(name + '.dll');
    };
    const old = make('old', game('', '', 'gold'));
    const past = 'struct World1 {\n    gold: i64\n    names: List<String>\n}\nfunc renamed(old: World1): World { return World { coins: old.gold, names: take old.names } }\n';
    const now = make('now', game(past, '@saved(renamed)\n', 'coins'));
    const lost = make('lost', game('', '', 'coins'));
    fs.writeFileSync(at('host.kon'), `import "${lib}/hot_reload.kon" as hot
import "${lib}/hot_image.kon" as image
import "${lib}/sys.kon" as sys
func main(): i32 {
    var library_: List<u8> = list[]
    var file: List<u8> = list[]
    var what: List<u8> = list[]
    if !sys.argument(1, edit library_) || !sys.argument(2, edit file) || !sys.argument(3, edit what) { return 9 }
    let library = String.fromBytes(take library_).unwrap()
    let place: view str = library.sliceBytes(0, library.byteLength)
    if hot.start(place).isErr() { return 2 }
    if what[0] == 119 {
        hot.step(1.0)
        hot.render()
        let more: List<u8> = list[]
        let bytes = image.freeze(1, view more).unwrap()
        if !sys.writeFileAt(view file, view bytes) { return 3 }
    } else {
        var bytes: List<u8> = list[]
        if !sys.readFileAt(view file, edit bytes) { return 4 }
        let done = image.resume(view bytes)
        if done.isErr() { return 5 }
        hot.render()
    }
    hot.close()
    print(hot.liveBlocks())
    return 0
}
`);
    const runtime = name => path.join(path.dirname(kon), 'runtime', name);
    for (const [name, host] of [['kon', [runtime('hot_reload.o'), runtime('tweak.o')]], ['c', [path.join(root, 'v2/lib/hot_reload.c'), path.join(root, 'v2/lib/tweak.c')]]]) {
        const program_ = at(`host-${name}.exe`);
        good(kon, ['build', at('host.kon'), '-o', program_, '--release', '--link', ...host]);
        assert.equal(good(program_, [old, at('old.image'), 'write']), 'gold 42 1\n0\n', name);
        assert.equal(good(program_, [now, at('old.image'), 'read']), 'coins 42 1\n0\n', `${name}: the renamed field`);
        // Without a step a renamed field is one gone and one new (spec 26.66).
        assert.equal(good(program_, [lost, at('old.image'), 'read']), 'coins 1 1\n0\n', `${name}: without a step`);
    }
    return 'an old image through the steps in both hosts';
};

parts.faults = () => {
    const original = path.join(root, 'v2/lib/saved.kon'), text = fs.readFileSync(original, 'utf8').replaceAll('\r', '');
    const faults = [
        ['a save of any type is taken for any other', '    for i in 0..mine.length { if mine[i] != old.data[old.table + i] { return false } }\n    return true', '    return true'],
        ['the hash is not looked at', 'if digest.byte(i) != data[end + i] { return err(Refused.Damaged) }', 'if digest.byte(i) == 0 { return err(Refused.Damaged) }'],
        ['a value of a range type is not looked at', 'else if wide < t.low || wide > t.last { c.good = false }', ''],
        ['a newer save is only unknown', '    if old.steps > steps { return Refused.Newer }\n', ''],
        ['what stands after the value is not looked at', '    if !c.good || c.at != end { return err(Refused.Damaged) }\n    return ok(Old', '    if !c.good { return err(Refused.Damaged) }\n    return ok(Old'],
        ['texts are not looked at', '            if c.good && !utf8(data, from_, length) { c.good = false }\n', ''],
        ['a step is left out', 'if some(value_) = take earlier { return some(step(take value_)) }', 'if some(value_) = take earlier { return none }'],
    ];
    let noticed = 0;
    for (const [what, from, to] of faults) {
        assert.equal(text.split(from).length, 2, what);
        fs.writeFileSync(at('broken.kon'), text.replace(from, () => to));
        const built = run(kon, ['build', test, '-o', at('broken.exe'), '--fast-dev'], { KON_SOURCE_OVERLAY: `${original}|${at('broken.kon')}` });
        assert.equal(built.status, 0, `${what}: ${built.text}`);
        assert.notEqual(run(at('broken.exe'), []).status, 0, `not noticed: ${what}`);
        noticed++;
    }
    return `${noticed} planted faults noticed`;
};

const told = [];
for (const [name, go] of Object.entries(parts)) if (!only || only.test(name)) told.push(go());
fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(`Saved state: ${told.join('; ')}: PASS`);
