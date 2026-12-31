'use strict';
// Spec 26.67: `kon pkg prove` writes package.proof only when everything a package promises is proved, and
// `kon pkg verify` proves it again from the cache alone, so nothing an author writes there is taken on trust.
// The launcher is packed here with the compiler it is given and no clang: proving links nothing.
// usage: node v2/dist/package_proof_test.js KON CLANG Z3
// spec: 26.67/proved-is-for-whatever-the-function-is, 26.67/kon-pkg-prove, 26.67/kon-pkg-verify
// spec: 26.67/it-was-made-for-this-package-source, 26.67/the-package-proved-again-on-this-machine
// spec: 26.67/a-machine-without-z3-proves-nothing-and, 26.67/what-helps-the-solver-goes-with-the
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [konArg, clangArg, z3Arg] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/dist/package_proof_test.js KON CLANG Z3');
if (process.platform !== 'win32') {
    console.log('package-proof: --prove is for windows-x86_64 on Windows: SKIP');
    process.exit(0);
}
const root = path.resolve(__dirname, '../..');
const [kon, clang, z3] = [konArg, clangArg, z3Arg].map(p => path.resolve(p));
const target = process.env.KON_TEST_DIR || path.join(root, 'target');
fs.mkdirSync(target, { recursive: true });
const top = fs.mkdtempSync(path.join(target, 'package proof '));
const start = (program, args, options) => {
    const done = spawnSync(program, args, { encoding: 'utf8', timeout: 600000, maxBuffer: 64 << 20, windowsHide: true, ...options });
    assert.ifError(done.error);
    return { status: done.status, said: (done.stdout + done.stderr).replace(/\r\n/g, '\n') };
};
const must = (program, args, options) => {
    const done = start(program, args, options);
    assert.equal(done.status, 0, `${program} ${args.join(' ')}: ${done.said}`);
};

// ---- the launcher ----
const launcher = path.join(top, 'kon.exe');
{
    const work = path.join(top, 'pack');
    fs.mkdirSync(work);
    // A planted fault (verify_mutants.js) stands in a copy of the sources.
    const copy = path.join(target, 'v2');
    const v2 = process.env.KON_TEST_DIR && fs.existsSync(copy) ? copy : path.join(root, 'v2');
    const files = fs.readdirSync(path.dirname(kon)).filter(n => /^kon-[a-z]+\.a$/.test(n)).map(n => ['bin/' + n, path.join(path.dirname(kon), n)]);
    files.push(['bin/kon.exe', kon]);
    // The library beside the compiler, or this tree's.
    const std = fs.existsSync(path.join(path.dirname(kon), 'std')) ? path.join(path.dirname(kon), 'std') : path.join(root, 'v2/lib');
    for (const n of fs.readdirSync(std)) if (n.endsWith('.kon') && !n.endsWith('_test.kon')) files.push(['std/' + n, path.join(std, n)]);
    const parts = [];
    for (const [name, from] of files) {
        const data = fs.readFileSync(from), bytes = Buffer.from(name), head = Buffer.alloc(12 + bytes.length);
        head.writeUInt32LE(bytes.length, 0);
        bytes.copy(head, 4);
        head.writeBigUInt64LE(BigInt(data.length), 4 + bytes.length);
        parts.push(head, data);
    }
    fs.writeFileSync(path.join(work, 'files.bin'), Buffer.concat(parts));
    must(kon, ['build', path.join(v2, 'dist/kon.kon'), '-o', path.join(work, 'bare.exe'), '--link', path.join(v2, 'dist/kon_dist.c'),
        path.join(v2, 'lib/sys.c'), '-lcabinet', '-lshell32'], { env: { ...process.env, KON_CC: clang } });
    must(clang, ['-O1', path.join(__dirname, 'pack.c'), '-o', path.join(work, 'pack.exe'), '-lcabinet'], {});
    must(path.join(work, 'pack.exe'), [path.join(work, 'bare.exe'), path.join(work, 'files.bin'), launcher], {});
}
const data = path.join(top, 'data');
const system = process.env.SystemRoot;
const env = { SystemRoot: system, PATH: path.join(system, 'System32'), LOCALAPPDATA: data, TEMP: top, TMP: top, KON_Z3: z3 };
fs.mkdirSync(data);
const run = (where, args, more = {}) => start(launcher, args.split(' '), { cwd: path.join(top, where), env: { ...env, ...more } });
const file = name => path.join(top, name);
const read = name => fs.readFileSync(file(name), 'utf8');
const has = name => fs.existsSync(file(name));
function write(name, text) {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), text);
}
function good(where, args, ...words) {
    const done = run(where, args);
    assert.equal(done.status, 0, `${args}: ${done.said}`);
    for (const word of words) assert.ok(done.said.includes(word), `${args}: no "${word}" in ${done.said}`);
    return done.said;
}
function bad(where, args, status, words, more) {
    const done = run(where, args, more);
    assert.equal(done.status, status, `${args}: exit ${done.status}: ${done.said}`);
    for (const word of words) assert.ok(done.said.includes(word), `${args}: no "${word}" in ${done.said}`);
    return done.said;
}
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
// The hash of the promises, as the author of a forged file would compute it.
const contracts = proof => sha(proof.slice(proof.indexOf('\n\n') + 1));
const forged = proof => proof.replace(/^contracts .*$/m, 'contracts ' + contracts(proof));
let checks = 0;
const only = process.env.KON_TEST_ONLY;
function check(name, test) {
    try { test(); } catch (error) {
        console.error(`FAIL ${name}`);
        throw error;
    }
    checks++;
    if (only) console.log('ok', name);
}
const manifest = (name, more = '') => write(`${name}/kon.toml`, `[package]\nname = "${name}"\nversion = "0.1.0"\n${more}`);

