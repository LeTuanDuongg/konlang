'use strict';
// What only `?.` and `?:` have: completion after `?.`.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');

module.exports = ({ job, kon, work, env }) => {
    job('completion after ?.', async () => {
        const file = path.join(work, 'complete.kon');
        const clean = 'struct Player {\n    name: String\n    score: i64\n    func win(edit self) { self.score += 1 }\n}\nfunc use(p: view Option<Player>) {\n    let n = 1\n}\nfunc main() {\n}\n';
        fs.writeFileSync(file, clean);
        const typed = clean.replace('    let n = 1\n', '    let n = p?.\n');
        const { answers } = session(kon, env, file, clean, [['completion', 6, 15]], typed);
        assert.deepEqual(answers[0].items.map(i => i.label).sort(), ['name', 'score', 'win']);
    });
};
