'use strict';
// Compact syntax (docs/v3/language/COMPACT_SYNTAX.md, spec 26.80 to 26.92, 26.100 to 26.116, 26.118, 26.124 to 26.127, 26.130 to 26.134, 26.159 to 26.163). One form per run, in fixtures/compact/FORM:
//  1. `accept-*.kon` builds in all four modes (plain, --fast-dev, --kon-opt, --release) and prints its `// output:`,
//     lines split by `|`, in each.
//  2. `reject-*.kon` is refused by `kon check`; the first line is its `// expect: CODE line:column words`.
//  3. `trap-*.kon` builds and stops with the words of its `// trap:` line, plain and with --kon-opt.
//  4. `kon fmt` leaves every program as it is written, and `kon lint` finds nothing that is about the form.
//  5. With an emitter: every accept program frees all it allocates, and runs clean under ASan at O0 and O2.
//  6. The example in the specification runs.
//  7. `compact/FORM.js`, when there is one, checks what only this form has (completion, --trust-report, kon expand...).
// usage: node v2/compiler/tests/compact.js KON CLANG FORM [--emit OWN_EMIT] [FILE-PATTERN]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const given = process.argv.slice(2);
const at = given.indexOf('--emit');
const emitter = at < 0 ? null : path.resolve(given.splice(at, 2)[1]);
const [konArg, clangArg, form, pattern] = given;
assert.ok(konArg && clangArg && form, 'usage: node v2/compiler/tests/compact.js KON CLANG FORM [--emit OWN_EMIT] [FILE-PATTERN]');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg) };
const folder = path.join(__dirname, 'fixtures/compact', form);
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, `target/compact-${form}-`));
const exe = process.platform === 'win32' ? '.exe' : '';
const modes = { plain: [], 'fast-dev': ['--fast-dev'], 'kon-opt': ['--kon-opt'], release: ['--release'] };

function run(bin, args, options = {}) {
    return new Promise((done, failed) => {
        const child = spawn(bin, args, { cwd: root, env, windowsHide: true, ...options });
        let output = '';
        const timer = setTimeout(() => child.kill(), 240000);
        child.stdout.on('data', part => { output += part; });
        child.stderr.on('data', part => { output += part; });
        child.on('error', failed);
        child.on('close', status => { clearTimeout(timer); done({ status, output: output.replace(/\r\n/g, '\n') }); });
    });
}
function header(text, word) {
    const found = text.match(new RegExp(`^// ${word}: (.*)$`, 'm'));
    return found ? found[1].trim() : null;
}
const failures = [];
let checks = 0;
const jobs = [];
function job(name, work_) { jobs.push(async () => { try { await work_(); checks++; } catch (error) { failures.push(`${name}: ${error.message}`); } }); }

// The program is built once more with counted allocations or under ASan; nothing without --emit.
const memory = emitter && (async file => {
    const rel = path.relative(root, file).replace(/\\/g, '/');
    const tool = (script, ...args) => run(process.execPath, [`benchmarks/v3/core/tools/${script}`, emitter, path.resolve(clangArg), ...args, rel], { env: { ...env, KON_MEMORY_WORK: path.join(work, 'memory') } });
    const counted = await tool('acct_run.js');
    assert.match(counted.output, /exit 0 .*(live_blocks=0 live_bytes=0|no allocator activity)/, counted.output);
    for (const flags of [[], ['--release']]) {
        const clean = await tool('asan_run.js', ...flags);
        assert.match(clean.output, /1 passed, 0 failed/, clean.output);
    }
    return counted.output;
});

