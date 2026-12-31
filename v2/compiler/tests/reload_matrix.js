'use strict';
// What a reload keeps, what starts afresh and what is refused (spec 26.66): one change of the source after another, each on a
// state that was played. No value is ever cut or left outside its type, and what was not kept is said. The hot host in C and
// the one in Kon say the same. The comparison with Dart is docs/v3/research/HOT_RELOAD_DART.md.
//   node v2/compiler/tests/reload_matrix.js KON CLANG
// spec: 26.66/the-same-state, 26.66/another-state, 26.96/reloads-and-images
// spec: 26.66/it-is-said, 26.66/start-again
// spec: 26.74/derive-flat-refuses-such-a-field-like
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const [kon, clang] = process.argv.slice(2, 4).map(p => path.resolve(p));
const root = path.resolve(__dirname, '../../..');
if (process.platform !== 'win32') {
    console.log('Reload matrix: skipped, its hosts are Windows programs');
    process.exit(0);
}
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/reload-matrix-'));
const at = name => path.join(work, name);
const env = { ...process.env, KON_CC: clang, PATH: path.dirname(clang) + path.delimiter + process.env.PATH };
function run(program, args) {
    const done = spawnSync(program, args, { cwd: work, env, encoding: 'utf8', timeout: 120000, windowsHide: true });
    assert.ifError(done.error);
    return { status: done.status, text: (done.stdout + done.stderr).replaceAll('\r', ''), said: done.stdout.replaceAll('\r', '') };
}
const fixtures = path.join(__dirname, 'fixtures/reload'), base = fs.readFileSync(path.join(fixtures, 'game.kon'), 'utf8').replaceAll('\r', '');
const part = name => path.join(path.dirname(kon), 'runtime', name);
const hosts = { c: at('host-c.exe'), kon: at('host-kon.exe') };
for (const [name, more] of [['c', ['hot_reload.c', 'tweak.c'].map(file => path.join(root, 'v2/lib', file))], ['kon', [part('hot_reload.o'), part('tweak.o')]]]) {
    const built = run(clang, ['-O1', path.join(fixtures, 'host.c'), ...more, '-o', hosts[name]]);
    assert.equal(built.status, 0, built.text);
}
let count = 0;
function library(edits, links = []) {
    let text = base;
    for (const [a, b] of edits) { assert.ok(text.includes(a), a); text = text.replaceAll(a, b); }
    const name = `game-${++count}`;
    fs.writeFileSync(at(name + '.kon'), text);
    const built = run(kon, ['build', at(name + '.kon'), '--hot-reload', '--fast-dev', '-o', at(name + '.dll'), ...(links.length ? ['--link', ...links] : [])]);
    return { ...built, file: at(name + '.dll') };
}
const first = library([]);
assert.equal(first.status, 0, first.text);

// What render says after two ticks, by field, and what a change makes of it.
const played = { tick: '2', score: '5000000001', speed: '2.5', title: 'played', slot: '50', span: '10..20', mood: 'angry 3', items: ' item 0@0/1 item 1@40/1 item 2@80/1', grid: '77', pair: '9', even: '6' };
const say = s => `tick ${s.tick} score ${s.score} speed ${s.speed} ${s.title} slot ${s.slot} span ${s.span} ${s.mood}${s.items} grid ${s.grid} pair ${s.pair} even ${s.even}`;
const why = { kind: 1, fit: 2, promise: 3, elements: 4, variant: 5, gone: 6, new: 7 };
let cases = 0;
function reload(what, edits, code, changed = {}, notes = [], more = [], from = first) {
    const next = library(edits);
    assert.equal(next.status, 0, what + '\n' + next.text);
    const told = Object.keys(hosts).map(name => {
        const done = run(hosts[name], [at(`live-${name}.dll`), from.file, next.file, ...more]);
        assert.equal(done.status, 0, `${what}, ${name}: ${done.text}`);
        // A trap reports on the other stream.
        return done.said;
    });
    assert.equal(told[1], told[0], what + ': the two hosts');
    const lines = told[0].trimEnd().split('\n');
    assert.equal(lines.shift(), `load ${code}`, what + '\n' + told[0]);
    assert.equal(lines.pop(), 'blocks 0', what + '\n' + told[0]);
    const said = lines.filter(line => line.startsWith('note ')).map(line => line.slice(5));
    assert.deepEqual(said.sort(), notes.map(([reason, place]) => `${why[reason]} ${place}`).sort(), what);
    const rest = lines.filter(line => !line.startsWith('note '));
    if (changed !== null) assert.equal(rest.at(-1), say({ ...played, ...changed }), what);
    ++cases;
    return rest;
}
const refuse = (what, edits, wanted) => { const built = library(edits); assert.notEqual(built.status, 0, what); assert.match(built.text, wanted, what); ++cases; };

