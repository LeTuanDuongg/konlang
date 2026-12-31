'use strict';
// node v2/compiler/tests/anything.js KON CLANG
// `kon anything` end to end on four originals (Python, Node and C functions, and a Python program): record, bridge,
// diff and gate. Every wrong port is refused with a small counterexample, and only the right one gets a receipt.
// spec: 26.28/kon-anything-analyze-record-bridge-diff-gate
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2).map(file => path.resolve(file));
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/anything-test-'));
// The receipts' key and the object cache stay in the test's own folder.
const env = { ...process.env, KON_CC: clang, LOCALAPPDATA: path.join(work, 'local') };
fs.mkdirSync(env.LOCALAPPDATA);
fs.cpSync(path.join(__dirname, 'fixtures/anything'), work, { recursive: true });

function start(program, args, options = {}) {
    const result = spawnSync(program, args, { cwd: work, env, encoding: 'utf8', timeout: 300000, maxBuffer: 64 << 20, windowsHide: true, ...options });
    assert.ifError(result.error);
    return result;
}
function anything(args, expected = 0) {
    const result = start(kon, ['anything', ...args]);
    assert.equal(result.status, expected, `kon anything ${args.join(' ')}: ${result.stdout}${result.stderr}`);
    return result.stdout + result.stderr;
}
const answer = (args, expected = 0) => JSON.parse(anything([...args, '--json'], expected));
const have = name => spawnSync(name, ['--version'], { windowsHide: true }).status === 0;
assert(have('python') && have('node'), 'this test needs Python and Node');

const at = (...parts) => path.join(work, ...parts);
const seen = { vectors: 0, compared: 0, mutants: 0 };

// ---- The right ports pass their gate ----
for (const pack of ['ledger', 'runs', 'mix']) {
    anything(['record', pack]);
    const verdict = answer(['gate', pack]);
    assert.equal(verdict.ok, true, JSON.stringify(verdict));
    assert(verdict.recorded > 300 && verdict.tried >= 20000);
    assert.equal(verdict.compared, 3 * (verdict.recorded + verdict.tried));
    seen.vectors += verdict.recorded;
    seen.compared += verdict.compared;
    anything(['verify', path.join(pack, 'receipt.json')]);
}