// ---- the packages ----
const math = `// Numbers.
@requires(lo <= hi)
@ensures(r => r >= lo && r <= hi) // held between the two
pub func clamp(x: i32, lo: i32, hi: i32): i32 {
    if x < lo { return lo }
    if x > hi { return hi }
    return x
}
@ensures(r => r <= n)
pub func least<T>(n: u64, x: T): u64 {
    if n > 3 { return 3 }
    return n
}
@ensures(r => r <= n)
pub func most<T>(n: u64, x: T): u64 {
    return n
}
pub func plain(n: u64): u64 { return most(n, true) }
@invariant(self.n <= 9)
pub struct Bag {
    n: u8
    pub func cap(edit self) { if self.n > 3 { self.n = 3 } }
}
pub struct Box2<T> {
    n: u8
    x: T
    @ensures(self.n == 0)
    pub func clear(edit self) { self.n = 0 }
}
`;
const claims = [
    'proved math.kon clamp\n    @requires(lo <= hi) @ensures(r => r >= lo && r <= hi) pub func clamp(x: i32, lo: i32, hi: i32): i32\n',
    'open math.kon least\n    @ensures(r => r <= n) pub func least<T>(n: u64, x: T): u64\n',
    'instances math.kon most\n    @ensures(r => r <= n) pub func most<T>(n: u64, x: T): u64\n',
    'proved math.kon Bag.cap\n    @invariant(self.n <= 9) pub struct Bag pub func cap(edit self)\n',
];
manifest('math');
write('math/src/math.kon', math);
// What is the package's own program, and not for others, is not in the proof: this would not even compile there.
write('math/src/main.kon', 'import "../build/deps/none/none.kon" as none_\nfunc main() { }\n');