// ---- the same state: the new code goes on with it ----
reload('a function', [['world.score += GAIN', 'world.score += GAIN * 2']], 0);
reload('a constant', [['GAIN: i64 = 1', 'GAIN: i64 = 5']], 0);
reload('a new function, struct and import', [['const GAIN', 'import "std/math.kon" as maths\npub struct Other { x: i64 }\nfunc other(): Other { return Other { x: 1 } }\nconst GAIN']], 0);
reload('init: its new values need a restart', [['speed: 1.5', 'speed: 9.5']], 0);
reload('another name for the state', [['World', 'Realm']], 0);
reload('the layout of the source', [['@invariant(self.low <= self.high)', '@invariant( self.low  <=  self.high )  // still'], ['where self % 2 == 0', 'where self%2 == 0  // still']], 0);

// C that is linked into the library goes with it, and its static variables start again.
{
    fs.writeFileSync(at('count.c'), 'static int n;\nint counted(void) { return ++n; }\n');
    assert.equal(run(clang, ['-O1', '-c', at('count.c'), '-o', at('count.o')]).status, 0);
    const edits = [['const GAIN', 'extern "C" func counted(): i32\nconst GAIN'], ['    world.tick += 1\n', '    world.tick += 1\n    unsafe { world.grid[0] = counted() }\n'], ['{world.grid[1]}', '{world.grid[0]}']];
    const [a, b] = [library(edits, [at('count.o')]), library([...edits, ['world.score += GAIN', 'world.score += 2']], [at('count.o')])];
    for (const built of [a, b]) assert.equal(built.status, 0, built.text);
    // Two ticks before, one after: the count of the new library is 1.
    for (const name of Object.keys(hosts)) {
        const done = run(hosts[name], [at(`live-${name}.dll`), a.file, b.file, 'step']);
        assert.match(done.said, /^load 0\ntick 3 .* grid 1 pair 9 even 6\nblocks 0\n$/, name + done.text);
    }
    ++cases;
}

