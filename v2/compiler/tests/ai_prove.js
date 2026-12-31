'use strict';
// kon ai-prove and proof sidecars (docs/v3/research/TRANSLATION_VALIDATION.md, Kon 4 Track 1 gate):
//  1. proved: @ensures under @requires on math, crypto and parser fixtures, and checks that never trap;
//  2. counterexample with named inputs; unknown without an invariant and proved with it; timeout; termination measures;
//  3. invalid_spec for bad JSON, unbalanced or injected SMT; stale after a source edit; tampered after a sidecar edit;
//  4. a current sidecar leaves out exactly the proved check, which the final graph shows, and the program still runs;
//     a sidecar that leaves out nothing gives the same bytes as no sidecar (ghost facts add 0 bytes);
//  5. the MCP tool kon_ai_prove.
// usage: node v2/compiler/tests/ai_prove.js KON CLANG Z3
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, z3Arg] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/ai_prove.js KON CLANG Z3');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_Z3: path.resolve(z3Arg) };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/ai-prove-'));
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/prove');
for (const name of ['math.kon', 'parser.kon', 'crypto.kon', 'hard.kon', 'vacuous.kon', 'fives.kon', 'counters.kon']) fs.copyFileSync(path.join(fixtures, name), path.join(work, name));
fs.copyFileSync(path.join(root, 'v2/compiler/tests/fixtures/j3/contracts.kon'), path.join(work, 'contracts.kon'));
fs.copyFileSync(path.join(root, 'v2/compiler/tests/fixtures/j3/ensures-fail.kon'), path.join(work, 'ensures-fail.kon'));
const spec = name => path.join(fixtures, 'specs', name);

function run(args, more = {}) {
    const r = spawnSync(kon, args, { cwd: work, env: { ...env, ...more }, encoding: 'utf8', timeout: 600000, maxBuffer: 64 << 20, windowsHide: true });
    assert.ifError(r.error);
    return r;
}
function prove(file, fn, ...rest) {
    const r = run(['ai-prove', file, ...(fn ? [fn] : []), ...rest]);
    const text = r.stdout.slice(r.stdout.indexOf('{"tool"'));
    const answer = JSON.parse(text);
    assert.equal(answer.tool, 'kon ai-prove');
    return answer;
}
function one(file, fn, ...rest) {
    const answer = prove(file, fn, ...rest);
    assert.equal(answer.results.length, 1, `${file} ${fn}: ${JSON.stringify(answer)}`);
    return answer.results[0];
}
const seen = new Set();
function expect(result, status, what) {
    assert.equal(result.status, status, `${what}: ${JSON.stringify(result)}`);
    seen.add(status);
}

// 1. Proved.
const contracts = prove('contracts.kon');
assert.equal(contracts.status, 'proved', JSON.stringify(contracts));
assert.deepEqual(contracts.results.map(r => r.function).sort(), ['clamp', 'divide', 'ordered']);
expect(one('math.kon', 'magnitude'), 'proved', 'magnitude');
expect(one('crypto.kon', 'rotate'), 'proved', 'rotate back gives the word');
const mirrored = one('crypto.kon', 'mirrored');
expect(mirrored, 'proved', 'mirrored');
assert.deepEqual(mirrored.checks, { total: 4, never_trap: 4 }, 'both bounds checks in the loop and the sums never trap');
for (const r of contracts.results) assert.match(r.certificate, /^[0-9a-f]{64}$/);

