'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert([4, 5].includes(process.argv.length), 'usage: node prod1_debug.js KON CLANG [NDK_CLANG]');
const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/prod1-'));
const pdbutil = path.join(path.dirname(clang), 'llvm-pdbutil.exe');
function run(command, args, expected = 0) {
    const result = spawnSync(command, args, { cwd: work, encoding: 'utf8', timeout: 120000,
        env: { ...process.env, KON_CC: clang }, maxBuffer: 32 << 20, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, expected, result.stdout + result.stderr);
    assert.doesNotMatch(result.stderr, /invalid debug info|ignoring debug info|broken debug info/i);
    assert.doesNotMatch(result.stderr + result.stdout, /-Xlinker .*unused/);
    return result.stdout;
}

const source = path.join(work, 'score.kon');
fs.writeFileSync(source, `func score(input: i32): i32 {
    let points: i32 = input + 17
    return points
}
func main(): i32 {
    return score(25) - 42
}
`);
function verifyDwarf(dwarf, output) {
    assert.match(run(dwarf, ['--verify', output]), /No errors\./);
    const info = run(dwarf, ['--debug-info', '--debug-line', output]);
    assert.match(info, /DW_AT_name\s+\("score"\)/);
    assert.match(info, /DW_AT_name\s+\("points"\)/);
    assert.match(info, /0x[0-9a-f]+\s+3\s+12\s+1\s/);
}

if (process.platform === 'linux') {
    // Resolve the versioned clang symlink to use its matching LLVM tools.
    const dwarf = path.join(path.dirname(fs.realpathSync(clang)), 'llvm-dwarfdump');
    const output = path.join(work, 'score');
    run(kon, ['build', source, '--target', 'linux-x86_64', '-o', output]);
    run(output, []);
    verifyDwarf(dwarf, output);
    console.log('Linux native execution and DWARF passed');
    return;
}

for (const [name, flags] of [['short', ['-g']], ['long', ['--debug-info']], ['dev', []],
    ['release', ['--release']], ['explicit', ['--release', '-g']]]) {
    const exe = path.join(work, name + '.exe');
    run(kon, ['build', source, '-o', exe, ...flags]);
    run(exe, []);
    const pdb = exe + '.pdb';
    if (name === 'release') {
        assert(!fs.existsSync(pdb));
        continue;
    }
    assert(fs.existsSync(pdb), pdb);
    const dump = run(pdbutil, ['dump', '-symbols', '-l', pdb]);
    assert(dump.replaceAll('\\', '/').split(/\r?\n/).some(line =>
        line.startsWith(source.replaceAll('\\', '/') + ' (')), 'source path');
    if (name === 'dev') {
        const headers = run(path.join(path.dirname(clang), 'llvm-readobj.exe'), ['--coff-debug-directory', exe]);
        const embedded = headers.match(/PDBFileName: ([^\r\n]+)/)?.[1];
        assert.equal(path.normalize(embedded), pdb);
        // LLVM-MinGW LLDB needs an explicit symbol load for CodeView.
        const debuggerOutput = run(path.join(path.dirname(clang), 'lldb.exe'), ['--batch',
            '-o', 'target symbols add "' + embedded.replaceAll('\\', '/') + '"',
            '-o', 'breakpoint set --file score.kon --line 3', '-o', 'run',
            '-o', 'frame variable points', '-o', 'continue', exe]);
        assert.match(debuggerOutput, /score at score\.kon:3/);
        assert.match(debuggerOutput, /points = 42/);
        assert.match(debuggerOutput, /exited with status = 0/);
    }
    if (name !== 'explicit') {
        assert.match(dump, /S_[LG]PROC32 .*?`score`/);
        assert.match(dump, /S_LOCAL .*?`points`/);
        assert.match(dump, /score\.kon[^\n]*\n[^\n]*entries[^\n]*\n[^\n]*\b2 [0-9A-Fa-f]+/);
    }
    console.log(name, 'PDB passed');
}
run(kon, ['build', source, '-g', '--debug-info'], 2);

const repeated = path.join(work, 'dev.exe');
const original = fs.readFileSync(repeated);
run(kon, ['build', source, '-o', repeated]);
assert(original.equals(fs.readFileSync(repeated)), 'debug PE changed across processes');
const occupied = path.join(work, '.kon-symbols-dev.exe');
fs.mkdirSync(occupied);
const sentinel = path.join(occupied, 'link.o');
fs.writeFileSync(sentinel, 'another build');
run(kon, ['build', source, '-o', repeated]);
run(repeated, []);
assert(original.equals(fs.readFileSync(repeated)), 'occupied symbol directory changed debug PE');
assert.equal(fs.readFileSync(sentinel, 'utf8'), 'another build');
assert.deepEqual(fs.readdirSync(occupied), ['link.o']);
console.log('repeatable debug PE and occupied directory fallback passed');

const section = path.join(work, 'section.kon');
const placed = path.join(work, 'section.exe');
fs.writeFileSync(section, '@section(".text.score")\n' + fs.readFileSync(source, 'utf8'));
for (const flags of [['-g'], ['--release', '-g'], ['--release']]) {
    run(kon, ['build', section, '-o', placed, ...flags]);
    run(placed, []);
}
console.log('section placement with and without debug metadata passed');

// Debug linker flags must not leak into the separate C compile or its cache key.
const helper = path.join(work, 'helper.c');
fs.writeFileSync(helper, 'int helper(void) { return 42; }\n');
run(kon, ['build', source, '-o', path.join(work, 'linked.exe'), '--link', helper]);

// Keep the generated method's origin distinct from the struct declaration.
const point = path.join(work, 'point.kon');
const derived = path.join(work, 'point.exe');
fs.writeFileSync(point, fs.readFileSync(path.join(__dirname, 'fixtures/derive-a7/point.kon'), 'utf8')
    .replace('Show, Order)', 'Show,\n    Order)'));
run(kon, ['build', point, '-o', derived]);
const frames = run(path.join(path.dirname(clang), 'lldb.exe'), ['--batch',
    '-o', 'target symbols add "' + derived.replaceAll('\\', '/') + '.pdb"',
    '-o', 'breakpoint set --name compare', '-o', 'run', '-o', 'bt', '-o', 'continue', derived]);
assert.match(frames, /frame #0: .*compare at point\.kon:2\b/);
assert.match(frames, /frame #1: .*main at point\.kon:10\b/);
assert.match(frames, /exited with status = 0/);
console.log('derive Order and caller locations passed');

if (process.argv[4]) {
    const ndk = path.resolve(process.argv[4]);
    const dwarf = path.join(path.dirname(ndk), 'llvm-dwarfdump.exe');
    assert(process.env.KON_WASI_SYSROOT && process.env.KON_WASI_BUILTINS, 'configure WASI SDK first');
    const targets = ['android-aarch64', 'wasm32-wasi'];
    if (process.env.KON_LINUX_SYSROOT) targets.push('linux-x86_64');
    for (const target of targets) {
        const output = path.join(work, target + (target === 'wasm32-wasi' ? '.wasm' : '.elf'));
        const result = spawnSync(kon, ['build', source, '--target', target, '-o', output],
            { cwd: work, encoding: 'utf8', timeout: 120000,
                env: { ...process.env, KON_CC: target === 'linux-x86_64' ? clang : ndk } });
        assert.ifError(result.error);
        assert.equal(result.status, 0, result.stdout + result.stderr);
        verifyDwarf(dwarf, output);
        if (target === 'linux-x86_64') {
            const symbols = run(path.join(path.dirname(clang), 'lldb.exe'), ['--batch',
                '-o', 'breakpoint set --file score.kon --line 3', '-o', 'image lookup -v -n score', output]);
            assert.match(symbols, /Breakpoint 1: where = .*score .* at score\.kon:3:12/);
            assert.match(symbols, /name = "points", type = "i32"/);
        }
        console.log(target, 'DWARF passed');
    }
}
