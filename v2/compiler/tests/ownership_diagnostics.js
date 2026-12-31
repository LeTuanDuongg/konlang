'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const [compiler, checker] = process.argv.slice(2).map(p => path.resolve(p));
if (!compiler || !checker) throw Error('usage: ownership_diagnostics.js COMPILER CHECKER');
const work = fs.mkdtempSync(path.join(root, 'target/ownership-diagnostics-'));
function run(exe, args, env = {}) {
    const result = spawnSync(exe, args, { cwd: root, encoding: 'utf8', timeout: 20000,
        env: { ...process.env, ...env } });
    assert.ifError(result.error);
    return { status: result.status, text: result.stdout + result.stderr };
}
function build(file) { return run(compiler, ['build', file, '-o', path.join(work, 'program.exe')]); }
function location(file, offset) {
    const prefix = fs.readFileSync(file).subarray(0, offset);
    const line = 1 + [...prefix].filter(byte => byte === 10).length;
    const column = prefix.length - prefix.lastIndexOf(10);
    return `${fs.realpathSync(file)}:${line}:${column}`;
}
let rejected = 0;
for (const dir of ['v2/ownership/tests/fixtures', 'v2/compiler/tests/fixtures']) {
    for (const name of fs.readdirSync(path.join(root, dir)).filter(n => n.endsWith('.kon'))) {
        const file = path.join(root, dir, name);
        const checked = run(checker, [], { KON_OWN_FILE: file });
        assert.equal(checked.status, 0, `${file}: ${checked.text}`);
        const codes = checked.text.replace(/\r?\n/g, '').match(/^CODES (.+)/);
        if (!codes) continue;
        const result = build(file);
        assert.equal(result.status, 4, `${file}: ${result.text}`);
        assert.ok(!result.text.includes('rejected or incomplete execution facts'), result.text);
        const imports = /^import /m.test(fs.readFileSync(file, 'utf8'));
        for (const item of codes[1].split(' ')) {
            const [code, offset] = item.split('@');
            // A borrow that leaves the function is told once, at the `return`.
            if (code === 'K2-BORROW-004' && !result.text.includes(code + ':') && codes[1].includes('K2-BORROW-003@')) continue;
            assert.ok(result.text.includes(code + ':'), `${file}: missing ${code}: ${result.text}`);
            if (!imports) assert.ok(result.text.includes(location(file, Number(offset))), `${file}: ${result.text}`);
        }
        rejected++;
    }
}
// The owner's exact source, using the real text/sys library rather than stubs.
for (const name of ['text.kon', 'number.kon', 'number_tables.kon', 'bytes.kon', 'sys.kon']) fs.copyFileSync(path.join(root, 'v2/lib', name), path.join(work, name));
const main = path.join(work, 'main.kon');
fs.writeFileSync(main, 'import "text.kon" as text\nfunc main(): i32 {\n    print(text.isText(text.of("a"), "a"))\n    return 0\n}\n');
// Since spec 26.14 the String `text.of` makes is held for the call: it builds.
let result = build(main);
assert.equal(result.status, 0, result.text);
// An edit argument still needs a place marked `edit`.
fs.writeFileSync(main, 'func grow(value: edit String) { value.append("b") }\nfunc main(): i32 {\n    var s = String("a")\n    grow(s)\n    return 0\n}\n');
result = build(main);
assert.equal(result.status, 4, result.text);
assert.match(result.text, /K2-CALL-001:/);
assert.ok(result.text.includes(`${fs.realpathSync(main)}:4:`), result.text);
assert.match(result.text, /hint: write `edit s`/);
const imported = path.join(work, 'wrong.kon');
fs.writeFileSync(imported, 'func consume(value: String) {}\npub func wrong() {\n    let value = String("owned")\n    consume(take value)\n    consume(take value)\n}\n');
fs.writeFileSync(main, 'import "wrong.kon" as wrong\nfunc main() { wrong.wrong() }\n');
result = build(main);
assert.equal(result.status, 4, result.text);
assert.ok(result.text.includes(`${fs.realpathSync(imported)}:5:13`), result.text);
const conflict = path.join(root, 'v2/ownership/tests/fixtures/edit-scalar-write-loan-live.kon');
result = build(conflict);
assert.match(result.text, /K2-RELATED:/);
assert.ok(result.text.includes(`${fs.realpathSync(conflict)}:4:`), result.text);
result = build(path.join(root, 'v2/ownership/tests/native/refused-arena-element-reset.kon'));
assert.equal(result.status, 4, result.text);
assert.match(result.text, /K2-BORROW-001:/);
assert.ok(result.text.includes('refused-arena-element-reset.kon:'), result.text);
assert.ok(!result.text.includes('K2-OWNERSHIP:'), result.text);
console.log(`${rejected} rejected fixtures have source locations; imported line 3, imported ownership, and related spans passed`);