// 2. Counterexample, unknown, timeout, measures.
const wrong = one('ensures-fail.kon', 'next');
expect(wrong, 'counterexample', 'next');
assert.equal(wrong.counterexample.obligation, 'ensures');
// Any number up to 1 breaks it; the smallest one stops in the sum before that.
const broken = BigInt(wrong.counterexample.inputs.value.signed);
assert.ok(broken <= 1n && broken > -(2n ** 63n), JSON.stringify(wrong.counterexample));
const fives = one('fives.kon', 'fives');
expect(fives, 'unknown', 'fives without an invariant');
assert.deepEqual(fives.loops[0].phis.map(p => p.name), ['phi0', 'phi1']);
expect(one('fives.kon', 'fives', '--spec', spec('fives.json')), 'proved', 'fives with the invariant');
expect(one('math.kon', 'evens'), 'proved', 'evens: that a sum of twos is even is tried by itself (X2.7)');
expect(one('math.kon', 'evens', '--spec', spec('evens.json')), 'proved', 'evens with the invariant');
expect(one('hard.kon', 'product', '--timeout', '1'), 'timeout', 'a 63-bit prime in one second');
const ends = one('math.kon', 'gcd', '--spec', spec('gcd-measure.json'));
expect(ends, 'proved', 'gcd ends');
assert.ok(ends.obligations.some(o => o.kind === 'measure' && o.status === 'proved'));
const notEnds = one('math.kon', 'gcd', '--spec', spec('gcd-wrong-measure.json'));
assert.notEqual(notEnds.status, 'proved', 'the first number does not fall every time round');

// Vacuity: a requires no input meets proves nothing.
expect(one('vacuous.kon', 'never'), 'vacuous', 'requires that cannot hold');

// Strength: the same specs on broken code must fail. Each mutant is a copy of a fixture with one change. A mutant
// that still proves shows a spec too weak: it is recorded, and the stronger sidecar spec given must refuse it.
const mutants = [
    ['contracts.kon', 'clamp', 'if value < low { return low }', 'if value < low { return high }', 'clamp-strong.json'],
    ['contracts.kon', 'clamp', 'if value > high { return high }', 'if value >= high { return value + 1 }'],
    ['contracts.kon', 'ordered', 'return Range { low: b, high: a }', 'return Range { low: a, high: b }'],
    ['math.kon', 'magnitude', 'if value < 0 { return 0 - value }', 'if value < 0 { return 0 }', 'magnitude-strong.json'],
    ['crypto.kon', 'rotate', '(value >> ((32 as u32) - by))', '(value >> ((31 as u32) - by))'],
];
let killed = 0;
const weak = [];
mutants.forEach(([file, fn, from, to, stronger], i) => {
    const text = fs.readFileSync(path.join(work, file), 'utf8');
    assert.ok(text.includes(from), `mutant ${i}: ${from}`);
    const name = `mutant${i}.kon`;
    fs.writeFileSync(path.join(work, name), text.replace(from, to));
    const r = one(name, fn);
    if (r.status === 'proved') {
        assert.ok(stronger, `mutant ${i} (${to}) still proves and no stronger spec is given`);
        weak.push(`${fn}: ${to}`);
        expect(one(file, fn, '--spec', spec(stronger)), 'proved', `${fn} with ${stronger}`);
        assert.notEqual(one(name, fn, '--spec', spec(stronger)).status, 'proved', `mutant ${i} with ${stronger}`);
    }
    killed++;
});
assert.deepEqual(weak, ['clamp: if value < low { return high }', 'magnitude: if value < 0 { return 0 }'], 'the specs found too weak');
// A check that the original proves never traps must not be proved on code that can overflow the list.
const parserText = fs.readFileSync(path.join(work, 'parser.kon'), 'utf8');
fs.writeFileSync(path.join(work, 'mutant-parser.kon'), parserText.replace('if bytes[i - 1] != 32 { return i }', 'if bytes[i] != 32 { return i }'));
const outOfRange = one('mutant-parser.kon', 'trimmed_end', '--spec', spec('trim.json'));
assert.notEqual(outOfRange.checks.never_trap, outOfRange.checks.total, 'bytes[i] with i = length can trap');
killed++;

