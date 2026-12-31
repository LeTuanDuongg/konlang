'use strict';
// The passes that only make code quicker, one row each, on a program of their own in fixtures/tv:
//  1. The program prints what its other builds print, optimized and not, with the pass and without it, and what the
//     interpreter says of its graphs.
//  2. The validator proves the pass's results, and takes none that the planted fault broke. Kept unchecked, the fault makes the
//     program wrong.
// usage: node v2/compiler/tests/speed_passes.js KON CLANG [ROW…]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// The checks of sums hold these passes back: here each of them is asked about sums that count round.
const Round = ['--no-check-overflow'];
// program: the fixture, when it has another name. off: what leaves the pass out. fault: KON_OPT_FAULT, or KON_RA_FAULT for what the validator does not see, the choice of
// instructions; proved: results the validator must prove, of those that the pass changed; may: how many it may not get to.
// inside: the pass changes only what is in loops, where the validator calls a difference unknown, not refuted.
// with: what every build that has the pass needs. checked: regcheck_v2.kon refuses the machine's fault.
// fewer: what the graphs have less of with the pass (KON_OPT_GRAPH). more: what they have more of.
// alone: the function the validator is asked about without a fault, by its name in the graph (@f1 is the first of the
// program); with two, the second is for the fault.
// lemma: the function of tv_v2.kon that says what a round does (`step`) and has the validator take a fact for shown when that is
// so; here z3 shows that the fact then follows from the same fact a round before.
// flags: what the builds by Konpiler are asked for beside it.
// broken: another program, that a check stops; the planted fault shows there.
const rows = [
    { name: 'instructions', off: { KON_RA_OFF: 'short' }, machine: 'zero' },
    { name: 'above', off: { KON_RA_OFF: 'short' }, with: { KON_OPT_INLINE: '0' }, machine: 'above' },
    { name: 'asked', off: { KON_RA_OFF: 'said' }, with: { KON_OPT_INLINE: '0' }, machine: 'said' },
    { name: 'again', off: { KON_RA_OFF: 'again' }, with: { KON_OPT_INLINE: '0' }, machine: 'again' },
    { name: 'front', off: { KON_RA_OFF: 'front' }, with: { KON_OPT_INLINE: '0' }, machine: 'front', checked: true },
    { name: 'fronts', program: 'front', off: { KON_OPT_FRONTS: '0' }, more: 'op54' },
    { name: 'whole', off: { KON_RA_OFF: 'whole' }, with: { KON_OPT_INLINE: '0' }, machine: 'whole' },
    { name: 'promote', program: 'words', off: { KON_OPT_PROMOTE: '0' }, with: { KON_OPT_INLINE: '0' }, fault: ['46', '86'], apart: { KON_OPT_INLINE: '0' }, proved: 12, may: 0 },
    { name: 'joined', program: 'chosen', pass: 'promote', off: { KON_OPT_PROMOTE: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '88', apart: { KON_OPT_INLINE: '0' }, proved: 12, may: 0, inside: true },
    { name: 'split', program: 'chosen', off: { KON_OPT_PROMOTE: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '87', apart: { KON_OPT_INLINE: '0' }, proved: 3, may: 0 },
    { name: 'quotients', off: { KON_OPT_QUOTIENTS: '0' }, fault: '26', apart: { KON_OPT_INLINE: '0' }, proved: 26, may: 0 },
    { name: 'among', off: { KON_OPT_AMONG: '0' }, fault: '63', apart: { KON_OPT_INLINE: '0' }, proved: 10, may: 0, inside: true },
    { name: 'leads', off: { KON_OPT_LEADS: '0' }, fault: '69', apart: {}, proved: 6, may: 0, inside: true },
    { name: 'both', off: { KON_OPT_BOTH: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '56', apart: { KON_OPT_INLINE: '0' }, proved: 4, may: 1, inside: true },
    { name: 'words', program: 'pieces', off: { KON_OPT_WORDS: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '57', apart: { KON_OPT_INLINE: '0' }, proved: 4, may: 0 },
    { name: 'bases', off: { KON_OPT_BASES: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '58', apart: { KON_OPT_INLINE: '0' }, proved: 4, may: 0 },
    { name: 'own', off: { KON_OPT_OWN: '0' }, fault: '70', apart: {}, proved: 6, may: 0 },
    { name: 'stores', off: { KON_OPT_STORES: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '59', apart: { KON_OPT_INLINE: '0' }, proved: 5, may: 0 },
    { name: 'abreast', off: { KON_OPT_ABREAST: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '68', apart: { KON_OPT_INLINE: '0' }, proved: 7, may: 0 },
    { name: 'bytes', pass: 'abreast', off: { KON_OPT_ABREAST: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '95', apart: { KON_OPT_INLINE: '0' }, proved: 1, may: 0 },
    { name: 'moves', flags: Round, off: { KON_OPT_MOVES: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '64', apart: { KON_OPT_INLINE: '0' }, proved: 6, may: 0 },
    { name: 'choices', flags: Round, off: { KON_OPT_CHOICES: '0' }, fault: ['29', '52'], apart: { KON_OPT_INLINE: '0' }, proved: 14, may: 0, inside: true },
    { name: 'limits_float', off: { KON_OPT_CHOICES: '0' }, fault: '29', pass: 'choices', apart: { KON_OPT_INLINE: '0' }, proved: 9, may: 0 },
    { name: 'rows', off: { KON_OPT_ROWS: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '71', apart: { KON_OPT_INLINE: '0' }, proved: 14, may: 0 },
    { name: 'around', pass: 'rows', off: { KON_OPT_ROWS: '0' }, with: { KON_OPT_INLINE: '0' }, fault: ['71', '94'], apart: { KON_OPT_INLINE: '0' }, proved: 5, may: 0 },
    { name: 'chosen', pass: 'rows', off: { KON_OPT_ROWS: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '71', apart: { KON_OPT_INLINE: '0', KON_OPT_PAIRS: '0' }, proved: 6, may: 0 },
    { name: 'lifted', program: 'chosen', pass: 'carry', off: { KON_OPT_CARRY: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '49', apart: { KON_OPT_INLINE: '0' }, proved: 1, may: 0 },
    { name: 'priced', off: { KON_OPT_ROWS: '0' }, alike: ['op43'] },
    { name: 'beside', pass: 'rows', off: { KON_OPT_BESIDE: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '71', apart: { KON_OPT_INLINE: '0' }, proved: 3, may: 0 },
    { name: 'points', flags: Round, pass: 'rows', off: { KON_OPT_ROWS: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '71', apart: { KON_OPT_INLINE: '0' }, proved: 9, may: 0 },
    { name: 'twice', program: 'points', pass: 'bases', off: { KON_OPT_BASES: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '58', apart: { KON_OPT_INLINE: '0' }, proved: 1, may: 0 },
    { name: 'nearby', program: 'points', pass: 'scaled', off: { KON_OPT_SCALED: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '91', apart: { KON_OPT_INLINE: '0' }, proved: 12, may: 0 },
    { name: 'pairs', off: { KON_OPT_PAIRS: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '97', apart: {}, proved: 6, may: 0 },
    { name: 'ways', off: { KON_OPT_WAYS: '0' }, fault: '40', apart: { KON_OPT_INLINE: '1' }, proved: 5, may: 0 },
    { name: 'direct', program: 'ways', off: { KON_OPT_DIRECT: '0' }, fault: '41', apart: {}, proved: 1, may: 0 },
    { name: 'carry', off: { KON_OPT_CARRY: '0' }, with: { KON_OPT_INLINE: '0' }, fault: ['49', '50', '51'], apart: { KON_OPT_INLINE: '0' }, proved: 8, may: 0 },
    { name: 'room', off: { KON_OPT_ROOM: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '62', apart: { KON_OPT_INLINE: '0' }, proved: 7, may: 0 },
    { name: 'spared', program: 'room', off: { KON_OPT_ROOM: '0' }, fault: '60', apart: { KON_OPT_INLINE: '0' }, proved: 7, may: 0, inside: true, lemma: 'room_guesses' },
    { name: 'often', off: { KON_OPT_OFTEN: '0' }, fewer: 'op52' },
    { name: 'brief', pass: 'simplify', off: { KON_OPT_BRIEF: '0' }, fewer: 'op52', fault: '61', apart: { KON_OPT_BIGINLINE: '0' }, alone: 'f1', proved: 1, may: 0 },
    { name: 'circle', flags: Round, off: { KON_OPT_CIRCLE: '0' }, fault: '42', apart: {}, proved: 10, may: 0 },
    { name: 'deep_calls', off: { KON_OPT_INLINE: '0' } },
    { name: 'last', flags: Round, program: 'ring', off: { KON_OPT_CIRCLE: '0' }, fault: '43', with: { KON_OPT_INLINE: '0' }, machine: 'last', checked: true, apart: { KON_OPT_INLINE: '0' }, proved: 12, may: 0 },
    { name: 'few', off: { KON_OPT_ROOM: '0' }, alike: ['op51', 'op52'] },
    { name: 'fits', off: { KON_OPT_FITS: '0' }, fault: '45', apart: { KON_OPT_INLINE: '0' }, proved: 10, may: 0 },
    { name: 'drop', program: 'fits', off: { KON_OPT_FITS: '0' }, fault: '44', broken: 'fits_stop', apart: { KON_OPT_INLINE: '0' }, proved: 8, may: 2, inside: true },
    { name: 'tally', pass: 'drop', off: { KON_OPT_FITS: '0' }, fault: '100', broken: 'tally_stop', apart: { KON_OPT_INLINE: '0' }, proved: 4, may: 1, inside: true },
    { name: 'loops', flags: Round, off: { KON_OPT_LOOPS: '0' }, fault: '28', apart: { KON_OPT_INLINE: '0' }, proved: 10, may: 0 },
    { name: 'down', flags: Round, pass: 'loops', off: { KON_OPT_LOOPS: '0' }, fault: '28', apart: { KON_OPT_INLINE: '0' }, proved: 3, may: 0 },
    { name: 'counts', program: 'down', pass: 'simplify', off: { KON_OPT_RANGES: '0' }, fault: '65', apart: { KON_OPT_INLINE: '0' }, alone: ['f1', 'f7'], proved: 1, may: 0, inside: true },
    { name: 'climbs', pass: 'simplify', off: { KON_OPT_RANGES: '0' }, fewer: 'op56', fault: '65', apart: { KON_OPT_INLINE: '0' }, alone: ['f1', 'f5'], proved: 3, may: 0, inside: true },
    { name: 'signs', pass: 'simplify', off: { KON_OPT_RANGES: '0' }, fewer: 'op20', fault: '66', apart: { KON_OPT_INLINE: '0' }, proved: 10, may: 0 },
    { name: 'wraps', flags: Round, program: 'further', pass: 'simplify', off: { KON_OPT_RANGES: '0' }, fault: '65', apart: { KON_OPT_INLINE: '0' }, alone: ['f6', 'f7'], proved: 1, may: 0, inside: true },
    { name: 'steps', flags: Round, pass: 'simplify', off: { KON_OPT_SIMPLIFY: '0' }, fewer: 'op13', fault: '67', apart: { KON_OPT_INLINE: '0' }, proved: 19, may: 0 },
    { name: 'near', pass: 'last', flags: ['--no-debug-traps'], off: { KON_OPT_NEAR: '0' }, fault: '43', with: { KON_OPT_INLINE: '0' }, machine: 'last', checked: true, apart: { KON_OPT_INLINE: '0' }, proved: 4, may: 0 },
    { name: 'turns', off: { KON_RA_OFF: 'turn' }, machine: 'half' },
    { name: 'turns_called', program: 'turns', off: { KON_RA_OFF: 'turn' }, with: { KON_OPT_INLINE: '0' } },
    { name: 'lengths', pass: 'simplify', off: { KON_OPT_SIDES: '0' }, fewer: 'op56', fault: '85', apart: { KON_OPT_INLINE: '0' }, alone: ['f1', 'f3'], proved: 1, may: 0 },
    { name: 'sides', flags: Round, pass: 'simplify', off: { KON_OPT_SIDES: '0' }, fewer: 'op56', fault: '85', apart: { KON_OPT_INLINE: '0' }, proved: 25, may: 6 },
    { name: 'chains', pass: 'simplify', off: { KON_OPT_RANGES: '0' }, fewer: 'op56', fault: '84', apart: { KON_OPT_INLINE: '0' }, proved: 11, may: 0 },
    { name: 'further', flags: Round, pass: 'simplify', off: { KON_OPT_RANGES: '0' }, fewer: 'op24', fault: '72', apart: { KON_OPT_INLINE: '0' }, proved: 13, may: 3 },
    { name: 'opened', flags: Round, pass: 'loops', off: { KON_OPT_LOOPS: '0' }, fault: '28', with: { KON_OPT_INLINE: '0' }, apart: { KON_OPT_INLINE: '0' }, proved: 8, may: 0 },
    { name: 'apart', pass: 'loops', off: { KON_OPT_LOOPS: '0' }, fault: '28', with: { KON_OPT_INLINE: '0' }, apart: { KON_OPT_INLINE: '0' }, proved: 9, may: 0 },
    { name: 'told', pass: 'ways', off: { KON_OPT_WAYS: '0' }, fault: '40', apart: {}, proved: 7, may: 0 },
    { name: 'turned', pass: 'words', off: { KON_OPT_WORDS: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '57', apart: { KON_OPT_INLINE: '0' }, proved: 6, may: 0 },
    { name: 'taken_apart', program: 'turned', pass: 'stores', off: { KON_OPT_STORES: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '59', apart: { KON_OPT_INLINE: '0' }, proved: 8, may: 0 },
    { name: 'gathers', off: { KON_OPT_GATHERS: '0' }, fault: '81', with: { KON_OPT_INLINE: '0' }, apart: { KON_OPT_INLINE: '0' }, proved: 15, may: 0 },
    { name: 'carries', off: { KON_OPT_CARRIES: '0' }, fault: '83', machine: 'carry', with: { KON_OPT_INLINE: '0' }, apart: { KON_OPT_INLINE: '0' }, proved: 12, may: 0 },
    { name: 'carries_inside', program: 'carries', pass: 'carries', off: { KON_OPT_CARRIES: '0' }, fault: '83', apart: {}, proved: 15, may: 0 },
    { name: 'outside', program: 'carries', pass: 'choices', off: { KON_OPT_OUTSIDE: '0' }, fault: '29', with: { KON_OPT_INLINE: '0' }, apart: { KON_OPT_INLINE: '0' }, proved: 17, may: 0 },
    { name: 'ready', off: { KON_OPT_READY: '0' }, fault: '82', with: { KON_OPT_INLINE: '0' }, apart: { KON_OPT_INLINE: '0' }, proved: 7, may: 0 },
    { name: 'ready_lanes', program: 'ready', pass: 'ready', off: { KON_OPT_READY: '0' }, fault: '82', apart: {}, proved: 10, may: 0 },
    { name: 'once', off: { KON_OPT_ONCE: '0' }, fault: '80', with: { KON_OPT_INLINE: '0' }, apart: { KON_OPT_INLINE: '0' }, proved: 5, may: 0 },
    { name: 'least', off: { KON_OPT_LEAST: '0' }, fault: '92', with: { KON_OPT_INLINE: '0' }, apart: { KON_OPT_INLINE: '0' }, proved: 2, may: 1, inside: true },
    { name: 'jam', off: { KON_OPT_JAM: '0' }, fault: '99', apart: {}, proved: 5, may: 0 },
    { name: 'lift', off: { KON_OPT_LIFTS: '0' }, fault: '93', with: { KON_OPT_INLINE: '0' }, apart: { KON_OPT_INLINE: '0' }, proved: 5, may: 0 },
    { name: 'stay', off: { KON_OPT_STAY: '0' }, fault: '96', with: { KON_OPT_INLINE: '0' }, apart: { KON_OPT_INLINE: '0' }, proved: 3, may: 0 },
    { name: 'several', pass: 'choices', off: { KON_OPT_CHOICES: '0' }, fault: '29', with: { KON_OPT_INLINE: '0' }, apart: { KON_OPT_INLINE: '0' }, proved: 2, may: 1, inside: true },
    { name: 'scaled', off: { KON_OPT_SCALED: '0' }, fault: '91', with: { KON_OPT_INLINE: '0' }, apart: { KON_OPT_INLINE: '0' }, proved: 4, may: 0 },
    { name: 'anew', off: { KON_OPT_ANEW: '0' }, fault: '79', with: { KON_OPT_INLINE: '0' }, apart: { KON_OPT_INLINE: '0' }, proved: 2, may: 0 },
    { name: 'handed', off: { KON_OPT_HANDED: '0' }, fault: ['77', '78'], with: { KON_OPT_INLINE: '0' }, apart: { KON_OPT_INLINE: '0' }, proved: 4, may: 0 },
    { name: 'letters', off: { KON_OPT_LETTERS: '0' }, fault: '76', proved: 9, may: 0 },
    { name: 'flat', pass: 'choices', off: { KON_OPT_CHOICES: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '29', apart: { KON_OPT_INLINE: '0' }, proved: 1, may: 0, inside: true },
    { name: 'mixes', program: 'drift', off: { KON_OPT_MIXES: '0' }, fault: '74', apart: {}, proved: 6, may: 0 },
    { name: 'held', program: 'drift', off: { KON_OPT_HELD: '0' }, fault: '73', apart: {}, proved: 4, may: 0 },
    { name: 'asks', off: { KON_OPT_ASKS: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '98', apart: { KON_OPT_INLINE: '0' }, proved: 2, may: 0 },
    { name: 'lanes', program: 'drift', pass: 'rows', off: { KON_OPT_ROWS: '0' }, fault: '71', apart: {}, proved: 7, may: 0 },
    { name: 'search', flags: Round, program: 'ahead', off: { KON_OPT_SEARCH: '0' }, with: { KON_OPT_INLINE: '0' }, fault: '75', apart: { KON_OPT_INLINE: '0' }, proved: 10, may: 0 },
    { name: 'sums', flags: Round, program: 'loops', off: { KON_OPT_LOOPS: '0', KON_OPT_CHOICES: '0' }, fault: '27', apart: { KON_OPT_INLINE: '0' }, proved: 9, may: 0, inside: true },
];

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, ...only] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/speed_passes.js KON CLANG [ROW…]');
const kon = path.resolve(konArg);
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/speed-passes-'));

function run(program, args, more = {}) {
    const r = spawnSync(program, args, { cwd: work, env: { ...process.env, KON_CC: path.resolve(clangArg), ...more }, encoding: 'utf8', windowsHide: true, timeout: 600000 });
    // Only the plain build quotes the program where it stops (spec 26.129); the values are the same in all.
    return { status: r.status, out: r.stdout, err: (r.stderr ?? '').replace(/^  `.*`: /gm, '  ') };
}
for (const name of only) assert.ok(rows.some(row => row.name === name), `no row ${name}`);
// The texts of `room_guesses`, its names filled in: capital letters are the round before.
function lemma(name) {
    const z3 = process.env.KON_Z3 || path.join(root, 'target/tools/z3/bin/z3.exe');
    if (!fs.existsSync(z3)) return console.log(`${name}: SKIP (no z3)`);
    const source = fs.readFileSync(path.join(root, 'v2/compiler/tv_v2.kon'), 'utf8'), from = source.indexOf(`func ${name}(`);
    const body = source.slice(from, source.indexOf('\n}', from));
    const texts = [...body.matchAll(/(?:let step = |more_ = |fact: )"([^"]*)"/g)].map(m => m[1]);
    assert.equal(texts.length, 8, texts.join('\n'));
    const [, always, some, single, room, , manyStep, many] = texts;
    const names = { counter: 'c', limit: 'l', goes: 'g', end: 'e', counter_a: 'C', limit_a: 'L', goes_a: 'G', end_a: 'E', one: '(_ bv1 64)' };
    const fill = (text, more, before) => {
        const all = { ...names, rounds: '(bvsub {limit} {counter})', free: '(bvsub {end} {goes})', ...more };
        // A name can stand for a text with names in it, once.
        for (let k = 0; k < 2; k++) text = text.replace(/\{(\w+)\}/g, (_, n) => { assert.ok(all[n], n); return all[n]; });
        assert.doesNotMatch(text, /[{}]/);
        return before ? text.replace(/\b[clge]\b/g, c => c.toUpperCase()) : text;
    };
    const cases = [always, some.replace('{more_}', () => always)].map(more_ => [room, single, { more_ }]);
    for (let shift = 1; shift < 8; shift++) cases.push([many, manyStep, { bits: `(_ bv${shift} 64)`, most_: `(_ bv${1 << shift} 64)` }]);
    const letters = [...'clgeCLGE'].map(c => `(declare-const ${c} (_ BitVec 64))`).join('');
    // A text for each question: after a (push) z3 answers in another way, which finds none of these.
    const said = cases.flatMap(([fact, step, more]) => ['', `(assert (not ${fill(fact, more, false)}))`].map((broken, i) => {
        const file = path.join(work, `${name}-${i}.smt2`);
        fs.writeFileSync(file, `(set-option :rlimit 60000000)${letters}(assert ${fill(fact, more, true)})(assert ${fill(step, more, false)})${broken}(check-sat)`);
        return run(z3, [file]).out.trim();
    }));
    assert.deepEqual(said, cases.flatMap(() => ['sat', 'unsat']), said.join(' '));
    console.log(`${name}: ${cases.length} steps of one round, each keeps what is said: PASS`);
}
function tried(row) {
    const at = name => path.join(root, `v2/compiler/tests/fixtures/tv/${name}.kon`), source = at(row.program ?? row.name);
    const build = (name, flags, more = {}, source = at(row.program ?? row.name)) => {
        const exe = path.join(work, `${row.name}-${name}.exe`);
        const made = run(kon, ['build', source, '-o', exe, ...flags, ...flags.some(f => f.startsWith('--kon-opt')) ? row.flags ?? [] : []], more);
        assert.equal(made.status, 0, `${row.name} ${name}: ${made.out}${made.err}`);
        return exe;
    };
    const expected = run(build('plain', []), []);
    assert.equal(expected.status, 0, expected.err);
    const runs = path.join(work, `${row.name}.run`);
    for (const [name, flags, more] of [['release', ['--release'], {}], ['fast', ['--fast-dev'], {}], ['off', ['--kon-opt'], row.off],
        ['on', ['--kon-opt'], { KON_RA_CHECK: '1', KON_OPT_CHECK: '1', KON_SSA_RUN: runs, ...row.with }]]) assert.deepEqual(run(build(name, flags, more), []), expected, `${row.name} ${name}`);
    for (const end of [runs, runs + '.opt']) assert.equal(fs.readFileSync(end, 'utf8').trim().split(/\r?\n/).join(' '), `${expected.out.trim().split(/\r?\n/).join(' ')} --end exit 0`, end);
    console.log(`${row.name}: five builds and the interpreter print the same: PASS`);
    if (row.fewer || row.more) {
        const op = row.fewer ?? row.more;
        const [without, has] = [row.off, {}].map((more, i) => {
            const graph = path.join(work, `${row.name}-${i}.graph`);
            build(`graph${i}`, ['--kon-opt'], { ...more, KON_OPT_GRAPH: graph });
            return fs.readFileSync(graph, 'utf8').split(` = ${op} `).length - 1;
        });
        assert.ok(row.fewer ? has < without : has > without, `${row.name}: ${without} times ${op} without the pass, ${has} with it`);
        console.log(`${row.name}: ${op} ${has} times instead of ${without}: PASS`);
    }
    // What a pass has to leave alone.
    for (const op of row.alike ?? []) {
        const [without, has] = [row.off, {}].map((more, i) => {
            const graph = path.join(work, `${row.name}-${i}.graph`);
            build(`graph${i}`, ['--kon-opt'], { ...more, KON_OPT_GRAPH_END: graph });
            return fs.readFileSync(graph, 'utf8').split(` = ${op} `).length - 1;
        });
        assert.equal(has, without, `${row.name}: ${without} times ${op} without the pass, ${has} with it`);
        console.log(`${row.name}: ${op} ${has} times with the pass and without it: PASS`);
    }
    if (row.machine) {
        const wrong = run(build('broken', ['--kon-opt'], { KON_RA_FAULT: row.machine, ...row.with }), []);
        assert.ok(wrong.status !== expected.status || wrong.out !== expected.out, `${row.name}: fault ${row.machine} changes nothing`);
        if (row.checked) {
            // A function that is refused is made as --fast-dev makes it.
            const exe = path.join(work, 'refused.exe'), made = run(kon, ['build', source, '-o', exe, '--kon-opt', ...row.flags ?? []], { KON_RA_FAULT: row.machine, KON_RA_CHECK: '1', ...row.with });
            assert.match(made.err + made.out, /KON-RA-CHECK/, `${row.name}: fault ${row.machine} was not refused`);
            assert.equal(made.status, 0, made.err + made.out);
            assert.deepEqual(run(exe, []), expected, `${row.name}: what was refused is in the program`);
        }
        console.log(`${row.name}: with fault \`${row.machine}\` the program is wrong${row.checked ? ', and the check of the allocator refuses it' : ''}: PASS`);
    }
    if (!row.fault) return;
    const stopped = row.broken && run(build('stopped', [], {}, at(row.broken)), []);
    if (stopped) assert.match(stopped.err, /^trap: (index out of bounds|integer overflow)/, `${row.broken} is not stopped`);
    for (const fault of ['0'].concat(row.fault)) {
        const [from, wanted] = fault !== '0' && row.broken ? [at(row.broken), stopped] : [source, expected];
        const log = path.join(work, `${row.name}-${fault}.log`);
        const more = { KON_OPT_VALIDATE_PASS: row.pass ?? row.name, KON_OPT_FAULT: fault, ...row.apart };
        // z3 has too little time for the functions around these.
        const alone = [].concat(row.alone ?? [])[fault === '0' ? 0 : 1];
        if (alone) {
            const graph = path.join(work, `${row.name}-alone.graph`);
            build('alone', ['--kon-opt'], { ...row.apart, KON_OPT_GRAPH: graph });
            const line = fs.readFileSync(graph, 'utf8').match(new RegExp(`^function (\\d+) @${alone}\\b`, 'm'));
            assert.ok(line, `${row.name}: no function @${alone}`);
            more.KON_OPT_VALIDATE_ONLY = line[1];
        }
        // Where two loops stop at one place, a build may tell no longer which numbers they were.
        const plainly = r => ({ ...r, err: r.err.replace(/^  .+ does not fit /m, '  it does not fit ') });
        assert.deepEqual(plainly(run(build(`guarded${fault}`, ['--kon-opt-validate'], { ...more, KON_OPT_VALIDATE_LOG: log }, from), [])), plainly(wanted), `${row.name}, fault ${fault}: a broken result was kept`);
        const said = fs.readFileSync(log, 'utf8').trim().split(/\r?\n/).map(l => JSON.parse(l)).filter(l => l.why !== 'unchanged');
        const proved = said.filter(l => l.status === 'proved').length;
        if (fault === '0') {
            assert.ok(proved >= row.proved && said.length - proved <= row.may && said.every(l => l.status === 'proved' || l.status === 'timeout'), JSON.stringify(said));
            console.log(`${row.name}: ${proved} of ${said.length} results proved: PASS`);
            if (row.lemma) lemma(row.lemma);
            continue;
        }
        const refused = said.filter(l => l.fault && l.status !== 'proved');
        const refuted = refused.filter(l => l.status === 'refuted').length;
        assert.ok(refused.length > 0 && (refuted > 0 || row.inside), JSON.stringify(said));
        // A fault may also leave a graph that the compiler cannot go on with: its own checks then stop it.
        let wrong;
        try { wrong = run(build(`broken${fault}`, ['--kon-opt'], { ...more, KON_OPT_VALIDATE: '1', KON_OPT_FAULT_KEEP: '1' }, from), []); }
        catch (e) { assert.match(e.message, /trap: integer overflow at \w+_v2\.kon/); wrong = {}; }
        assert.ok(wrong.status !== wanted.status || wrong.out !== wanted.out, `${row.name}: fault ${fault} kept unchecked changes nothing`);
        console.log(`${row.name}: planted fault ${fault} not taken ${refused.length} times, ${refuted} of them refuted; kept unchecked, the program is wrong: PASS`);
    }
}
// Every row is tried, so that one run tells all that is wrong.
const wrong = [];
for (const row of rows) {
    if (only.length && !only.includes(row.name)) continue;
    try { tried(row); } catch (e) { wrong.push(row.name); console.error(`${row.name}: ${e.message.slice(0, 3000)}: FAIL`); }
}
assert.deepEqual(wrong, [], `${wrong.length} rows fail: ${wrong.join(' ')}; work in ${work}`);
fs.rmSync(work, { recursive: true, force: true });
