'use strict';
// Structs that move word by word made one copy each (opt_v2.together, KON_OPT_TOGETHER=0 turns it off), on
// fixtures/tv/together.kon:
//  1. The program prints what its other builds print, optimized and not, and what the interpreter says of its graphs.
//  2. It has less code with the pass than without.
//  3. The validator proves the results in functions of their own, and does not take the planted fault 25, which forgets
//     that something may write to the place the words come from. Kept unchecked, it makes the program wrong.
// usage: node v2/compiler/tests/together.js KON CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/together.js KON CLANG');
const kon = path.resolve(konArg);
const source = path.join(root, 'v2/compiler/tests/fixtures/tv/together.kon');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/together-'));

function run(program, args, more = {}) {
    const r = spawnSync(program, args, { cwd: work, env: { ...process.env, KON_CC: path.resolve(clangArg), ...more }, encoding: 'utf8', windowsHide: true, timeout: 600000 });
    return { status: r.status, out: r.stdout, err: r.stderr };
}
function build(name, flags, more = {}) {
    const exe = path.join(work, name + '.exe');
    const made = run(kon, ['build', source, '-o', exe, ...flags], more);
    assert.equal(made.status, 0, `${name}: ${made.out}${made.err}`);
    return exe;
}
// The bytes of a program's .text.
function code(exe) {
    const b = fs.readFileSync(exe), pe = b.readUInt32LE(60), sections = b.readUInt16LE(pe + 6), first = pe + 24 + b.readUInt16LE(pe + 20);
    for (let i = 0; i < sections; i++) {
        const at = first + 40 * i;
        if (b.toString('latin1', at, at + 5) === '.text') return b.readUInt32LE(at + 8);
    }
    throw new Error(`${exe}: no .text`);
}

const expected = run(build('plain', []), []);
assert.equal(expected.status, 0);
const made = {};
for (const [name, flags, more] of [['release', ['--release'], {}], ['fast', ['--fast-dev'], {}], ['off', ['--kon-opt'], { KON_OPT_TOGETHER: '0' }],
    ['on', ['--kon-opt'], { KON_RA_CHECK: '1', KON_OPT_CHECK: '1', KON_SSA_RUN: path.join(work, 'on.run') }]]) {
    made[name] = build(name, flags, more);
    assert.deepEqual(run(made[name], []), expected, name);
}
for (const end of ['on.run', 'on.run.opt']) assert.equal(fs.readFileSync(path.join(work, end), 'utf8').trim().split(/\r?\n/).join(' '), `${expected.out.trim()} --end exit 0`, end);
console.log('together: five builds and the interpreter print the same: PASS');
const off = code(made.off), on = code(made.on);
assert.ok(on + 256 <= off, `.text: ${off} bytes without the pass, ${on} with it`);
console.log(`together: .text ${off} bytes without the pass, ${on} with it: PASS`);

for (const fault of ['0', '25']) {
    const log = path.join(work, `fault${fault}.log`);
    const more = { KON_OPT_VALIDATE_PASS: 'together', KON_OPT_FAULT: fault };
    assert.deepEqual(run(build(`guarded${fault}`, ['--kon-opt-validate'], { ...more, KON_OPT_VALIDATE_LOG: log }), []), expected, `fault ${fault}: a broken result was kept`);
    const said = fs.readFileSync(log, 'utf8').trim().split(/\r?\n/).map(l => JSON.parse(l)).filter(l => l.why !== 'unchanged');
    const proved = said.filter(l => l.status === 'proved').length;
    if (fault === '0') {
        // `main`, with everything put into it, may be too much to prove; then it stays as it was.
        assert.ok(proved >= 3 && said.every(l => l.status === 'proved' || l.status === 'timeout'), JSON.stringify(said));
        console.log(`together: ${proved} of ${said.length} results proved: PASS`);
        continue;
    }
    const refused = said.filter(l => l.fault && l.status !== 'proved');
    const refuted = refused.filter(l => l.status === 'refuted').length;
    assert.ok(refused.length >= 3 && refuted > 0, JSON.stringify(said));
    const wrong = run(build(`broken${fault}`, ['--kon-opt'], { ...more, KON_OPT_VALIDATE: '1', KON_OPT_FAULT_KEEP: '1' }), []);
    assert.ok(wrong.status !== expected.status || wrong.out !== expected.out, `fault ${fault} kept unchecked changes nothing`);
    console.log(`together: planted fault ${fault} not taken ${refused.length} times, ${refuted} of them refuted; kept unchecked, the program is wrong: PASS`);
}
fs.rmSync(work, { recursive: true, force: true });
