'use strict';
// node v2/unicode/std_tables.js [--check]
// Writes v2/lib/unicode_tables.kon, the tables of std/unicode, from generated/normal.json and generated/tables.json, and
// v2/lib/breaks_tables.kon, those of std/breaks, from generated/breaks.json.
//
// Text cannot be a constant in Kon and an array constant is copied when it is indexed, so each table is a text literal,
// read in place: six bits a letter, '0' to 'o', all on one line, so that a place in the table is a place in the text.
//
// A property of scalars is a tree of three levels: the high bits choose a middle block, the middle bits a leaf, the low
// bits the value. Equal blocks are kept once. A mapping's value is where its scalars begin, 0 for none; each is 4 letters,
// with bit 21 set on the last.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { normal } = require('./normal.js');

const read = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'generated', name), 'utf8'));
const data = read('normal.json'), tables = read('tables.json');
assert.equal(data.unicode_version, tables.unicode_version);
const forms = normal(data);
const letters = (value, count) => {
    assert(value >= 0 && value < 64 ** count, `${value} in ${count} letters`);
    let text = '';
    for (let i = count - 1; i >= 0; i--) text += String.fromCharCode(48 + Math.floor(value / 64 ** i) % 64);
    return text;
};

// The tree of `values`, a Map from scalar to number, in the smallest shape; its numbers take `size` letters.
function tree(values, size) {
    let limit = 1;
    for (const c of values.keys()) limit = Math.max(limit, c + 1);
    let best = null;
    const blocks = (count, width, value) => {
        const seen = new Map(), at = [], all = [];
        for (let i = 0; i < Math.ceil(count / width); i++) {
            const block = Array.from({ length: width }, (_, j) => value(i * width + j));
            const key = block.join();
            if (!seen.has(key)) { seen.set(key, seen.size); all.push(...block); }
            at.push(seen.get(key));
        }
        return { at, all, count: seen.size };
    };
    for (let low = 3; low <= 7; low++) {
        const leaf = blocks(limit, 1 << low, c => values.get(c) || 0);
        for (let middle = 3; middle <= 7; middle++) {
            const mid = blocks(leaf.at.length, 1 << middle, i => leaf.at[i] || 0);
            if (leaf.count > 4096 || mid.count > 64) continue;
            const text = leaf.all.map(v => letters(v, size)).join('') + mid.all.map(v => letters(v, 2)).join('') +
                mid.at.map(v => letters(v, 1)).join('');
            if (!best || text.length < best.text.length) {
                best = { text, low, middle, limit, size, mid: leaf.all.length * size, top: leaf.all.length * size + mid.all.length * 2 };
            }
        }
    }
    return best;
}

// Where each scalar's list of units begins, equal and contained lists kept once.
function lists(rows) {
    const units = [0], at = new Map(), seen = new Map();
    for (const [scalar, list] of [...rows].sort((a, b) => b[1].length - a[1].length || a[0] - b[0])) {
        const key = list.join();
        if (!seen.has(key)) {
            seen.set(key, units.length);
            for (let i = 1; i < list.length; i++) {
                const tail = list.slice(i).join();
                if (!seen.has(tail)) seen.set(tail, units.length + i);
            }
            units.push(...list);
        }
        at.set(scalar, seen.get(key));
    }
    return { units: units.map(v => letters(v, 4)).join(''), at, size: units.length <= 4096 ? 2 : 4 };
}
const ended = list => list.map((c, i) => i === list.length - 1 ? c + (1 << 21) : c);

