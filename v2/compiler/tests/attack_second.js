'use strict';
// Pins the fixes for the second attack, 2026-12-20 (docs/v3/security/attack-2026-12-20, findings H to L): self-borrows
// are refused, std/args and the text and path helpers keep taint, std/net handles cannot be forged or closed twice,
// a lock cannot hold a borrow, and a thread that locks what it already holds stops with a reason instead of hanging.
// The programs next to the fixes that must stay legal still build and print the right output.
// usage: node v2/compiler/tests/attack_second.js KON CLANG
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: attack_second.js KON CLANG');
const env = { ...process.env, KON_CC: clang };
const work = fs.mkdtempSync(path.join(root, 'target/attack-second-'));
function run(exe, args, cwd = root, timeout = 180000) {
    const result = spawnSync(exe, args, { cwd, env, encoding: 'utf8', timeout, windowsHide: true });
    assert.ifError(result.error);
    return { status: result.status, text: (result.stdout + result.stderr).replace(/\r\n/g, '\n') };
}
const attack = path.join(root, 'docs/v3/security/attack-2026-12-20');
const pinned = path.join(root, 'v2/ownership/tests/attack2');
let count = 0;

// H and I: a value may not hold a borrow of its own storage, directly, through an edit parameter, a local edit
// binding, a method, a closure, a call result, or an element of the same array.
const selfBorrows = [
    ...fs.readdirSync(attack).filter(n => /^self-.*\.kon$/.test(n)).map(n => path.join(attack, n)),
    ...fs.readdirSync(pinned).filter(n => n.startsWith('reject-')).map(n => path.join(pinned, n)),
];
for (const file of selfBorrows) {
    const result = run(kon, ['check', file]);
    assert.equal(result.status, 4, `${file} must be rejected: ${result.text}`);
    assert.match(result.text, /K2-BORROW-004: .*(would borrow from .* a part of|a value holding a borrow of its own storage)/, `${file}: ${result.text}`);
    count++;
}

// J: taint survives the library's own functions. Each case turns the tainted `p` into `t`, which reaches a file write.
const taintCases = {
    copy: 'let t = text.copy(view p)',
    trim: 'let t = text.trim(view p)',
    lower: 'let t = text.toLowerAscii(view p)',
    upper: 'let t = text.toUpperAscii(view p)',
    substring: 'let t = text.substring(view p, 0, 1).unwrap()',
    split: 'let sep = text.of(",")\n    let parts = text.split(view p, view sep)\n    let t = text.copy(view parts[0])',
    lines: 'let parts = text.lines(view p)\n    let t = text.copy(view parts[0])',
    join: 'var ps: List<String> = list[]\n    ps.add(text.copy(view p))\n    let sep = text.of(",")\n    let t = text.join(view ps, view sep)',
    replaceValue: 'let a = text.of("a")\n    let b = text.of("b")\n    let t = text.replace(view p, view a, view b)',
    replaceWith: 'let c = text.of("clean")\n    let a = text.of("c")\n    let t = text.replace(view c, view a, view p)',
    bytes: 'let bs = text.toBytes(view p)\n    let t = text.fromBytes(view bs).unwrap()',
    pathJoin: 'let x = text.of("x")\n    let t = path.join(view x, view p)',
    baseName: 'let t = path.baseName(view p)',
    parent: 'let t = path.parent(view p)',
    extension: 'let t = path.extension(view p)',
    stem: 'let t = path.stem(view p)',
    forLoop: 'let sep = text.of(",")\n    let parts = text.split(view p, view sep)\n    var t = text.empty()\n    for part in parts { t = text.copy(view part) }',
    match: 'let o = text.substring(view p, 0, 1)\n    var t = text.empty()\n    match take o {\n        some(v) => { t = take v }\n        none => { }\n    }',
    interpolation: 'let t = "{p}"',
    argsParse: 'var l: List<String> = list[]\n    l.add(text.copy(view p))\n    let a = args.parse(view l)\n    let t = a.positional(0).unwrap()',
    argsRead: 'let a = args.read()\n    let t = a.valueOr("f", "x")',
};
function taintProgram(body, sanitize) {
    const clean = sanitize ? '@sanitize\nfunc clean(value: view String): String { return text.of("safe") }\n' : '';
    const use = sanitize ? 'let u = clean(view t)\n    let r = text.writeFileAt(view u, view u)' : 'let r = text.writeFileAt(view t, view t)';
    return `import "std/text.kon" as text\nimport "std/path.kon" as path\nimport "std/args.kon" as args\n${clean}` +
        `func main(): i32 {\n    let p = text.argument(1).unwrap()\n    ${body}\n    ${use}\n    return 0\n}\n`;
}
function taintBuild(name, source) {
    const file = path.join(work, `taint-${name}.kon`);
    fs.writeFileSync(file, source);
    return run(kon, ['build', file, '-o', path.join(work, 'taint.exe'), '--strict-taint']);
}
const taintFiles = fs.readdirSync(attack).filter(n => /^taint-[1-9].*\.kon$/.test(n))
    .concat(['taint-0-control-reported.kon']).map(n => path.join(attack, n))
    .concat(fs.readdirSync(pinned).filter(n => n.startsWith('taint-')).map(n => path.join(pinned, n)));
