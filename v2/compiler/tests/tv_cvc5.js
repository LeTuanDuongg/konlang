'use strict';
// A second solver for translation validation (docs/v3/research/TRUSTED_BASE.md): the queries --kon-opt-validate
// sends Z3 for four programs are kept (KON_OPT_VALIDATE_KEEP), put into plain SMT-LIB for cvc5 and answered by both.
// Z3 saying unsat where cvc5 says sat (or the reverse) is a failure: one solver is wrong, or the translation is.
// cvc5 is optional. Without it, the check says so and is skipped, never failed; the translation is still checked by
// giving Z3 the translated text and requiring that no answer changes from sat to unsat or back.
// usage: node v2/compiler/tests/tv_cvc5.js KON CLANG Z3 [CVC5] [FILES PER PROGRAM]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, z3Arg, cvc5Arg, perArg] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/tv_cvc5.js KON CLANG Z3 [CVC5] [FILES PER PROGRAM]');
const kon = path.resolve(konArg);
const z3 = path.resolve(z3Arg);
// The release zip unpacks into a folder of its own: target/tools/cvc5/bin/cvc5.exe or target/tools/cvc5/*/bin/cvc5.exe.
const tools = path.join(root, 'target/tools/cvc5');
const cvc5Default = [path.join(tools, 'bin/cvc5.exe'),
    ...(fs.existsSync(tools) ? fs.readdirSync(tools).map(d => path.join(tools, d, 'bin/cvc5.exe')) : [])].find(f => fs.existsSync(f))
    || path.join(tools, 'bin/cvc5.exe');
const cvc5 = cvc5Arg && cvc5Arg !== '-' ? path.resolve(cvc5Arg) : cvc5Default;
const haveCvc5 = fs.existsSync(cvc5);
const perProgram = Number(perArg || 40);
const seconds = 10;
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_Z3: z3, KON_OPT_VALIDATE_BUDGET: '3000' };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/tv-cvc5-'));

function run(program, args, input = '', timeout = 1800000, more = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(program, args, { cwd: work, env: { ...env, ...more }, windowsHide: true });
        let out = '', err = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { err += d; });
        const timer = setTimeout(() => child.kill(), timeout);
        child.on('error', reject);
        child.on('close', status => { clearTimeout(timer); resolve({ status, out, err }); });
        child.stdin.end(input);
    });
}
async function pool(items, each, size = 4) {
    let next = 0;
    await Promise.all(Array.from({ length: size }, async () => { while (next < items.length) await each(items[next++]); }));
}