// Two specs of rotate written independently (rotate-a.json, rotate-b.json): each proved of the function, and z3 asked
// whether they say the same under the requires, or where they part.
const specA = JSON.parse(fs.readFileSync(spec('rotate-a.json'), 'utf8')).ensures[0];
const specB = JSON.parse(fs.readFileSync(spec('rotate-b.json'), 'utf8')).ensures[0];
expect(one('crypto.kon', 'rotate', '--spec', spec('rotate-a.json')), 'proved', 'spec A of rotate');
expect(one('crypto.kon', 'rotate', '--spec', spec('rotate-b.json')), 'proved', 'spec B of rotate');
const compare = spawnSync(path.resolve(z3Arg), ['-in'], { input: [
    '(declare-const p0 (_ BitVec 32)) (declare-const p1 (_ BitVec 32)) (declare-const r0 (_ BitVec 32))',
    '(assert (and (bvugt p1 (_ bv0 32)) (bvult p1 (_ bv32 32))))',
    `(assert (not (= ${specA} ${specB})))`, '(check-sat)'].join('\n'), encoding: 'utf8', windowsHide: true });
assert.equal(compare.stdout.trim(), 'unsat', 'the two specs of rotate part: ' + compare.stdout);

// 3. Malformed, stale, tampered.
expect(one('parser.kon', 'trimmed_end', '--spec', spec('unbalanced.json')), 'invalid_spec', 'unbalanced SMT');
expect(one('parser.kon', 'trimmed_end', '--spec', spec('injected.json')), 'invalid_spec', 'an SMT command in a spec');
const unchecked = one('parser.kon', 'sparse_end');
expect(unchecked, 'proved', 'sparse_end without an invariant');
assert.deepEqual(unchecked.checks, { total: 4, never_trap: 3 }, 'without the invariant the check may trap');
assert.deepEqual(one('parser.kon', 'sparse_end', '--spec', spec('trim.json')).checks, { total: 4, never_trap: 4 }, 'with it, never');
// The check of the round before bounds this one (X2.1): proved without an invariant.
assert.deepEqual(one('parser.kon', 'trimmed_end').checks, { total: 3, never_trap: 3 }, 'trimmed_end from the round before');
const written = one('parser.kon', 'trimmed_end', '--spec', spec('trim.json'), '--write');
expect(written, 'proved', 'trimmed_end with the invariant');
assert.deepEqual(written.checks, { total: 3, never_trap: 3 });
const sidecar = path.join(work, '.kon/proofs/trimmed_end.json');
assert.ok(fs.existsSync(sidecar), 'the proved spec is kept');
const kept = fs.readFileSync(sidecar, 'utf8');
expect(one('parser.kon', 'trimmed_end'), 'proved', 'the sidecar is read again');
fs.writeFileSync(sidecar, kept.replace('"elide": true', '"elide": false'));
expect(one('parser.kon', 'trimmed_end'), 'tampered', 'an edited sidecar');
fs.writeFileSync(sidecar, '{ "kon_proof": 1, "ast_hash": 3 }');
expect(one('parser.kon', 'trimmed_end'), 'invalid_spec', 'a sidecar without its fields');
fs.writeFileSync(sidecar, kept);
const source = fs.readFileSync(path.join(work, 'parser.kon'), 'utf8');
fs.writeFileSync(path.join(work, 'parser.kon'), source.replace('if bytes[i - 1] != 32 { return i }', 'if bytes[i - 1] != 32 && bytes[i - 1] != 9 { return i }'));
expect(one('parser.kon', 'trimmed_end'), 'stale', 'a sidecar for other source');
fs.writeFileSync(path.join(work, 'parser.kon'), source);

