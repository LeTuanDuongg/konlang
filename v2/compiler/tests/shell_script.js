'use strict';
// Scripts for `kon shell` (spec 26.64). Arguments of every shape reach a program unchanged, however they look to a shell;
// data never becomes an option, a program name or text a shell runs; what goes wrong stops the script and is said; and a
// script that breaks one of the rules is refused before it runs.
//   node v2/compiler/tests/shell_script.js KON CLANG
// spec: 26.64/an-argument-says-what-it-is, 26.64/shell, 26.64/failures-are-values, 26.64/the-program-is-looked-for
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const [kon, clang] = process.argv.slice(2, 4).map(p => path.resolve(p));
const root = path.resolve(__dirname, '../../..');
const windows = process.platform === 'win32', exe = windows ? '.exe' : '';
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/shell-script-'));
const at = (...names) => path.join(work, ...names);
fs.mkdirSync(at('bin'));
fs.mkdirSync(at('here'));
const search = Object.keys(process.env).find(name => name.toUpperCase() === 'PATH') || 'PATH';
const env = { ...process.env, KON_CC: clang, [search]: [at('bin'), path.dirname(clang), process.env[search]].join(path.delimiter) };
function run(program, args = [], extra = {}) {
    const done = spawnSync(program, args, { cwd: at('here'), env: { ...env, ...extra }, encoding: 'utf8', timeout: 120000, windowsHide: true });
    assert.ifError(done.error);
    return { status: done.status, text: (done.stdout + done.stderr).replaceAll('\r', '') };
}
// Says what it was given, byte for byte, and ends as it is told: `say code 3` ends with 3.
fs.writeFileSync(at('say.c'), `#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
#include <shellapi.h>
#endif
static void show(const unsigned char *p) { for (; *p; ++p) printf("%02x", *p); printf("\\n"); }
int main(int c, char **v) {
    if (c > 2 && !strcmp(v[1], "code")) { printf("ending\\n"); return atoi(v[2]); }
    if (c > 1 && !strcmp(v[1], "raw")) { putchar(255); return 0; }
#ifdef _WIN32
    int n; wchar_t **w = CommandLineToArgvW(GetCommandLineW(), &n);
    for (int i = 1; i < n; ++i) { static char u[65536]; WideCharToMultiByte(CP_UTF8, 0, w[i], -1, u, sizeof u, NULL, NULL); show((unsigned char *)u); }
#else
    for (int i = 1; i < c; ++i) show((unsigned char *)v[i]);
#endif
    return 0;
}
`);
const built = run(clang, [at('say.c'), '-o', at('bin/say' + exe), ...(windows ? ['-lshell32'] : [])]);
assert.equal(built.status, 0, built.text);

let turn = 0;
const flags = windows ? ['--fast-dev'] : [];
function build(source, more = flags) {
    const name = `script-${++turn}`;
    fs.writeFileSync(at(name + '.kon'), source);
    const done = run(kon, ['build', at(name + '.kon'), '--shell', '-o', at(name + exe), ...more]);
    return { ...done, program: at(name + exe) };
}
const script = (body, more = '') => `import "std/shell.kon" as sh\nimport "std/text.kon" as text\n${more}
func work(): Result<unit, sh.Failure> {
${body}
    return ok(())
}
func main(): i32 { return sh.finish(work()) }
`;
function good(source, args = [], status = 0) {
    const made = build(source);
    assert.equal(made.status, 0, made.text);
    const done = run(made.program, args);
    assert.equal(done.status, status, done.text);
    return done.text;
}
let refused = 0;
function refuse(what, source, wanted) {
    const made = build(source);
    assert.notEqual(made.status, 0, what);
    assert.match(made.text, wanted, what);
    assert.ok(!fs.existsSync(made.program), what);
    ++refused;
}