// Z3's dialect to plain SMT-LIB 2.6: no Z3 options or tactics, and no lambda used as an array (memcpy's `cpy`).
// A query that needs what cvc5 lacks (Z3's array lambdas, fp.to_ieee_bv) is left out and counted.
function translate(text) {
    const lines = text.split(/\r?\n/);
    const usesCopy = lines.some(l => !l.startsWith('(define-fun cpy ') && /\(cpy /.test(l));
    if (usesCopy) return { skip: 'memcpy as an array lambda' };
    if (/fp\.to_ieee_bv/.test(text)) return { skip: 'fp.to_ieee_bv' };
    const kept = ['(set-logic ALL)'];
    for (const line of lines) {
        if (line.startsWith('(set-option ')) continue;
        if (line.startsWith('(define-fun cpy ')) continue;
        if (line.startsWith('(get-info :reason-unknown)')) continue;
        if (/\(lambda /.test(line)) return { skip: 'another lambda' };
        kept.push(line.replace(/^\(check-sat-using .*\)$/, '(check-sat)'));
    }
    return { text: kept.join('\n') + '\n' };
}
// Answers by name: every ask is `(echo "Qn")` and then a check.
function answers(output) {
    const got = new Map();
    let at = null;
    const errors = [];
    for (const raw of output.split(/\r?\n/)) {
        const line = raw.trim();
        const named = /^"?Q(\d+)"?$/.exec(line);
        if (named) { at = named[1]; continue; }
        if (/^\(error/.test(line)) errors.push(line);
        if (at !== null && /^(sat|unsat|unknown|timeout)$/.test(line)) {
            got.set(at, line === 'timeout' ? 'unknown' : line);
            at = null;
        }
    }
    return { got, errors };
}
function compare(first, second) {
    let agreeUnsat = 0, agreeSat = 0, open = 0;
    const conflicts = [];
    for (const [q, a] of first) {
        const b = second.get(q);
        if (a === 'unsat' && b === 'unsat') agreeUnsat += 1;
        else if (a === 'sat' && b === 'sat') agreeSat += 1;
        else if ((a === 'sat' && b === 'unsat') || (a === 'unsat' && b === 'sat')) conflicts.push(`Q${q}: ${a} / ${b}`);
        else open += 1;
    }
    return { agreeUnsat, agreeSat, open, conflicts };
}

(async () => {
    const programs = [['faults', 'v2/compiler/tests/fixtures/tv/faults.kon'], ['contracts', 'v2/compiler/tests/fixtures/j3/contracts.kon'],
        ['math', 'v2/compiler/tests/fixtures/prove/math.kon'], ['crypto', 'v2/compiler/tests/fixtures/prove/crypto.kon']];
    const files = [];
    for (const [name, source] of programs) {
        const keep = path.join(work, name);
        fs.mkdirSync(keep);
        const made = await run(kon, ['build', path.resolve(root, source), '-o', path.join(work, name + '.exe'), '--kon-opt-validate'],
            '', 1800000, { KON_OPT_VALIDATE_KEEP: keep });
        assert.equal(made.status, 0, `${name}: ${made.out}${made.err}`);
        files.push(...fs.readdirSync(keep).filter(f => f.endsWith('.smt2')).sort().slice(0, perProgram).map(f => path.join(keep, f)));
    }
    assert.ok(files.length > 0, 'no queries kept');
    const total = { queries: 0, skipped: {}, z3: { agreeUnsat: 0, agreeSat: 0, open: 0 }, cvc5: { agreeUnsat: 0, agreeSat: 0, open: 0 } };
    const conflicts = [], errors = [];
    await pool(files, async file => {
        const original = fs.readFileSync(file, 'utf8');
        const t = translate(original);
        if (t.skip) { total.skipped[t.skip] = (total.skipped[t.skip] || 0) + 1; return; }
        const first = answers((await run(z3, ['-smt2', '-in', `-T:${seconds * 20}`], original)).out);
        total.queries += first.got.size;
        // The translation, checked by Z3 itself.
        const again = answers((await run(z3, ['-smt2', '-in', `-T:${seconds * 20}`], `(set-option :timeout ${seconds * 1000})\n` + t.text)).out);
        for (const e of again.errors) errors.push(`${path.basename(file)} (z3, translated): ${e}`);
        const z = compare(first.got, again.got);
        for (const k of ['agreeUnsat', 'agreeSat', 'open']) total.z3[k] += z[k];
        for (const c of z.conflicts) conflicts.push(`${path.basename(file)} z3/z3-translated ${c}`);
        if (!haveCvc5) return;
        const second = await run(cvc5, ['--lang=smt2', '--incremental', `--tlimit-per=${seconds * 1000}`], t.text);
        const other = answers(second.out);
        for (const e of other.errors) errors.push(`${path.basename(file)} (cvc5): ${e}`);
        const c = compare(first.got, other.got);
        for (const k of ['agreeUnsat', 'agreeSat', 'open']) total.cvc5[k] += c[k];
        for (const x of c.conflicts) conflicts.push(`${path.basename(file)} z3/cvc5 ${x}`);
    });
    const skipped = Object.entries(total.skipped).map(([why, n]) => `${n} ${why}`).join(', ') || 'none';
    console.log(`tv-cvc5: ${files.length} query files, ${total.queries} asks; left out: ${skipped}`);
    console.log(`tv-cvc5: translation checked by z3: ${total.z3.agreeUnsat} unsat and ${total.z3.agreeSat} sat the same, ${total.z3.open} unknown on one side`);
    if (haveCvc5) console.log(`tv-cvc5: cvc5 ${cvc5}: ${total.cvc5.agreeUnsat} unsat and ${total.cvc5.agreeSat} sat agree with z3, ${total.cvc5.open} unknown on one side`);
    else console.log(`tv-cvc5: cvc5 not found at ${cvc5}: the second-solver check was SKIPPED (not failed)`);
    assert.deepEqual(errors.slice(0, 10), [], 'solver errors');
    assert.deepEqual(conflicts.slice(0, 10), [], 'sat/unsat conflicts');
    console.log(`tv-cvc5: PASS${haveCvc5 ? '' : ' (z3 translation check only)'}`);
})().catch(error => { console.error(error); process.exit(1); });