// ---- Every wrong port is refused, and the counterexample is small ----
const longest = word => word.startsWith('x:') ? (word.length - 2) / 2 : 0;
const mutants = [
    // [pack, what is right, what is wrong, function, most bytes of data in the counterexample]
    ['ledger', 'value >> 27', 'value >> 26', 'checksum', 2],
    ['ledger', 'whole > 15', 'whole > 12', 'parse_amount', 13],
    ['ledger', 'while out.length > 0 && out[out.length - 1] == 45 { let gone = out.pop() }', '', 'slug', 2],
    // The same number on paper, and one bit away in IEEE 754.
    ['ledger', 'out = out + out * rate', 'out = out * (1.0 + rate)', 'settle', 0],
    ['runs', 'end - i < 255', 'end - i < 254', 'pack', 255],
    ['runs', 'if data[i] == 0 { return err(Damage.Empty) }', '', 'unpack', 2],
    ['runs', '(x as i64 as u64)', '(x as u32 as u64)', 'mixId', 0],
    ['runs', 'light * gamma + 0.25', '((light as f64) * (gamma as f64) + 0.25) as f32', 'shade', 0],
    ['mix', 'if by == 0 { return a }', 'if by == 0 { return 0 }', 'mix', 0],
    // One that traps, and one that never ends.
    ['mix', 'for i in 0..data.length {', 'for i in 0..(data.length + data.length / 9) {', 'sum16', 9],
    ['mix', 'while total >> 16 != 0 {', 'while total >> 15 != 0 {', 'sum16', 3],
];
for (const [pack, right, wrong, name, most] of mutants) {
    const file = at(pack, `${pack}.kon`);
    const source = fs.readFileSync(file, 'utf8');
    assert(source.includes(right), right);
    const manifest = fs.readFileSync(at(pack, 'pack.json'), 'utf8');
    // One build is enough to find it; the right ports pass in all three.
    const quick = { ...JSON.parse(manifest), builds: ['O0'] };
    if (wrong.includes('>> 15')) quick.timeoutMs = 3000;
    fs.writeFileSync(at(pack, 'pack.json'), JSON.stringify(quick));
    fs.writeFileSync(file, source.replace(right, wrong));
    const vectors = fs.readFileSync(at(pack, 'vectors.jsonl'), 'utf8');
    const verdict = answer(['gate', pack], 1);
    assert.equal(verdict.ok, false);
    assert(verdict.counterexample, JSON.stringify(verdict));
    assert(verdict.counterexample.call.startsWith(`${name}(`), verdict.counterexample.call);
    assert(verdict.counterexample.arguments.every(word => longest(word) <= most), `${wrong}: ${verdict.counterexample.call}`);
    assert(!fs.existsSync(at(pack, 'receipt.json')), 'a failed gate leaves no receipt');
    // The call found is recorded, so the next diff has it without any new calls.
    const again = answer(['diff', pack, '--fuzz', '0'], 1);
    assert(again.counterexample.call.startsWith(`${name}(`));
    console.log(`  ${pack}: ${wrong || `without ${right.slice(0, 40)}...`} -> ${verdict.counterexample.call} is ${verdict.counterexample.original}, not ${verdict.counterexample.port.split('\n')[0]}`);
    fs.writeFileSync(file, source);
    fs.writeFileSync(at(pack, 'pack.json'), manifest);
    assert(fs.readFileSync(at(pack, 'vectors.jsonl'), 'utf8').startsWith(vectors));
    seen.mutants++;
}
for (const pack of ['ledger', 'runs', 'mix']) assert.equal(answer(['gate', pack]).ok, true, `${pack} after its repair`);
// A compiler that checks overflow (spec 1.4) stops a hash that does not say it wraps, and the report says what to write.
{
    const file = at('ledger/ledger.kon'), source = fs.readFileSync(file, 'utf8'), vectors = fs.readFileSync(at('ledger/vectors.jsonl'), 'utf8');
    assert(source.includes('@wraps'));
    fs.writeFileSync(file, source.replace(/@wraps\r?\n/, ''));
    const small = path.join(work, 'default.kon');
    fs.writeFileSync(small, 'func more(a: u8): u8 { return a + 200 }\nfunc main() { print(more(100)) }\n');
    assert.equal(start(kon, ['build', small, '-o', at('default.exe')]).status, 0);
    if (start(at('default.exe'), []).status === 0) assert.equal(answer(['gate', 'ledger']).ok, true);
    else {
        const verdict = answer(['gate', 'ledger'], 1);
        assert(verdict.counterexample.call.startsWith('checksum('), verdict.counterexample.call);
        assert.match(verdict.counterexample.port, /it stopped: trap: integer overflow at \S*ledger\.kon:\d+/);
        assert.match(verdict.error, /write `@wraps` on the line before the Kon function/);
    }
    fs.writeFileSync(file, source);
    fs.writeFileSync(at('ledger/vectors.jsonl'), vectors);
    assert.equal(answer(['gate', 'ledger']).ok, true, 'ledger with its mark');
}
// Each answer is right, but all of them take too long. It says that, and not two answers that are the same.
{
    const file = at('mix/mix.kon'), source = fs.readFileSync(file, 'utf8'), manifest = fs.readFileSync(at('mix/pack.json'), 'utf8');
    const slow = source.replace('    if by == 0 { return a }', '    var spent: u64 = 0\n    while spent < 400000 { spent += by / 64 + 1 }\n    if by == 0 { return a }');
    assert.notEqual(slow, source);
    fs.writeFileSync(file, slow);
    fs.writeFileSync(at('mix/pack.json'), JSON.stringify({ ...JSON.parse(manifest), builds: ['O0'], timeoutMs: 2500 }));
    const verdict = answer(['gate', 'mix'], 1);
    assert.match(verdict.counterexample.port, /did not end within timeoutMs|not asked, after the stops/);
    assert.notEqual(verdict.counterexample.port, verdict.counterexample.original);
    fs.writeFileSync(file, source);
    fs.writeFileSync(at('mix/pack.json'), manifest);
}

