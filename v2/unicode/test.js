'use strict';
// node v2/unicode/test.js KON [--modes O0,release,kon-opt]
// std/breaks against the official cases for lines and words of Unicode 17.0.0, which libunibreak has.
// std/unicode against the official GraphemeBreakTest.txt of Unicode 17.0.0, and every scalar, pairs that can join and texts
// made from a seed against v2/unicode/normal.js. Where this Node has Unicode 17, its ICU is asked as well: a third
// opinion, made from other sources. `.graphemeCount()` must count the same clusters.
// The official NormalizationTest.txt and CaseFolding.txt are not in the repository, but the sources of the absorption wave
// (docs/v3/roadmap/ABSORPTION_WAVE.md 8.7) have them: lexbor as a C header, md4c as the file of 18.0.0. Where those are,
// they are read here, as data, without what 18 added.
// spec: 5.3/the-unicode-tables-and-segmentation-rules-are
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { normal } = require('./normal.js');

execFileSync(process.execPath, [path.join(__dirname, 'std_tables.js'), '--check'], { stdio: 'inherit' });
const kon = path.resolve(process.argv[2]);
const modes = process.argv[3] === '--modes' ? process.argv[4].split(',') : ['O0', 'release', 'kon-opt'];
const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'generated/normal.json'), 'utf8'));
const forms = normal(data);
const names = ['NFC', 'NFD', 'NFKC', 'NFKD', 'FOLD'];
const icu = process.versions.unicode === '17.0';
const segmenter = icu && new Intl.Segmenter('en', { granularity: 'grapheme' });

// Each case: its scalars, and what is known of it from outside.
const cases = [];
const add = (scalars, known = {}) => cases.push({ scalars, known });
const official = file => path.join(__dirname, 'data', file);
let clusterCases = 0;
for (const line of fs.readFileSync(official('auxiliary/GraphemeBreakTest.txt'), 'utf8').split(/\r?\n/)) {
    const text = line.split('#')[0].trim();
    if (!text) continue;
    const clusters = text.split('÷').map(part => part.trim()).filter(Boolean).map(part => part.split('×').map(hex => parseInt(hex, 16)));
    add(clusters.flat(), { clusters });
    clusterCases++;
}
const fetched = require('../absorb/sources.js')();
// With --official, as in the gate, every official case must run; without it those that cannot are named.
const source = file => path.join(fetched ?? '', file);
const missing = what => {
    assert(!process.argv.includes('--official'), what);
    console.log(`not run: ${what}`);
};
const lexbor = source('lexbor/test/lexbor/unicode/unicode_normalization_test_res.h'), folding = source('md4c/scripts/unicode/CaseFolding.txt');
let normalCases = 0, foldCases = 0;
if (fs.existsSync(lexbor)) {
    const rows = [];
    for (const [, form, row, scalars] of fs.readFileSync(lexbor, 'utf8').matchAll(/lxb_unicode_test_(source|nfk?[cd])_(\d+)\[\d+\] = \{([^}]*)\}/g)) {
        // Each list ends with 0x10FFFF.
        (rows[row] ||= {})[form] = scalars.split(',').map(Number).slice(0, -1);
    }
    for (const { source: text, nfc, nfd, nfkc, nfkd } of rows.filter(Boolean)) {
        for (const c of [text, nfc, nfd]) add(c, { NFC: nfc, NFD: nfd, NFKC: nfkc, NFKD: nfkd });
        for (const c of [nfkc, nfkd]) add(c, { NFC: nfkc, NFD: nfkd, NFKC: nfkc, NFKD: nfkd });
        normalCases++;
    }
    assert(normalCases > 20000, `${normalCases} cases in ${lexbor}`);
} else missing('the official normalization cases, for want of target/absorb/src/lexbor');
if (fs.existsSync(folding) && icu) {
    for (const line of fs.readFileSync(folding, 'utf8').split(/\r?\n/)) {
        const [scalar, status, to] = line.split('#')[0].split(';').map(field => field.trim());
        if (!to || !'CF'.includes(status) || /\p{Cn}/u.test(String.fromCodePoint(parseInt(scalar, 16)))) continue;
        add([parseInt(scalar, 16)], { FOLD: to.split(' ').map(hex => parseInt(hex, 16)) });
        foldCases++;
    }
    assert.equal(foldCases, data.fold.length);
} else missing('the official case folding, for want of target/absorb/src/md4c or a Node with Unicode 17');

// Every scalar, alone and between marks that must pass it or not.
const isScalar = c => c < 0xd800 || c >= 0xe000;
for (let first = 0; first < 0x110000; first += 32) {
    const block = Array.from({ length: 32 }, (_, i) => first + i).filter(isScalar);
    if (block.length === 0) continue;
    add(block);
    if (first < 0x33480 && !(first >= 0x3400 && first < 0xa000) || first >= 0xe0000 && first < 0xe1000) {
        add(block.flatMap(c => [0x65, 0x301, c, 0x323, 0x301]));
        add(block.flatMap(c => [c, 0x200d, c, 0x94d, 0x915]));
    }
}
for (const [a, b, c] of data.compose) add([a, b, 0x20, a, 0x323, b, 0x20, a, 0x315, b, 0x20, c, b, 0x20, a, b, b]);
for (let s = 0xac00; s < 0xd7a4; s += 28) add([s, 0x11a8, s, 0x11a7, s + 1, 0x11a8, s, 0x301, 0x11a8]);

