'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
assert.ok(process.argv[2], 'usage: effect_budget.js COMPILER');
const compiler = path.resolve(process.argv[2]);
const work = fs.mkdtempSync(path.join(root, 'target/effect-budget-'));
function chain(count) {
    return Array.from({length: count}, (_, i) =>
        `func step${i}() { ${i + 1 < count ? `step${i + 1}()` : 'print(0)'} }`).join('\n') + '\n';
}
function run(args, expected) {
    const result = spawnSync(compiler, args, {cwd: root, encoding: 'utf8', timeout: 30000});
    assert.ifError(result.error);
    assert.equal(result.status, expected, result.stdout + result.stderr);
    return result.stdout + result.stderr;
}
// The ordered call chain needs count+1 fixed-point sweeps after initial summaries.
for (const [name, count, extra, expected] of [['below', 1021, 2, 0], ['at', 1022, 0, 0], ['over', 1023, 0, 4]]) {
    const file = path.join(work, name + '.kon');
    const text = chain(count) + Array.from({length: extra}, (_, i) => `func unused${i}() {}\n`).join('') +
        'func main(): i32 { step0()\nreturn 0 }\n';
    const needed = (count + 2 + extra) * (count + 2);
    if (name === 'below') assert.equal(needed, 1048575);
    if (name === 'at') assert.equal(needed, 1048576);
    fs.writeFileSync(file, text);
    const output = run(['check', file], expected);
    if (expected) {
        assert.ok(output.includes(`${fs.realpathSync(file)}:2:1`), output);
        assert.match(output, /K2-FRONTEND-001: compiler resource limit: effect-work budget exhausted/);
        const binary = path.join(work, 'preserved.exe');
        const original = Buffer.from('preserve output on resource exhaustion');
        fs.writeFileSync(binary, original);
        run(['build', file, '-o', binary], 4);
        assert.deepEqual(fs.readFileSync(binary), original);
    }
}
const imported = path.join(work, 'chain.kon');
const main = path.join(work, 'main.kon');
fs.writeFileSync(imported, chain(1023) + 'pub func run() { step0() }\n');
fs.writeFileSync(main, 'import "chain.kon" as chain\nfunc main(): i32 { chain.run()\nreturn 0 }\n');
const output = run(['check', main], 4);
assert.ok(output.includes(`${fs.realpathSync(imported)}:4:1`), output);
console.log('effect work: limit-1 and limit accepted; next work rejected; imported span and output preservation passed');
