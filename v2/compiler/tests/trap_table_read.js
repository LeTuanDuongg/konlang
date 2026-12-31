'use strict';
// Reads the trap reporter's table (v2/compiler/trap_table_v2.kon) out of a program, on its own terms, and the code that
// calls the reporter. For trap_table.js.
const fs = require('node:fs');

function image(file) {
    const b = Buffer.isBuffer(file) ? file : fs.readFileSync(file);
    const pe = b.readUInt32LE(60), count = b.readUInt16LE(pe + 6), optional = b.readUInt16LE(pe + 20);
    const sections = [];
    for (let i = 0, at = pe + 24 + optional; i < count; i++, at += 40) {
        sections.push({ name: b.toString('latin1', at, at + 8).replace(/\0+$/, ''), rva: b.readUInt32LE(at + 12), raw: b.readUInt32LE(at + 20),
            size: Math.min(b.readUInt32LE(at + 8), b.readUInt32LE(at + 16)) });
    }
    return { b, sections, section: name => sections.find(s => s.name === name) };
}
// The table is found by its form: the counts, the offsets and the first function's place all have to make sense.
function table(x) {
    const { b } = x, rdata = x.section('.rdata'), text = x.section('.text');
    const found = [];
    for (let at = rdata.raw; at + 24 <= rdata.raw + rdata.size; at += 8) {
        const count = b.readUInt32LE(at + 4), names = b.readUInt32LE(at + 8), paths = b.readUInt32LE(at + 12);
        if (!count || names < 24 + count * 8 || paths <= names || names % 4 || paths % 4 || at + paths + 4 > rdata.raw + rdata.size) continue;
        const records = b.readUInt32LE(at + 16), texts = b.readUInt32LE(at + 20);
        if (records <= paths || texts < records || at + texts > rdata.raw + rdata.size) continue;
        if (b.readUInt32LE(at + 24) !== 0 || b.readUInt32LE(at + 28) !== 24 + count * 8) continue;
        const base = at - rdata.raw + rdata.rva + 4 + b.readInt32LE(at);
        if (base < text.rva || base >= text.rva + text.size) continue;
        found.push({ at, base, count, names, paths, records, texts });
    }
    if (found.length !== 1) throw Error(`${found.length} trap tables found`);
    return found[0];
}
function cursor(b, at) {
    return {
        at,
        byte() { return b[this.at++]; },
        varint() {
            let value = 0, scale = 1;
            for (;;) {
                const byte = b[this.at++];
                value += (byte & 127) * scale;
                if (byte < 128) return value;
                scale *= 128;
            }
        },
    };
}
// Every site: { fn, rva (the return address), kind (0 a call), trap: {name, path, line} or null, frame: likewise,
// told: the record of what it tells plus one or 0, says: that record }.
function read(file) {
    const x = image(file), t = table(x), { b } = x;
    const names = [], paths = [];
    const text = c => { const n = c.varint(); const s = b.toString('utf8', c.at, c.at + n); c.at += n; return s; };
    const path = i => paths[i] ??= text(cursor(b, t.at + b.readUInt32LE(t.at + t.paths + 4 * i)));
    const name = i => names[i] ??= (() => {
        const c = cursor(b, t.at + b.readUInt32LE(t.at + t.names + 4 * i));
        const p = path(c.varint());
        return { name: text(c), path: p };
    })();
    // What a stop tells: the text, with a byte 1 to 4 for a value and one for its type behind it, and how many values it has.
    const words = record => {
        const c = cursor(b, t.at + t.records + record), at = t.texts + c.varint(), count = c.varint();
        if (count > 3) throw Error('a stop tells more than three values');
        return { text: text(cursor(b, t.at + at)), count };
    };
    const place = (owner, line) => owner ? { ...name(owner - 1), line } : null;
    const sites = [];
    let before = -1;
    for (let f = 0; f < t.count; f++) {
        const start = b.readUInt32LE(t.at + 24 + 8 * f), c = cursor(b, t.at + b.readUInt32LE(t.at + 28 + 8 * f));
        if (start <= before) throw Error('functions out of order');
        before = start;
        const count = c.varint(), own = c.varint();
        let line = c.varint(), at = start;
        for (let i = 0; i < count; i++) {
            const entry = c.at;
            at += c.varint();
            // 13: what the stop tells comes before what it is.
            let info = c.byte(), told = 0;
            if (info === 13) { told = c.varint() + 1; info = c.byte(); }
            const code = info & 15, step = info >> 4 === 15 ? c.varint() : info >> 4;
            line += step & 1 ? -(step + 1) / 2 : step / 2;
            let kind = code, trap = place(own, line), frame = place(own, line);
            if (code === 11 || code === 12) [kind, trap] = [code === 11 ? 4 : 8, null];
            if (code === 9 || code === 10) {
                kind = c.varint();
                const owner = c.varint();
                trap = place(owner, c.varint());
                if (code === 10) { const f = c.varint(); frame = place(f, c.varint()); }
            } else if (code > 12) throw Error('a site of no known form');
            if (kind === 0) trap = null;
            if (told && !kind) throw Error('a call tells something');
            sites.push({ fn: t.base + start, rva: t.base + at, kind, trap, frame, entry, info: c.at, told, says: told ? words(told - 1) : null });
        }
    }
    return { x, table: t, sites };
}
module.exports = { image, read };