const beginning = `// Made by v2/unicode/std_tables.js from Unicode ${data.unicode_version} data; do not edit. It also says how the tables are laid out.
// The Unicode data is under the Unicode License V3 (THIRD_PARTY_NOTICES.md).

func digit(table: view str, at: u64): u32 { return (table.byte(at) as u32 + 16) & 63 }

func two(table: view str, at: u64): u32 {
    return ((table.byte(at) as u32 + 16) & 63) << 6 | ((table.byte(at + 1) as u32 + 16) & 63)
}
`;
let out = `${beginning}
func four(table: view str, at: u64): u32 { return two(table, at) << 12 | two(table, at + 2) }
`;
const number = { 1: 'digit', 2: 'two', 4: 'four' };
function table(name, text) {
    out += `\nfunc ${name}(): str {\n    return """\n        ${text}\n        """\n}\n`;
}
let total = 0;
function property(name, about, values, size) {
    const t = tree(values, size);
    total += t.text.length;
    table(name + 'Tree', t.text);
    out += `\n// ${about}\npub func ${name}(scalar: u32): u32 {\n    if scalar >= ${t.limit} { return 0 }\n    let at = scalar as u64\n` +
        `    let table = ${name}Tree()\n    let middle = digit(table, ${t.top} + (at >> ${t.low + t.middle})) as u64\n` +
        `    let leaf = two(table, ${t.mid} + ((middle << ${t.middle}) + ((at >> ${t.low}) & ${(1 << t.middle) - 1})) * 2) as u64\n` +
        `    return ${number[size]}(table, ((leaf << ${t.low}) + (at & ${(1 << t.low) - 1}))${size > 1 ? ` * ${size}` : ''})\n}\n`;
}
function mapping(name, about, rows) {
    const { units, at, size } = lists(rows);
    property(name, about, at, size);
    table(name + 'Units', units);
    total += units.length;
    out += `\npub func ${name}Unit(at: u32): u32 { return four(${name}Units(), at as u64 * 4) }\n`;
}

const stays = new Map();
const second = new Set(data.compose.map(row => row[1]));
for (let v = 0; v < 21; v++) second.add(0x1161 + v);
for (let t = 1; t < 28; t++) second.add(0x11a7 + t);
for (let c = 0; c < 0x110000; c++) {
    const value = forms.classOf(c);
    if (!value && !forms.canonical.has(c) && !forms.compatible.has(c) && !second.has(c) && (c < 0xac00 || c > 0xd7a3)) continue;
    let moves = 0;
    ['NFD', 'NFKD', 'NFC', 'NFKC'].forEach((form, i) => {
        const same = forms[form]([c]);
        // What it begins with can join the scalar before it, even where it stays when alone: U+16D68 is U+16D67 twice.
        if (value || same.length !== 1 || same[0] !== c || i > 1 && second.has(forms.NFD([c])[0])) moves |= 1 << i;
    });
    if (value || moves) stays.set(c, value | moves << 8);
}
property('order', 'Bits 0 to 7: the canonical combining class. Bits 8 to 11: this scalar can change, or change the one before it, in\n' +
    '// NFD, NFKD, NFC, NFKC. 0 for most: it starts a new part and stays as it is.', stays, 2);
mapping('canonical', 'Where the full canonical decomposition begins, 0 without one. Hangul syllables are not here.',
    [...forms.canonical].map(([c, list]) => [c, ended(list)]));
mapping('compatible', 'Where the full compatibility decomposition begins, 0 when it is the canonical one.',
    [...forms.compatible].map(([c, list]) => [c, ended(list)]));
mapping('fold', 'Where the full case folding begins, 0 when the scalar folds to itself.',
    [...forms.fold].map(([c, list]) => [c, ended(list)]));
// std/unicode joins a mark before looking at what it decomposes to.
for (const [, b] of data.compose) assert(!forms.compatible.has(b));
const seconds = new Map();
for (const [a, b, c] of data.compose) seconds.set(a, [...(seconds.get(a) || []), [b, c]]);
mapping('compose', 'Where the scalars that join this one begin: each second scalar, bit 21 on the last, then what the two make.',
    [...seconds].map(([a, list]) => [a, list.sort((x, y) => x[0] - y[0]).flatMap(([b, c], i) => [i === list.length - 1 ? b + (1 << 21) : b, c])]));

const kinds = ['Other', 'CR', 'LF', 'Control', 'Extend', 'Extend Extend', 'Extend Linker', 'ZWJ Extend', 'Regional_Indicator', 'Prepend',
    'SpacingMark', 'L', 'V', 'T', 'LV', 'LVT', 'Other Consonant', 'Other Picture'];
const cluster = new Map();
const ranges = (rows, each) => { for (const row of rows) for (let c = row[0]; c <= row[1]; c++) each(c, row[2]); };
ranges(tables.grapheme_break, (c, value) => cluster.set(c, value));
ranges(tables.indic_conjunct_break, (c, value) => cluster.set(c, `${cluster.get(c) || 'Other'} ${value}`));
ranges(tables.extended_pictographic, c => cluster.set(c, `${cluster.get(c) || 'Other'} Picture`));
for (const [c, kind] of cluster) {
    assert(kinds.includes(kind), `${c.toString(16)} ${kind}`);
    cluster.set(c, kinds.indexOf(kind));
}
out += '\n// What a scalar is to the rules of clusters (UAX #29).\n';
kinds.forEach((kind, i) => { out += `pub const ${kind.replace('Extend Extend', 'Extend_Joining').replace('ZWJ Extend', 'ZWJ').replace(' ', '_').toUpperCase()}: u32 = ${i}\n`; });
property('cluster', 'Which of these a scalar is.', cluster, 1);