// ---- A receipt says what it covers ----
const receiptFile = at('ledger/receipt.json');
const receipt = fs.readFileSync(receiptFile, 'utf8');
const body = JSON.parse(receipt).receipt;
assert(body.port.some(file => file.path.endsWith('/ledger.kon')) && body.original[0].path.endsWith('/ledger.py') && body.compiler[0].sha256.length === 64);
fs.writeFileSync(receiptFile, receipt.replace(/"tried":\d+/, '"tried":99999999'));
assert.match(anything(['verify', 'ledger/receipt.json'], 1), /the signature is not this account's, or the receipt was changed/);
fs.writeFileSync(receiptFile, receipt);
anything(['verify', 'ledger/receipt.json']);
for (const name of ['ledger.kon', 'ledger.py', 'vectors.jsonl']) {
    const before = fs.readFileSync(at('ledger', name));
    fs.appendFileSync(at('ledger', name), '\n');
    assert.match(anything(['verify', 'ledger/receipt.json'], 1), new RegExp(`changed since the receipt was signed: .*${name}`));
    fs.writeFileSync(at('ledger', name), before);
}
anything(['verify', 'ledger/receipt.json']);
const key = path.join(env.LOCALAPPDATA, 'Kon/receipt.key');
const secret = fs.readFileSync(key);
assert.equal(secret.length, 32);
assert(!receipt.includes(secret.toString('hex')));
fs.writeFileSync(key, Buffer.alloc(32, 7));
assert.match(anything(['verify', 'ledger/receipt.json'], 1), /the signature is not this account's/);
fs.writeFileSync(key, secret);

// ---- The bridge: the original programs call the Kon code ----
anything(['bridge', 'ledger']);
anything(['bridge', 'runs']);
anything(['bridge', 'mix']);
fs.writeFileSync(at('use_ledger.py'), `
import json, os, struct, sys
sys.path[:0] = [${JSON.stringify(at('ledger/bridge'))}, ${JSON.stringify(at('ledger'))}]
import ledger, ledger_kon as kon
count = 0
for line in open(${JSON.stringify(at('ledger/vectors.jsonl'))}, encoding="utf-8"):
    vector = json.loads(line)
    parameters, result = kon._FUNCTIONS[vector["function"]]
    given = []
    for kind, word in zip(parameters, vector["arguments"]):
        data = bytes.fromhex(word[2:]) if word[1:2] in "x:" and word[:1] in "x0" and len(word) > 1 else None
        given.append(data.decode("utf-8") if kind == "text" else data if kind == "bytes" else struct.unpack(">d", data)[0] if kind == "f64" else int(word))
    assert kon._word(result, getattr(kon, vector["function"])(*given)) == vector["result"], line
    count += 1
assert kon.slug("A" * 5000) == "a" * 5000
try:
    kon.checksum(b"", 1 << 32)
    raise SystemExit("a seed that does not fit was cut")
except OverflowError:
    pass
# The application's own function, and the port beside it.
ledger.parse_amount = kon.shadow("parse_amount", ledger.parse_amount)
assert ledger.parse_amount(" 12.5 ") == 1250
try:
    ledger.parse_amount("x")
    raise SystemExit("the original's error was lost")
except ValueError:
    pass
wrong = kon.shadow("parse_amount", lambda text: 7)
assert wrong("3") == 7
print(count)
`);
const log = at('shadow.jsonl');
const shadowed = start('python', ['use_ledger.py'], { env: { ...env, KON_SHADOW_LOG: log } });
assert.equal(shadowed.status, 0, shadowed.stdout + shadowed.stderr);
assert.equal(Number(shadowed.stdout), fs.readFileSync(at('ledger/vectors.jsonl'), 'utf8').trim().split('\n').length);
let logged = fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
assert.deepEqual(logged, [{ function: 'parse_amount', arguments: ['x:33'], result: '7', port: '300', from: 'shadow' }], 'only the difference is logged');
fs.rmSync(log);
const recordedCalls = start('python', ['use_ledger.py'], { env: { ...env, KON_SHADOW_LOG: log, KON_SHADOW: 'record' } });
assert.equal(recordedCalls.status, 0, recordedCalls.stderr);
logged = fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
assert.deepEqual(logged.map(entry => entry.result), ['1250', '!', '7']);
// Real calls become fixtures, with what the original answers now.
assert.match(anything(['record', 'ledger', '--add', log]), /recorded [123] calls/);
assert(fs.readFileSync(at('ledger/vectors.jsonl'), 'utf8').includes(`"arguments":["x:${Buffer.from(' 12.5 ').toString('hex')}"],"result":"1250","from":"shadow"`));
anything(['diff', 'ledger', '--fuzz', '0']);

fs.writeFileSync(at('use_runs.mjs'), `
import assert from 'node:assert/strict';
import * as original from './runs/runs.mjs';
import { kon, shadow } from './runs/bridge/runs_kon.mjs';
const row = new Uint8Array(2000).map((_, i) => i < 900 ? 4 : i % 3);
assert.deepEqual(kon.pack(row), original.pack(row));
assert.deepEqual(kon.unpack(kon.pack(row)), row);
assert.equal(kon.unpack(new Uint8Array(3)), null);
assert.equal(kon.pack(new Uint8Array()).length, 0);
for (let i = 0; i < 2000; i++) {
    const x = i * 7919 - 9000, y = i % 2 ? -i : i, seed = BigInt(i) << 40n;
    assert.equal(kon.mixId(x, y, seed), original.mixId(x, y, seed));
    assert.equal(kon.shade(i / 100, 1.1), original.shade(Math.fround(i / 100), Math.fround(1.1)));
}
assert.throws(() => kon.mixId(2 ** 31, 0, 0n), RangeError);
const mixed = shadow('mixId', original.mixId);
assert.equal(mixed(1, 2, 3n), original.mixId(1, 2, 3n));
assert.equal(shadow('mixId', () => 9n)(1, 2, 3n), 9n);
`);
fs.rmSync(log);
const node = start('node', ['use_runs.mjs'], { env: { ...env, KON_SHADOW_LOG: log } });
assert.equal(node.status, 0, node.stdout + node.stderr);
logged = fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
assert.equal(logged.length, 1);
assert.equal(logged[0].result, '9');

fs.writeFileSync(at('use_mix.c'), `#include "mix/bridge/mix.h"
int main(void) {
    int64_t turned; uint16_t sum;
    const uint8_t data[] = {1, 2, 3};
    if (kon_mix(-5, 3, &turned) != 1 || turned != (int64_t)(((uint64_t)-5 << 3) | ((uint64_t)-5 >> 61))) return 1;
    if (kon_sum16(data, 3, &sum) != 1 || sum != (uint16_t)~(0x0102 + 0x0300)) return 2;
    return 0;
}
`);
assert.equal(start(clang, ['-Wall', '-Werror', 'use_mix.c', 'mix/bridge/mix.lib', '-o', 'mix/bridge/use.exe']).status, 0);
assert.equal(start(at('mix/bridge/use.exe'), []).status, 0);
const rust = fs.readFileSync(at('ledger/bridge/ledger.rs'), 'utf8');
for (const wanted of ['pub fn parse_amount(a0: &str) -> Option<i64> {', 'pub fn checksum(a0: &[u8], a1: u32) -> Option<u32> {', 'pub fn slug(a0: &str) -> Option<String> {']) assert(rust.includes(wanted), rust);
const hasRust = have('rustc');
if (hasRust) assert.equal(start('rustc', ['--crate-type', 'lib', '--emit', 'metadata', 'ledger/bridge/ledger.rs']).status, 0);

// ---- A whole program ----
fs.writeFileSync(at('in.txt'), 'ann,5\nbob,7\nann,10\nzoë,2\nbad\n');
const tally = ['record', 'tally', '--case'];
anything([...tally, 'basic', '--stdin', 'in.txt']);
anything([...tally, 'saved', '--stdin', 'in.txt', '--', '--least', '7', '--save', 'totals.txt']);
anything([...tally, 'empty']);
// New inputs are changes of recorded ones and cannot find everything: an edge one knows of is recorded.
for (const [name, input] of [['nameless', ',5\n'], ['longest', 'x,999999999\nx,1000000000\n']]) {
    fs.writeFileSync(at(`${name}.txt`), input);
    anything([...tally, name, '--stdin', `${name}.txt`]);
}
anything([...tally, 'wrong-flag', '--', '--what', 'x']);
assert.equal(fs.readFileSync(at('tally/cases/saved/out/totals.txt'), 'utf8'), '# 3 names\nann 15\nbob 7\n');
const program = answer(['gate', 'tally']);
assert.equal(program.ok, true, JSON.stringify(program));
assert.equal(program.recorded, 6);
seen.compared += program.compared;
for (const [right, wrong, about] of [
    ['totals[i].sum < least', 'totals[i].sum <= least', /saved/], ['word.length > 9', 'word.length > 8', null],
    ['if refused { return 3 }', '', /exit code 0 instead of 3/], ['" names\\n"', '" name\\n"', /the file totals\.txt differs at byte 8/],
    ['!comma || name.length == 0', '!comma', null],
]) {
    const file = at('tally/tally.kon');
    const source = fs.readFileSync(file, 'utf8');
    assert(source.includes(right));
    fs.writeFileSync(file, source.replace(right, wrong));
    const longer = answer(['diff', 'tally', '--fuzz', '40', '--as-found'], 1);
    const verdict = answer(['gate', 'tally', '--fuzz', '40'], 1);
    assert(verdict.counterexample, JSON.stringify(verdict));
    if (about) assert.match(verdict.error, about);
    assert(verdict.counterexample.input.length < 24, verdict.counterexample.input);
    assert(longer.counterexample.input.length > verdict.counterexample.input.length, longer.counterexample.input);
    console.log(`  tally: ${wrong || `without ${right}`} -> ${verdict.counterexample.difference}, input ${verdict.counterexample.input}`);
    fs.writeFileSync(file, source);
    seen.mutants++;
}
anything(['gate', 'tally']);

// ---- What is refused ----
assert.match(anything([...tally, 'out', '--file', 'in.txt=../../escaped.txt'], 1), /must stay in its folder/);
assert(!fs.existsSync(at('tally/.work/escaped.txt')) && !fs.existsSync(at('escaped.txt')));
fs.mkdirSync(at('odd'));
const odd = (name, code, functions, extra = {}) => {
    fs.writeFileSync(at('odd/odd.py'), code);
    fs.writeFileSync(at('odd/pack.json'), JSON.stringify({ name: 'odd', original: { host: 'python', module: 'odd.py' }, kon: 'odd.kon', functions, ...extra }));
    fs.rmSync(at('odd/vectors.jsonl'), { force: true });
    return name;
};
const one = [{ name: 'f', parameters: ['i32'], result: 'i32' }];
odd('clock', 'import time\ndef f(a):\n    return time.perf_counter_ns() % 1000003\n', one);
assert.match(anything(['record', 'odd'], 1), /did not give the same twice/);
odd('wide', 'def f(a):\n    return a * 2\n', one);
assert.match(anything(['record', 'odd'], 1), /does not fit i32/);
odd('raises', 'def f(a):\n    return 10 // a\n', one);
assert.match(anything(['record', 'odd'], 1), /ZeroDivisionError[^]*"fails": true/);
odd('hangs', 'def f(a):\n    while True: pass\n', one, { timeoutMs: 1500 });
assert.match(anything(['record', 'odd'], 1), /longer than timeoutMs/);
// What the original prints does not mix with its answers.
odd('prints', 'def f(a):\n    print("noise", a)\n    return a ^ 1\n', one);
anything(['record', 'odd']);
fs.writeFileSync(at('odd/odd.kon'), 'pub func f(a: i64): i32 { return a as i32 }\n');
assert.match(anything(['diff', 'odd'], 1), /does not match pack\.json: pub func f\(a: i64\): i32/);
fs.writeFileSync(at('odd/odd.kon'), 'pub func f(a: i32): i32 { return a ^ 1 }\n');
anything(['diff', 'odd']);
assert.match(anything(['gate', 'odd', '--fuzz', '10'], 1), /at least 1000 new ones/);
assert.match(anything(['diff', 'no-such-pack'], 1), /no pack\.json/);
assert.equal(start(kon, ['anything', 'explode', 'x', '--what']).status, 2);
assert.equal(start(kon, ['port', 'diff', 'odd']).status, 0, 'kon port is the same command');

// ---- analyze: leaves first, and nothing is run ----
const repo = at('repo');
const put = (name, text) => { fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true }); fs.writeFileSync(path.join(repo, name), text); };
const marker = JSON.stringify(path.join(work, 'was-run').replaceAll('\\', '/'));
put('rs/Cargo.toml', '[package]\nname = "x"\n');
put('rs/build.rs', `fn main() { std::fs::write(${marker}, "x").unwrap(); }\n`);
put('rs/src/main.rs', 'mod grid;\nmod rules;\nuse rules::score;\nfn main() { println!("{}", score(3)); }\n');
put('rs/src/rules.rs', 'use crate::grid::{cell, WIDE};\nuse serde::Serialize;\n/// not fn fake() {}\npub fn score(n: i32) -> i32 { if n > 2 && n < 9 { cell(n) } else { WIDE } }\n');
put('rs/src/grid.rs', "pub const WIDE: i32 = 8;\npub fn cell<'a>(n: i32) -> i32 where i32: Copy { match n { 0 => 1, _ => n * WIDE } }\n");
put('py/setup.py', `open(${marker}, "w").write("x")\n`);
put('py/app/__init__.py', '');
put('py/app/main.py', 'import os\nfrom . import text\nfrom .sums import add\n\ndef run():\n    print(add(text.size("a"), 2))\n');
put('py/app/text.py', 'from .sums import add\n\n\ndef size(value):\n    """def fake(): pass"""\n    total = 0\n    for letter in value:\n        if letter != " ":\n            total = add(total, 1)\n    return total\n');
put('py/app/sums.py', 'def add(a, b):\n    return a + b\n');
put('web/package.json', `{ "scripts": { "preinstall": "node -e \\"require('fs').writeFileSync('was-run','x')\\"" } }`);
put('web/src/index.ts', "import { a } from './a.js';\nimport React from 'react';\nimport fp from 'lodash/fp';\nexport const page = (n: number) => { document.title = String(a(n)); };\n");
put('web/src/a.ts', "import { b } from './b';\nexport function a(n: number): number { return n > 0 ? b(n - 1) : 0; }\n");
put('web/src/b.ts', "import { a } from './a';\nexport const b = (n: number): number => a(n) + 1;\n");
put('web/node_modules/lib/index.js', 'function hidden() {}\n');
put('cs/App.csproj', '<Project/>');
put('cs/Program.cs', 'using System;\nclass Program { static void Main(string[] args) { Console.WriteLine(Rules.Twice(2)); } }\n');
put('cs/Rules.cs', 'namespace App { static class Rules { public static int Twice(int n) { return n * 2; } } }\n');
put('go/go.mod', 'module example.com/app\n');
put('go/main.go', 'package main\n\nimport (\n\t"fmt"\n\t"example.com/app/go/calc"\n)\n\nfunc main() { fmt.Println(calc.Half(4), name()) }\n');
put('go/name.go', 'package main\n\nfunc name() string { return "x" }\n');
put('go/calc/calc.go', 'package calc\n\nfunc Half(n int) int { return n / 2 }\n');
put('c/main.c', '#include "util.h"\n#include <stdio.h>\nint main(void) { printf("%d", twice(2)); return 0; }\n');
put('c/util.h', 'int twice(int n);\n');
put('c/util.c', '#include "util.h"\nint twice(int n) { return n * 2; }\n');
const plan = JSON.parse(anything(['analyze', 'repo']));
assert(!fs.existsSync(at('was-run')) && !fs.existsSync(path.join(repo, 'web/was-run')), 'analyze runs nothing of the repository');
assert.deepEqual(Object.keys(plan.languages), ['rust', 'python', 'node', 'csharp', 'c', 'go']);
assert.equal(plan.sliceCount, plan.slices.length);
const sliceOf = name => plan.slices.find(slice => slice.files.includes(name));
for (const slice of plan.slices) for (const need of slice.needs) assert(need < slice.slice, `slice ${slice.slice} comes before ${need}, which it needs`);
for (const [user, used] of [['rs/src/main.rs', 'rs/src/rules.rs'], ['rs/src/rules.rs', 'rs/src/grid.rs'], ['py/app/main.py', 'py/app/text.py'], ['py/app/main.py', 'py/app/sums.py'],
    ['py/app/text.py', 'py/app/sums.py'], ['web/src/index.ts', 'web/src/a.ts'], ['cs/Program.cs', 'cs/Rules.cs'], ['go/main.go', 'go/name.go'], ['go/main.go', 'go/calc/calc.go'], ['c/main.c', 'c/util.c']]) {
    assert(sliceOf(user).needs.includes(sliceOf(used).slice), `${user} needs ${used}: ${JSON.stringify(sliceOf(user))}`);
}
assert.deepEqual([...sliceOf('web/src/a.ts').files].sort(), ['web/src/a.ts', 'web/src/b.ts'], 'files that need each other are one slice');
assert.deepEqual(sliceOf('web/src/index.ts').outside.sort(), ['lodash', 'react']);
assert(sliceOf('rs/src/rules.rs').outside.includes('serde'));
assert.deepEqual(sliceOf('rs/src/grid.rs').plain, ['rs/src/grid.rs:2 cell']);
assert.deepEqual(sliceOf('py/app/text.py').plain, ['py/app/text.py:4 size']);
assert.deepEqual(sliceOf('py/app/main.py').plain, [], 'a function that prints is not plain');
assert(!JSON.stringify(plan).includes('hidden') && !JSON.stringify(plan).includes('fake'));
assert.equal(JSON.parse(anything(['analyze', 'repo', '--slices', '2'])).slices.length, 2);