function random(seed) {
    let state = seed;
    return limit => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return Math.floor(state / 4294967296 * limit); };
}
const next = random(10110);
const pick = list => list[next(list.length)];
const marks = data.combining_class.flatMap(([first, last]) => Array.from({ length: last - first + 1 }, (_, i) => first + i));
const letters = [...data.canonical, ...data.compatible, ...data.fold, ...data.compose].map(row => row[0]);
const jamo = Array.from({ length: 256 }, (_, i) => 0x1100 + i);
const others = [...'aeiouyđơưxAE \r\n', '\u200d', '\u200c', '\u{1f468}', '\u{1f3fb}', '\ufe0f', '\u{1f1fb}', '\u{1f1f3}', '\u0915', '\u094d', '\u0600'].map(c => c.codePointAt(0));
for (let n = 0; n < 12000; n++) add(Array.from({ length: 1 + next(14) }, () => pick([marks, letters, jamo, others, others][next(5)])));
const vietnamese = 'Tất cả mọi người đều sinh ra có quyền bình đẳng. ẮẰẲẴẶ ẤẦẨẪẬ ẾỀỂỄỆ ỐỒỔỖỘ ỚỜỞỠỢ ỨỪỬỮỰ ỲÝỶỸỴ Đ';
for (const form of ['NFC', 'NFD']) add(Array.from(vietnamese.normalize(form), c => c.codePointAt(0)));
// Made to be slow: one letter under very many marks, in the worst order.
add([0x61, ...Array.from({ length: 200000 }, (_, i) => i % 2 ? 0x323 : 0x301)]);

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-unicode-'));
try {
    const input = path.join(work, 'cases');
    fs.writeFileSync(input, Buffer.concat(cases.flatMap(({ scalars }) => {
        const bytes = Buffer.from(scalars.map(c => String.fromCodePoint(c)).join('')), size = Buffer.alloc(4);
        size.writeUInt32LE(bytes.length);
        return [size, bytes];
    })));
    const text = scalars => { let out = ''; for (const c of scalars) out += String.fromCodePoint(c); return out; };
    const wanted = cases.map(({ scalars, known }) => {
        // ICU takes 11 seconds a form for the text made to be slow.
        const own = text(scalars), ask = icu && scalars.length < 1000;
        const fields = names.map(form => {
            const value = text(forms[form](scalars));
            if (ask && form !== 'FOLD') assert(value === own.normalize(form), `normal.js: ${form} of ${scalars.map(c => c.toString(16))}`);
            if (known[form]) assert.equal(value, text(known[form]), form);
            return value;
        });
        const clusters = known.clusters ? known.clusters.map(text) : ask ? Array.from(segmenter.segment(own), part => part.segment) : null;
        return { fields, clusters: clusters && clusters.map(part => Buffer.byteLength(part)).join() };
    });
    for (const mode of modes) {
        const program = path.join(work, `${mode}.exe`);
        execFileSync(kon, ['build', path.join(__dirname, 'conformance.kon'), '-o', program, ...(mode === 'O0' ? [] : [`--${mode}`])], { stdio: 'inherit' });
        const lines = execFileSync(program, [input], { encoding: 'latin1', maxBuffer: 1 << 30 }).trimEnd().split(/\r?\n/);
        assert.equal(lines.length, cases.length);
        let clusters = 0;
        lines.forEach((line, i) => {
            const fields = line.split(' '), of = cases[i].scalars.slice(0, 40).map(c => c.toString(16)).join(' ');
            names.forEach((form, k) => assert(Buffer.from(fields[k], 'hex').toString() === wanted[i].fields[k], `${mode}: ${form} of ${of}`));
            if (wanted[i].clusters === null) return;
            assert.equal(fields[5].slice(0, -1), wanted[i].clusters, `${mode}: clusters of ${of}`);
            clusters++;
        });
        console.log(`${mode}: ${cases.length} texts in five forms, ${clusters} cut into clusters`);
    }

    // Each row is what it is about, "L" or "W", and its scalars, each followed by "." where nothing may end after it.
    const breaks = [];
    for (const row of fs.readFileSync(path.join(__dirname, 'generated/break-cases.txt'), 'utf8').split('\n')) {
        if (!row || row[0] === '#') continue;
        let own = '';
        const ends = [];
        for (const [, hex, after] of row.slice(1).matchAll(/([0-9a-f]+)([|.]?)/g)) {
            own += String.fromCodePoint(parseInt(hex, 16));
            if (after !== '.') ends.push(Buffer.byteLength(own));
        }
        breaks.push({ row, own: Buffer.from(own), ends: ends.join() });
    }
    const count = kind => breaks.filter(({ row }) => row[0] === kind).length;
    assert(count('L') > 19000 && count('W') > 1900);
    fs.writeFileSync(input, Buffer.concat(breaks.flatMap(({ own }) => {
        const size = Buffer.alloc(4);
        size.writeUInt32LE(own.length);
        return [size, own];
    })));
    for (const mode of modes) {
        const program = path.join(work, `breaks-${mode}.exe`);
        execFileSync(kon, ['build', path.join(__dirname, 'breaks_conformance.kon'), '-o', program, ...(mode === 'O0' ? [] : [`--${mode}`])], { stdio: 'inherit' });
        const said = execFileSync(program, [input], { encoding: 'latin1', maxBuffer: 1 << 28 }).trimEnd().split(/\r?\n/);
        assert.equal(said.length, breaks.length);
        said.forEach((line, i) => {
            const { row, ends } = breaks[i], [lines, words] = line.split(' ');
            assert.equal((row[0] === 'L' ? lines.replaceAll('!', '') : words).slice(0, -1), ends, `${mode}: ${row}`);
        });
    }
    console.log(`std/breaks: official cases: ${count('L')} of lines, ${count('W')} of words, in ${modes.length} builds`);
    console.log(`std/unicode: official cases: ${clusterCases} of clusters, ${normalCases} of normal forms, ${foldCases} of folding; every scalar; ${icu ? 'checked with ICU too' : `this Node has Unicode ${process.versions.unicode}, so ICU was not asked`}`);
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}
