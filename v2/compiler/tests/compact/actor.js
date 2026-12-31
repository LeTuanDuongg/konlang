'use strict';
// What only `actor` has: the editor finds its way inside one, and incremental builds see its messages and its lines.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');

module.exports = ({ job, run, kon, root, work, env, folder }) => {
    const from = file => path.relative(work, path.join(root, file)).replace(/\\/g, '/');
    job('the editor inside an actor', async () => {
        const text = `import "${path.relative(work, path.join(folder, 'parts/small/actor.kon')).replace(/\\/g, '/')}" as actor
import "${from('v2/lib/supervisor.kon')}" as sup
actor Account {
    gold: u64
    on Deposit(amount: u64) {
        let before = self.gold
        self.gold = before + amount
        self.note(here.address())
    }
    func note(edit self, line: u64) { self.gold += line }
    func restart(edit self) { self.gold = 0 }
}
func main() {
    var account = Account { gold: 1 }
    account.note(3)
}
`;
        const file = path.join(work, 'edit.kon');
        fs.writeFileSync(file, text);
        const at = (word, nth = 0) => {
            let found = -1;
            for (let i = 0; i <= nth; i++) found = text.indexOf(word, found + 1);
            const before = text.slice(0, found).split('\n');
            return [before.length - 1, before[before.length - 1].length];
        };
        const { answers, diagnostics } = session(kon, env, file, text,
            [['hover', ...at('amount', 1)], ['definition', ...at('amount', 1)], ['definition', ...at('note')], ['references', ...at('note', 1)], ['hover', ...at('here')], ['definition', ...at('gold', 1)]]);
        assert.deepEqual(diagnostics, []);
        const start = range => [range.start.line, range.start.character];
        assert.equal(answers[0].contents.value, 'u64');
        assert.deepEqual(answers[1].map(l => start(l.range)), [at('amount')]);
        assert.deepEqual(answers[2].map(l => start(l.range)), [at('note', 1)]);
        assert.deepEqual(answers[3].map(l => start(l.range)), [at('note'), at('note', 1), at('note', 2)]);
        assert.equal(answers[4].contents.value, 'view Here<AccountMessage>');
        assert.deepEqual(answers[5].map(l => start(l.range)), [at('gold')]);
    });
    job('incremental builds', async () => {
        const heads = `import "${from('v2/lib/actor.kon')}" as actor\nimport "${from('v2/lib/supervisor.kon')}" as sup\n`;
        const main = path.join(work, 'main.kon'), part = path.join(work, 'part.kon'), out = path.join(work, 'grown.exe');
        const start = say => `${heads}import "part.kon" as part
func turn(slot: edit sup.Slot<actor.Actor<part.A, part.AMessage>>, group: view sup.Group<actor.Office<part.AMessage>>) { part.aTurn(edit slot, group) }
func main() {
    var slots = sup.slots(actor.actors<part.A, part.AMessage>(list[part.A { n: list[1] }]))
    let group = actor.office<part.AMessage>(1, 8)
    let _ = group.input().send(actor.at(0), part.AMessage.Add(5))
    parallelFor(edit slots, 1, turn, view group)
    print("${say}")
}
`;
        const actor = (gap, does, type) => `${heads}${gap}pub actor A {\n    pub n: List<u64>\n    on Add(by: ${type}) {\n        ${does}\n    }\n    func restart(edit self) {}\n}\n`;
        const cached = { env: { ...env, KON_UNITS: '1', KON_OBJECT_CACHE: path.join(work, 'objects') } };
        const step = async (a, b, wanted) => {
            fs.writeFileSync(main, a);
            fs.writeFileSync(part, b);
            const built = await run(kon, ['build', main, '-o', out, '--fast-dev'], cached);
            assert.equal(built.status, 0, built.output);
            const ran = await run(out, []);
            assert.ok(ran.output.includes(wanted), `wanted ${wanted}: ${ran.output}`);
        };
        await step(start('one'), actor('', 'self.n[by] = 1', 'u64'), 'A.receive at part.kon:6');
        await step(start('two'), actor('', 'self.n[by] = 1', 'u64'), 'A.receive at part.kon:6');
        await step(start('two'), actor('\n\n', 'self.n[by] = 1', 'u64'), 'A.receive at part.kon:8');
        await step(start('two'), actor('\n\n', 'self.n[by - 5] = 1', 'u64'), 'two');
        await step(start('three'), actor('\n\n', 'self.n.add(by as u64)', 'u8'), 'three');
    });
};
