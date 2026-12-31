'use strict';
// Spec 26.49: `kon build --prove` makes an image only when z3 proves every promise the program makes as its functions
// return (@ensures, and the exit @invariant).
//  1. accepted: a program and a library are proved, and the image is the one a build without --prove makes, in the four
//     kinds of build; `kon check --prove` answers without an image;
//  2. refused, never "proved", and no image made or replaced: a false promise, one z3 cannot settle, one no input can
//     test, one no return checks, a function the prover does not read, no z3, a false promise in an imported file;
//  3. a sidecar's invariant is only a suggestion: one made for another source helps, and none can make a false
//     promise pass;
//  4. contracts of generic functions and of methods of generic structs trap in every build (once they were dropped).
// usage: node v2/compiler/tests/prove_build.js KON CLANG Z3
// spec: 26.49/kon-build-file-prove-and-kon-check, 26.49/what-is-proved, 26.49/what-is-never-called-proved
// spec: 26.49/a-promise-that-is-false-the-message, 26.49/one-z3-neither-proves-nor-refutes-unknown
// spec: 26.49/one-that-nothing-can-test-vacuous-the, 26.49/a-function-the-prover-does-not-read
// spec: 26.49/a-promise-of-a-generic-function-the, 26.49/prove-works-for-windows-x86-64-on
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const [konArg, clangArg, z3Arg] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/prove_build.js KON CLANG Z3');
if (process.platform !== 'win32') {
    console.log('prove-build: --prove is for windows-x86_64 on Windows: SKIP');
    process.exit(0);
}
const kon = path.resolve(konArg);
const root = path.resolve(__dirname, '../../..');
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/prove_build');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(process.env.KON_TEST_DIR || path.join(root, 'target'), 'prove-build-'));
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_Z3: path.resolve(z3Arg) };

function run(program, args, more = {}) {
    return new Promise((done, fail) => {
        execFile(program, args, { cwd: work, env: { ...env, ...more }, timeout: 600000, maxBuffer: 64 << 20, windowsHide: true }, (error, stdout, stderr) => {
            if (error && typeof error.code !== 'number') { fail(error); return; }
            done({ status: error ? error.code : 0, text: stdout + stderr });
        });
    });
}
const read = name => fs.readFileSync(path.join(fixtures, name), 'utf8').replace(/\r\n/g, '\n');
let made = 0;
function write(text, name) {
    const file = name || `p${made++}.kon`;
    fs.writeFileSync(path.join(work, file), text);
    return file;
}
// Refused: exit code 4, one K2-PROVE-001 line per function in `functions`, and an older image left as it was.
async function refused(text, functions, words, more = {}, flags = []) {
    const file = write(text);
    const exe = file.replace('.kon', '.exe');
    fs.writeFileSync(path.join(work, exe), 'older');
    const r = await run(kon, ['build', file, '-o', exe, '--prove', ...flags], more);
    assert.equal(r.status, 4, `${file} must be refused: ${r.text}`);
    const named = [...r.text.matchAll(/K2-PROVE-001: what (\w+) promises/g)].map(m => m[1]);
    assert.deepEqual(named.sort(), [...functions].sort(), r.text);
    for (const word of words) assert.ok(r.text.includes(word), `${file}: "${word}" expected in ${r.text}`);
    assert.equal(fs.readFileSync(path.join(work, exe), 'utf8'), 'older', 'no image is made');
}
const main = 'func main() { }\n';