check('prove writes what is proved, and the same bytes again', () => {
    good('math', 'pkg prove', 'package.proof written');
    const proof = read('math/package.proof');
    let at = 0;
    for (const claim of claims) {
        const found = proof.indexOf('\n' + claim, at);
        assert.ok(found >= at, `${claim} is not in its place in\n${proof}`);
        at = found + 1;
    }
    assert.match(proof, /^package math 0\.1\.0\nsource [0-9a-f]{64}\ncontracts [0-9a-f]{64}\ncompiler [0-9a-f]{64}\nsolver Z3 version .+\n/m);
    assert.equal(proof.match(/^compiler (.*)$/m)[1], sha(fs.readFileSync(kon)));
    assert.equal(proof.match(/^contracts (.*)$/m)[1], contracts(proof));
    assert.ok(!proof.includes('held between') && !/[A-Z]:[\\/]/.test(proof), proof);
    good('math', 'pkg prove', 'up to date');
    good('math', 'pkg prove --locked', 'up to date');
    assert.equal(read('math/package.proof'), proof);
});
check('a false promise writes nothing', () => {
    const proof = read('math/package.proof');
    write('math/src/math.kon', math.replace('if x > hi { return hi }', ''));
    bad('math', 'pkg prove', 4, ['K2-PROVE-001', 'clamp', 'not written']);
    assert.equal(read('math/package.proof'), proof);
    // Nor does one that is true but is not the text that was proved.
    write('math/src/math.kon', math.replace('if n > 3 { return 3 }', 'if n > 2 { return 2 }'));
    bad('math', 'pkg prove --locked', 1, ['not what is proved here']);
    assert.equal(read('math/package.proof'), proof);
    write('math/src/math.kon', math);
    bad('math', 'pkg prove --quick', 2, ['usage']);
});
check('nothing to prove is no proof', () => {
    manifest('empty');
    write('empty/src/main.kon', '@ensures(r => r == 1)\nfunc one(): u8 { return 1 }\nfunc main() { }\n');
    bad('empty', 'pkg prove', 1, ['no file others can import']);
    write('empty/src/empty.kon', 'pub func one(): u8 { return 1 }\n');
    bad('empty', 'pkg prove', 1, ['nothing is proved of empty']);
    write('empty/src/broken.kon', 'import "gone.kon" as gone\n');
    const done = run('empty', 'pkg prove');
    assert.ok(done.status !== 0 && done.said.includes('broken.kon'), done.said);
    fs.rmSync(file('empty/src/broken.kon'));
    assert.ok(!has('empty/package.proof'));
});

// app -> world -> math. The sum in world needs an invariant, which its author ships in src/.kon/proofs.
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/prove_build');
const loop = fs.readFileSync(path.join(fixtures, 'loop.kon'), 'utf8').replace(/\r\n/g, '\n').replace(/func main\(\)[\s\S]*$/, '').replace(/^func triangle/m, 'pub func triangle');
manifest('world', '[dependencies]\nmath = { path = "../math" }\n');
write('world/src/world.kon', 'import "../math/math.kon" as math\nimport "std/hash.kon" as hash\n' + loop + '@ensures(r => r <= 7)\npub func small(x: i32): i32 { return math.clamp(x, 0, 7) }\n');
manifest('app', '[dependencies]\nworld = { path = "../world" }\nempty = { path = "../empty" }\n');
write('app/src/main.kon', 'import "../build/deps/world/world.kon" as world\nfunc main() { print(world.small(9)) }\n');

