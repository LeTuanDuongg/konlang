'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
assert.ok(process.argv[2], 'usage: ir_byte_budget.js COMPILER');
const compiler = path.resolve(process.argv[2]);
const work = fs.mkdtempSync(path.join(root, 'target/ir-byte-budget-'));
const imports = Array.from({length: 5}, (_, i) => `import "data${i}.kon" as data${i}`);
const main = path.join(work, 'main.kon');
fs.writeFileSync(main, imports.join('\n') + '\nfunc main():i32 { return 0 }\n');
function run(args, expected) {
    const result = spawnSync(compiler, args, {cwd: root, encoding: 'utf8', timeout: 60000});
    assert.ifError(result.error);
    assert.equal(result.status, expected, result.stdout + result.stderr);
    return result.stdout + result.stderr;
}
for (const [payload, expected] of [[6500000, 0], [7000000, 4]]) {
    for (let i = 0; i < 5; i++) {
        fs.writeFileSync(path.join(work, `data${i}.kon`), `pub func text():str { return "${i}${'a'.repeat(payload)}" }\n`);
    }
    const output = run(['check', main], expected);
    if (expected) {
        assert.match(output, /K2-FRONTEND-001: compiler resource limit: typed IR exceeds 268435456 canonical bytes/);
        // This project-wide limit is anchored at the root's first declaration.
        assert.ok(output.includes(`${fs.realpathSync(main)}:6:1`), output);
        const binary = path.join(work, 'preserved.exe');
        const original = Buffer.from('preserve output on IR resource exhaustion');
        fs.writeFileSync(binary, original);
        run(['build', main, '-o', binary], 4);
        assert.deepEqual(fs.readFileSync(binary), original);
    }
}
console.log('canonical IR bytes: real 32.5MB payload accepted, 35MB rejected before serialization; source location and output preservation passed');
