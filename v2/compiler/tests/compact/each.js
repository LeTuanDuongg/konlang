'use strict';
// What only `.+ .- .* ./` and `.=` have: one loop for a whole expression, over lanes, with no allocation, and the editor.
// The fixtures: accept-forms what an operand is, accept-places the target, accept-lanes every length against the loop
// written out, accept-order the precedence, reject-same-list-* the ways to the target's own elements.
// spec: 26.91/meaning, 26.91/operands, 26.91/the-target, 26.91/the-lengths, 26.91/the-target-as-an-operand
// spec: 26.91/no-allocation, 26.91/only-in-this-statement, 26.91/lanes
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');

module.exports = ({ job, run, kon, work, env }) => {
    const code = async (name, body, element = 'f32', more = []) => {
        const file = path.join(work, `${name}.kon`), ir = path.join(work, `${name}.ll`);
        fs.writeFileSync(file, `func step(out: edit List<${element}>, a: view List<${element}>, b: view List<${element}>, k: ${element}) {
    ${body}
}
func main() {
    var out: List<${element}> = list[1 as ${element}]
    let a: List<${element}> = list[1 as ${element}]
    step(edit out, a, a, 2 as ${element})
    print(out[0])
}
`);
        const built = await run(kon, ['build', file, '-o', path.join(work, `${name}.exe`), ...more], { env: { ...env, KON_SAVE_IR: ir } });
        assert.equal(built.status, 0, built.output);
        // What a stop tells is worked out anew beside it (`%j2.again`).
        return fs.readFileSync(ir, 'utf8').replace(/^ *%j2\.again.*\n/gm, '').split(/^(?=define )/m).slice(1).map(part => part.slice(0, part.indexOf('\n}')));
    };
    // How often an operation on `type` is done: it stands in the code itself, or in a function made for it that is called.
    const uses = (parts, operation, type) => {
        const holds = parts.filter(part => part.includes(`= ${operation} ${type} `));
        return holds.reduce((sum, part) => {
            if (!/alwaysinline/.test(part.split('\n')[0])) return sum + part.split(`= ${operation} ${type} `).length - 1;
            const name = part.match(/@(\w+)\(/)[1];
            return sum + parts.reduce((calls, other) => calls + (other.match(new RegExp(`= call [^\n]*@${name}\\(`, 'g')) ?? []).length, 0);
        }, 0);
    };
    job('one loop for the whole expression', async () => {
        const parts = await code('fused', 'out .= (a .- b) .* k .+ out');
        // Each operator stands once for eight elements, once for four and once for one.
        for (const operation of ['fsub', 'fmul', 'fadd']) {
            for (const type of ['<8 x float>', '<4 x float>', 'float']) assert.equal(uses(parts, operation, type), 1, `${operation} ${type}`);
        }
        const step = parts.filter(part => part.includes('= fsub float '));
        assert.equal(step.length, 1);
        assert.doesNotMatch(step[0], /kon_v2_\w*alloc|@list\w+\(|memcpy/);
    });
    job('lanes only where the type has them', async () => {
        // Whole numbers are checked one by one, so they go in lanes only in a build without those checks.
        assert.equal(uses(await code('whole', 'out .= a .* b .+ k', 'i32', ['--no-check-overflow']), 'mul', '<8 x i32>'), 1);
        assert.equal(uses(await code('checked', 'out .= a .* b .+ k', 'i32'), 'mul', '<8 x i32>'), 0);
        const divided = await code('divide', 'out .= a ./ b .+ k', 'i32');
        assert.equal(uses(divided, 'add', '<8 x i32>'), 0);
        assert.equal(uses(divided, 'sdiv', 'i32'), 1);
        assert.equal(uses(await code('wide', 'out .= a .* b .+ k', 'f64'), 'fmul', 'double'), 1);
    });
    job('the editor inside an expression', async () => {
        const text = `func step(out: edit List<f32>, speed: view List<f32>) {
    out .+= speed .* 2.0
}
func main() {
    var out: List<f32> = list[1.0]
    let speed: List<f32> = list[1.0]
    step(edit out, speed)
}
`;
        const file = path.join(work, 'edit.kon');
        fs.writeFileSync(file, text);
        const starts = found => found.map(item => [item.range.start.line, item.range.start.character]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        const { answers, diagnostics } = session(kon, env, file, text, [['definition', 1, 13], ['references', 1, 5], ['hover', 1, 13]]);
        assert.deepEqual(diagnostics, []);
        assert.deepEqual(starts(answers[0]), [[0, 31]]);
        assert.deepEqual(starts(answers[1]), [[0, 10], [1, 4]]);
        assert.match(JSON.stringify(answers[2].contents), /List<f32>/);
    });
};