// ---- The MCP tools ----
const requests = [
    { id: 1, method: 'tools/list' },
    { id: 2, method: 'tools/call', params: { name: 'kon_anything_analyze', arguments: { root: repo, slices: 3 } } },
    { id: 3, method: 'tools/call', params: { name: 'kon_anything_diff', arguments: { pack: at('mix'), fuzz: 1000 } } },
    { id: 4, method: 'tools/call', params: { name: 'kon_anything_gate', arguments: { pack: at('odd'), fuzz: 1000 } } },
    { id: 5, method: 'tools/call', params: { name: 'kon_anything_verify', arguments: { receipt: at('odd/receipt.json') } } },
    { id: 6, method: 'tools/call', params: { name: 'kon_anything_record', arguments: { pack: at('tally'), case: 'from-mcp', arguments: ['--least', '2'], stdin: at('in.txt') } } },
    { id: 7, method: 'tools/call', params: { name: 'kon_anything_gate', arguments: {} } },
    { id: 8, method: 'tools/call', params: { name: 'kon_anything_bridge', arguments: { pack: at('odd'), out: at('odd/made') } } },
];
fs.writeFileSync(at('requests.ndjson'), requests.map(item => JSON.stringify({ jsonrpc: '2.0', ...item })).join('\n') + '\n');
const mcp = start(kon, ['mcp', '--input', at('requests.ndjson')]);
const replies = new Map(mcp.stdout.trim().split('\n').map(line => JSON.parse(line)).map(message => [message.id, message.result]));
for (const name of ['analyze', 'record', 'bridge', 'diff', 'gate', 'verify']) assert(replies.get(1).tools.some(tool => tool.name === `kon_anything_${name}` && tool.inputSchema.required.length === 1), name);
for (const id of [2, 3, 4, 5, 6, 8]) assert.equal(replies.get(id).isError, false, JSON.stringify(replies.get(id)));
assert.equal(JSON.parse(replies.get(2).content[0].text).slices.length, 3);
assert.equal(JSON.parse(replies.get(4).content[0].text).ok, true);
assert.equal(replies.get(7).isError, true);
assert(fs.existsSync(at('odd/made/odd.dll')));
assert.deepEqual(fs.readdirSync(at('tally/.work')).filter(name => name.startsWith('run-')), [], 'no working folder is left');

fs.rmSync(work, { recursive: true, force: true });
console.log(`kon anything: ${seen.vectors} calls recorded, ${seen.compared} comparisons equal in every bit, ${seen.mutants} wrong ports refused with a small counterexample, receipts, bridges (Python, Node, C${hasRust ? ', Rust' : '; Rust written, not compiled: no rustc'}), shadow logs, analyze and MCP passed`);