check('an invariant the author found goes with the package', () => {
    good('world', 'sync');
    bad('world', 'pkg prove', 4, ['triangle']);
    write('loop.json', fs.readFileSync(path.join(fixtures, 'loop.json'), 'utf8'));
    fs.mkdirSync(file('found'));
    write('found/world.kon', loop);
    must(kon, ['ai-prove', 'world.kon', 'triangle', '--spec', '../loop.json', '--write'], { cwd: file('found'), env: { ...process.env, KON_CC: clang, KON_Z3: z3 } });
    fs.cpSync(file('found/.kon'), file('world/src/.kon'), { recursive: true });
    good('world', 'pkg prove', 'written');
    const proof = read('world/package.proof');
    assert.ok(proof.includes('proved world.kon triangle\n') && proof.includes('proved world.kon small\n'), proof);
    assert.ok(!proof.includes('clamp'), `math has a proof of its own\n${proof}`);
});
const away = ['math', 'world', 'empty'];
check('verify proves it all again with the sources gone', () => {
    good('app', 'sync');
    const lock = read('app/kon.lock');
    for (const name of ['math', 'world']) {
        assert.ok(lock.includes(`proof = "${crypto.createHash('sha256').update(fs.readFileSync(file(`${name}/package.proof`))).digest('hex')}"`), lock);
    }
    assert.equal(lock.match(/proof = /g).length, 2, lock);
    good('app', 'sync --locked');
    assert.equal(read('app/kon.lock'), lock);
    // kon.lock pins the proof file as it pins the source.
    const proof = read('math/package.proof');
    write('math/package.proof', proof + '\n');
    assert.notEqual(run('app', 'sync --locked').status, 0);
    write('math/package.proof', proof);
    for (const name of away) fs.renameSync(file(name), file(`${name}.away`));
    try {
        const said = good('app', 'pkg verify', 'math: what 3 functions promise is proved again here', 'world: what 2 functions', 'empty has no package.proof: it claims nothing');
        assert.ok(said.includes('K2-PROVE'), said);
        good('app', 'pkg verify world', 'world: what');
        bad('app', 'pkg verify empty', 1, ['claims nothing']);
        bad('app', 'pkg verify other', 1, ['not a package in kon.lock']);
        // Without z3 nothing is taken for proved.
        bad('app', 'pkg verify math', 1, ['z3 did not run'], { KON_Z3: file('no-z3.exe') });
        // A cached proof that was changed is not the one kon.lock names.
        const cache = fs.readdirSync(data, { recursive: true }).filter(n => /[\\/]proofs[\\/][0-9a-f]{64}$/.test(n)).map(n => path.join(data, n));
        assert.equal(cache.length, 2);
        const saved = cache.map(n => fs.readFileSync(n));
        for (const name of cache) fs.appendFileSync(name, '\n');
        bad('app', 'pkg verify math', 1, ['not in the cache']);
        cache.forEach((name, i) => fs.writeFileSync(name, saved[i]));
        good('app', 'pkg verify math');
    } finally {
        for (const name of away) fs.renameSync(file(`${name}.away`), file(name));
    }
});
check('no claim is taken on trust', () => {
    const proof = read('math/package.proof');
    const claim = (text, status, ...words) => {
        write('math/package.proof', text);
        good('app', 'sync');
        return bad('app', 'pkg verify math', status, words);
    };
    const plain = '\nproved math.kon plain\n    @ensures(r => r == n) pub func plain(n: u64): u64\n';
    const [edited, unproved] = ['edited or cut short', 'counts as proved'];
    // Edited, and cut short at each place where a line ends or in the middle of one: known before anything is proved.
    claim(proof + plain, 1, edited, unproved);
    claim(proof.replace('open math.kon least', 'proved math.kon least'), 1, edited);
    claim(proof.replace(claims[0], ''), 1, edited);
    claim('', 1, 'the source is not named in it', 'the compiler is not named in it', 'the solver is not named in it');
    for (const at of [40, proof.indexOf('source ') + 30, proof.indexOf('\ncompiler ') + 1, proof.indexOf('\n\n') + 1, proof.lastIndexOf('\nproved') + 1, proof.length - 9]) {
        const said = claim(proof.slice(0, at), 1, unproved);
        assert.ok(!said.includes('K2-PROVE'), said);
    }
    // The same by an author who computes the hash too: what is proved here is compared, word for word.
    claim(forged(proof + plain), 1, 'not what is proved of it here', 'plain');
    claim(forged(proof.replace('open math.kon least', 'proved math.kon least')), 1, 'it claims: proved math.kon least', 'proved:    open math.kon least');
    claim(forged(proof.replace('r >= lo && r <= hi', 'r == x')), 1, 'it claims:', 'r == x');
    claim(forged(proof.replace(claims[0], '')), 1, 'not what is proved');
    claim(proof.replace(/^(solver .*)$/m, '$1\nlibrary ' + '0'.repeat(64)), 1, 'not what is proved');
    // Old: made for another source, by another compiler, with another z3. Each part that differs is named.
    const other = '0'.repeat(64);
    claim(proof.replace(/^source .*$/m, 'source ' + other), 1, `the source differs: it was made for ${other}`, unproved);
    claim(proof.replace(/^compiler .*$/m, 'compiler ' + other), 1, `the compiler differs: it was made for ${other}`, unproved);
    claim(proof.replace(/^solver .*$/m, 'solver Z3 version 4.8.5 - 64 bit'), 1, 'the solver differs: it was made for Z3 version 4.8.5 - 64 bit, and here it is Z3 version');
    const both = claim(proof.replace(/^source .*$/m, 'source ' + other).replace(/^compiler .*\n/m, ''), 1, 'the source differs', 'the compiler is not named');
    assert.ok(!both.includes('the solver') && !both.includes(edited), both);
    // Swapped with another package's.
    claim(read('world/package.proof'), 1, 'the package differs: it was made for world 0.1.0, and here it is math 0.1.0', 'the source differs');
    // What the author wrote cannot move the cursor of who reads it.
    assert.ok(!claim(proof.replace(/^solver .*$/m, 'solver \x1b[2Jall is proved'), 1, 'solver differs').includes('\x1b'));
    // The source changes and the proof stays: what it promises is false now, or it is only another source.
    write('math/src/math.kon', math.replace('self.n = 3', 'self.n = 200'));
    claim(proof, 1, 'the source differs');
    const now = read('app/kon.lock').match(/name = "math"[\s\S]*?hash = "([0-9a-f]{64})"/)[1];
    claim(proof.replace(/^source .*$/m, 'source ' + now), 4, 'K2-PROVE-001', 'cap', 'what math claims is not proved here');
    write('math/src/math.kon', math);
    write('math/package.proof', proof);
    good('app', 'sync');
    good('app', 'pkg verify math');
});
check('a proof rests on what the package uses, too', () => {
    // world proves small through math.clamp: with another math its proof is another one, though its own source is the same.
    assert.match(read('world/package.proof'), /^uses math\/math\.kon [0-9a-f]{64}$/m);
    const proof = read('world/package.proof');
    write('math/src/math.kon', math + '// more\n');
    good('math', 'pkg prove', 'written');
    good('app', 'sync');
    const said = bad('app', 'pkg verify world', 1, ['it claims: uses math/math.kon', 'proved:    uses math/math.kon']);
    assert.ok(!said.includes('source differs'), said);
    good('app', 'pkg verify math');
    good('world', 'sync');
    good('world', 'pkg prove', 'written');
    good('app', 'sync');
    good('app', 'pkg verify');
    // The toolchain's own library is part of it as well.
    assert.match(read('world/package.proof'), /^library [0-9a-f]{64}$/m);
    const library = fs.readdirSync(data, { recursive: true }).map(n => path.join(data, n)).filter(n => /[\\/]std[\\/]hash\.kon$/.test(n));
    assert.equal(library.length, 1);
    fs.appendFileSync(library[0], '// more\n');
    bad('app', 'pkg verify world', 1, ['it claims: library', 'proved:    library']);
    fs.writeFileSync(library[0], fs.readFileSync(library[0], 'utf8').replace(/\/\/ more\n$/, ''));
    // Carriage returns of a checkout say nothing.
    write('world/package.proof', read('world/package.proof').replace(/\n/g, '\r\n'));
    good('app', 'sync');
    good('app', 'pkg verify world');
    assert.notEqual(read('world/package.proof'), proof);
});
check('members of a workspace share one lock', () => {
    write('all/kon.toml', '[workspace]\nmembers = ["one"]\n');
    manifest('all/one', '[dependencies]\nmath = { path = "../../math" }\n');
    write('all/one/kon.toml', read('all/one/kon.toml').replace('name = "all/one"', 'name = "one"'));
    write('all/one/src/main.kon', 'func main() { }\n');
    good('all/one', 'sync');
    assert.match(read('all/kon.lock'), /^proof = "[0-9a-f]{64}"$/m);
    good('all/one', 'pkg verify math', 'math: what 3 functions promise is proved again here');
});
check('a build believes nothing of it', () => {
    // The image is the same with a true proof, a false one and none.
    const image = () => {
        good('app', 'build src/main.kon -o out.exe --kon-opt');
        return sha(fs.readFileSync(file('app/out.exe')));
    };
    const proof = read('math/package.proof'), first = image();
    write('math/package.proof', forged(proof.replace('r >= lo && r <= hi', 'false')));
    good('app', 'sync');
    assert.equal(image(), first);
    fs.rmSync(file('math/package.proof'));
    good('app', 'sync');
    assert.equal(image(), first);
    assert.equal(read('app/kon.lock').match(/proof = /g).length, 1);
    write('math/package.proof', proof);
    good('app', 'sync');
});
check('a lock names a whole hash', () => {
    const lock = read('app/kon.lock');
    write('app/kon.lock', lock.replace(/proof = "[0-9a-f]{64}"/, 'proof = "../../secret"'));
    bad('app', 'pkg verify', 1, ['proof is a 64-digit hash']);
    write('app/kon.lock', lock);
});
fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 });
console.log(`package-proof: ${checks} checks; nothing unproved is written, forged and stale proofs are refused, and it all works from the cache alone: PASS`);