// ---- another state: field by field ----
reload('a new field', [['    speed: f64\n', '    speed: f64\n    lives: i64\n'], ['speed: 1.5,', 'speed: 1.5, lives: 3,']], 1, {}, [['new', 'lives']]);
reload('a field less', [['    grid: [i32; 3]\n', ''], [', grid: [1, 2, 3]', ''], ['        world.grid[1] = 77\n', ''], ['{world.grid[1]}', '-']], 1, { grid: '-' }, [['gone', 'grid']]);
reload('another name: nothing says that it is the old field', [['    speed: f64', '    pace: f64'], ['speed: 1.5', 'pace: 1.5'], ['world.speed', 'world.pace']], 1, { speed: '1.5' }, [['gone', 'speed'], ['new', 'pace']]);
// The same with a step that says so (spec 26.96): the value goes on under its new name, and `init` is not asked for anything.
const before = base.slice(base.indexOf('pub struct World {'), base.indexOf('}\n', base.indexOf('pub struct World {')) + 2).replace('World', 'World1');
const fields = [...before.matchAll(/^    (\w+):/gm)].map(m => m[1]);
const moved = (body, more = '') => `import "${path.relative(work, path.join(root, 'v2/lib/saved.kon')).replaceAll('\\', '/')}" as saved\n${before}${more}func paced(old: World1): World {\n${body}    return World { ${fields.map(f => f === 'speed' ? 'pace: old.speed' : /title|mood|items|span|pair/.test(f) ? `${f}: take old.${f}` : `${f}: old.${f}`).join(', ')} }\n}\nconst GAIN`;
const pace = [['    speed: f64\n    title', '    pace: f64\n    title'], ['speed: 1.5', 'pace: 1.5'], ['world.speed', 'world.pace'], ['pub struct World {', '@saved(paced)\npub struct World {']];
// `@saved` writes the reader of a file too, and that one cannot ask a `where` condition, so such a state has none (K2-SAVED-001).
// A step alone would be safe: it runs only for an old state with the very same condition. The cases with a step use `plain`.
const conditionless = ['where self % 2 == 0', 'in 0..100'], plain = library([conditionless]);
assert.equal(plain.status, 0, plain.text);
refuse('a condition in a state with a step', [...pace, ['const GAIN', moved('')]], /K2-SAVED-001: .*because of `even`: the `where` condition of its type/);
reload('another name with a step', [conditionless, ...pace, ['const GAIN', moved('')]], 1, {}, [], [], plain);
reload('a step that changes a value', [conditionless, ...pace, ['const GAIN', moved('').replace('old.speed', 'old.speed * 2.0')]], 1, { speed: '5' }, [], [], plain);
const stopped = reload('a step that traps', [conditionless, ...pace, ['const GAIN', moved('    let none_: List<f64> = list[]\n    let stop = none_[old.tick]\n')]], -6, null, [], [], plain);
assert.ok(stopped.includes('broken'), stopped.join('\n'));
refuse('a chain that does not end at the state', [conditionless, ['pub struct World {', '@saved(paced)\npub struct World {'], ['const GAIN', moved('', 'pub struct World2 {\n    a: i64\n}\n').replace('): World {', '): World2 {')]], /K2-SAVED-001: .*ends at `World2`/);
reload('another order', [['    tick: u64\n    score: i64\n', '    score: i64\n    tick: u64\n']], 1);
reload('a field of the elements of a list', [['    at: Slot\n', '    at: Slot\n    worth: i64\n'], ['at: place,', 'at: place, worth: 4,']], 1, {}, [['new', 'items[].worth']]);
reload('a type parameter more', [['Pair<T> {\n    first: T\n', 'Pair<T, U> {\n    first: T\n    second: U\n'], ['Pair<i64> { first: 9 }', 'Pair<i64, bool> { first: 9, second: true }'], ['pair: Pair<i64>', 'pair: Pair<i64, bool>']], 1, {}, [['new', 'pair.second']]);
reload('a longer array', [['[i32; 3]', '[i32; 5]'], ['[1, 2, 3]', '[1, 2, 3, 4, 5]']], 1);

// ---- another type of a field ----
reload('a wider integer', [['grid: [i32; 3]', 'grid: [i64; 3]']], 1);
reload('a narrower integer that holds the value', [['    tick: u64\n    score', '    tick: u16\n    score']], 1);
reload('a narrower integer that does not: never cut', [['    score: i64\n', '    score: i32\n'], ['score: 0,', 'score: 4,'], ['world.score += GAIN', 'world.score += 1'], ['world.score = 5000000000', 'world.score = 5']], 1, { score: '4' }, [['fit', 'score']]);
reload('an integer without a sign', [['    score: i64\n', '    score: u64\n'], ['world.score += GAIN', 'world.score += 1']], 1);
reload('a smaller float', [['speed: f64', 'speed: f32']], 1);
reload('a float for an integer', [['    score: i64\n', '    score: f64\n'], ['score: 0,', 'score: 0.5,'], ['world.score += GAIN', 'world.score += 1.0'], ['world.score = 5000000000', 'world.score = 5.0']], 1, { score: '0.5' }, [['kind', 'score']]);
reload('a struct for an enum, which Dart refuses', [['pub enum Mood {\n    Calm\n    Angry(i64)\n    Lost\n}', 'pub struct Mood {\n    level: i64\n}'], ['mood: Mood.Calm', 'mood: Mood { level: 8 }'], ['world.mood = Mood.Angry(3)', 'world.mood.level = 3'],
    ['    match world.mood {\n        Mood.Calm => { }\n        Mood.Angry(n) => { mood = "angry {n}" }\n        Mood.Lost => { mood = String("lost") }\n    }\n', '    mood = "level {world.mood.level}"\n']], 1, { mood: 'level 8' }, [['kind', 'mood']]);
