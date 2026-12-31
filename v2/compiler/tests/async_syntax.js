'use strict';
// spec: 26.46/calling-two-3-evaluates-its-arguments-and, 26.46/await-call-waits-for-the-future-of
// spec: 26.46/a-borrow-or-a-raw-pointer-may, 26.46/dropping-a-future-that-has-not-finished
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [compiler, parser] = process.argv.slice(2).map(file => path.resolve(file));
assert(compiler && parser, 'usage: async_syntax.js COMPILER PARSE_GOLDEN');
const root = path.resolve(__dirname, '../../..');
const target = path.join(root, 'target');
const work = fs.mkdtempSync(path.join(target, 'async-syntax-'));

function run(program, args, status) {
    const result = spawnSync(program, args, { cwd: root, encoding: 'utf8', timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stdout + result.stderr);
    return result.stdout;
}

function fixture(name, body) {
    const file = path.join(work, name + '.kon');
    fs.writeFileSync(file, body);
    return file;
}

function assertDiagnostic(file, code, location) {
    const first = run(compiler, ['check', file], 3).split(/\r?\n/)[0];
    assert(first.startsWith(code + ':') && first.endsWith(path.basename(file) + ':' + location), first);
}

try {
    const example = fixture('future', 'pub async func work(): i32 {\n    return await\n        ready() + 1\n}\n');
    const astFile = path.join(work, 'ast.json');
    run(parser, [example, astFile], 0);
    const ast = fs.readFileSync(astFile, 'utf8');
    const tree = JSON.parse(ast);
    const nodes = [];
    function visit(node) {
        if (node && typeof node === 'object') {
            if (node.kind) nodes.push(node);
            for (const child of Object.values(node)) visit(child);
        }
    }
    visit(tree);
    assert(nodes.some(node => node.kind === 'Function' && node.async && node.public));
    assert(nodes.some(node => node.kind === 'Await' && node.expression.kind === 'Call'));
    // An await stands alone, never inside an expression.
    assertDiagnostic(example, 'K2-ASYNC-002', '2:12');

    const normalized = run(compiler, ['fmt', '--stdout', example], 0);
    const formatted = fixture('formatted', normalized);
    run(parser, [formatted, astFile], 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(astFile, 'utf8')), tree);
    assert.equal(run(compiler, ['fmt', '--stdout', formatted], 0), normalized);

    const outside = fixture('outside', 'func main(): i32 {\n    return await ready()\n}\n');
    assertDiagnostic(outside, 'K2-ASYNC-001', '2:12');
    const imported = fixture('imports', 'import "future.kon" as future\nfunc main(): i32 { return 0 }\n');
    const failure = run(compiler, ['check', imported], 3).split(/\r?\n/)[0];
    assert(failure.startsWith('K2-ASYNC-002:') && failure.endsWith('future.kon:2:12'), failure);
    const badExport = fixture('foreign', 'export async func run() {}\n');
    run(parser, [badExport, astFile], 3);

    // What is lowered, what is refused and where; loops and branches are in await_flow.js.
    const head = 'import "std/future.kon" as future\nasync func g(): i32 {\n    return 1\n}\n';
    const accepted = fixture('accepted', head + 'async func f(x: i32): i32 {\n    let a: i32 = await g()\n    return a + x\n}\nfunc main(): i32 { return 0 }\n');
    run(compiler, ['check', accepted], 0);
    assertDiagnostic(fixture('noimport', 'async func f(): i32 {\n    return 1\n}\n'), 'K2-ASYNC-002', '1:1');
    const nested = fixture('nested', head + 'async func f(flag: bool): i32 {\n    if flag {\n        let x: i32 = await g()\n    }\n    return 0\n}\nfunc main(): i32 { return 0 }\n');
    run(compiler, ['check', nested], 0);
    assertDiagnostic(fixture('deferred', head + 'async func f(): i32 {\n    defer { }\n    return await g()\n}\n'), 'K2-ASYNC-002', '6:5');
    assertDiagnostic(fixture('untyped', head + 'async func f(): i32 {\n    let a = await g()\n    await g()\n    return a\n}\n'), 'K2-ASYNC-002', '6:5');
    assertDiagnostic(fixture('unknown', head + 'async func f(): i32 {\n    return await missing()\n}\n'), 'K2-ASYNC-002', '6:12');
    // A type error in code copied from the body reports where it would in a synchronous function.
    assertDiagnostic(fixture('located', head + 'async func f(): i32 {\n    let a: i32 = await g()\n    let b: bool = a\n    return a\n}\n'), 'K2-TYPE-002', '7:5');

    const artifact = path.join(work, 'unchanged');
    fs.writeFileSync(artifact, 'previous output');
    assert.match(run(compiler, ['build', outside, '-o', artifact], 3), /^K2-ASYNC-001:/);
    assert.equal(fs.readFileSync(artifact, 'utf8'), 'previous output');
    console.log('Async syntax: AST, await precedence, formatter, diagnostic locations and output preservation passed');
} finally {
    assert.equal(path.dirname(work), target);
    fs.rmSync(work, { recursive: true, force: true });
}