// ---- every argument as it is ----
const hex = text => Buffer.from(text).toString('hex');
const odd = ['', ' ', 'two words', '"', '\\', '\\\\"', 'ends in \\', 'a"b c\\"d', "it's", '; rm -rf /', '& calc', '| more', '$(whoami)', '`whoami`', '%PATH%', '^&', '*', '?', '>out.txt', '<in', '!x', '~', '#', 'line\nbreak', '\ttab', 'ấm áp 漢字 🎮', '{}', '[a]', '--', '/c'];
const pass = build(script('    let all = sh.given()\n    var call = sh.command("say").word("--")\n    for i in 0..all.length { call = (take call).file(all[i]) }\n    for line in try call.lines() { print("{line}") }'));
assert.equal(pass.status, 0, pass.text);
const values = odd.filter(text => text && !text.startsWith('-'));
assert.deepEqual(run(pass.program, values).text.trim().split('\n'), ['--', ...values].map(hex));
const each = build(script('    for one in sh.given() {\n        try sh.command("say").option("--set", view one).setting("--name", view one).number(-5).run()\n    }'));
assert.equal(each.status, 0, each.text);
assert.deepEqual(run(each.program, odd).text.split('\n').slice(0, -1), odd.flatMap(text => ['--set', text, '--name=' + text, '-5']).map(hex));
// Random ones, out of what quoting gets wrong.
let seed = 10600n;
const next = n => { seed = BigInt.asUintN(64, seed * 6364136223846793005n + 1442695040888963407n); return Number(seed >> 33n) % n; };
const pieces = ['"', '\\', ' ', '\t', '%', '^', '&', '|', ';', '$', '(', ')', "'", '`', 'a', 'Z', '0', '=', ',', 'é', '漢', '\n'];
let count = 0;
for (let round = 0; round < 12; ++round) {
    const given = Array.from({ length: 40 }, () => 'x' + Array.from({ length: next(14) }, () => pieces[next(pieces.length)]).join(''));
    assert.deepEqual(run(pass.program, given).text.trim().split('\n'), ['--', ...given].map(hex), JSON.stringify(given));
    count += given.length;
}

// ---- data is never an option, and what goes wrong is said ----
const wrong = (body, args, wanted, status = 1) => { const text = good(script(body), args, status); assert.match(text, wanted); ++refused; return text; };
wrong('    let all = sh.given()\n    try sh.command("say").value(all[0]).run()', ['--force'], /kon shell: not started: say: the value "--force" would be read as an option/);
assert.equal(good(script('    let all = sh.given()\n    try sh.command("say").file(all[0]).run()'), ['-rf']).trim(), hex('./-rf'));
wrong('    try sh.command("say").word("code").number(3).run()\n    print("not here")', [], /^ending\nkon shell: say ended with 3\n$/);
wrong('    let text = try sh.command("say").word("code").number(4).output()', [], /ending\n+kon shell: say ended with 4\n$/);
assert.equal(good(script('    let code = try sh.command("say").word("code").number(5).status()\n    print("{code}")')).trim(), 'ending\n5');
wrong('    let text = try sh.command("say").word("raw").output()', [], /what say wrote is not UTF-8 text/);
wrong('    try sh.command("no-such-program").run()', [], /no-such-program is not in any folder of PATH/);
// A program that lies in the current folder is not the one that is meant.
fs.copyFileSync(at('bin/say' + exe), at('here/planted' + exe));
wrong('    try sh.command("planted").run()', [], /planted is not in any folder of PATH/);
assert.equal(good(script('    try sh.command("./planted").word("a").run()')).trim(), hex('a'));
if (windows) {
    fs.writeFileSync(at('bin/batch.cmd'), '@echo %*\r\n');
    wrong('    try sh.command("batch").word("a").run()', [], /batch is a batch file in .*cmd\.exe would read its arguments as text/);
}
wrong('    let text = try sh.read("nothing.txt")', [], /cannot read nothing\.txt/);

// ---- files ----
assert.equal(good(script(`    try sh.makeFolder("made")
    try sh.makeFolder("made")
    try sh.write("made/b.txt", "one\\ntwo\\n")
    try sh.copy("made/b.txt", "made/a.txt")
    try sh.rename("made/a.txt", "made/c.md")
    let all = try sh.files("made")
    print("{all.length}")
    for one in sh.ending(view all, ".md") { print("{one}") }
    let lines = try sh.readLines("made/c.md")
    print("{lines.length} {lines[1]}")
    try sh.remove("made/c.md")
    let left = sh.exists("made/c.md")
    print("{left}")`)).replaceAll('\\', '/').trim(), '2\nmade/c.md\n2 two\nfalse');
wrong('    try sh.rename("made/b.txt", "made/b.txt")', [], /made\/b\.txt is there already/);
wrong('    try sh.remove("made")', [], /made is a folder/);