function save(name) {
    const file = path.resolve(__dirname, '../lib', name);
    if (process.argv[2] === '--check') {
        assert.equal(fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), out, `v2/lib/${name} is not what this makes`);
        console.log(`v2/lib/${name} is up to date`);
    } else {
        fs.writeFileSync(file, out);
        console.log(`${name}: ${total} letters of tables`);
    }
}
save('unicode_tables.kon');

// ---- Lines and words ----
const breaks = read('breaks.json');
assert.equal(breaks.unicode_version, data.unicode_version);
out = beginning;
total = 0;
const inside = rows => { const all = new Set(); ranges(rows, c => all.add(c)); return all; };
// Rule LB1 says what the classes without rules of their own are. AL is what no table names.
const classes = ['AL', 'OP', 'CL', 'CP', 'QU', 'GL', 'NS', 'EX', 'SY', 'IS', 'PR', 'PO', 'NU', 'HL', 'ID', 'IN', 'HY', 'HH', 'BA', 'BB', 'B2', 'ZW', 'CM', 'ZWJ',
    'WJ', 'H2', 'H3', 'JL', 'JV', 'JT', 'RI', 'EB', 'EM', 'AK', 'AP', 'AS', 'VF', 'VI', 'CB', 'BK', 'CR', 'LF', 'NL', 'SP'];
const wide = inside(breaks.wide), first = inside(breaks.first_quote), last = inside(breaks.last_quote);
const marks = inside(breaks.south_east_marks), reserved = inside(breaks.reserved_pictures);
const line = new Map();
ranges(breaks.line, (c, value) => {
    const own = value === 'AI' ? 'AL' : value === 'CJ' ? 'NS' : value === 'SA' ? marks.has(c) ? 'CM' : 'AL' : value;
    assert(classes.includes(own), own);
    line.set(c, classes.indexOf(own));
});
for (const [each, bit] of [[wide, 64], [first, 128], [last, 256], [reserved, 512], [[0x25cc], 1024]]) for (const c of each) line.set(c, (line.get(c) || 0) | bit);
for (const [c, value] of line) if (!value) line.delete(c);
out += '\n// The classes of line breaking (UAX #14) after rule LB1, each a bit of a word, and what else its rules ask.\n';
classes.forEach((name, i) => { out += `pub const ${name}: u64 = 0x${(2 ** i).toString(16)}\n`; });
[['WIDE', 'East Asian width F, W or H.'], ['FIRST', 'A quote that opens: general category Pi.'], ['LAST', 'A quote that closes: Pf.'],
    ['RESERVED', 'A place kept for a picture to come.'], ['CIRCLE', 'U+25CC.']].forEach(([name, about], i) => {
    out += `// ${about}\npub const ${name}: u64 = 0x${(2n ** BigInt(48 + i)).toString(16)}\n`;
});
property('lineCode', 'Bits 0 to 5: the place of its class above. Bits 6 to 10: the others.', line, 2);
out += `
pub func line(scalar: u32): u64 {
    let code = lineCode(scalar) as u64
    return (1 as u64) << (code & 63) | code >> 6 << 48
}
`;
const words = ['Any', 'CR', 'LF', 'Newline', 'Extend', 'ZWJ', 'Format', 'Regional_Indicator', 'Katakana', 'Hebrew_Letter', 'ALetter', 'Single_Quote',
    'Double_Quote', 'MidNumLet', 'MidLetter', 'MidNum', 'Numeric', 'ExtendNumLet', 'WSegSpace'];
const word = new Map();
ranges(breaks.word, (c, value) => {
    assert(words.includes(value), value);
    word.set(c, words.indexOf(value));
});
ranges(tables.extended_pictographic, c => word.set(c, (word.get(c) || 0) | 32));
out += '\n// What a scalar is to the rules of words (UAX #29).\n';
words.forEach((name, i) => { out += `pub const WORD_${name.toUpperCase()}: u32 = ${i}\n`; });
out += '// Added to it for a picture.\npub const WORD_PICTURE: u32 = 32\n';
property('word', 'Which of these a scalar is.', word, 1);
save('breaks_tables.kon');
