'use strict';
// node v2/absorb/md4c/tables.js SOURCES [--check]
// Writes v2/lib/markdown_tables.kon from the two tables of md4c in the folder of fetched sources: the names of characters in
// src/entity.c, and what Unicode calls punctuation or a symbol in src/md4c.c. It reads them as text and runs nothing.
//
// Each table is a text literal, as in v2/unicode/std_tables.js: six bits a letter, '0' to 'o'.
//   names       all names, sorted by their bytes, one behind the other
//   places      for each name 3 letters for where it begins and 3 for its character, or 0x3f000 and the number of its pair; 3 for the end
//   pairs       two characters of 3 letters
//   punctuation the first and the last of each range from U+0080 on, 4 letters each
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const [sources, option] = process.argv.slice(2);
assert(sources, 'usage: node v2/absorb/md4c/tables.js SOURCES [--check]');
const read = name => fs.readFileSync(path.join(sources, 'md4c/src', name), 'utf8');
const letters = (value, count) => {
    assert(value >= 0 && value < 64 ** count, `${value} in ${count} letters`);
    let text = '';
    for (let i = count - 1; i >= 0; i--) text += String.fromCharCode(48 + Math.floor(value / 64 ** i) % 64);
    return text;
};

const entities = [...read('entity.c').matchAll(/\{ "&(\w+);", \{ (\d+), (\d+) \} \}/g)].map(([, name, first, second]) => [name, +first, +second]);
assert.equal(entities.length, 2125);
entities.sort((a, b) => (a[0] < b[0] ? -1 : 1));
let names = '', places = '', pairs = '', pairCount = 0;
for (const [name, first, second] of entities) {
    assert(first < 0x3f000);
    places += letters(names.length, 3) + letters(second ? 0x3f000 + pairCount++ : first, 3);
    if (second) pairs += letters(first, 3) + letters(second, 3);
    names += name;
}
places += letters(names.length, 3);

const code = read('md4c.c');
const from = code.indexOf('PUNCT_MAP[]');
assert(from > 0);
const ranges = [...code.slice(from, code.indexOf('};', from)).matchAll(/R\((0x\w+),(0x\w+)\)|S\((0x\w+)\)/g)].map(m => [Number(m[1] || m[3]), Number(m[2] || m[3])]).filter(([first]) => first > 127);
ranges.forEach(([first, last], i) => assert(first <= last && (!i || ranges[i - 1][1] < first)));
const punctuation = ranges.map(range => range.map(c => letters(c, 4)).join('')).join('');

const table = (name, text) => `\nfunc ${name}(): str {\n    return """\n        ${text}\n        """\n}\n`;
const out = `// Made by v2/absorb/md4c/tables.js from the tables of md4c (THIRD_PARTY_NOTICES.md); do not edit. It also says how they are laid out.

func three(table: view str, at: u64): u32 { return ((table.byte(at) as u32 + 16) & 63) << 12 | ((table.byte(at + 1) as u32 + 16) & 63) << 6 | ((table.byte(at + 2) as u32 + 16) & 63) }
func four(table: view str, at: u64): u32 { return three(table, at) << 6 | ((table.byte(at + 3) as u32 + 16) & 63) }
${table('nameText', names)}${table('places', places)}${table('pairs', pairs)}${table('ranges', punctuation)}
// The character of a name without \`&\` and \`;\`, and the second of a pair 32 bits higher. 0 if there is none.
pub func entity(name: ViewSlice<u8>): u64 {
    let index = places()
    let text = nameText()
    var low: u64 = 0
    var high: u64 = ${entities.length}
    while low < high {
        let middle = (low + high) / 2
        let from = three(index, middle * 6) as u64
        let size = three(index, middle * 6 + 6) as u64 - from
        // Which of the two comes first.
        var i: u64 = 0
        while i < size && i < name.length && name[i] == text.byte(from + i) { i += 1 }
        if i == size && i == name.length {
            let value = three(index, middle * 6 + 3) as u64
            if value < 0x3f000 { return value }
            let pair = (value - 0x3f000) * 6
            return three(pairs(), pair) as u64 | (three(pairs(), pair + 3) as u64) << 32
        }
        let isBefore = i == name.length || i < size && name[i] < text.byte(from + i)
        if isBefore { high = middle } else { low = middle + 1 }
    }
    return 0
}

// Whether Unicode calls it punctuation or a symbol, from U+0080 on.
pub func isPunctuation(scalar: u32): bool {
    let table = ranges()
    var low: u64 = 0
    var high: u64 = ${ranges.length}
    while low < high {
        let middle = (low + high) / 2
        if scalar < four(table, middle * 8) { high = middle } else if scalar > four(table, middle * 8 + 4) { low = middle + 1 } else { return true }
    }
    return false
}
`;
const target = path.join(__dirname, '../../lib/markdown_tables.kon');
if (option === '--check') assert(fs.readFileSync(target, 'utf8') === out, 'v2/lib/markdown_tables.kon is not what v2/absorb/md4c/tables.js makes');
else fs.writeFileSync(target, out);
console.log(`markdown_tables.kon: ${entities.length} names, ${ranges.length} ranges, ${names.length + places.length + pairs.length + punctuation.length} letters`);