// ---- refused before it runs ----
const words = /K2-SHELL-001: a word or option of a command has to be written in the script.* at .*script-\d+\.kon:\d+:\d+\nhint: give data with value/s;
refuse('a program name out of data', script('    let all = sh.given()\n    let from_: view str = all[0].sliceBytes(0, all[0].byteLength)\n    try sh.command(from_).run()'), /K2-SHELL-001: the name of a program has to be written in the script/);
refuse('a word out of data', script('    let all = sh.given()\n    let from_: view str = all[0].sliceBytes(0, all[0].byteLength)\n    try sh.command("say").word(from_).run()'), words);
refuse('a word chosen earlier', script('    var name: str = "--a"\n    if sh.given().length > 1 { name = "--b" }\n    try sh.command("say").word(name).run()'), words);
refuse('an option out of data', script('    let all = sh.given()\n    let from_: view str = all[0].sliceBytes(0, all[0].byteLength)\n    try sh.command("say").option(from_, view all[0]).run()'), words);
for (const shell of ['sh', 'bash', 'cmd', 'CMD.EXE', 'powershell', 'pwsh.exe', '/bin/sh', 'C:/Windows/System32/cmd.exe', 'tool.bat', 'x/npm.cmd'])
    refuse(shell, script(`    try sh.command("${shell}").run()`), /K2-SHELL-002: `.*` runs text as commands at .*\nhint: start the program itself/s);
refuse('the system library', script('    sys.commandBegin()\n    var out: List<u8> = list[]\n    let ran = sys.runCommand(true, edit out)', 'import "std/sys.kon" as sys\n'), /K2-SHELL-003: `runCommand` starts programs outside std\/shell\.kon/);
refuse('the process library', script('    var call = process.command("say")\n    let done = process.run(view call)', 'import "std/process.kon" as process\n'), /K2-SHELL-003: `run` starts programs outside std\/shell\.kon/);
refuse('unsafe', script('    unsafe { print("x") }'), /K2-SHELL-003: a script may not use unsafe at/);
refuse('foreign code', script('    unsafe { let done = system("calc") }', 'extern "C" func system(line: *u8): i32\n'), /K2-SHELL-003|K2-/);
const opened = /K2-SHELL-004: a script makes a command with command\(\.\.\.\) and its methods, not from its fields at .*script-\d+\.kon:\d+:\d+/;
refuse('a command made by hand', script('    let own = sh.Command { program: String("cmd"), words: list[], problem: String("") }\n    try own.run()'), opened);
refuse('a field that is set', script('    let all = sh.given()\n    var call = sh.command("say")\n    call.program = text.copy(all[0])\n    try call.run()'), opened);
refuse('a field that is edited', script('    let all = sh.given()\n    var call = sh.command("say")\n    call.words.add(text.copy(all[0]))\n    try call.run()'), opened);
refuse('a field of a command nobody named', script('    var words = sh.command("say").word("a").words\n    print("{words.length}")'), opened);
refuse('a field through a function', script('    var call = sh.command("say")\n    change(edit call)\n    try call.run()', 'func change(call: edit sh.Command) { call.words.clear() }\n'), opened);
refuse('a number where a text belongs', script('    try sh.command("say").value(5).run()'), /K2-TYPE/);
refuse('a text where a number belongs', script('    try sh.command("say").number("5").run()'), /K2-TYPE/);
refuse('a list of files that is a number', script('    let n = 3\n    for one in sh.ending(view n, ".kon") { print("{one}") }'), /K2-/);
refuse('a failure nobody looks at', script('    sh.command("say").run()'), /K2-USE-002: result: `sh\.command\("say"\)\.run\(\)` gives .*script-\d+\.kon:5:/);
refuse('a failure nobody looks at in a branch', script('    if sh.given().length == 0 { sh.remove("x") }'), /K2-USE-002/);
// The rule is the script's own: the same source is an ordinary program without --shell.
fs.writeFileSync(at('plain.kon'), script('    let all = sh.given()\n    let from_: view str = all[0].sliceBytes(0, all[0].byteLength)\n    try sh.command("say").word(from_).run()'));
assert.equal(run(kon, ['check', at('plain.kon')]).status, 0);
assert.notEqual(run(kon, ['check', at('plain.kon'), '--shell']).status, 0);

// The script of the guide.
const guide = /```kon\n([^]*?)```/.exec(fs.readFileSync(path.join(root, 'docs/guide/SHELL.md'), 'utf8').replaceAll('\r', ''))[1];
const tidy = build(guide);
assert.equal(tidy.status, 0, tidy.text);
assert.match(run(tidy.program).text, /usage: kon shell tidy\.kon TAG/);

fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(`kon shell scripts: ${values.length + odd.length} odd and ${count} random arguments arrive as they are; ${refused} wrong scripts and commands refused: PASS`);
