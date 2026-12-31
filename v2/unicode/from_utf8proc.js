'use strict';
// node v2/unicode/from_utf8proc.js CLANG FOLDER
// Writes generated/normal.json: combining classes, decompositions, compositions and case folding of Unicode 17.0.0, taken
// from utf8proc 2.12.0 (FOLDER holds its utf8proc.c, .h and _data.c). The files of the Unicode database that hold
// them, UnicodeData.txt and CaseFolding.txt, are not in data/, and nothing is downloaded.
//
// utf8proc 2.12.0 knows Unicode 18.0.0. What 18 added is left out here, so that std/unicode and `.graphemeCount()` speak
// of one version. Unicode promises that a character's normal forms and folding never change once it exists. A Node
// with Unicode 17 checks the result: every normal form of every scalar, and which scalars exist.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const sha256 = {
    'utf8proc.c': 'f38438eb986ba7eedad0f2e820a70fae1aaf05197364ba0381a5e84775099ef8',
    'utf8proc.h': '08da85e820efaa3613500946c26b2dc427a07f76001ed7c16bc90f298b814c35',
    'utf8proc_data.c': 'b4911d4162d216afa612317a9b981851e15d672f4d93b25f3a1eb986f8c0aedb',
};
// The scalars Unicode 18.0.0 added, first and last of each run.
const added = `558 58b-58c 5c8-5c9 b53-b54 1ade-1adf 1aec-1af0 208f 209d-209f 20c2-20c4 2e60-2e63 a7dd a7e2 ab6c-ab6d
    107bb-107bf 10ec9-10ecf 10ed9-10eee 10ef0-10ef9 11b0a 11df0-11df1 1246f 12475-1247f 12550-12686
    18cd6-18cda 18d1f-18d20 18e00-19191 191a0-191d2 1b123-1b128 1b168 1ced2-1ced4 1cedd-1cedf 1cef1-1cefd
    1d127-1d128 1d1eb-1d1ff 1d250-1d281 1d6a6 1db00-1db1c 1df1f-1df24 1df2b-1df81 1df90-1df96 1dfcd-1dfff
    1f1ae 1f6d9 1f7da-1f7db 1f7f1-1f7ff 1fa8b-1fa8d 1facc 1fadd 1faeb 1faf9-1fafa 2b81e 3d000-3fc3f`;
const isNew = new Set();
for (const run of added.split(/\s+/)) {
    const [first, last = first] = run.split('-').map(text => parseInt(text, 16));
    for (let scalar = first; scalar <= last; scalar++) isNew.add(scalar);
}

const [clang, folder] = process.argv.slice(2);
if (!folder) { console.error('Usage: node v2/unicode/from_utf8proc.js clang folder-of-utf8proc'); process.exit(2); }
for (const [name, sum] of Object.entries(sha256)) {
    assert.equal(createHash('sha256').update(fs.readFileSync(path.join(folder, name))).digest('hex'), sum, name);
}
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-unicode-'));
const program = path.join(work, 'dump.exe');
execFileSync(clang, ['-O1', '-w', '-I', folder, path.join(__dirname, 'from_utf8proc.c'), '-o', program]);
const lines = execFileSync(program, { encoding: 'utf8', maxBuffer: 1 << 28 }).trim().split(/\r?\n/);
fs.rmSync(work, { recursive: true });

assert.equal(lines.shift(), 'V 2.12.0 18.0.0');
const out = { schema_version: 1, unicode_version: '17.0.0', source: 'utf8proc 2.12.0, without what Unicode 18.0.0 added',
    source_sha256: sha256, combining_class: [], canonical: [], compatible: [], fold: [], compose: [] };
const exists = new Set();
for (const line of lines) {
    const kind = line[0], numbers = line.slice(2).split(' ').map(Number);
    if (isNew.has(numbers[0])) continue;
    assert(!numbers.slice(1).some(n => kind !== 'C' && isNew.has(n)), line);
    if (kind === 'C') {
        const [scalar, , value] = numbers, last = out.combining_class[out.combining_class.length - 1];
        exists.add(scalar);
        if (value && last && last[1] === scalar - 1 && last[2] === value) last[1] = scalar;
        else if (value) out.combining_class.push([scalar, scalar, value]);
    } else out[{ D: 'canonical', K: 'compatible', F: 'fold', P: 'compose' }[kind]].push(numbers);
}
// Of the compatible decompositions only those that are not the canonical one.
const canonical = new Map(out.canonical.map(row => [row[0], row.join()]));
out.compatible = out.compatible.filter(row => canonical.get(row[0]) !== row.join());

const file = path.join(__dirname, 'generated/normal.json');
fs.writeFileSync(file, '{\n' + Object.entries(out).map(([key, value]) => `"${key}":` + (Array.isArray(value)
    ? '[\n' + value.map(row => JSON.stringify(row)).join(',\n') + '\n]' : JSON.stringify(value))).join(',\n') + '\n}\n');
if (process.versions.unicode === '17.0') {
    const { normal } = require('./normal.js');
    const forms = normal(out);
    for (let scalar = 0; scalar < 0x110000; scalar++) {
        if (scalar >= 0xd800 && scalar < 0xe000) continue;
        const text = String.fromCodePoint(scalar);
        assert.equal(exists.has(scalar), !/\p{Cn}/u.test(text), scalar.toString(16));
        for (const form of ['NFC', 'NFD', 'NFKC', 'NFKD']) {
            assert.deepEqual(forms[form]([scalar]), Array.from(text.normalize(form), c => c.codePointAt(0)), `${form} ${scalar.toString(16)}`);
        }
    }
    console.log('every normal form of every scalar is the one of this Node');
} else console.log(`not checked: this Node has Unicode ${process.versions.unicode}`);
console.log(Object.entries(out).filter(([, value]) => Array.isArray(value)).map(([key, value]) => `${key} ${value.length}`).join(', '));