// 4. Leaving out the proved check, and nothing more. The optimizer proves the ones of parser.kon itself; that of counters.kon follows
//    only from two counters together, which it does not look at.
fs.rmSync(path.join(work, '.kon'), { recursive: true, force: true });
const build = (exe, graph) => {
    const r = run(['build', 'counters.kon', '-o', exe, '--kon-opt'], { KON_BUILD_TIMINGS: '1', KON_OPT_GRAPH: graph });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(spawnSync(path.join(work, exe), [], { windowsHide: true }).status, 0, exe + ' runs');
    return r.stdout;
};
const checks = file => (fs.readFileSync(path.join(work, file), 'utf8').match(/ check$/gm) || []).length;
build('plain.exe', 'plain.txt');
const again = build('again.exe', 'again.txt');
assert.ok(fs.readFileSync(path.join(work, 'plain.exe')).equals(fs.readFileSync(path.join(work, 'again.exe'))), 'the same source gives the same bytes');
assert.doesNotMatch(again, /K2-PROOF/);
expect(one('counters.kon', 'leading_spaces', '--spec', spec('counters-ghost.json'), '--write'), 'proved', 'ghost facts');
const ghost = build('ghost.exe', 'ghost.txt');
assert.ok(fs.readFileSync(path.join(work, 'plain.exe')).equals(fs.readFileSync(path.join(work, 'ghost.exe'))), 'proof facts that remove nothing add 0 bytes');
expect(one('counters.kon', 'leading_spaces', '--spec', spec('counters.json'), '--write'), 'proved', 'elide');
const elided = build('proved.exe', 'proved.txt');
assert.match(elided, /K2-PROOF: [1-9]\d* checks left out by current proofs, 0 kept/);
const before = checks('plain.txt'), after = checks('proved.txt');
assert.ok(after < before, `checks ${before} -> ${after}`);
assert.ok(!fs.readFileSync(path.join(work, 'plain.exe')).equals(fs.readFileSync(path.join(work, 'proved.exe'))));
const counters = path.join(work, '.kon/proofs/leading_spaces.json');
fs.writeFileSync(counters, fs.readFileSync(counters, 'utf8').replace(/"certificate": "[0-9a-f]+"/, '"certificate": "' + '0'.repeat(64) + '"'));
const refused = build('refused.exe', 'refused.txt');
assert.doesNotMatch(refused, /checks left out/);
assert.ok(fs.readFileSync(path.join(work, 'plain.exe')).equals(fs.readFileSync(path.join(work, 'refused.exe'))), 'a tampered sidecar leaves every check');

// 4b. z3's limits count work, not time: the same whole answer alone and six at once, and no question with a time limit.
// (On one core, ten at once, the limits in time gave 0 proofs of 10 for `down`; these give 10.)
fs.writeFileSync(path.join(work, 'down.kon'), `@decreases(n)
@ensures(r => r == 0)
func down(n: u64): u64 {
    if n == 0 { return 0 }
    let below = down(n - 1)
    if below != 0 { return 0 }
    return below
}
func main() { let x = down(2) }
`);
fs.rmSync(path.join(work, '.kon'), { recursive: true, force: true });
const queries = path.join(work, 'kept');
fs.mkdirSync(queries);
const plainAnswer = text => text.replace(/"(ms|millis)":\d+/g, '');
const alone = run(['ai-prove', 'down.kon', '--keep', queries]);
assert.match(alone.stdout, /"function":"down","symbol":"\w+","status":"proved"/, alone.stdout);
for (const f of fs.readdirSync(queries)) {
    const query = fs.readFileSync(path.join(queries, f), 'utf8');
    assert.ok(query.startsWith('(set-option :rlimit ') && !query.includes(':timeout'), f);
}
// One question of this search takes 31 million units (3 seconds), the most of any seen: its preparation is proved too.
fs.copyFileSync(path.join(__dirname, 'fixtures/decreases/run-search.kon'), path.join(work, 'search.kon'));
const search = one('search.kon', 'find');
expect(search, 'proved', 'a binary search');
assert.equal(search.prepared.trim(), 'proved proved', 'the preparation of a binary search');
// Reasons: an answer that ran out is not "does not hold", and a value the loop does not have is named.
const invariant = smt => {
    fs.writeFileSync(path.join(work, 'inv.json'), JSON.stringify({ loop_invariants: [{ loop: 0, smt }] }));
    return one('parser.kon', 'trimmed_end', '--spec', 'inv.json', '--timeout', '2');
};
const nameless = invariant('(bvule phi9 p0)');
expect(nameless, 'unknown', 'an invariant over a value the loop does not have');
assert.match(nameless.reason, /names phi9, which that loop does not have/);
const untrue = invariant('(= phi0 #x0000000000000003)');
expect(untrue, 'unknown', 'a false invariant');
assert.match(untrue.reason, /does not hold on entry or is not kept/);
// 2^63 - 25 is a prime, so no phi0 between 1 and 2^32 divides it: true, and far more work than two seconds of it.
const tired = invariant('(=> (and (bvult #x0000000000000001 phi0) (bvult phi0 #x0000000100000000)) (not (= (bvurem #x7fffffffffffffe7 phi0) #x0000000000000000)))');
expect(tired, 'timeout', 'an invariant z3 cannot settle with this work');
assert.match(tired.reason, /z3 ran out of work before it could tell whether the invariant for loop 0 holds/);

