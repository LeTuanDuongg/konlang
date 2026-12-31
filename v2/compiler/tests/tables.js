'use strict';
// What hashes and codecs need of --kon-opt (docs/v3/research/KON_OPTIMIZER.md): elements of constant tables
// and std/bytes, on fixtures/optimizer/{tables,masks,past}.kon and v2/lib/bytes_test.kon. Rotations: optimizer.js, `turn`.
//  1. The programs print the same at O0, with --release and with --kon-opt.
//  2. A table is not copied to read an element of it, only where that is so: with KON_OPT_TABLES=0 the copies are back, and
//     local arrays that are written keep theirs.
//  3. An index past the end of a table, a local copy of one or a slice of bytes traps in all three builds.
//  4. With Z3: every result of the pass proved for each function with one table.
//     Fault 30 (a table taken for a local array that is written) is refuted; kept unchecked, the program breaks. The same
//     for the indexes that need no check and for fault 34 (a mask moved past bits it should clear).
//  5. The loop of a table by bytes (masks.kon, `rolling`), read from the machine code: the table starts at a multiple of 16, its
//     address is not made in the loop, and the low byte is taken from a register from which that costs no time.
// usage: node v2/compiler/tests/tables.js KON CLANG [Z3]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, z3Arg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/tables.js KON CLANG [Z3]');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_OPT_CHECK: '1', KON_RA_CHECK: '1' };
if (z3Arg) env.KON_Z3 = path.resolve(z3Arg);
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/tables-'));
const sources = { tables: 'v2/compiler/tests/fixtures/optimizer/tables.kon', past: 'v2/compiler/tests/fixtures/optimizer/past.kon', masks: 'v2/compiler/tests/fixtures/optimizer/masks.kon', bytes: 'v2/lib/bytes_test.kon' };
const planted = { fault: 'v2/compiler/tests/fixtures/tv/table.kon', mask: 'v2/compiler/tests/fixtures/tv/mask.kon' };

function run(program, args, more = {}, timeout = 600000) {
    return new Promise((resolve, reject) => {
        const child = spawn(program, args, { cwd: work, env: { ...env, ...more }, windowsHide: true });
        let out = '', err = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { err += d; });
        const timer = setTimeout(() => child.kill(), timeout);
        child.on('error', reject);
        child.on('close', status => { clearTimeout(timer); resolve({ status, out, err }); });
        child.stdin.end();
    });
}
async function build(name, exeName, flags, more = {}) {
    const exe = path.join(work, exeName + '.exe');
    const made = await run(kon, ['build', path.join(root, sources[name] ?? planted[name]), '-o', exe, ...flags], more);
    assert.equal(made.status, 0, `${exeName}: ${made.out}${made.err}`);
    return { exe, log: made.out };
}
async function pool(items, each) {
    let next = 0;
    await Promise.all(Array.from({ length: Number(process.env.KON_TABLES_JOBS ?? 4) }, async () => { while (next < items.length) await each(items[next++]); }));
}
const lines = file => fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l));
// Per function of a KON_OPT_GRAPH dump, by its place in the source, how often `op` is made.
function counts(file, op) {
    const out = [];
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        const named = /^function \d+ (@\S+)/.exec(line);
        if (named) { out.push([named[1], 0]); continue; }
        if (line.includes(` = op${op} `)) out[out.length - 1][1]++;
    }
    return Object.fromEntries(out);
}
// The numbers of the operations in the dump.
const ops = Object.fromEntries([...fs.readFileSync(path.join(root, 'v2/compiler/ssa_v2.kon'), 'utf8').matchAll(/^pub const (\w+): u64 = (\d+)/gm)].map(m => [m[1], Number(m[2])]));
// Kon's functions are @f1, @f2 and so on, in the order of the file.
function byName(name, table) {
    const names = [...fs.readFileSync(path.join(root, sources[name]), 'utf8').matchAll(/^func (\w+)/gm)].map(m => m[1]);
    const own = Object.keys(table).filter(k => /^@f\d+$/.test(k)).sort((a, b) => a.slice(2) - b.slice(2)).slice(0, names.length);
    assert.equal(own.length, names.length, `${name}: ${Object.keys(table)}`);
    return Object.fromEntries(names.map((n, i) => [n, table[own[i]]]));
}