for (const file of taintFiles) {
    const result = run(kon, ['build', file, '-o', path.join(work, 'taint.exe'), '--strict-taint']);
    assert.notEqual(result.status, 0, `${file}: ${result.text}`);
    assert.match(result.text, /K2-TAINT-001:/, `${file}: ${result.text}`);
    count++;
}
for (const [name, body] of Object.entries(taintCases)) {
    const result = taintBuild(name, taintProgram(body, false));
    assert.notEqual(result.status, 0, `${name}: ${result.text}`);
    assert.match(result.text, /K2-TAINT-001:/, `${name}: ${result.text}`);
    count++;
}
// Controls: a fixed path, and the same flow through a @sanitize function, build.
for (const [name, source] of [['fixed', taintProgram('let t = text.of("fixed")', false).replace('let p = text.argument(1).unwrap()\n    ', '')],
    ['sanitized', taintProgram(taintCases.trim, true)]]) {
    const result = taintBuild(name, source);
    assert.equal(result.status, 0, `${name}: ${result.text}`);
    assert.doesNotMatch(result.text, /K2-TAINT/, `${name}: ${result.text}`);
    count++;
}

// K: std/net handles are opaque (spec 26.32).
for (const name of ['handle-1-net-forged.kon', 'handle-2-net-double-close.kon']) {
    const result = run(kon, ['check', path.join(attack, name)]);
    assert.equal(result.status, 3, `${name}: ${result.text}`);
    assert.match(result.text, /this field belongs to an opaque struct/, `${name}: ${result.text}`);
    count++;
}

// L: a lock cannot hold a borrow; check and build agree.
for (const name of ['mutex-1-view-build-crash.kon', 'mutex-2-store-build-crash.kon']) {
    for (const command of ['check', 'build']) {
        const args = command === 'check' ? ['check', path.join(attack, name)] : ['build', path.join(attack, name), '-o', path.join(work, 'mutex.exe')];
        const result = run(kon, args);
        assert.equal(result.status, 3, `${command} ${name}: ${result.text}`);
        assert.match(result.text, /a Mutex or RwLock cannot hold a borrow/, `${command} ${name}: ${result.text}`);
        count++;
    }
}

// Owner question 2: `@noalloc` on a generic function binds to its instances and is enforced there.
{
    let result = run(kon, ['check', path.join(pinned, 'attr-noalloc-generic.kon')])
    assert.equal(result.status, 0, result.text)
    result = run(kon, ['check', path.join(pinned, 'attr-noalloc-generic-allocates.kon')])
    assert.notEqual(result.status, 0, result.text)
    assert.match(result.text, /K2-EFFECT-001: @noalloc function grow reaches heap allocation/, result.text)
    count += 2
}

// Built and run: the controls, legal neighbours of the fixes, and the runtime's same-thread lock traps.
const programs = [
    [path.join(attack, 'mutex-0-control-builds.kon'), 0, '7\n'],
    [path.join(pinned, 'accept-struct-borrows.kon'), 0, 'first\nsecond\nfirst\nfirst\n2\n'],
    [path.join(pinned, 'accept-lock-struct.kon'), 0, '2\n3 3\nok\n'],
    [path.join(pinned, 'accept-net-close-twice.kon'), 0, 'true false true\n'],
    [path.join(pinned, 'trap-mutex-twice.kon'), 'trap', /Kon runtime: Mutex locked twice by the same thread/],
    [path.join(pinned, 'trap-rwlock-write-after-read.kon'), 'trap', /Kon runtime: RwLock write-locked while the same thread holds a read guard/],
];
for (const [file, expected, output] of programs) {
    const name = path.basename(file, '.kon');
    const exe = path.join(work, name + '.exe');
    const links = name.includes('-net-') && process.platform === 'win32' ? ['--link', 'v2/lib/net.c', '-lws2_32'] : (name.includes('-net-') ? ['--link', 'v2/lib/net.c'] : []);
    let result = run(kon, ['build', file, '-o', exe, ...links]);
    assert.equal(result.status, 0, `${name}: ${result.text}`);
    result = run(exe, [], work, 30000);
    if (expected === 'trap') {
        assert.notEqual(result.status, 0, `${name}: ${result.text}`);
        assert.match(result.text, output, name);
    } else {
        assert.equal(result.status, expected, `${name}: ${result.text}`);
        assert.equal(result.text, output, name);
    }
    count++;
}
fs.rmSync(work, { recursive: true, force: true });
console.log(`attack second: ${selfBorrows.length} self-borrows refused, ${taintFiles.length + Object.keys(taintCases).length} taint flows caught, ` +
    `handles opaque, locks refuse borrows, ${programs.length} programs run (${count} checks)`);
