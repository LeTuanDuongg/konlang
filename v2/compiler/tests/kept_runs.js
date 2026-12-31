'use strict';
// Kept runs: an async function's wait that survives a restart (extra roadmap X3.12, spec 26.113, docs/v3/language/KEPT_RUNS.md).
//  1. fixtures/kept/reject-*.kon: what cannot be saved and is alive at a wait stops the build, at the wait and by its name.
//  2. v2/lib/kept_test.kon in four build modes and under AddressSanitizer.
//  3. fixtures/kept/driver.kon is killed at random moments, most of them while it saves: the file is whole every time, no answer
//     that was taken is asked for again, and the result is the one of a run that nobody killed.
//  4. Programs changed before, after and at the wait where the run stands: they go on with the new code, or refuse and leave the file.
//  5. Faults planted in the library must be noticed, in two halves that can run side by side.
// usage: node v2/compiler/tests/kept_runs.js KON CLANG [--only PATTERN]
// spec: 26.113/saved-before-an-async-func, 26.113/a-wait-in-a-file, 26.113/what-is-kept-can-be-saved, 26.113/an-answer-is-asked-for-once
// spec: 26.113/a-crash-leaves-the-old-or-the-new, 26.113/a-changed-program
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const [kon, clang] = process.argv.slice(2, 4).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: kept_runs.js KON CLANG [--only PATTERN]');
const only = process.argv[4] === '--only' ? new RegExp(process.argv[5]) : null;
const root = path.resolve(__dirname, '../../..');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/kept-runs-'));
const at = name => path.join(work, name);
const env = { ...process.env, KON_CC: clang, PATH: path.dirname(clang) + path.delimiter + process.env.PATH };
function run(program, args, more = {}, cwd = work) {
    const done = spawnSync(program, args, { cwd, env: { ...env, ...more }, encoding: 'utf8', timeout: 600000, windowsHide: true });
    assert.ifError(done.error);
    return { status: done.status, text: (done.stdout + done.stderr).replaceAll('\r', '') };
}
function good(program, args, more, cwd) {
    const done = run(program, args, more, cwd);
    assert.equal(done.status, 0, args.join(' ') + '\n' + done.text);
    return done.text;
}
const modes = [[], ['--fast-dev'], ['--kon-opt'], ['--release']];
const library = path.join(root, 'v2/lib'), fixtures = path.join(__dirname, 'fixtures/kept');
const lib = path.relative(work, library).replaceAll('\\', '/');
const read = file => fs.readFileSync(file, 'utf8').replaceAll('\r', '');
const test = path.join(library, 'kept_test.kon');
const said = 'kept: 24 runs with restarts give what they give without; broken, foreign and other files refused\n';
const parts = {};

parts.refused = () => {
    const files = fs.readdirSync(fixtures).filter(n => n.startsWith('reject-'));
    for (const file of files) {
        const [, line, code, words] = /^\/\/ expect: (\d+) (\S*) (.*)$/m.exec(read(path.join(fixtures, file)));
        for (const args of [['check', path.join(fixtures, file)], ['build', path.join(fixtures, file), '-o', at('refused.exe')]]) {
            const done = run(kon, args);
            assert.notEqual(done.status, 0, file);
            // 0: a bound of a generic function is shown where the function is declared.
            assert.ok(line === '0' || done.text.includes(`${file}:${line}:`), `${file} ${args[0]}, line ${line}: ${done.text}`);
            assert.ok(done.text.includes(words) && done.text.startsWith(code), `${file}: ${done.text}`);
        }
    }
    good(kon, ['build', path.join(fixtures, 'fits.kon'), '-o', at('fits.exe')]);
    assert.equal(good(at('fits.exe'), []), '126\n');
    return `${files.length} programs refused`;
};

parts.library = () => {
    for (const mode of [...modes, ['--sanitize=address']]) {
        good(kon, ['build', test, '-o', at('test.exe'), ...mode]);
        assert.equal(good(at('test.exe'), []), said, mode.join(' '));
    }
    return 'the library in four modes and under ASan';
};