const tests = [];
const kinds = { O0: [], 'fast-dev': ['--fast-dev'], 'kon-opt': ['--kon-opt'], release: ['--release'] };
for (const [kind, flags] of Object.entries(kinds)) tests.push(async () => {
    // The same output name in two folders: a debug build writes its name into the image.
    const images = [];
    for (const prove of [false, true]) {
        const dir = `${kind}-${prove}`;
        fs.mkdirSync(path.join(work, dir));
        const r = await run(kon, ['build', 'good.kon', '-o', `${dir}/good.exe`, ...flags, ...(prove ? ['--prove'] : [])]);
        assert.equal(r.status, 0, r.text);
        if (prove) assert.ok(r.text.includes('K2-PROVE: 9 of 9 functions that promise something proved'), r.text);
        const ran = await run(path.join(work, dir, 'good.exe'), []);
        assert.equal(ran.status, 0, ran.text);
        assert.equal(ran.text.trim(), '3 2 5 4 2 4 3 7');
        images.push(fs.readFileSync(path.join(work, dir, 'good.exe')));
    }
    if (kind !== 'O0') assert.ok(images[0].equals(images[1]), `${kind}: --prove changes no byte of the image`);
});
tests.push(async () => {
    const r = await run(kon, ['check', 'good.kon', '--prove']);
    assert.equal(r.status, 0, r.text);
    assert.ok(r.text.includes('9 of 9'), r.text);
    const plain = await run(kon, ['check', 'good.kon']);
    assert.ok(!plain.text.includes('K2-PROVE'), plain.text);
});
tests.push(async () => {
    write(read('library.kon'), 'library.kon');
    const r = await run(kon, ['build', 'library.kon', '--shared', '-o', 'library.dll', '--prove']);
    assert.equal(r.status, 0, r.text);
    assert.ok(r.text.includes('1 of 1') && fs.existsSync(path.join(work, 'library.dll')), r.text);
});
// Spec 26.114: of a `@cached` function the body is proved, and the image keeps its store.
const cached = sign => `@cached(4)\n@requires(n < 1000)\n@ensures(r => r ${sign} n)\nfunc grow(n: u64): u64 { return n * 3 }\nfunc main() {\n    print(grow(2))\n    print(grow(2))\n}\n`;
tests.push(async () => {
    const file = write(cached('>='));
    const r = await run(kon, ['build', file, '-o', 'cached.exe', '--kon-opt', '--prove'], { KON_SAVE_IR: path.join(work, 'cached.ll') });
    assert.equal(r.status, 0, r.text);
    assert.ok(r.text.includes('1 of 1') && /^@f\d+\.store = /m.test(fs.readFileSync(path.join(work, 'cached.ll'), 'utf8')), r.text);
    assert.equal((await run(path.join(work, 'cached.exe'), [])).text.replace(/\r/g, ''), '6\n6\n');
});
tests.push(() => refused(cached('>'), ['grow'], ['false for n = 0', '0 of 1'], {}, ['--kon-opt']));
const good = read('good.kon');
const change = (from, to) => { assert.ok(good.includes(from), from); return good.replace(from, to); };
tests.push(() => refused(change('    if x > hi { return hi }\n', ''), ['clamp'], ['false for', 'hi = ', '8 of 9'], {}, ['--release']));
tests.push(() => refused(change('found += 1', 'found += 2'), ['odds'], ['8 of 9']));
tests.push(() => refused(change('return n / 2', 'return n / 2 + 1'), ['half', 'half'], ['false for', '7 of 9']));
tests.push(() => refused(change('self.n += 1', 'self.n += 2'), ['bump'], ['false for']));
tests.push(() => refused(change('self.high = self.high + by', 'self.low = self.high + by'), ['widen'], ['false for']));
// The file named is the one the promise stands in, and a narrower request in the environment changes nothing.
tests.push(() => {
    write(read('bad_helper.kon'), 'bad_helper.kon');
    return refused(change('helper.kon', 'bad_helper.kon'), ['above', 'next'], ['bad_helper.kon:3', 'false for', 'no run of the function'], { KON_AI_PROVE_FUNCTION: 'clamp', KON_AI_PROVE_SOURCE: 'good.kon' });
});
tests.push(() => refused(good, ['above', 'bump', 'clamp', 'count', 'half', 'half', 'next', 'odds', 'widen'], ['z3 did not run', '0 of 9'], { KON_Z3: path.join(work, 'no-z3.exe') }));
tests.push(() => refused(read('loop.kon'), ['triangle'], ['z3 found no proof', '0 of 1']));
// False for a = 123456789, which z3 does not find in the time it has.
tests.push(() => refused('@requires(a < 4294967291)\n@ensures(r => r != 2100253896)\nfunc mixed(a: u64): u64 {\n' +
    '    let b = (a * a + 7) % 4294967291\n    let c = (b * b + 7) % 4294967291\n    let d = (c * c + 7) % 4294967291\n' +
    '    return (d * d + 7) % 4294967291\n}\n' + main, ['mixed'], ['timeout', '0 of 1']));
