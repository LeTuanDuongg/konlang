'use strict';
// Memory of a function's own moved from the heap to its frame (opt_v2.boxes, KON_OPT_BOXES=0 turns it off), on
// fixtures/tv/boxes.kon:
//  1. The program prints what its other builds print, optimized and not, and what the interpreter says of its graphs.
//  2. The functions named below call the allocator no more, and those whose memory is still seen by others do.
//  3. tv_v2.framed confirms every result, and refuses each planted fault: 22 an address that is stored, 23 a place too
//     small, 24 an address that goes through a phi (the list of the round before). Kept unchecked, each makes the
//     program wrong.
// usage: node v2/compiler/tests/boxes.js KON CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/boxes.js KON CLANG');
const kon = path.resolve(konArg);
const source = path.join(root, 'v2/compiler/tests/fixtures/tv/boxes.kon');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/boxes-'));

function run(program, args, more = {}) {
    const r = spawnSync(program, args, { cwd: work, env: { ...process.env, KON_CC: path.resolve(clangArg), ...more }, encoding: 'utf8', windowsHide: true, timeout: 600000 });
    return { status: r.status, out: r.stdout, err: r.stderr };
}
function build(name, flags, more = {}) {
    const exe = path.join(work, name + '.exe');
    const made = run(kon, ['build', source, '-o', exe, ...flags], more);
    assert.equal(made.status, 0, `${name}: ${made.out}${made.err}`);
    return { exe, log: made.out };
}
const op = name => new RegExp(`^pub const ${name}: u64 = (\\d+)`, 'm').exec(fs.readFileSync(path.join(root, 'v2/compiler/ssa_v2.kon'), 'utf8'))[1];
// The calls each function of the source still makes, by its name there: functions are numbered in the text in the
// order of the source.
function calls(file) {
    const names = [...fs.readFileSync(source, 'utf8').matchAll(/^func (\w+)/gm)].map(m => m[1]);
    const out = {};
    let numbers = [], at = '';
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        const named = /^function \d+ @f(\d+)$/.exec(line.trim());
        if (/^function /.test(line)) at = named ? named[1] : '';
        if (named) { numbers.push(Number(at)); out[at] = 0; }
        else if (at && line.includes(` = op${op('Call')} `)) out[at]++;
    }
    numbers.sort((a, b) => a - b);
    // main is the last one.
    return Object.fromEntries(names.map((n, i) => [n, out[numbers[numbers.length - names.length + i]]]));
}

const expected = run(build('plain', []).exe, []);
assert.equal(expected.status, 0);
for (const [name, flags, more] of [['release', ['--release'], {}], ['fast', ['--fast-dev'], {}], ['off', ['--kon-opt'], { KON_OPT_BOXES: '0', KON_OPT_GRAPH: path.join(work, 'off.graph') }],
    ['on', ['--kon-opt'], { KON_RA_CHECK: '1', KON_OPT_CHECK: '1', KON_OPT_GRAPH: path.join(work, 'on.graph'), KON_SSA_RUN: path.join(work, 'on.run') }]]) {
    assert.deepEqual(run(build(name, flags, more).exe, []), expected, name);
}
for (const end of ['on.run', 'on.run.opt']) assert.equal(fs.readFileSync(path.join(work, end), 'utf8').trim().split(/\r?\n/).join(' '), `${expected.out.trim()} --end exit 0`, end);
console.log('boxes: five builds and the interpreter print the same: PASS');

const off = calls(path.join(work, 'off.graph')), on = calls(path.join(work, 'on.graph'));
for (const name of ['opened', 'three', 'fixed', 'side_by_side', 'rounds']) assert.ok(off[name] > 0 && on[name] === 0, `${name}: ${off[name]} calls, ${on[name]} with boxes in the frame`);
for (const name of ['last_two', 'made', 'chain', 'kept', 'large']) assert.ok(on[name] > 0 && on[name] === off[name], `${name}: ${off[name]} calls, ${on[name]} with boxes in the frame`);
console.log('boxes: five functions call the allocator no more, five whose memory others see as before: PASS');

for (const fault of ['0', '22', '23', '24']) {
    const log = path.join(work, `fault${fault}.log`);
    const guarded = build(`guarded${fault}`, ['--kon-opt-validate'], { KON_OPT_VALIDATE_PASS: 'boxes', KON_OPT_FAULT: fault, KON_OPT_VALIDATE_LOG: log });
    assert.deepEqual(run(guarded.exe, []), expected, `fault ${fault}: a broken result was kept`);
    const said = fs.readFileSync(log, 'utf8').trim().split(/\r?\n/).map(l => JSON.parse(l)).filter(l => l.why !== 'unchanged');
    const refused = said.filter(l => l.status === 'refuted');
    if (fault === '0') {
        assert.ok(said.length >= 5 && said.every(l => l.status === 'proved'), JSON.stringify(said));
        console.log(`boxes: ${said.length} results confirmed: PASS`);
        continue;
    }
    assert.ok(refused.length > 0, `fault ${fault} never refused`);
    const wrong = run(build(`broken${fault}`, ['--kon-opt'], { KON_OPT_VALIDATE: '1', KON_OPT_VALIDATE_PASS: 'boxes', KON_OPT_FAULT: fault, KON_OPT_FAULT_KEEP: '1' }).exe, []);
    assert.ok(wrong.status !== expected.status || wrong.out !== expected.out, `fault ${fault} kept unchecked changes nothing`);
    console.log(`boxes: planted fault ${fault} refused ${refused.length} times (${refused[0].why}); kept unchecked, the program is wrong: PASS`);
}
fs.rmSync(work, { recursive: true, force: true });