// 4c. A z3 that does not look at its limit is stopped, and what it was asked counts as unanswered. A program in the place of
// z3 gives the real one a text it never finishes reading: 40 copies of memory, each from an address read in the one before it.
// Ten take z3 a second, and each one more doubles that.
let endless = `(set-option :rlimit 3000000)\n(define-sort Mem () (Array (_ BitVec 64) (_ BitVec 8)))
(define-fun cpy ((d Mem) (dp (_ BitVec 64)) (s Mem) (sp (_ BitVec 64)) (n (_ BitVec 64))) Mem (lambda ((i (_ BitVec 64))) (ite (bvult (bvsub i dp) n) (select s (bvadd sp (bvsub i dp))) (select d i))))
(define-fun ld ((m Mem) (p (_ BitVec 64))) (_ BitVec 64) (concat ${[7, 6, 5, 4, 3, 2, 1, 0].map(k => `(select m (bvadd p (_ bv${k} 64)))`).join(' ')}))
(declare-const p (_ BitVec 64))\n(declare-const q (_ BitVec 64))\n(declare-const m0 Mem)\n`;
for (let i = 1; i <= 40; i++) endless += `(define-fun m${i} () Mem (cpy m${i - 1} (bvadd p (_ bv${i * 16} 64)) m${i - 1} (ld m${i - 1} q) (_ bv16 64)))\n`;
endless += '(echo "Q0")\n(assert (not (= (select m40 p) (select m0 p))))\n(check-sat)\n(get-info :rlimit)\n';
fs.writeFileSync(path.join(work, 'endless.smt2'), endless);
fs.writeFileSync(path.join(work, 'between.c'), `#include <process.h>
#include <stdio.h>
#include <stdlib.h>
int main(int argc, char **argv) {
    if (argc != 4) {
        const char *version[] = { "z3", argv[1], 0 };
        return (int)_spawnv(_P_WAIT, getenv("BETWEEN_Z3"), version);
    }
    FILE *log = fopen(getenv("BETWEEN_LOG"), "a");
    fprintf(log, "%s\\n", argv[2]);
    fclose(log);
    const char *other = getenv("BETWEEN_FILE"), *nth = getenv("BETWEEN_NTH");
    if (nth) {
        int calls = 0, c;
        log = fopen(getenv("BETWEEN_LOG"), "r");
        while ((c = fgetc(log)) != EOF) calls += c == '\\n';
        fclose(log);
        if (calls != atoi(nth)) other = 0;
    }
    const char *args[] = { "z3", argv[1], nth && other ? "-T:5" : argv[2], other ? other : argv[3], 0 };
    return (int)_spawnv(_P_WAIT, getenv("BETWEEN_Z3"), args);
}
`);
// What counts of what z3 says: nothing after an error (smt_answers.kon).
const answersExe = path.join(work, 'smt-answers.exe');
const answersBuilt = run(['build', path.join(root, 'v2/compiler/tests/smt_answers.kon'), '-o', answersExe, '--link',
    ...['v2/compiler/cli_host.c', 'v2/lib/sys.c', 'v2/runtime/path_bridge.c', 'v2/runtime/host_files.c'].map(f => path.join(root, f)), '-lshell32']);