tests.push(() => refused('@section(".own")\n@ensures(r => r == n)\nfunc apart(n: u64): u64 { return n }\n' + main, ['apart'], ['unsupported', '0 of 1']));
tests.push(() => refused('@requires(n > 5 && n < 3)\n@ensures(r => r == 99)\nfunc never(n: u64): u64 { return n }\n' + main, ['never'], ['vacuous']));
tests.push(() => refused('@ensures(r => r == 99)\nfunc spins(n: u64): u64 {\n    while true { }\n    return n\n}\n' + main, ['spins'], ['no run of the function']));
tests.push(async () => {
    // A generic function without an instance is named, and holds up nothing: no image can contain it.
    const file = write('@ensures(r => r == 99)\nfunc unused<T>(tag: T, n: u64): u64 where T: Copy { return n }\n' + main);
    const r = await run(kon, ['build', file, '-o', 'unused.exe', '--prove']);
    assert.equal(r.status, 0, r.text);
    assert.ok(/generic function unused at .*:\d+ is not proved/.test(r.text) && r.text.includes('0 of 0'), r.text);
});
tests.push(async () => {
    // A program that does not compile says so as it always did.
    const file = write('func main() { let x: u8 = "a" }\n');
    const r = await run(kon, ['build', file, '-o', 'wrong.exe', '--prove']);
    assert.notEqual(r.status, 0);
    assert.ok(r.text.includes('K2-TYPE-002') && !r.text.includes('K2-PROVE'), r.text);
    const linux = await run(kon, ['build', 'good.kon', '-o', 'linux', '--target', 'linux-x86_64', '--prove']);
    assert.equal(linux.status, 2, linux.text);
    assert.ok(linux.text.includes('K2-PROVE: --prove works for windows-x86_64'), linux.text);
});
tests.push(async () => {
    const dir = path.join(work, 'side');
    fs.mkdirSync(dir);
    const file = 'side/loop.kon';
    fs.writeFileSync(path.join(work, file), read('loop.kon'));
    fs.writeFileSync(path.join(work, 'loop.json'), read('loop.json'));
    const wrote = await run(kon, ['ai-prove', file, 'triangle', '--spec', 'loop.json', '--write']);
    assert.equal(wrote.status, 0, wrote.text);
    const build = async (text, status, word) => {
        fs.writeFileSync(path.join(work, file), text);
        const r = await run(kon, ['build', file, '-o', 'side.exe', '--prove']);
        assert.equal(r.status, status, r.text);
        assert.ok(r.text.includes(word), r.text);
    };
    await build(read('loop.kon'), 0, '1 of 1');
    // Another source than the sidecar was made for: proved again with its invariant.
    await build(read('loop.kon').replace('n < 1000', 'n < 900'), 0, '1 of 1');
    // The sidecar says "proved" of a function that now is not.
    await build(read('loop.kon').replace('return sum', 'return sum + 1'), 4, '0 of 1');
});
for (const which of [1, 2, 3]) tests.push(async () => {
    const file = write(read('generic.kon').replace('which: u64 = 0', `which: u64 = ${which}`));
    const line = [0, 3, 5, 10][which];
    for (const [kind, flags] of Object.entries(kinds)) {
        const exe = `generic${which}-${kind}.exe`;
        const r = await run(kon, ['build', file, '-o', exe, ...flags]);
        assert.equal(r.status, 0, r.text);
        const ran = await run(path.join(work, exe), []);
        assert.notEqual(ran.status, 0, `${kind}: contract ${which} of a generic must trap`);
        assert.ok(!ran.text.includes('end'), ran.text);
        if (kind !== 'release') assert.ok(ran.text.includes(`assertion failed at`) && ran.text.includes(`${file}:${line}`), ran.text);
    }
});

async function all() {
    write(good, 'good.kon');
    write(read('helper.kon'), 'helper.kon');
    let next = 0;
    const failures = [];
    const worker = async () => {
        while (next < tests.length) {
            const test = tests[next++];
            try { await test(); } catch (error) { failures.push(error); console.error(error); }
        }
    };
    await Promise.all([worker(), worker(), worker()]);
    assert.equal(failures.length, 0, `${failures.length} of ${tests.length} parts failed`);
    fs.rmSync(work, { recursive: true, force: true });
    console.log(`prove-build: 9 promises proved in 4 kinds of build with the same images, a library, check --prove; ${tests.length - 12} refusals and notes pinned; sidecars only suggest; generic contracts trap in 4 builds: PASS`);
}
all().catch(error => { console.error(error); process.exit(1); });
