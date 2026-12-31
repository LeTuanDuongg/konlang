'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
assert.equal(process.argv.length, 3, 'usage: source_graph_budget.js COMPILER');
const compiler = path.resolve(process.argv[2]);
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/source-graph-budget-'));
function check(file) {
    const result = spawnSync(compiler, ['check', file], {
        cwd: root, encoding: 'utf8', timeout: 120000, windowsHide: true,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
}
const modules = path.join(work, 'modules');
fs.mkdirSync(modules);
const imports = [];
for (let i = 0; i < 1024; i++) {
    fs.writeFileSync(path.join(modules, `leaf${i}.kon`), '// leaf\n');
    imports.push(`import "leaf${i}.kon" as leaf${i}`);
}
// Resolving an already loaded module consumes no additional module budget.
imports.push('import "leaf0.kon" as again', 'func main(): i32 { return 0 }');
const main = path.join(modules, 'main.kon');
fs.writeFileSync(main, imports.join('\n') + '\n');
check(main);
console.log('source graph: 1025 unique modules plus a cached import accepted under the frozen 65536 limit');
const bytes = path.join(work, 'bytes');
fs.mkdirSync(bytes);
const comment = Buffer.alloc(8388608, 120);
comment[0] = comment[1] = 47;
comment[comment.length - 1] = 10;
const files = [];
for (let i = 0; i < 9; i++) {
    fs.writeFileSync(path.join(bytes, `leaf${i}.kon`), comment);
    files.push(`import "leaf${i}.kon" as leaf${i}`);
}
files.push('func main(): i32 { return 0 }');
const project = path.join(bytes, 'main.kon');
fs.writeFileSync(project, files.join('\n') + '\n');
check(project);
console.log('source graph: nine 8 MiB files accepted under the frozen 256 MiB project limit');
const deep = path.join(work, 'deep');
fs.mkdirSync(deep);
for (let i = 0; i < 512; i++) {
    fs.writeFileSync(path.join(deep, `step${i}.kon`), i === 511 ? '// leaf\n' : `import "step${i + 1}.kon" as next\n`);
}
const deepMain = path.join(deep, 'main.kon');
fs.writeFileSync(deepMain, 'import "step0.kon" as next\nfunc main(): i32 { return 0 }\n');
check(deepMain);
console.log('source graph: 513-module import chain accepted without host-stack recursion');
fs.writeFileSync(path.join(deep, 'step511.kon'), 'import "step200.kon" as cycle\n');
const cyclic = spawnSync(compiler, ['check', deepMain], {
    cwd: root, encoding: 'utf8', timeout: 30000, windowsHide: true,
});
assert.ifError(cyclic.error);
// Modules may import each other in a ring (spec 26.9): the back edge closes a 312-module ring.
assert.equal(cyclic.status, 0, cyclic.stdout + cyclic.stderr);
console.log('source graph: back edge in the deep import chain closes a ring, accepted without panic or stack overflow');
