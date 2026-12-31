'use strict';
// Unfinished features behind `--preview NAME` (spec 26.97, docs/v3/language/PREVIEW.md).
//  1. Without the flag a program that uses one is refused with the flag's name; with it, it builds and runs in four modes.
//     `kon preview` lists exactly the features of v2/compiler/preview_v2.kon.
//  2. The flag is in every build key: what was built with it is not found again by a build without it, in no cache.
//  3. A program that uses no such feature is the same bytes with every flag and without.
//  4. No flag turns a check off: every refused program of the safety suites (and every program of theirs that is accepted)
//     gets the same answer, word for word, with all flags and without; and the compiler asks for a flag only to refuse.
// usage: node v2/compiler/tests/preview.js KON CLANG
// spec: 26.48/preview-example-function-does-nothing-it-is
// spec: 26.97/a-feature-that-is-not-finished, 26.97/no-flag-turns-a-check-off
// spec: 26.97/the-flags-are-part-of-the-build-key, 26.97/a-program-that-uses-no-unfinished-feature
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const [kon, clang] = process.argv.slice(2, 4).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: preview.js KON CLANG');
const root = path.resolve(__dirname, '../../..');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/preview-'));
const at = name => path.join(work, name);
const env = { ...process.env, KON_CC: clang };
function run(program, args, more = {}) {
    const done = spawnSync(program, args, { cwd: root, env: { ...env, ...more }, encoding: 'utf8', timeout: 600000, windowsHide: true });
    assert.ifError(done.error);
    return { status: done.status, text: (done.stdout + done.stderr).replaceAll('\r', '') };
}
function good(program, args, more) {
    const done = run(program, args, more);
    assert.equal(done.status, 0, args.join(' ') + '\n' + done.text);
    return done.text;
}
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// ---- 1 ----
const list = fs.readFileSync(path.join(root, 'v2/compiler/preview_v2.kon'), 'utf8');
const names = [...list.matchAll(/Feature \{ name: "([^"]+)"/g)].map(m => m[1]);
assert.equal(names.length, Number(/FEATURES: u64 = (\d+)/.exec(list)[1]), 'FEATURES does not count the list');
const shown = good(kon, ['preview']);
assert.deepEqual([...shown.matchAll(/^ {2}--preview (\S+) /gm)].map(m => m[1]), names, shown);
const all = names.flatMap(name => ['--preview', name]);
const program = '@preview_example\nfunc twice(n: u64): u64 { return n * 2 }\nfunc main() { print(twice(21)) }\n';
fs.writeFileSync(at('uses.kon'), program);
const refused = /^K2-PREVIEW-001: this attribute belongs to `example`, which is not finished: .* build with `--preview example` at .*uses\.kon:1:1$/m;
for (const command of [['check', at('uses.kon')], ['build', at('uses.kon'), '-o', at('no.exe')], ['build', at('uses.kon'), '-o', at('no.exe'), '--release']]) {
    const done = run(kon, command);
    assert.notEqual(done.status, 0, command.join(' '));
    assert.match(done.text, refused);
    assert.ok(!fs.existsSync(at('no.exe')));
}
good(kon, ['check', at('uses.kon'), '--preview', 'example']);
for (const mode of [[], ['--fast-dev'], ['--kon-opt'], ['--release']]) {
    good(kon, ['build', at('uses.kon'), '-o', at('uses.exe'), '--preview', 'example', ...mode]);
    assert.equal(good(at('uses.exe'), []), '42\n');
}
for (const args of [['--preview', 'nothing'], ['--preview', ''], ['--preview', 'EXAMPLE']]) {
    const done = run(kon, ['check', at('uses.kon'), ...args]);
    assert.equal(done.status, 2, done.text);
    assert.match(done.text, /^K2-USAGE: --preview takes the name of an unfinished feature, .*is none\.\n/);
    assert.ok(done.text.includes('--preview example '), 'the open ones are shown');
}
assert.equal(run(kon, ['check', at('uses.kon'), '--preview']).status, 2);

// ---- 2: whatever is kept between builds, a build without the flag does not take what one with it left ----
let caches = 0;
for (const [what, more, flags] of [['the usual caches', {}, []], ['units', { KON_UNITS: '1' }, ['--large-program']], ['the emit cache', { KON_EMIT_CACHE: '1' }, ['--large-program']]]) {
    const exe = at('kept.exe');
    for (let i = 0; i < 2; i++) good(kon, ['build', at('uses.kon'), '-o', exe, '--preview', 'example', ...flags], more);
    const without = run(kon, ['build', at('uses.kon'), '-o', exe, ...flags], more);
    assert.notEqual(without.status, 0, `${what}: taken without the flag`);
    assert.match(without.text, refused, what);
    good(kon, ['build', at('uses.kon'), '-o', exe, '--preview', 'example', ...flags], more);
    caches++;
}

// ---- 3 ----
let same = 0;
for (const name of ['v2/lib/ring_test.kon', 'v2/lib/json_test.kon', 'v2/compiler/tests/fixtures/i3/parallel-index.kon']) {
    for (const mode of ['--fast-dev', '--kon-opt', '--release']) {
        const images = [[], all].map(flags => {
            good(kon, ['build', path.join(root, name), '-o', at('image.exe'), mode, ...flags]);
            return hash(at('image.exe'));
        });
        assert.equal(images[0], images[1], `${name} ${mode}`);
        same++;
    }
}

// ---- 4 ----
const folders = ['v2/ownership/tests/regions', 'v2/ownership/tests/attack5', 'v2/ownership/tests/fixtures', 'v2/compiler/tests/fixtures/i3', 'v2/compiler/tests/fixtures/parallel_pure',
    'v2/compiler/tests/fixtures/saved', 'v2/lib/testdata/x3', 'v2/lib/testdata/multicore'];
const programs = folders.flatMap(folder => fs.readdirSync(path.join(root, folder)).filter(n => n.endsWith('.kon')).map(n => `${folder}/${n}`));
let turned = 0;
for (const file of programs) {
    const [plain, open] = [[], all].map(flags => run(kon, ['check', file, ...flags]));
    assert.equal(open.status, plain.status, file);
    assert.equal(open.text, plain.text, file);
    if (plain.status !== 0) turned++;
}
// 300 on 2026-12-22: far fewer would mean that the folders were not read.
assert.ok(turned >= 250, `only ${turned} refused programs were looked at`);
// The compiler's own text: `preview.on` is asked with a `!` before it, where the answer is a refusal, and nowhere else are the
// flags read. A new place has to be looked at and added here.
const places = { 'v2/compiler/source_ir_v2.kon': 1 };
const seen = {};
for (const folder of ['v2/compiler', 'v2/ownership', 'v2/ir']) for (const file of fs.readdirSync(path.join(root, folder))) {
    if (!file.endsWith('.kon') || file === 'preview_v2.kon') continue;
    const text = fs.readFileSync(path.join(root, folder, file), 'utf8');
    const asked = [...text.matchAll(/(!?)preview\.on\(/g)];
    for (const [, not] of asked) assert.equal(not, '!', `${file}: a flag may only be asked for to refuse what needs it`);
    if (asked.length > 0) seen[`${folder}/${file}`] = asked.length;
    if (file !== 'cli_v2.kon') assert.doesNotMatch(text, /tuning\.preview|previews/, file);
}
assert.deepEqual(seen, places, 'places that ask for a flag');

fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(`Preview: ${names.length} open, each refused without its flag; ${caches} caches keep builds apart; ${same} images the same with every flag; ` +
    `${programs.length} programs, ${turned} of them refused, get the same answer with every flag: PASS`);
