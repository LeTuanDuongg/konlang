'use strict';
// The Unicode property ranges as a Kon module, for the pure-Kon text runtime (v2/runtime/kon/text.kon).
// generate.js writes it beside unicode_tables.h; run alone, this rewrites v2/runtime/kon/unicode_tables.kon from the
// pinned generated/tables.json.
//
// Indexing an array constant copies it first, so the ranges are copied once into memory the program owns, and each
// lookup searches them there.
const fs = require('node:fs');
const path = require('node:path');

const gcb = ['Other', 'CR', 'LF', 'Control', 'Extend', 'ZWJ', 'Regional_Indicator', 'Prepend', 'SpacingMark', 'L', 'V', 'T', 'LV', 'LVT'];
const incb = ['None', 'Extend', 'Consonant', 'Linker'];

function konTables(tables) {
    const parts = [['GCB', tables.grapheme_break, gcb], ['INCB', tables.indic_conjunct_break, incb],
        ['EP', tables.extended_pictographic, null]];
    let out = `// Generated from pinned Unicode ${tables.unicode_version} data by v2/unicode/kon_tables.js; do not edit.\n`;
    out += 'import "win32.kon" as w\n\n';
    gcb.forEach((value, i) => { out += `pub const GCB_${value.toUpperCase()}: u8 = ${i}\n`; });
    incb.forEach((value, i) => { out += `pub const INCB_${value.toUpperCase()}: u8 = ${i}\n`; });
    // Each table in the block: the first scalars (u32), the last scalars (u32), the values (u8). Byte 0 says ready,
    // bytes 8 to 15 are the INIT_ONCE.
    let at = 16;
    const places = [];
    for (const [name, rows, values] of parts) {
        const index = value => values ? values.indexOf(value) : value === true ? 1 : -1;
        for (const row of rows) if (index(row[2]) < 0) throw Error('Unknown Kon table property ' + row[2]);
        const list = (pick, type, map) => `const ${name}_${pick}: [${type}; ${rows.length}] = [\n` +
            rows.map(map).map((v, i) => (i % 16 === 0 ? '    ' : '') + v + (i === rows.length - 1 ? '' : ',') +
                (i % 16 === 15 || i === rows.length - 1 ? '\n' : ' ')).join('') + ']\n';
        out += list('FIRST', 'u32', r => r[0]) + list('LAST', 'u32', r => r[1]) + list('VALUE', 'u8', r => index(r[2]));
        places.push({ name, count: rows.length, first: at, last: at + rows.length * 4, value: at + rows.length * 8 });
        at += rows.length * 9;
        at = (at + 15) & ~15;
    }
    out += `\n@static_bytes(${at})\nextern "C" func block(): *u8\n`;
    out += 'extern "C" func InitOnceExecuteOnce(once: *u8, callback: Func<*u8, *u8, *u8, i32>, parameter: *u8, context: *u8): i32\n\n';
    out += '// Copies the ranges into the block, once for the process.\nfunc load(once: *u8, parameter: *u8, context: *u8): i32 {\n';
    out += '    var b = w.null8()\n    unsafe { b = block() }\n';
    for (const p of places) {
        out += `    let ${p.name.toLowerCase()}_first = ${p.name}_FIRST\n    let ${p.name.toLowerCase()}_last = ${p.name}_LAST\n` +
            `    let ${p.name.toLowerCase()}_value = ${p.name}_VALUE\n    for i in 0..(${p.count} as u64) {\n` +
            `        w.put32(b, ${p.first} + i * 4, ${p.name.toLowerCase()}_first[i])\n` +
            `        w.put32(b, ${p.last} + i * 4, ${p.name.toLowerCase()}_last[i])\n` +
            `        w.put8(b, ${p.value} + i, ${p.name.toLowerCase()}_value[i])\n    }\n`;
    }
    out += '    w.put8(b, 0, 1)\n    return 1\n}\n';
    out += 'func ready(): *u8 {\n    var b = w.null8()\n    unsafe { b = block() }\n' +
        '    if w.get8(b, 0) == 0 { unsafe { let done = InitOnceExecuteOnce(w.at8(b, 8), load, w.null8(), w.null8()) } }\n' +
        '    return b\n}\n';
    out += '// A binary search of `count` ranges whose first scalars are at `first`, last at `last`, values at `value`.\n';
    out += 'func search(b: *u8, count: u64, first: u64, last: u64, value: u64, scalar: u32): u8 {\n' +
        '    var low: u64 = 0\n    var high = count\n    while low < high {\n        let middle = low + (high - low) / 2\n' +
        '        if scalar < w.get32(b, first + middle * 4) { high = middle }\n' +
        '        else if scalar > w.get32(b, last + middle * 4) { low = middle + 1 }\n' +
        '        else { return w.get8(b, value + middle) }\n    }\n    return 0\n}\n';
    for (const p of places) {
        out += `// The ${p.name} property of a scalar, 0 outside its ranges.\n`;
        out += `pub func ${p.name.toLowerCase()}(scalar: u32): u8 {\n    return search(ready(), ${p.count}, ${p.first}, ${p.last}, ${p.value}, scalar)\n}\n`;
    }
    return out;
}
module.exports = { konTables };

if (require.main === module) {
    const tables = JSON.parse(fs.readFileSync(path.join(__dirname, 'generated/tables.json'), 'utf8'));
    const target = path.resolve(__dirname, '../runtime/kon/unicode_tables.kon');
    fs.writeFileSync(target, konTables(tables));
    console.log(`wrote ${target}`);
}