(async () => {
    const exes = {}, graphs = {};
    const modes = [['O0', []], ['release', ['--release']], ['opt', ['--kon-opt']]];
    await pool(Object.keys(sources).flatMap(name => modes.map(mode => [name, ...mode])), async ([name, mode, flags]) => {
        const graph = path.join(work, `${name}-${mode}.graph`);
        exes[`${name}-${mode}`] = (await build(name, `${name}-${mode}`, flags, { KON_OPT_GRAPH: graph, KON_DCE: '0' })).exe;
        if (mode === 'opt') graphs[name] = graph;
    });
    const expected = {};
    for (const name of Object.keys(sources)) {
        for (const [mode] of modes) {
            const got = await run(exes[`${name}-${mode}`], name === 'past' ? ['0'] : []);
            assert.equal(got.status, 0, `${name} ${mode}: ${got.out}${got.err}`);
            expected[name] ??= got.out;
            assert.equal(got.out, expected[name], `${name} ${mode}: prints something else`);
        }
    }
    assert.ok(expected.tables.split('\n').length > 16 && /^bytes: PASS/.test(expected.bytes));
    console.log('tables: 4 programs print the same in 3 kinds of build: PASS');

    const off = path.join(work, 'off.graph');
    const without = await build('tables', 'tables-off', ['--kon-opt'], { KON_OPT_TABLES: '0', KON_OPT_GRAPH: off, KON_DCE: '0' });
    assert.equal((await run(without.exe, [])).out, expected.tables, 'without the pass: prints something else');
    // A copy of a small array is split into its elements, which are then stored: count what puts something in memory.
    const writes = file => { const c = byName('tables', counts(file, ops.Copy)), all = {}; const stores = byName('tables', counts(file, ops.Store)); for (const k in c) all[k] = c[k] + stores[k]; return all; };
    const now = writes(graphs.tables), before = writes(off);
    for (const name of ['one', 'small', 'signed', 'large', 'around', 'two', 'named', 'inside', 'halves', 'marks']) {
        assert.equal(now[name], 0, `${name} still copies its table`);
        // One of more than 4096 bytes is copied by a call.
        if (name !== 'large') assert.ok(before[name] > 0, `${name}: nothing to see without the pass`);
    }
    for (const name of ['written', 'written_later', 'chosen', 'mixed', 'moved', 'changed', 'partly']) assert.ok(now[name] > 0, `${name} lost its own array`);
    console.log('tables: 10 functions read constants in place, 7 keep an array of their own: PASS');

    const asks = byName('masks', counts(graphs.masks, ops.Branch));
    for (const name of ['after', 'either', 'differ', 'apart', 'top', 'down', 'down_far']) assert.equal(asks[name], 0, `${name} still checks its index`);
    for (const name of ['one_more', 'one_less', 'round', 'too_high', 'a_bit']) assert.ok(asks[name] > 0, `${name} lost its check`);
    console.log('tables: 7 indexes made of sums, masks and shifts need no check, 5 like them keep it: PASS');

    // `xor (table,index,4), sum` between the head of the loop and the jump back to it.
    const code = (await run(path.join(path.dirname(path.resolve(clangArg)), 'llvm-objdump.exe'), ['-d', '--no-show-raw-insn', exes['masks-opt']])).out.split(/\r?\n/)
        .map(line => /^\s*([0-9a-f]+):\s+(\S+)\s*(.*)$/.exec(line)).filter(Boolean).map(m => ({ at: parseInt(m[1], 16), op: m[2], what: m[3] }));
    const loops = [];
    code.forEach((step, end) => {
        const to = /^j/.test(step.op) && parseInt(step.what, 16);
        if (!to || to > step.at) return;
        const start = code.findLastIndex((each, k) => k <= end && each.at === to);
        const body = code.slice(start, end + 1), reads = body.filter(each => each.op === 'xorl' && /^\(%r\w+,%r\w+,4\), %/.test(each.what));
        if (start >= 0 && body.length < 20 && reads.length === 1) loops.push({ start, body, table: /^\((%r\w+),/.exec(reads[0].what)[1] });
    });
    assert.ok(loops.length > 0, 'rolling: no loop found that looks a table up');
    for (const { start, body, table } of loops) {
        const shown = body.map(each => `${each.op} ${each.what}`).join('\n');
        assert.ok(!body.some(each => each.what.includes('(%rip)')), `rolling: makes the address of its table in the loop\n${shown}`);
        const made = code.slice(0, start).findLast(each => each.op === 'leaq' && each.what.includes('(%rip)') && new RegExp(`, ${table}\\b`).test(each.what));
        assert.equal(parseInt(/# 0x([0-9a-f]+)/.exec(made.what)[1], 16) % 16, 0, `rolling: ${made.what}`);
        const low = body.map(each => each.op === 'movzbl' && /^%(\w+), %(\w+)$/.exec(each.what)).filter(Boolean);
        assert.equal(low.length, 1, shown);
        assert.match(low[0][1], /^([abcd]l|r(8|9|10|11)b)$/, `rolling: the low byte comes from ${low[0][1]}\n${shown}`);
    }
    console.log('tables: a loop over a table keeps its address, and takes the low byte where that costs no time: PASS');

    const past = [...[...'123456789'].map(k => ['past', k]), ...[...'abcdefghij'].map(k => ['bytes', k]), ...[...'12345'].map(k => ['masks', k])];
    await pool(past, async ([name, kind]) => {
        for (const [mode] of modes) {
            const got = await run(exes[`${name}-${mode}`], [kind]);
            assert.ok(got.status !== 0 && !got.out.includes('no trap'), `${name} ${kind} ${mode}: no trap, ${got.out}`);
            if (mode !== 'release') assert.match(got.out + got.err, /trap: index out of bounds/, `${name} ${kind} ${mode}`);
        }
    });
    console.log(`tables: ${past.length} reads past the end trap in 3 kinds of build: PASS`);
    if (!z3Arg) {
        fs.rmSync(work, { recursive: true, force: true });
        return;
    }

    // Only the functions these passes are for, each in a build of its own: text and `main` around them take z3 minutes.
    const numbers = {};
    for (const name of ['tables', 'masks']) {
        const graph = path.join(work, `${name}-numbers.graph`);
        await build(name, `${name}-numbers`, ['--kon-opt'], { KON_OPT_GRAPH: graph });
        numbers[name] = byName(name, Object.fromEntries([...fs.readFileSync(graph, 'utf8').matchAll(/^function (\d+) (@\S+)/gm)].map(m => [m[2], Number(m[1])])));
    }
    // Which pass has to have done something there.
    const proved = [...['one', 'small', 'signed', 'large', 'around', 'named'].map(name => ['tables', name, 'tables']),
        ...['after', 'either', 'apart', 'down', 'down_far', 'round', 'one_less', 'a_bit'].map(name => ['masks', name, 'simplify']), ['masks', 'differ', 'lows'], ['masks', 'with_or', 'lows']];
    // One z3 at a time when KON_TABLES_JOBS=1: beside other work on the machine they only take each other's time.
    await pool(proved, async ([source, name, pass]) => {
        const log = path.join(work, `${name}.log`);
        const made = await build(source, `proved-${name}`, ['--kon-opt'], { KON_OPT_VALIDATE: '1', KON_OPT_VALIDATE_LOG: log, KON_OPT_VALIDATE_ONLY: String(numbers[source][name]) });
        assert.match(made.log, /refuted 0,.*vacuous 0;/, `${name}: ${made.log}`);
        assert.equal((await run(made.exe, [])).out, expected[source], `${name}, validated: prints something else`);
        const results = lines(log).filter(l => l.why !== 'unchanged' && l.pass === pass);
        assert.ok(results.length > 0 && results.every(l => l.status === 'proved'), `${name}: ${JSON.stringify(results)}`);
    });
    const ends = [];
    for (const [kind, source, right] of [['30', 'fault', 13], ['34', 'mask', 3]]) {
        const faultLog = path.join(work, `${source}.log`), fault = { KON_OPT_VALIDATE: '1', KON_OPT_FAULT: kind };
        const checked = await build(source, source, ['--kon-opt', '--no-debug-traps'], { ...fault, KON_OPT_VALIDATE_LOG: faultLog });
        const made = lines(faultLog).filter(l => l.fault), refuted = made.filter(l => l.status === 'refuted');
        assert.ok(refuted.length > 0 && refuted.every(l => l.confirmed !== 'no'), `fault ${kind} not refuted: ${JSON.stringify(made)}`);
        assert.equal((await run(checked.exe, [])).status, right, `fault ${kind}: a broken result was kept`);
        const kept = await run((await build(source, `${source}-kept`, ['--kon-opt', '--no-debug-traps'], { ...fault, KON_OPT_FAULT_KEEP: '1' })).exe, []);
        assert.notEqual(kept.status, right, `fault ${kind} kept unchecked changes nothing`);
        ends.push(`${kept.status} instead of ${right}`);
    }
    console.log(`tables: every result proved for ${proved.length} functions with tables; faults 30 and 34 refuted, and kept they end their programs with ${ends.join(' and ')}: PASS`);
    fs.rmSync(work, { recursive: true, force: true });
})().catch(error => { console.error(error); process.exitCode = 1; });