const names = fs.readdirSync(folder).filter(n => n.endsWith('.kon') && (!pattern || new RegExp(pattern).test(n))).sort();
for (const name of names) {
    const file = path.join(folder, name);
    const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const stem = path.join(work, name.slice(0, -4));
    if (name.startsWith('accept-') || name.startsWith('trap-')) {
        const traps = name.startsWith('trap-');
        const wanted = traps ? header(text, 'trap') : header(text, 'output').split('|').join('\n') + '\n';
        for (const [mode, flags] of Object.entries(modes)) {
            if (traps && mode !== 'plain' && mode !== 'kon-opt') continue;
            job(`${name} (${mode})`, async () => {
                const out = `${stem}-${mode}${exe}`;
                const built = await run(kon, ['build', file, '-o', out, ...flags]);
                assert.equal(built.status, 0, built.output);
                const ran = await run(out, []);
                if (traps) {
                    assert.notEqual(ran.status, 0, 'it must stop');
                    assert.ok(ran.output.includes(wanted), ran.output);
                } else {
                    assert.equal(ran.output, wanted);
                    assert.equal(ran.status, 0);
                }
            });
        }
        if (memory && !traps) job(`${name} (allocations and ASan)`, () => memory(file));
        job(`${name} (lint)`, async () => {
            const lint = await run(kon, ['lint', file]);
            assert.equal(lint.status, 0, lint.output);
        });
    } else if (name.startsWith('reject-')) {
        const [code, place, ...words] = header(text, 'expect').split(' ');
        job(name, async () => {
            const checked = await run(kon, ['check', file]);
            assert.ok(checked.status === 3 || checked.status === 4, `must be refused, exit ${checked.status}: ${checked.output}`);
            const first = checked.output.split('\n')[0];
            assert.ok(first.startsWith(code + ':') && first.endsWith(`:${place}`), `expected ${code} at ${place}: ${checked.output}`);
            assert.ok(checked.output.includes(words.join(' ')), `expected "${words.join(' ')}": ${checked.output}`);
        });
    }
    if (header(text, 'expect')?.startsWith('K2-SYN') || header(text, 'fmt') === 'no') continue;
    job(`${name} (fmt)`, async () => {
        const formatted = await run(kon, ['fmt', '--stdout', file]);
        assert.equal(formatted.status, 0, formatted.output);
        assert.equal(formatted.output, text);
    });
}
// The rules each form's programs hold; what no program there asks is in spec_rules/syntax.js.
// spec: 26.80/a-b-goes-on-only-when-a, 26.80/a-rest, 26.80/a-b, 26.80/precedence
// spec: 26.80/ownership, 26.80/result-takes-no-part
// spec: 26.81/the-list, 26.81/the-copy, 26.81/ways-out, 26.81/what-would-stay-is-refused
// spec: 26.81/the-state-is-lent-for-the-whole
// spec: 26.82/what-a-handler-is, 26.82/which-one-answers, 26.82/by-type-and-in-this-block-only, 26.82/loans
// spec: 26.82/a-handler-that-no-call-in-the, 26.82/the-key-of-a-table-26-13, 26.82/handle-is-a-word-only-before-name, 26.82/what-is-refused-here-is-k2-handle
// spec: 26.83/enum-accountmessage-with-a-variant-for-each, 26.83/struct-account-implements-actor-behavior-accountmessage-with, 26.83/func-accountturn-slot-group-the-worker-for, 26.83/the-members-are-fields-then-handlers-and
// spec: 26.83/a-handler-has-the-state-to-itself, 26.83/a-handler-that-reaches-its-end-waits, 26.83/restart-puts-the-fields-back, 26.83/pub-actor-makes-all-three-public-an
// spec: 26.83/the-file-imports-std-actor-kon-and, 26.83/every-check-is-the-one-of-the
// spec: 26.84/who-may-have-a-block, 26.84/when-it-closes, 26.84/what-the-opener-gives, 26.84/name-arguments
// spec: 26.84/what-is-built, 26.84/no-name-in-between, 26.84/the-block-is-ordinary-code-in-its, 26.84/the-stands-on-the-line-of-the
// spec: 26.84/what-is-refused-here-is-k2-builder
// spec: 26.85/this-prints-width-0-4-7-and, 26.85/a-macro, 26.85/parameters, 26.85/what-a-call-shows
// spec: 26.85/names, 26.85/unsafe, 26.85/for-each-argument, 26.85/expansion-ends-and-computes-nothing
// spec: 26.85/errors, 26.85/k2-macro-001-is-a-macro-or
// spec: 26.126/a-constant-compares, 26.126/constants-begin-with-a-capital-letter-there, 26.126/the-ends-of-a-range
// spec: 26.126/every-case-is-covered, 26.126/if-a-new-name-was-meant, 26.126/what-compares, 26.126/refused, 26.126/in-a-macro, 6.3/text-constants-2026-12-24, 6.3/a-constant-is-a-value-and-no-place
// spec: 26.127/what-it-takes, 26.127/every-value-is-taken, 26.127/it-is-a-pattern-like-any-other
// spec: 26.127/the-block-of-a-let-leaves, 26.127/what-moves, 26.127/it-waits-like-the-rest
// spec: 26.130/what-it-is, 26.130/the-ends, 26.130/it-lies-in-the-array, 26.130/it-ends-with-the-array
// spec: 26.130/not-of-a-value-without-a-place, 26.130/what-a-part-is-made-of
// spec: 26.131/it-has-its-own-interface, 26.131/and-no-other, 26.131/it-is-never-kept-by-itself, 26.131/out-of-the-box
// spec: 26.132/what-it-is, 26.132/it-is-the-same-if-and-the-same, 26.132/where-nobody-uses-the-value, 26.132/when-it-stays-a-statement
// spec: 26.132/only-the-last-one, 26.132/after-a-let-that-takes-apart
// spec: 26.131/what-becomes-one, 26.133/the-text-is-lent, 26.133/it-is-a-loan-like-any-other, 26.133/a-string-without-a-name
// spec: 26.133/not-for-str, 26.133/among-functions-of-one-name, 26.133/not-the-other-way-round
// spec: 26.134/f-x-i, 26.134/only-a-copy-leaves-it, 26.134/a-text-is-still-not-indexed
// spec: 26.131/a-call-through-the-box-changes-the-box, 20/t-n-func-slice-view-self-start
// spec: 1.3/struct-field-value-uses-commas-between-initializer, 26.156/what-it-does, 26.156/any-value-of-the-field-s-type, 26.156/it-means-what-it-means-there, 26.156/the-order
// spec: 26.156/an-actor-s-fields, 26.156/what-it-costs
// spec: 26.157/what-it-says, 26.157/three-of-them, 26.157/the-call, 26.157/the-types-are-found-from-what-is-given
// spec: 26.157/it-costs-nothing, 26.157/one-of-them-for-a-type
// spec: 26.158/what-it-is, 26.158/which-line, 26.158/to-hand-it-on, 26.158/only-as-a-default, 26.158/it-costs-nothing
// spec: 26.159/what-it-does, 26.159/nothing-asked, 26.159/one-type-for-the-whole-function, 26.159/the-number-has-to-fit
// spec: 26.160/which, 26.160/where-a-name-is-made, 26.160/where-it-is-used, 26.160/a-function, 26.160/a-file-that-makes-no-such-name
// spec: 26.162/what-it-does, 26.162/an-arm-ends, 26.163/this-prints-true-such-an-enum-only
// The example of the form's section in the specification runs and prints what the section says.
const sections = { optional: ['26.80', '43\nAn\n'], transaction: ['26.81', 'true\nfalse\n6 1\n'], handle: ['26.82', '1500\n9000\n1500\n'],
    actor: ['26.83', '4\n5\n'],
    builder: ['26.84', 'Files\n  one\n  Old\n    two\n    two\nend\n'],
    macro: ['26.85', 'width > 0\n4\n7\n2 1\n'],
    // spec: 26.86/this-prints-10-6-1-8-and
    short: ['26.86', '10\n6\n1 8\ntrue\n'],
    pipe: ['26.87', '10\n0\n7\n'],
    swizzle: ['26.88', '1 3\n7 3 1\n'],
    units: ['26.89', '20\n90\n8192\n'],
    free: ['26.90', '35 35\n8\n'],
    each: ['26.91', '2 4\n4 7.5\n'],
    any: ['26.92', '305\n7\n0\n'],
    choice: ['26.100', '7\ngood\nexcellent\n'],
    parts: ['26.101', '81\nred 9\n'],
    turns: ['26.102', 'plan, 2 left\npaint, 0 left\n'],
    like: ['26.103', '20 4 12\nfinal 1\n'], outer: ['26.104', 'row 0 has 4\nrow 1 has 2\n'],
    index: ['26.105', '0 ada\n1 kurt\n10 21 32\n'],
    shown: ['26.106', 'tea        7   1234.50\ncount=7 003f price / 4.0=308.6\n'],
    items: ['26.107', '5 90 3 tea\n4 7 2 tea\n'],
    given: ['26.108', 'Hello, An\nMeow\n'], chain: ['26.115', 'A\ntrue\ntrue\n'], assert: ['26.116', 'all hold\n'], todo: ['26.118', '5\nso far so good\n'],
    same: ['26.124', '25\ntrue\n'], calls: ['26.125', 'An is weak, 2 letters, hurt: true\n  strong\n'],
    constant: ['26.126', '1\n0\nwarm\nhot\n'], 'after-else': ['26.127', '6\n5 letters\nleft 4\n'],
    array: ['26.130', '46 65 67 46\n14 0\n'], dyn: ['26.131', '2\n0\n'], last: ['26.132', '1.5\n1\n0.5\n'],
    lent: ['26.133', 'Rin has 3 letters\n13\n'], unnamed: ['26.134', '7 2\n'],
    lines: ['26.150', '5 6\n7 32\n'], waits: ['26.151', '3 0\n4\n'],
    equal: ['26.152', 'true false\ntrue\n'], named: ['26.153', '6\n7\n'], panic: ['26.154', '7\n'],
    start: ['26.156', 'Mơ 0 1\n5\n'], called: ['26.157', '14 8\n6\n'],
    clone: ['26.202', 'iron iron!\n2\n'],
    box: ['26.203', '4 rain!\n6\n9\n'],
    alike: ['26.204', 'false true true\ntrue\n'],
    ready: ['26.205', 'apple fig pear\ntrue\n'],
    many: ['26.206', '[Player(name: Mo, scores: [3, 5])]\n[3, 5] true none\n(1, "a", ["", "b"])\n'],
    keys: ['26.207', 'some("stone")\n[("An", 30), ("Mo", 9), ("Mo", 12)]\ntrue\n'],
    onward: ['26.209', '5\n'],
    entire: ['26.212', '12\n9\n30\n'],
    mixed: ['26.213', '8.5 11\n'],
    merge: ['26.210', '["eggs", "bread"]\ntrue\n'],
    numbers: ['26.208', '3 7.5 9\n5\n4.472136\n'],
    caller: ['26.158', 'coin from spec.kon:3\njump from the menu\n'],
    easy: ['26.159', '15 6\n', '26.160', '3 4\n', '26.161', '1 2 false\n', '26.162', 'none some many\n', '26.163', 'true\n'] };
