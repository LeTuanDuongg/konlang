'use strict';
// `@tailcall` before a function (spec 26.99): each call at its end is a jump, in every kind of build, or the build stops and
// says what is still to be done after the call. The programs are in fixtures/tailcall/, each with what must happen to it
// (expected_programs.js). Those that run go three million calls deep, which no stack here holds.
// spec: 26.99/tailcall-makes-each-call-at-the-end-a, 26.99/this-prints-true-also-in-the-default
// spec: 26.48/tailcall-function-each-call-at-its-end
// usage: node v2/compiler/tests/tailcall.js KON CLANG
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { programs, run, kon } = require('./expected_programs.js');

const folder = path.join(__dirname, 'fixtures/tailcall');
const units = { KON_UNITS: '1' };
const ways = [
    ['trace', ['--trace-failure']], ['race', ['--race']], ['symbols', ['-g']], ['units', ['--large-program'], units],
    ['apart', ['--kon-opt'], { KON_OPT_INLINE: '0', KON_RA_CHECK: '1', KON_OPT_CHECK: '1' }],
    ['jumps-only', ['--kon-opt'], { KON_OPT_INLINE: '0', KON_OPT_CIRCLE: '0', KON_RA_CHECK: '1' }],
];
const extra = [];
// The other kinds of build, for the programs with the most kinds of arguments and results.
for (const name of ['run-ring', 'run-results', 'run-value']) {
    const text = fs.readFileSync(path.join(folder, name + '.kon'), 'utf8');
    const wanted = /^\/\/ expect: run (.*?)\r?$/m.exec(text)[1].replace(/\\n/g, '\n');
    for (const [way, flags, more = {}] of ways) {
        extra.push({ name: `${name} ${way}`, go: async work => {
            const exe = path.join(work, `${name}-${way}.exe`);
            const cache = more === units ? { KON_OBJECT_CACHE: path.join(work, `cache-${name}`) } : {};
            const made = await run(kon, ['build', path.join(folder, name + '.kon'), '-o', exe, ...flags], { more: { ...more, ...cache } });
            assert.equal(made.status, 0, made.text);
            assert.deepEqual(await run(exe, [], { timeout: 60000 }), { status: 0, text: wanted });
        } });
    }
}
// A function of another file, also as a unit of its own.
for (const [way, flags, more] of [['together', [], {}], ['units', ['--large-program'], units], ['kon-opt', ['--kon-opt'], {}]]) {
    extra.push({ name: `apart ${way}`, go: async work => {
        const exe = path.join(work, `apart-${way}.exe`);
        const made = await run(kon, ['build', path.join(folder, 'apart/main.kon'), '-o', exe, ...flags],
            { more: { ...more, KON_OBJECT_CACHE: path.join(work, 'cache-apart') } });
        assert.equal(made.status, 0, made.text);
        assert.deepEqual(await run(exe, []), { status: 0, text: '2 3 4 2999995\n6\n' });
    } });
}
// WebAssembly gives back one value, so a result of two numbers is written where the caller said. The Clang packed with Kon
// makes no WebAssembly: this reads the text it is given. (A Clang that does runs it as deep; the flag is -mtail-call.)
extra.push({ name: 'web text', go: async work => {
    const source = path.join(work, 'web.kon'), text = path.join(work, 'web.ll');
    fs.writeFileSync(source, 'struct Pair implements Copy {\n    a: u64\n    b: u64\n}\n@tailcall\nfunc left(n: u64, p: Pair): Pair {\n    if n == 0 { return p }\n' +
        '    return right(n - 1, p)\n}\n@tailcall\nfunc right(n: u64, p: Pair): Pair {\n    if n == 0 { return p }\n    return left(n - 1, p)\n}\n' +
        'export func two(n: u64): u64 { return left(n, Pair { a: 1, b: 2 }).a }\n');
    await run(kon, ['build', source, '-o', path.join(work, 'web.wasm'), '--target', 'wasm32-freestanding'], { more: { KON_SAVE_IR: text } });
    assert.equal((fs.readFileSync(text, 'utf8').match(/musttail call void @f\d+\.sret\(/g) ?? []).length, 2);
    const native = path.join(work, 'native.ll');
    await run(kon, ['build', source, '-o', path.join(work, 'native.dll'), '--shared'], { more: { KON_SAVE_IR: native } });
    assert.equal((fs.readFileSync(native, 'utf8').match(/= musttail call %t\d+ @f\d+\(/g) ?? []).length, 2);
} });
programs('tailcall', extra).then(counts => {
    if (counts) console.log(`tailcall: ${counts.run} programs three million calls deep and ${counts.stop} that stops, in four kinds of build; ` +
        `${counts.reject} refused, each for its reason; ${extra.length} more builds: PASS`);
}).catch(error => { console.log(error); process.exitCode = 1; });