assert.equal(answersBuilt.status, 0, answersBuilt.stdout + answersBuilt.stderr);
const answersSaid = spawnSync(answersExe, [], { encoding: 'utf8', windowsHide: true });
assert.equal(answersSaid.status, 0, `the answers of z3 are read wrongly: ${answersSaid.stdout}`);
console.log(`ai-prove: ${answersSaid.stdout.trim()}`);
// Five copies of memory in one definition (define, tv_v2.kon): counted as one, z3 never finished reading adds.kon.
const adds = run(['build', path.join(root, 'v2/compiler/tests/fixtures/tv/adds.kon'), '-o', path.join(work, 'adds.exe'), '--kon-opt-validate'],
    { KON_OPT_INLINE: '0', KON_OPT_VALIDATE_PASS: 'simplify', KON_OPT_VALIDATE_BUDGET: '1000', KON_Z3_HUNG: '300', KON_BUILD_TIMINGS: '1' });
assert.equal(adds.status, 0, adds.stdout + adds.stderr);
assert.match(adds.stdout + adds.stderr, /K2-OPT-VALIDATE: simplify \d+\/\d+; refuted 0,/);
assert.doesNotMatch(adds.stdout + adds.stderr, /stopped by the clock/, 'z3 never finished reading adds.kon');
if (process.platform === 'win32') {
    const between = path.join(work, 'between.exe'), log = path.join(work, 'between.log');
    const built = spawnSync(env.KON_CC, [path.join(work, 'between.c'), '-O1', '-o', between], { encoding: 'utf8', windowsHide: true });
    assert.equal(built.status, 0, built.stderr);
    const through = more => {
        fs.rmSync(log, { force: true });
        fs.rmSync(path.join(work, '.kon'), { recursive: true, force: true });
        const begin = Date.now();
        const r = run(['ai-prove', 'down.kon'], { KON_Z3: between, BETWEEN_Z3: env.KON_Z3, BETWEEN_LOG: log, ...more });
        const { status, reason } = JSON.parse(r.stdout.slice(r.stdout.indexOf('{"tool"'))).results[0];
        return { status, reason, seconds: (Date.now() - begin) / 1000, asked: fs.readFileSync(log, 'utf8').trim().split(/\r?\n/) };
    };
    const real = through({ KON_Z3_HUNG: '100000' });
    assert.equal(real.status, 'proved', 'through the program in between');
    // Five times what the work allowed can take: a minute and 6 seconds for each question of 0.6 million units.
    assert.ok(real.asked.every(a => +a.slice(3) >= 66 && +a.slice(3) <= 1800 && a.startsWith('-T:')), `${real.asked}`);
    assert.deepEqual(through({}).asked, real.asked, 'the setting only shortens the wait');
    const stuck = through({ KON_Z3_HUNG: '3', BETWEEN_FILE: path.join(work, 'endless.smt2') });
    assert.ok(stuck.asked.every(a => a === '-T:3'), `${stuck.asked}`);
    assert.equal(stuck.status, 'timeout', 'a question z3 never finishes reading');
    assert.ok(stuck.asked.length === 1 && stuck.seconds < 30, `asked ${stuck.asked.length} times in ${stuck.seconds} s`);
    assert.match(stuck.reason, /was stopped by the clock at question Q0/);
    // The same bytes and the same answers from two builds, one of them with every core kept busy, when the clock had to
    // stop z3 on the fifth text, after 5 seconds there; the others have the time their work allows. The build says which.
    fs.writeFileSync(path.join(work, 'load.kon'), `func total(xs: view List<u64>): u64 {
    var sum: u64 = 0
    for i in 0..xs.length { if xs[i] % 2 == 0 { sum += xs[i] * 3 } else { sum += xs[i] } }
    return sum
}
func mixed(a: u64, b: u64): u64 {
    var x = a * 4 + b
    if x > 100 { x = x - b }
    return x / 2 + a
}
func main() {
    var xs: List<u64> = list[]
    for i in 0..(20 as u64) { xs.add(mixed(i, i + 7)) }
    print(total(view xs))
}
`);
    const validated = busy => {
        fs.rmSync(log, { force: true });
        const answers = path.join(work, 'load.log'), exe = path.join(work, 'load.exe');
        fs.rmSync(answers, { force: true });
        const others = Array.from({ length: busy }, () => spawn(process.execPath, ['-e', 'for (;;) {}'], { stdio: 'ignore', windowsHide: true }));
        try {
            const r = run(['build', 'load.kon', '-o', exe, '--kon-opt-validate'], { KON_Z3: between, BETWEEN_Z3: env.KON_Z3, BETWEEN_LOG: log, KON_OPT_VALIDATE_BUDGET: '1000',
                BETWEEN_FILE: path.join(work, 'endless.smt2'), BETWEEN_NTH: '5', KON_OPT_VALIDATE_LOG: answers, KON_BUILD_TIMINGS: '1' });
            assert.equal(r.status, 0, r.stdout + r.stderr);
            assert.match(r.stdout + r.stderr, /K2-OPT-VALIDATE: .*; z3 stopped by the clock: f\d+-\w+-\d+ at question Q0\r?\n/);
        } finally { others.forEach(o => o.kill()); }
        assert.equal(spawnSync(exe, [], { encoding: 'utf8' }).stdout.trim(), '1377');
        return { bytes: fs.readFileSync(exe), answers: plainAnswer(fs.readFileSync(answers, 'utf8')) };
    };
    const quiet = validated(0), loaded = validated(require('node:os').cpus().length);
    assert.equal(loaded.answers, quiet.answers, 'the same answers on a busy machine');
    assert.ok(loaded.bytes.equals(quiet.bytes), 'the same program on a busy machine');
    assert.match(quiet.answers, /had to be stopped on this function before/);
    console.log('ai-prove: stopped by the clock once, on a quiet and on a busy machine: the same answers and the same bytes');
    console.log(`ai-prove: a z3 that never answers is stopped: ${stuck.asked.length} questions, ${stuck.seconds.toFixed(0)} s, unanswered`);
}

