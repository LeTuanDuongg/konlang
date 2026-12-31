'use strict';
// What only `any [...]` has: random patterns over random arrays against a search written here, and the editor.
// The fixtures: accept-forms what a pattern is, accept-places where it stands, accept-around the body and the guard,
// accept-work how often a guard is asked, accept-async a body that waits.
// spec: 26.92/meaning, 26.92/names, 26.92/which-way-is-taken, 26.92/the-guard, 26.92/the-work-has-a-bound
// spec: 26.92/copies, 26.92/never-complete, 26.92/where-it-stands
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');

module.exports = ({ job, run, kon, work, env }) => {
    const modes = [[], ['--fast-dev'], ['--kon-opt'], ['--release']];
    for (let seed = 10830; seed < 10838; seed++) job(`random patterns, seed ${seed}`, async () => {
        let state = seed;
        const below = n => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 12) % n; };
        const pick = list => list[below(list.length)];
        // The places of the first way that fits, tried in order, and the names it gives.
        const search = (xs, parts, guard, taken = [], names = {}) => {
            if (taken.length === parts.length) return guard(names) ? names : null;
            const part = parts[taken.length];
            for (let i = 0; i < xs.length; i++) {
                if (taken.includes(i)) continue;
                if (/\d/.test(part) && Number(part) !== xs[i]) continue;
                if (/[a-z]/.test(part) && part in names && names[part] !== xs[i]) continue;
                const found = search(xs, parts, guard, [...taken, i], /[a-z]/.test(part) ? { ...names, [part]: xs[i] } : names);
                if (found) return found;
            }
            return null;
        };
        const functions = [], calls = [], wanted = [];
        for (let f = 0; f < 10; f++) {
            const size = 1 + below(6), arms = [];
            for (let a = 0; a <= below(3); a++) {
                const ordered = below(4) === 0;
                const count = ordered ? size : 1 + below(Math.min(size, 5));
                const parts = Array.from({ length: count }, () => ordered ? pick(['_', `${below(3)}`]) : pick(['_', `${below(4)}`, pick('abc'), pick('abc')]));
                if (parts.every(part => part === '_')) parts[0] = '1';
                const names = [...new Set(parts.filter(part => /[a-z]/.test(part)))].sort();
                const rest = !ordered && (count < size || below(3) === 0);
                const compared = names.length > 1 && below(2) === 0 ? pick(['<', '>', '!=']) : null;
                const guard = held => !compared || { '<': held[names[0]] < held[names[1]], '>': held[names[0]] > held[names[1]], '!=': held[names[0]] !== held[names[1]] }[compared];
                arms.push({ ordered, parts, names, guard, value: held => names.reduce((sum, name, i) => sum + held[name] * 10 ** i, 1000 * (a + 1)),
                    text: `        ${ordered ? '' : 'any '}[${[...parts, ...(rest ? ['..'] : [])].join(', ')}]${compared ? ` when ${names[0]} ${compared} ${names[1]}` : ''} => {
            return ${[1000 * (a + 1), ...names.map((name, i) => `${name} * ${10 ** i}`)].join(' + ')}\n        }\n` });
            }
            functions.push(`func f${f}(xs: [i64; ${size}]): i64 {\n    match xs {\n${arms.map(arm => arm.text).join('')}        _ => {\n            return 0\n        }\n    }\n}\n`);
            for (let t = 0; t < 12; t++) {
                const xs = Array.from({ length: size }, () => below(4));
                let answer = 0;
                for (const arm of arms) {
                    const held = arm.ordered ? (arm.parts.every((part, i) => part === '_' || Number(part) === xs[i]) ? {} : null) : search(xs, arm.parts, arm.guard);
                    if (held) { answer = arm.value(held); break; }
                }
                calls.push(`    print(f${f}([${xs.join(', ')}]))\n`);
                wanted.push(`${answer}\n`);
            }
        }
        const file = path.join(work, `random-${seed}.kon`);
        fs.writeFileSync(file, `${functions.join('\n')}\nfunc main() {\n${calls.join('')}}\n`);
        const out = path.join(work, `random-${seed}.exe`);
        const built = await run(kon, ['build', file, '-o', out, ...modes[seed % 4]]);
        assert.equal(built.status, 0, built.output);
        assert.equal((await run(out, [])).output, wanted.join(''));
    });
    job('the editor in a pattern', async () => {
        const text = `func best(hand: [i64; 5], low: i64): i64 {
    return match hand {
        any [n, n, m, ..] when n > low => { n * 10 + m }
        _ => { 0 }
    }
}
func main() {
    print(best([3, 5, 3, 5, 3], 1))
}
`;
        const file = path.join(work, 'edit.kon');
        fs.writeFileSync(file, text);
        const starts = found => found.map(item => [item.range.start.line, item.range.start.character]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        const { answers, diagnostics } = session(kon, env, file, text, [['definition', 2, 16], ['references', 2, 16], ['hover', 2, 16], ['definition', 2, 36]]);
        assert.deepEqual(diagnostics, []);
        assert.deepEqual(starts(answers[0]), [[2, 13]]);
        assert.deepEqual(starts(answers[1]), [[2, 13], [2, 16], [2, 31], [2, 44]]);
        assert.match(JSON.stringify(answers[2].contents), /i64/);
        assert.deepEqual(starts(answers[3]), [[0, 26]]);
    });
};