reload('another order of variants', [['    Calm\n    Angry(i64)\n    Lost\n', '    Lost\n    Calm\n    Angry(i64)\n']], 1);
reload('the variant it has is gone', [['    Angry(i64)\n', ''], ['world.mood = Mood.Angry(3)', 'world.mood = Mood.Lost'], ['        Mood.Angry(n) => { mood = "angry {n}" }\n', '']], 1, { mood: 'calm' }, [['variant', 'mood']]);

// ---- types with a promise: a layout alone does not say it ----
reload('a wider range', [['in 0..100', 'in 0..1000']], 1);
reload('a narrower range that holds the values', [['in 0..100', 'in 0..90']], 1);
// 50 in the state and 80 in the list are outside; `init` made the first, and a new element takes the nearest there is.
reload('a narrower range that does not', [['in 0..100', 'in 0..45'], ['world.slot = 50', 'world.slot = 5']], 1, { slot: '7', items: ' item 0@0/1 item 1@40/1 item 2@0/1' }, [['fit', 'slot'], ['fit', 'items[].at']]);
reload('a range without zero', [['in 0..100', 'in 5..100'], ['(i as u64 * 40) as Slot', '(i as u64 * 40 + 5) as Slot']], 1, { items: ' item 0@5/1 item 1@40/1 item 2@80/1' }, [['fit', 'items[].at']]);
// A `where` condition is not asked again: under the same one a value goes on, under another what init made stays.
reload('another condition', [['self % 2 == 0', 'self % 4 == 2']], 1, { even: '2' }, [['promise', 'even']]);
reload('no condition any more', [['where self % 2 == 0', 'in 0..100']], 1);
reload('a condition where there was none', [['in 0..100', 'in 0..100 where self != 3']], 1, { slot: '7', items: '' }, [['promise', 'slot'], ['elements', 'items']]);
reload('another invariant', [['self.low <= self.high', 'self.high - self.low < 5'], ['low: 10, high: 20', 'low: 10, high: 11']], 1, { span: '1..2', items: ' item 0@0/0 item 1@40/0 item 2@80/0' }, [['promise', 'span'], ['elements', 'items[].spans']]);
reload('a field more in a struct with an invariant', [['    high: i64\n', '    high: i64\n    step: i64\n'], ['high: 2 }', 'high: 2, step: 1 }'], ['high: 20 }', 'high: 20, step: 1 }'], ['high: i + 1 }', 'high: i + 1, step: 1 }']], 1, { span: '1..2', items: ' item 0@0/0 item 1@40/0 item 2@80/0' }, [['promise', 'span'], ['elements', 'items[].spans']]);
reload('an invariant where there was none', [['pub struct Pair<T> {', '@invariant(1 < 2)\npub struct Pair<T> {']], 1, {}, [['promise', 'pair']]);

// ---- refused: the build says so, and the old game goes on ----
refuse('a mistake', [['world.tick += 1', 'world.tick += "1"']], /K2-TYPE/);
refuse('a function value in the state', [['    speed: f64\n', '    speed: f64\n    act: Func<i64, i64>\n']], /K2-/);
refuse('a borrowed text in the state', [['    speed: f64\n', '    speed: f64\n    label: str\n'], ['speed: 1.5,', 'speed: 1.5, label: "a",']], /K2-HOT-001/);

// ---- start again: init of the code that runs now ----
const fresh = { tick: '0', score: '0', title: 'start', slot: '7', span: '1..2', mood: 'calm', items: '', grid: '2', even: '2' };
assert.deepEqual(reload('init and a restart', [['speed: 1.5', 'speed: 9.5']], 0, { ...fresh, speed: '9.5' }, [], ['restart'])[0], 'restart 0');
const trapped = reload('a restart whose init traps', [['speed: 1.5,', 'speed: bad(list[]),'], ['func title()', 'func bad(from: List<f64>): f64 { return from[0] }\nfunc title()']], 0, null, [], ['restart']);
assert.ok(trapped.includes('restart -6') && trapped.includes('broken'), trapped.join('\n'));

assert.deepEqual(fs.readdirSync(work).filter(name => name.includes('.hot-')), [], 'private copies left behind');
fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(`Reload matrix: ${cases} changes keep, renew or refuse as they should, in the C host and the Kon host alike, with no block left: PASS`);