// 5. MCP.
fs.writeFileSync(path.join(work, 'mcp.txt'), [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'kon_ai_prove', arguments: { file: 'ensures-fail.kon', function: 'next' } } },
].map(x => JSON.stringify(x)).join('\n') + '\n');
const mcp = run(['mcp', '--input', 'mcp.txt']);
const reply = JSON.parse(mcp.stdout.trim().split(/\r?\n/).pop());
const payload = JSON.parse(reply.result.content[0].text);
assert.equal(payload.results[0].status, 'counterexample');
assert.equal(reply.result.isError, true);

const beside = Array.from({ length: 6 }, () => new Promise(resolve => {
    const child = spawn(kon, ['ai-prove', 'down.kon'], { cwd: work, env, windowsHide: true });
    let text = '';
    child.stdout.on('data', d => { text += d; });
    child.on('close', () => resolve(plainAnswer(text)));
}));
Promise.all(beside).then(answers => {
for (const answer of answers) assert.equal(answer, plainAnswer(alone.stdout), 'six at once answer as one alone does');
for (const s of ['proved', 'counterexample', 'unknown', 'timeout', 'invalid_spec', 'stale', 'tampered', 'vacuous']) assert.ok(seen.has(s), s);
fs.rmSync(work, { recursive: true, force: true });
console.log(`ai-prove: proved, counterexample, unknown, timeout, invalid_spec, stale, tampered and vacuous; ${killed} mutants refused (${weak.length} only by a stronger spec: the J3 specs of clamp and magnitude are too weak); two independent specs of rotate proved and equal; measures; ${before - after} checks left out and 0 bytes for ghost facts; MCP: PASS`);
}).catch(error => { console.error(error); process.exitCode = 1; });
