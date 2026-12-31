'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
assert.equal(process.argv.length, 3, 'usage: resource_boundaries.js COMPILER');
const compiler = path.resolve(process.argv[2]);
const root = path.resolve(__dirname, '../../..');
const limits = require('../../spec/limits.json').limits;
const work = fs.mkdtempSync(path.join(root, 'target/resource-boundaries-'));
function run(program, args, expected = 0) {
    const result = spawnSync(program, args, {cwd: root, encoding: 'utf8', timeout: 120000, windowsHide: true});
    assert.ifError(result.error);
    assert.equal(result.status, expected, result.stdout + result.stderr);
    return result.stdout.replace(/\r\n/g, '\n').trim();
}
for (const [kind, limit] of [['alias', limits.alias_expansion_depth], ['const', limits.const_expression_depth]]) {
    for (const count of [limit - 1, limit, limit + 1]) {
        const file = path.join(work, `${kind}-${count}.kon`);
        const prefix = kind === 'alias' ? 'A' : 'C';
        const declarations = Array.from({length: count}, (_, i) => kind === 'alias'
            ? `type A${i} = ${i + 1 < count ? 'A' + (i + 1) : 'i64'}`
            : `const C${i}:i64 = ${i + 1 < count ? 'C' + (i + 1) : '0'}`);
        declarations.push(kind === 'alias' ? 'func main():i32 { let x:A0=0\nreturn x as i32 }'
            : `func main():i32 { return ${prefix}0 as i32 }`);
        fs.writeFileSync(file, declarations.join('\n') + '\n');
        const text = run(compiler, ['check', file], count > limit ? 3 : 0);
        if (count > limit) assert.match(text, /K2-CONST-001: limit: .* at .*\.kon:\d+:\d+/);
    }
    console.log(`${kind} depth: limit-1 / limit accepted; limit+1 rejected with a source span`);
}
for (const depth of [limits.parser_nesting_depth - 1, limits.parser_nesting_depth, limits.parser_nesting_depth + 1]) {
    const file = path.join(work, `parser-${depth}.kon`);
    // The function body consumes one delimiter frame.
    const groups = depth - 1;
    fs.writeFileSync(file, 'func main():i32 { return ' + '('.repeat(groups) + '0' + ')'.repeat(groups) + ' }\n');
    const text = run(compiler, ['check', file], depth > limits.parser_nesting_depth ? 3 : 0);
    if (depth > limits.parser_nesting_depth) assert.match(text, /K2-SYN-003: syntax: this is too deep or too long .* at .*\.kon:1:\d+/);
}
console.log('parser depth: limit-1 / limit accepted; limit+1 rejected without panic');
const stage = path.join(work, 'stages' + (process.platform === 'win32' ? '.exe' : ''));
const links = ['v2/compiler/cli_host.c', 'v2/lib/sys.c', 'v2/runtime/path_bridge.c',
    'v2/runtime/host_files.c', process.platform === 'win32' ? '-lshell32' : '-lm'];
run(compiler, ['build', 'v2/compiler/tests/resource_stages.kon', '-o', stage, '--release', '--link', ...links]);
run(stage, []);
console.log('AST nodes: 1048575 / 1048576 real allocations; next semantic node rejected; groups excluded');
console.log('const steps: limit-1 / limit / limit+1 and counter overflow exercised in the real evaluator');
for (const count of [limits.tokens_per_file - 1, limits.tokens_per_file, limits.tokens_per_file + 1]) {
    const file = path.join(work, `tokens-${count}.kon`);
    fs.writeFileSync(file, 'x '.repeat(count - 1)); // includes the file EOF
    const lines = run(stage, [file]).split('\n');
    assert.deepEqual(lines, count <= limits.tokens_per_file ? ['ok', String(count)]
        : ['token-limit', String((count - 1) * 2), String((count - 1) * 2)]);
}
console.log('file tokens: limit-1 / limit accepted; EOF over limit rejected at its exact byte span');
for (const size of [limits.source_bytes_per_file - 1, limits.source_bytes_per_file, limits.source_bytes_per_file + 1]) {
    const file = path.join(work, `bytes-${size}.kon`);
    const bytes = Buffer.alloc(size, 120);
    bytes[0] = bytes[1] = 47;
    fs.writeFileSync(file, bytes);
    const lines = run(stage, [file]).split('\n');
    assert.deepEqual(lines, size <= limits.source_bytes_per_file ? ['ok', '1'] : ['source-limit', '0', String(size)]);
}
console.log('source bytes: limit-1 / limit accepted by lexer; limit+1 rejected');
