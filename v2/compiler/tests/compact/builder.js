'use strict';
// What only a builder block has: the editor knows what `.name` is, also while it is being typed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');

module.exports = ({ job, kon, work, env, folder }) => {
    const head = `import "${path.relative(work, path.join(folder, 'parts/page.kon')).replace(/\\/g, '/')}" as w\n`;
    const place = (text, word, nth = 0) => {
        let found = -1;
        for (let i = 0; i <= nth; i++) found = text.indexOf(word, found + 1);
        const before = text.slice(0, found).split('\n');
        return [before.length - 1, before[before.length - 1].length];
    };
    job('the editor inside a builder block', async () => {
        const text = `${head}func main() {
    var p = w.page()
    w.beginRows(edit p, 2) { rows =>
        .label("one")
        if .button("two") { print(rows.last) }
    }
}
`;
        const file = path.join(work, 'edit.kon');
        fs.writeFileSync(file, text);
        const at = (word, nth) => place(text, word, nth);
        const { answers, diagnostics } = session(kon, env, file, text, [['hover', ...at('label')], ['definition', ...at('button')],
            ['references', ...at('label')], ['definition', ...at('rows', 1)], ['hover', ...at('beginRows')]]);
        assert.deepEqual(diagnostics, []);
        assert.equal(answers[0].contents.value, 'Func<edit Page, view str, unit>');
        assert.equal(answers[1].length, 1);
        assert.match(answers[1][0].uri, /parts\/page\.kon$/);
        // The declaration and this one use: the closing call, which nobody wrote, is not among them.
        assert.equal(answers[2].length, 2);
        assert.deepEqual([answers[3][0].range.start.line, answers[3][0].range.start.character], at('rows'));
        assert.match(answers[4].contents.value, /^Func<edit Page, u64, Rows>$/);
    });
    const offers = (name, before, typed, after, expected, not) => job(`completion ${name}`, async () => {
        const whole = `${before}${after}`, text = `${before}${typed}${after}`, file = path.join(work, `offer-${name.replace(/ /g, '-')}.kon`);
        fs.writeFileSync(file, whole);
        const lines = `${before}${typed}`.split('\n');
        const { answers } = session(kon, env, file, whole, [['completion', lines.length - 1, lines[lines.length - 1].length]], text);
        const labels = answers[0].items.map(i => i.label);
        for (const word of expected) assert.ok(labels.includes(word), `${word} is missing from ${labels}`);
        for (const word of not) assert.ok(!labels.includes(word), `${word} should not be offered`);
    });
    const open = `${head}func main() {\n    var p = w.page()\n    w.beginBox(edit p, "x") {\n        .label("one")\n`;
    offers('after a dot', open, '        .', '\n    }\n}\n', ['label', 'button', 'beginRows'], ['line', 'main', 'if']);
    offers('of a word', open, '        .la', '\n    }\n}\n', ['label'], ['button']);
    offers('in an inner block', `${open}        .beginRows(2) { rows =>\n            if rows.last > 0 {\n`, '                .b', '\n            }\n        }\n    }\n}\n', ['button'], ['label']);
    offers('outside a block', `${head}func main() {\n    var p = w.page()\n`, '    .', '\n    w.label(edit p, "x")\n}\n', [], ['label']);
};