// ---- killed ----
const KILLS = 120;
// Kills the program `kills` times, each time some moments after it opened its file, and lets it come to its end. What a kill left is
// looked at by the next start. `step` is about the time for one question.
async function killed(program, folder, kills, random, step) {
    const log = path.join(folder, 'outside.log');
    const size = () => { try { return fs.statSync(log).size; } catch { return 0; } };
    let halves = 0, dead = 0;
    for (;;) {
        const child = spawn(program, [], { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        let text = '';
        child.stdout.on('data', b => text += b);
        child.stderr.on('data', b => text += b);
        const ended = new Promise(done => child.on('close', (status, signal) => done({ status, signal })));
        let over = false;
        ended.then(() => { over = true; });
        if (dead < kills) {
            const before = size();
            while (!over && size() === before) await new Promise(done => setTimeout(done, 1));
            await new Promise(done => setTimeout(done, random() * step * 2.5));
            child.kill('SIGKILL');
        }
        const { status, signal } = await ended;
        if (signal === null && status === 0) return { text: text.replaceAll('\r', ''), halves, dead };
        assert.equal(signal, 'SIGKILL', `after ${dead} kills: status ${status} ${text}`);
        dead++;
        if (fs.readdirSync(folder).some(n => n.endsWith('.tmp'))) halves++;
    }
}
function judge(log, wanted) {
    const events = log.split('\n').filter(Boolean).map(l => l.split(' ')).map(([word, n]) => [word, Number(n)]);
    let taken = 0, twice = 0, on = 0;
    for (let i = 0; i < events.length; i++) {
        const [word, n] = events[i];
        // After an answer that was taken, the run stands at the next question for good. A kill between taking it and writing `got`
        // is seen as the next question too.
        if (word === 'got') { assert.equal(n, taken + 1, `line ${i + 1}`); taken = n; }
        if (word === 'ask') {
            assert.ok(n === taken + 1 || n === taken + 2 && events[i - 1][0] === 'open', `line ${i + 1}: question ${n} after answer ${taken}`);
            // Killed after the answer was on disk: the function went on with it in the next process.
            if (n === taken + 2) { taken++; on++; }
            if (i > 1 && events[i - 1][0] === 'open' && events[i - 2][0] === 'ask' && events[i - 2][1] === n) twice++;
        }
    }
    assert.ok(taken === wanted || taken === wanted - 1, `${taken} answers`);
    return { twice, on };
}
function seeded(seed) {
    return () => {
        seed = seed + 0x6D2B79F5 | 0;
        let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}
function driver(name, change = text => text) {
    fs.mkdirSync(at(name));
    fs.writeFileSync(at(name + '.kon'), change(read(path.join(fixtures, 'driver.kon')).replaceAll('LIB', lib)));
}
parts.killed = async () => {
    driver('killed');
    good(kon, ['build', at('killed.kon'), '-o', at('killed.exe'), '--release']);
    fs.mkdirSync(at('calm'));
    const began = Date.now();
    const calm = good(at('killed.exe'), [], {}, at('calm'));
    const step = (Date.now() - began) / 300, random = seeded(7);
    const done = { dead: 0, halves: 0 };
    let twice = 0, on = 0;
    // A run may come to its end before all the kills, when the machine got faster since `step` was measured. Then another one begins.
    for (let run = 0; done.dead < KILLS; run++) {
        assert.ok(run < 10, `${done.dead} kills in ${run} runs`);
        const folder = at(`killed${run}`);
        fs.mkdirSync(folder);
        const one = await killed(at('killed.exe'), folder, KILLS - done.dead, random, step);
        assert.equal(one.text, calm, 'another result');
        const seen = judge(fs.readFileSync(path.join(folder, 'outside.log'), 'utf8'), 300);
        done.dead += one.dead;
        done.halves += one.halves;
        twice += seen.twice;
        on += seen.on;
    }
    // Each kind of moment came up often enough to mean something.
    const told = `${done.dead} kills, ${done.halves} with the new file half there, ${twice} before the answer was on disk and ${on} after it`;
    assert.ok(done.halves >= 12 && twice >= 12 && on >= 12, told);
    return told;
};

// ---- changed programs ----
const version = `import "std/future.kon" as future
import "LIB/kept.kon" as kept
import "LIB/sys.kon" as sys
enum Ask {
    Size
    Pay(u64)
}
distinct type Stars = u32 in 0..9
struct Cart {
    name: String
    size: u64
    tips: u64
    left: i32
    rate: f32
    stars: Stars
}
@saved
async func paid(cart: Cart): u64 with here: edit kept.Here<Ask, u64> {
    let got: u64 = await kept.ask<Ask, u64>(Ask.Pay(cart.size))
    return got + cart.size
}
@saved
async func order(name: String): String with here: edit kept.Here<Ask, u64> {
    let size: u64 = await kept.ask<Ask, u64>(Ask.Size)
    let cart: Cart = Cart { name: take name, size: size + 1, tips: 0, left: -5, rate: 1.5, stars: 4 }
    let fee: u64 = size + 2
    let done: u64 = await paid(take cart)
    return "paid {done + fee}"
}
type Order = kept.Run<orderFuture, Ask, u64, String>
func main(): i32 {
    var what: List<u8> = list[]
    if !sys.argument(1, edit what) { return 9 }
    if what[0] == 119 {
        let begun: Result<Order, kept.Trouble> = kept.start("order.run", order(String("An")))
        var run = (take begun).unwrap()
        if run.answer(41).isErr() { return 8 }
        return 0
    }
    let read = kept.resume<orderFuture, Ask, u64, String>("order.run")
    if err(trouble) = read {
        print(kept.why(trouble))
        return 5
    }
    var run = (take read).unwrap()
    while run.result().isNone() { if run.answer(100).isErr() { return 7 } }
    let text = (take run).finish().unwrap()
    print("{text}")
    return 0
}
`.replaceAll('LIB', lib);
const NO = 'this version of the program does not have the place where the run waits\n';
// What changes, and what the new program says to the old one's file.
const changes = [
    ['nothing', [], 'paid 185\n'],
    ['blanks and a comment', [['let got: u64 = await kept', 'let got: u64 =   // now\n        await kept']], 'paid 185\n'],
    ['what follows the wait', [['return got + cart.size', 'return got * 2 + cart.size']], 'paid 285\n'],
    ['what follows in the caller', [['"paid {done + fee}"', '"paid {done + fee + 1}, thank you"']], 'paid 186, thank you\n'],
    ['what came before', [['size: size + 1', 'size: size + 2']], 'paid 185\n'],
    ['one more wait before', [['    let cart: Cart', '    let sure: u64 = await kept.ask<Ask, u64>(Ask.Pay(size))\n    let cart: Cart'], ['size + 1', 'size + sure']], 'paid 185\n'],
    ['one more wait after', [['    return "paid', '    let more: u64 = await kept.ask<Ask, u64>(Ask.Pay(done))\n    return "paid'], ['{done + fee}', '{done + fee + more}']], 'paid 285\n'],
    ['the fields in another order', [['    name: String\n    size: u64\n    tips: u64\n    left: i32', '    left: i32\n    size: u64\n    tips: u64\n    name: String']], 'paid 185\n'],
    ['more kinds of question, before the old ones', [['    Size\n', '    Weather(String)\n    Size\n']], 'paid 185\n'],
    ['the wait asks something else', [['Ask.Pay(cart.size)', 'Ask.Pay(cart.size + 1)']], NO],
    ['another name for what is kept', [['async func paid(cart: Cart)', 'async func paid(box_: Cart)'], ['Ask.Pay(cart.size))\n    return got + cart.size', 'Ask.Pay(box_.size))\n    return got + box_.size']], NO],
    ['another name for what is kept beside it', [['let fee: u64', 'let tax: u64'], ['{done + fee}', '{done + tax}']], NO],
    ['a field is new', [['    left: i32\n', '    left: i32\n    old: bool\n'], ['left: -5', 'left: -5, old: true']], NO],
    ['a field has another name', [['    left: i32\n', '    rest: i32\n'], ['left: -5', 'rest: -5']], NO],
    ['a field has another type', [['    left: i32\n', '    left: u32\n'], ['left: -5', 'left: 5']], NO],
    ['a field is wider', [['    left: i32\n', '    left: i64\n']], NO],
    ['a fraction is wider', [['    rate: f32\n', '    rate: f64\n']], NO],
    // Whole numbers of another size have other bounds, but these have the same.
    ['a range on a wider number', [['= u32 in', '= u64 in']], NO],
    ['a range with another end', [['in 0..9', 'in 0..10']], NO],
    ['the wait of the caller has another name', [['let done: u64', 'let sum: u64'], ['{done + fee}', '{sum + fee}']], NO],
    ['the question of today is gone', [['    Pay(u64)', '    Pay(u64, u64)'], ['Ask.Pay(cart.size)', 'Ask.Pay(cart.size, 1)']], NO],
];
const changed = (text, pairs, what) => {
    for (const [from, to] of pairs) { assert.equal(text.split(from).length, 2, `${what}: ${from}`); text = text.replace(from, () => to); }
    return text;
};
const forged = file => {
    const bytes = Buffer.from(file), name = bytes.indexOf('tips');
    assert.ok(name > 0 && bytes.indexOf('tips', name + 1) < 0, 'the name stands once in the table');
    bytes.write('size', name);
    bytes.write(require('node:crypto').createHash('sha256').update(bytes.subarray(0, bytes.length - 64)).digest('hex'), bytes.length - 64);
    return bytes;
};
parts.changed = () => {
    const files = new Set();
    for (const mode of modes) {
        fs.writeFileSync(at('old.kon'), version);
        good(kon, ['build', at('old.kon'), '-o', at('old.exe'), ...mode]);
        fs.rmSync(at('order.run'), { force: true });
        good(at('old.exe'), ['write']);
        files.add(fs.readFileSync(at('order.run')).toString('hex'));
    }
    assert.equal(files.size, 1, 'the build modes write other files');
    const file = fs.readFileSync(at('order.run'));
    assert.ok(!file.includes('kept.ask') && !file.includes('Ask.Pay(cart'), 'the source is in the file');
    for (const [what, pairs, answer] of changes) {
        fs.writeFileSync(at('new.kon'), changed(version, pairs, what));
        good(kon, ['build', at('new.kon'), '-o', at('new.exe'), '--fast-dev']);
        fs.writeFileSync(at('order.run'), file);
        const done = run(at('new.exe'), ['read']);
        assert.equal(done.text, answer, what);
        assert.equal(done.status, answer === NO ? 5 : 0, what);
        if (answer === NO) assert.deepEqual(fs.readFileSync(at('order.run')), file, `${what}: the file was touched`);
    }
    // Not a version of the program: a table with one field's name twice, and a sum that is right.
    fs.writeFileSync(at('order.run'), forged(file));
    const done = run(at('old.exe'), ['read']);
    assert.equal(done.text, NO, 'a forged table');
    return `${changes.length} changed programs`;
};

// ---- faults ----
const overlay = (file, from, to, what) => {
    const original = path.join(library, file), text = read(original);
    assert.equal(text.split(from).length, 2, what);
    fs.writeFileSync(at('broken.kon'), text.replace(from, () => to));
    return { KON_SOURCE_OVERLAY: `${original}|${at('broken.kon')}` };
};
const faults = [
    // [what, file, from, to, how it is noticed]
    ['the answer is not written down first', 'kept.kon', '        self.state.answer.add(take value)\n        if err(trouble) = self.write() {', '        self.state.answer.add(take value)\n        let tried: Result<unit, Trouble> = ok(())\n        if err(trouble) = tried {', 'test'],
    ['another process is not noticed', 'kept.kon', '} else if !found || !ends(view there, view self.last) { return err(Trouble.Elsewhere) }', '}', 'test'],
    ['a new run writes over an old one', 'kept.kon', '    if sys.exists(file) { return err(Trouble.Exists) }\n    var run', '    let there = sys.removeFile(file)\n    var run', 'test'],
    ['`again` is never said', 'kept.kon', 'run.again = state.question.length > 0', 'run.again = false', 'test'],
    ['the number stands still', 'kept.kon', 'self.state.number += 1', 'self.state.number = 1', 'test'],
    ['two questions at once: one is lost', 'kept.kon', 'if here.question.length == 0 && here.answer.length == 0 { here', 'if here.answer.length == 0 { here', 'test'],
    ['the end is not written', 'kept.kon', '        let _ = self.save()\n    }', '        if self.state.result.length == 0 { let _ = self.save() }\n    }', 'test'],
    ['the fields go by their places', 'saved.kon', 'if changed { other = field_named(s, field, n, own) }', '', 'changed'],
    ['a name that stands twice is taken', 'saved.kon', 'if changed && field_named(n, n.fields[own.first + f], s, t) == t.first + t.parts {', 'if t.parts > 65536 {', 'changed'],
    ['a run of another function is taken', 'kept.kon', '    if mine != state.function { return err(Trouble.Changed) }\n', '', 'test'],
    ['the variants go by their places', 'saved.kon', '        if changed {\n            other = 0\n', '        if s.types.length > 65536 {\n            other = 0\n', 'changed'],
    ['numbers of another kind are taken', 'saved.kon', 'if a.kind != b.kind || a.signed != b.signed || ', 'if a.kind != b.kind || ', 'changed'],
    ['a type of another size is taken', 'saved.kon', 'return a.kind == ARRAY || a.size == b.size', 'return true', 'changed'],
    ['the file is written in its place', 'kept.kon', 'if !sys.writeLasting(view self.file, view bytes) {', 'let gone = sys.removeFileAt(view self.file)\n        if !sys.appendFileAt(view self.file, view bytes) {', 'killed'],
];
const plant = async half => {
    let noticed_ = 0;
    for (const [what, file, from, to, how] of faults.filter((_, i) => i % 2 === half)) {
        const more = overlay(file, from, to, what);
        let noticed = '';
        if (how === 'test') {
            good(kon, ['build', test, '-o', at('broken.exe'), '--fast-dev'], more);
            if (run(at('broken.exe'), []).status !== 0) noticed = 'test';
        } else if (how === 'changed') {
            fs.writeFileSync(at('order.run'), '');
            fs.rmSync(at('order.run'));
            fs.writeFileSync(at('old.kon'), version);
            good(kon, ['build', at('old.kon'), '-o', at('old.exe'), '--fast-dev'], more);
            good(at('old.exe'), ['write']);
            const saved_ = fs.readFileSync(at('order.run'));
            fs.writeFileSync(at('order.run'), forged(saved_));
            if (run(at('old.exe'), ['read']).text !== NO) noticed = 'forged';
            for (const [name, pairs, answer] of changes) {
                if (noticed || !/order|before the old|wait before|type|wider/.test(name)) continue;
                fs.writeFileSync(at('new.kon'), changed(version, pairs, name));
                good(kon, ['build', at('new.kon'), '-o', at('new.exe'), '--fast-dev'], more);
                fs.writeFileSync(at('order.run'), saved_);
                if (run(at('new.exe'), ['read']).text !== answer) noticed = name;
            }
        } else {
            driver('torn');
            good(kon, ['build', at('torn.kon'), '-o', at('torn.exe'), '--release'], more);
            await killed(at('torn.exe'), at('torn'), KILLS, seeded(7), 40).then(() => { judge(fs.readFileSync(at('torn/outside.log'), 'utf8'), 300); }).then(() => {}, error => { noticed = error.message; });
        }
        assert.ok(noticed, `not noticed: ${what}`);
        noticed_++;
    }
    return `${noticed_} planted faults noticed`;
};
parts.faults1 = () => plant(0);
parts.faults2 = () => plant(1);

(async () => {
    const told = [];
    for (const [name, go] of Object.entries(parts)) if (!only || only.test(name)) told.push(await go());
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    console.log(`Kept runs: ${told.join('; ')}: PASS`);
})().catch(error => { console.error(error); process.exitCode = 1; });