// A form of several sections names them one after the other.
for (let n = 0; !pattern && n < sections[form].length; n += 2) job(`the example of spec ${sections[form][n]}`, async () => {
    const spec = fs.readFileSync(path.join(root, 'docs/KON_V2_SPEC.md'), 'utf8').replace(/\r\n/g, '\n');
    const code = spec.split(`### ${sections[form][n]} `)[1].split('```kon\n')[1].split('```')[0];
    const file = path.join(work, n ? `spec${n}.kon` : "spec.kon"), out = path.join(work, `spec${n}${exe}`);
    fs.writeFileSync(file, code.replaceAll('"std/', `"${path.relative(work, path.join(root, 'v2/lib')).replace(/\\/g, '/')}/`));
    const built = await run(kon, ['build', file, '-o', out, '--fast-dev']);
    assert.equal(built.status, 0, built.output);
    const ran = await run(out, []);
    assert.equal(ran.output, sections[form][n + 1]);
    assert.equal(ran.status, 0);
});
const own = path.join(__dirname, 'compact', `${form}.js`);
if (fs.existsSync(own) && !pattern) require(own)({ job, run, kon, root, work, env, folder, memory });

(async () => {
    const lanes = Number(process.env.COMPACT_JOBS || 3);
    let next = 0;
    await Promise.all(Array.from({ length: lanes }, async () => { while (next < jobs.length) await jobs[next++](); }));
    assert.ok(names.length > 0, 'no fixtures');
    if (failures.length) {
        console.error(failures.join('\n'));
        console.error(`compact ${form}: ${failures.length} of ${jobs.length} checks failed; work in ${work}`);
        process.exit(1);
    }
    fs.rmSync(work, { recursive: true, force: true });
    console.log(`compact ${form}: ${checks} checks over ${names.length} programs: PASS`);
})();
