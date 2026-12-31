'use strict';
// The C library in Kon (v2/runtime/kon/crt_numbers.kon, crt_math.kon) against the UCRT, which the same program links
// when built with llvm-mingw (docs/v3/research/PURE_KON_RUNTIME.md §10):
//   numbers  strtod, strtof, strtoull, the printf formats Kon writes and a float in a text, fmod, fmodf,
//            fmaf, on edge cases, halfway cases and random texts (fixtures/pure/number_cases.js). Every line must be
//            the same, except where the UCRT misrounds: there Kon's strtod or strtof must be the exactly rounded
//            value (exact_float.js), and the texts made from that value may differ with it.
//   library  malloc, calloc, realloc, free, the memory and string functions and _localtime64, which a linked C object
//            asks for (fixtures/pure/c-library-check.kon): every line the same.
//   maths    the C maths on 12,000 inputs each (fixtures/pure/math_cases.js): every result within 1 ulp of the UCRT's,
//            but expm1 and cbrt within 2, where the UCRT itself is up to 1.5 ulps from the exact value. The one rule
//            of Kon's own: copysign takes every NaN as having its sign set (spec 26.15), the UCRT reads the bit.
// The Kon side needs kon-crt.a beside the compiler; KON_LINK_MINGW=1 builds the UCRT side.
// usage: node v2/compiler/tests/pure_numbers.js KON CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const numberCases = require('./fixtures/pure/number_cases.js');
const { cases: mathCases } = require('./fixtures/pure/math_cases.js');
const exactBits = require('./fixtures/pure/exact_float.js');
const ulps = require('./fixtures/pure/ulps.js');

assert.equal(process.platform, 'win32');
const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/pure_numbers.js KON CLANG');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
assert.ok(fs.existsSync(path.join(path.dirname(kon), 'kon-crt.a')), 'kon-crt.a beside the compiler');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/pure-numbers-'));
const pe = require('./pe_imports.js');

function both(name, source) {
    const file = path.join(work, `${name}.kon`);
    fs.writeFileSync(file, source);
    const sides = {};
    for (const [side, env] of [['kon', { KON_CC: '' }], ['ucrt', { KON_CC: clang, KON_LINK_MINGW: '1' }]]) {
        const exe = path.join(work, `${name}-${side}.exe`);
        const environment = { ...process.env, ...env, KON_BUILD_TIMINGS: '1' };
        if (side === 'kon') delete environment.KON_CC;
        const made = spawnSync(kon, ['build', file, '-o', exe, '--kon-opt'], { cwd: root, env: environment, encoding: 'utf8', timeout: 600000 });
        assert.equal(made.status, 0, `${name} (${side}):\n${made.stdout}${made.stderr}`);
        assert.doesNotMatch(made.stdout, /K2-LINK: Kon's linker cannot link this alone/);
        const dlls = pe.read(exe).imports.map(i => i.dll.toLowerCase());
        if (side === 'kon') for (const dll of dlls) assert.ok(pe.SYSTEM.has(dll), `${name}: imports ${dll}`);
        else assert.ok(dlls.some(dll => dll.startsWith('api-ms-win-crt')), `${name}: the UCRT side links the UCRT`);
        const ran = spawnSync(exe, [], { encoding: 'utf8', timeout: 300000, maxBuffer: 256 << 20 });
        assert.equal(ran.status, 0, `${name} (${side}) ran: ${ran.status}\n${ran.stderr}`);
        sides[side] = ran.stdout.replace(/\r/g, '');
    }
    return sides;
}

// Numbers.
const source = numberCases(1500);
const texts = JSON.parse('[' + /let texts: List<str> = list\[(.*)\]\n/.exec(source)[1].replace(/\{\{/g, '{').replace(/\}\}/g, '}') + ']');
const numbers = both('numbers', source);
const kon_ = numbers.kon.split('\n'), ucrt = numbers.ucrt.split('\n');
assert.equal(kon_.length, ucrt.length);
let text = -1, misrounded = new Set(), lines = 0, differing = 0;
for (let i = 0; i < kon_.length; i++) {
    if (kon_[i].startsWith('d ')) text++;
    lines++;
    if (kon_[i] === ucrt[i]) continue;
    differing++;
    const kind = kon_[i][0];
    if (kind === 'd' || kind === 'f') {
        const exact = exactBits(texts[text], kind === 'd' ? 53 : 24);
        assert.equal(BigInt(kon_[i].split(' ')[1]), exact, `strtod/strtof of ${JSON.stringify(texts[text])}: Kon ${kon_[i]}, UCRT ${ucrt[i]}`);
        misrounded.add(text);
        continue;
    }
    assert.ok(misrounded.has(text) && text >= 0 && 'gpsn'.includes(kind), `line ${i + 1}: Kon ${kon_[i]}, UCRT ${ucrt[i]}`);
}
console.log(`pure numbers: ${texts.length} texts, ${lines} lines; ${differing} differ, all from ${misrounded.size} texts the UCRT misrounds, which Kon rounds exactly`);

// The heap, the memory and string functions, and local time, which C objects ask for.
const library = both('c-library', fs.readFileSync(path.join(__dirname, 'fixtures/pure/c-library-check.kon'), 'utf8'));
assert.equal(library.kon, library.ucrt);
console.log(`pure C library: ${library.kon.split('\n').length - 1} lines of heap, memory, string and local time calls the same as the UCRT's`);

// Maths.
const maths = both('maths', mathCases(2000));
const table = ulps(maths.kon, maths.ucrt);
const notes = [];
for (const [name, row] of Object.entries(table)) {
    const limit = name === 'expm1' || name === 'cbrt' ? 2n : 1n;
    assert.ok(row.worst <= limit, `${name}: ${row.worst} ulps from the UCRT (${row.example})`);
    notes.push(`${name} ${row.same}/${row.calls}${row.one ? ` (${row.one} by 1 ulp${row.worst > 1n ? `, worst ${row.worst}` : ''})` : ''}`);
}
const sign = both('nan-sign', `extern "C" func copysign(x: f64, y: f64): f64
func main(): i32 {
    let positive = f64.fromBits(9221120237041090560)
    unsafe {
        let made = copysign(1.0, positive)
        print("{made}")
    }
    return 0
}
`);
assert.deepEqual([Number(sign.kon), Number(sign.ucrt)], [-1, 1], 'copysign of a NaN with a clear sign bit');
console.log(`pure maths: the same bits as the UCRT for ${notes.join(', ')}`);
