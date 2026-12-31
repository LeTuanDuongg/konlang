'use strict';
// Execute the frozen token matrix through the real V2 lexer, including byte spans.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
assert.ok(process.argv[2], 'usage: lexical_cases.js V2_COMPILER');
const compiler = path.resolve(process.argv[2]);
const cases = require('../../conformance/lexical/cases.json').cases;
const kinds = { INTEGER: 'Integer', RANGE: 'Range', IDENT: 'Ident', PLUS: 'Plus', FLOAT: 'Float',
    MINUS: 'Minus', RETURN: 'Return', NEWLINE: 'Newline', LPAREN: 'LParen', RPAREN: 'RParen',
    COMMA: 'Comma', FUNC: 'Func', LBRACE: 'LBrace', RBRACE: 'RBrace', LET: 'Let', EQUAL: 'Eq',
    STRING: 'String', SELF_TYPE: 'SelfType', SELF: 'SelfValue', SHIFT_LEFT: 'Shl',
    LESS_EQUAL: 'Le', PLUS_EQUAL: 'PlusEq', DOT: 'Dot', EOF: 'Eof' };
const source = ['import "../v2/compiler/lexer.kon" as lexer',
    'import "../v2/compiler/tokens.kon" as tok'];
for (const [index, c] of cases.entries()) {
    const bytes = c.source_bytes ? Buffer.from(c.source_bytes) : Buffer.from(c.source, 'utf8');
    const fail = condition => source.push(`if ${condition} { return ${index + 1} }`);
    source.push(`func case${index}(): i32 {`, `let bytes:List<u8> = list[${[...bytes].join(',')}]`,
        'let output=lexer.lex(view bytes)');
    if (c.expected_tokens) {
        fail(`output.errors.length!=0 || output.tokens.length!=${c.expected_tokens.length}`);
        for (const [i, token] of c.expected_tokens.entries()) {
            assert.ok(kinds[token.kind], `unmapped kind ${token.kind}`);
            assert.equal(bytes.subarray(token.start, token.end).toString('utf8'), token.spelling, c.id);
            source.push(`let token${i}=output.tokens[${i}]`);
            fail(`token${i}.kind!=tok.Kind.${kinds[token.kind]} || token${i}.start!=${token.start} || token${i}.end!=${token.end}`);
        }
    } else {
        fail('output.errors.length==0 || output.tokens.length!=0');
        source.push('for i in 0..output.errors.length {', 'let error=output.errors[i]');
        fail(`error.start>error.end || error.end>${bytes.length}`);
        source.push('}');
        if (c.invalid_leading_byte !== undefined) {
            source.push('let error=output.errors[0]');
            fail(`error.kind!=tok.Error.Encoding || error.start!=${c.invalid_leading_byte}`);
        }
    }
    source.push('return 0', '}');
}
source.push('func main(): i32 {');
for (const index of cases.keys()) source.push(`if case${index}()!=0 { return ${index + 1} }`);
source.push('return 0', '}');
const fixture = path.join(root, 'target/lexical-matrix.kon');
const binary = path.join(root, 'target/lexical-matrix' + (process.platform === 'win32' ? '.exe' : ''));
fs.mkdirSync(path.dirname(fixture), { recursive: true });
fs.writeFileSync(fixture, source.join('\n') + '\n');
const build = spawnSync(compiler, ['build', fixture, '-o', binary, '--release'], {
    cwd: root, encoding: 'utf8', timeout: 60000 });
assert.ifError(build.error);
assert.equal(build.status, 0, build.stdout + build.stderr);
const run = spawnSync(binary, [], { cwd: root, encoding: 'utf8', timeout: 20000 });
assert.ifError(run.error);
assert.equal(run.status, 0, `${cases[run.status - 1]?.id || 'lexer matrix'}: ${run.stdout}${run.stderr}`);
console.log(`${cases.length}/${cases.length} lexical conformance cases passed`);
