'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
assert.ok(process.argv[2], 'usage: specialization_budget.js COMPILER');
const compiler = path.resolve(process.argv[2]);
const count = 4097;
const source = ['func value<const N: u64>(): u64 { return N }', 'func main(): i32 {', 'var sum:u64=0'];
for (let i = 0; i < count; i++) source.push(`sum+=value<${i}>()`);
source.push(`if sum!=${count * (count - 1) / 2} { return 1 }`, 'return 0', '}');
const file = path.join(root, 'target/specialization-budget.kon');
const binary = path.join(root, 'target/specialization-budget' + (process.platform === 'win32' ? '.exe' : ''));
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, source.join('\n') + '\n');
const built = spawnSync(compiler, ['build', file, '-o', binary, '--release'], {
    cwd: root, encoding: 'utf8', timeout: 60000 });
assert.ifError(built.error);
assert.equal(built.status, 0, built.stdout + built.stderr);
const run = spawnSync(binary, [], { cwd: root, encoding: 'utf8', timeout: 10000 });
assert.ifError(run.error);
assert.equal(run.status, 0, run.stdout + run.stderr);
console.log(`${count} distinct const specializations compile and run (below the frozen 65536 budget)`);
function chain(depth, recursive = false) {
    return Array.from({length: depth}, (_, i) => `func level${i}<T>(): i32 { return ${
        i + 1 < depth ? `level${i + 1}<T>()` : recursive ? 'level0<T>()' : '0'} }`).join('\n') +
        '\nfunc main(): i32 { return level0<i64>() }\n';
}
const depthFile = path.join(root, 'target/specialization-depth.kon');
for (const [depth, recursive, expected] of [[63, false, 0], [64, false, 0], [64, true, 0], [65, false, 3]]) {
    fs.writeFileSync(depthFile, chain(depth, recursive));
    const checked = spawnSync(compiler, ['check', depthFile], {cwd: root, encoding: 'utf8', timeout: 60000});
    assert.ifError(checked.error);
    assert.equal(checked.status, expected, checked.stdout + checked.stderr);
    if (expected) assert.match(checked.stdout, /K2-CONST-001: limit: .* at .*specialization-depth\.kon:64:/);
}
console.log('specialization depth: 64 accepted, cached recursion accepted, 65 rejected at its call');
// List wrappers are type traversal, not additional generic instantiations.
for (const [depth, expected] of [[63, 0], [64, 0], [65, 3]]) {
    const file = path.join(root, 'target/nominal-specialization-depth.kon');
    const declarations = Array.from({length: depth}, (_, i) =>
        `struct Level${i}<T> { value: ${i + 1 < depth ? `List<Level${i + 1}<T>>` : 'T'} }`);
    declarations.push('func use(x: Level0<i64>) {}', 'func main(): i32 { return 0 }');
    fs.writeFileSync(file, declarations.join('\n') + '\n');
    const checked = spawnSync(compiler, ['check', file], {cwd: root, encoding: 'utf8', timeout: 60000});
    assert.ifError(checked.error);
    assert.equal(checked.status, expected, checked.stdout + checked.stderr);
    if (expected) {
        assert.match(checked.stdout, /K2-CONST-001: limit: .* at .*nominal-specialization-depth\.kon:\d+:/);
        assert.doesNotMatch(checked.stdout, /nominal-specialization-depth\.kon:1:1\b/);
    }
}
console.log('nominal specialization depth: 64 accepted through List, 65 rejected at a source declaration');
for (const [depth, cached, expected] of [[63, false, 0], [64, false, 3], [64, true, 0]]) {
    const file = path.join(root, 'target/mixed-specialization-depth.kon');
    const declarations = ['struct Holder<T> { value: T }', ...Array.from({length: depth}, (_, i) =>
        `func level${i}<T>(): i32 { ${i + 1 < depth ? `return level${i + 1}<T>()` :
            'let values:List<Holder<T>> = list[]\nreturn 0'} }`)];
    declarations.push(`func main(): i32 { ${cached ? 'let first:List<Holder<i64>> = list[]\n' : ''}return level0<i64>() }`);
    fs.writeFileSync(file, declarations.join('\n') + '\n');
    const checked = spawnSync(compiler, ['check', file], {cwd: root, encoding: 'utf8', timeout: 60000});
    assert.ifError(checked.error);
    assert.equal(checked.status, expected, checked.stdout + checked.stderr);
    if (expected) assert.match(checked.stdout, /K2-CONST-001: limit: .* at .*mixed-specialization-depth\.kon:65:/);
}
console.log('mixed function/type depth shares 64 frames; an existing nominal cache entry remains usable');
