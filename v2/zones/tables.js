'use strict';
// node v2/zones/tables.js ZONEINFO VERSION [--check]
// Writes v2/lib/zone_tables.kon from a folder of time zone files (TZif, RFC 9636) as zic makes them, such as cctz's
// testdata/zoneinfo. README.md says where they come from. The files are read as data, and every zone is unpacked again and
// compared before anything is written.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const [folder, version, check] = process.argv.slice(2);
if (!folder || !version) { console.error('Usage: node v2/zones/tables.js zoneinfo-folder version [--check]'); process.exit(2); }

const files = [];
(function walk(at, name) {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
        const next = path.join(at, entry.name);
        if (entry.isDirectory()) walk(next, `${name}${entry.name}/`);
        else {
            const data = fs.readFileSync(next);
            if (data.toString('latin1', 0, 4) === 'TZif') files.push({ name: name + entry.name, data });
        }
    }
})(folder, '');
assert(files.length > 300, `only ${files.length} zones in ${folder}`);
files.sort((a, b) => a.name < b.name ? -1 : 1);

function parse({ name, data }) {
    const count = at => [20, 24, 28, 32, 36, 40].map(place => data.readUInt32BE(at + place));
    let [utc, standard, leaps, times, kinds, letters] = count(0);
    assert(data[4] >= 0x32, `${name} has no times of 64 bits`);
    const start = 44 + times * 5 + kinds * 6 + letters + leaps * 8 + standard + utc;
    [utc, standard, leaps, times, kinds, letters] = count(start);
    assert(leaps === 0 && kinds > 0, name);
    const at = start + 44, which = at + times * 8, kind = which + times, text = kind + kinds * 6;
    const word = place => data.toString('latin1', text + place, data.indexOf(0, text + place));
    const rule = data.toString('latin1', text + letters + standard + utc + 1, data.length - 1);
    assert(rule && !rule.includes('\n'), name);
    return {
        kinds: Array.from({ length: kinds }, (_, i) => ({ seconds: data.readInt32BE(kind + i * 6), summer: data[kind + i * 6 + 4], name: word(data[kind + i * 6 + 5]) })),
        changes: Array.from({ length: times }, (_, i) => [Number(data.readBigInt64BE(at + i * 8)), data[which + i]]),
        rule,
    };
}

// Digits of base 90: the letters of ASCII that need no care inside a text of Kon.
const digits = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).filter(c => !'"\\{}'.includes(c));
assert.equal(digits.length, 90);
const put = (value, size) => {
    let out = '';
    for (let i = 0; i < size; i++) { out = digits[value % 90] + out; value = Math.floor(value / 90); }
    assert(value === 0 && out.length === size, `${value} in ${size} digits`);
    return out;
};
// A list of texts, each once and ended by a space, and where one begins.
const shared = () => {
    let text = '';
    const places = new Map();
    return { place: item => { assert(!item.includes(' ')); if (!places.has(item)) { places.set(item, text.length); text += item + ' '; } return put(places.get(item), 2); }, text: () => text };
};
const rules = shared(), kinds = shared();
// A change comes as hours after the one before: two digits, of which the first is at most 85. 86 says that the next changes stand
// elsewhere, three digits for where and one for how many. 87 says that three digits of hours follow, 88 five digits of seconds, and 89
// that this change is not to what was there before the last one, but to the kind the next digit names.
const runs = new Map();
function packed({ kinds: all, changes, rule }, start) {
    let out = rules.place(rule) + put(all.length, 1);
    for (const { seconds, summer, name } of all) out += kinds.place(put((seconds + 90000) * 2 + summer, 3) + name);
    out += put(changes.length, 2);
    const each = changes.map(([at, kind], i) => {
        if (i === 0) return put(kind, 1) + put(at + 5000000000, 6);
        let out = '';
        if (i < 2 ? kind !== 0 : kind !== changes[i - 2][1]) out += digits[89] + put(kind, 1);
        const step = at - changes[i - 1][0];
        assert(step > 0);
        if (step % 3600 || step / 3600 >= 90 ** 3) out += digits[88] + put(step, 5);
        else if (step / 3600 < 86 * 90) out += put(step / 3600, 2);
        else out += digits[87] + put(step / 3600, 3);
        return out;
    });
    // Neighbours often changed their clocks together. A run is found by its first four changes, and only runs written out are pointed at.
    let written = [];
    for (let i = 0; i < each.length;) {
        let best = { count: 0 };
        for (const run of i > 0 && runs.get(each.slice(i, i + 4).join(' ')) || []) {
            let count = 0;
            while (count < 89 && i + count < each.length && run.at + count < run.all.length && run.all[run.at + count].text === each[i + count]) count++;
            if (count > best.count) best = { count, place: run.all[run.at].place };
        }
        if (each.slice(i, i + best.count).join('').length > 5) {
            out += digits[86] + put(best.place, 3) + put(best.count, 1);
            i += best.count;
            written = [];
        } else {
            written.push({ text: each[i], place: start + out.length });
            if (written.length >= 4) {
                const key = written.slice(-4).map(one => one.text).join(' ');
                runs.set(key, [...(runs.get(key) || []), { all: written, at: written.length - 4 }]);
            }
            out += each[i++];
        }
    }
    return out;
}

let zones = '';
let names = '';
let before = '';
const places = new Map();
for (const file of files) {
    const parsed = parse(file), same = JSON.stringify(parsed);
    if (!places.has(same)) { places.set(same, zones.length); zones += packed(parsed, zones.length); }
    assert(/^[A-Za-z0-9_+\-/]+$/.test(file.name) && file.name.length < 90);
    let kept = 0;
    while (kept < before.length && file.name[kept] === before[kept]) kept++;
    names += put(kept, 1) + put(file.name.length - kept, 1) + file.name.slice(kept) + put(places.get(same), 3);
    before = file.name;
}

// Back again.
const number = (text, at, size) => { let value = 0; for (let i = 0; i < size; i++) { const digit = digits.indexOf(text[at + i]); assert(digit >= 0); value = value * 90 + digit; } return value; };
const word = (text, at) => text.slice(at, text.indexOf(' ', at));
for (let at = 0, i = 0; at < names.length; i++) {
    const length = number(names, at + 1, 1);
    const name = files[i > 0 ? i - 1 : 0].name.slice(0, number(names, at, 1)) + names.slice(at + 2, at + 2 + length);
    let place = number(names, at + 2 + length, 3);
    at += length + 5;
    const next = size => { place += size; return number(zones, place - size, size); };
    const rule = word(rules.text(), next(2));
    const all = Array.from({ length: next(1) }, () => { const text = word(kinds.text(), next(2)), first = number(text, 0, 3); return { seconds: (first >> 1) - 90000, summer: first & 1, name: text.slice(3) }; });
    const changes = [];
    const count = next(2);
    let back = 0, left = 0;
    for (let k = 0; k < count; k++) {
        if (left > 0 && --left === 0) place = back;
        if (k > 0 && left === 0 && zones[place] === digits[86]) { next(1); const from = next(3); left = next(1); back = place; place = from; }
        if (k === 0) { const kind = next(1); changes.push([next(6) - 5000000000, kind]); continue; }
        let kind = k < 2 ? 0 : changes[k - 2][1], first = next(1);
        if (first === 89) { kind = next(1); first = next(1); }
        const step = first === 88 ? next(5) : first === 87 ? next(3) * 3600 : (first * 90 + next(1)) * 3600;
        changes.push([changes[k - 1][0] + step, kind]);
    }
    assert.deepEqual({ kinds: all, changes, rule }, parse(files[i]), name);
    assert.equal(name, files[i].name);
}

const sum = createHash('sha256');
for (const { name, data } of files) sum.update(`${name}\0${data.length}\0`).update(data);
const table = (name, about, text) => `\n// ${about}\npub func ${name}(): str { return "${text}" }\n`;
const out = `// Made by v2/zones/tables.js from the time zone database ${version}; do not edit. It also says how the tables are laid out.
// The database is in the public domain. SHA-256 of the ${files.length} files: ${sum.digest('hex')}

// Which release of the database it is.
pub func version(): str { return "${version}" }
${table('names', 'Each name in order: how many letters of the name before it keeps, how many are new, those, and where its zone begins in `zones`.', names)}${table('zones', 'Each zone: its rule, its kinds and its changes.', zones)}${table('kinds', 'What a clock can show: the distance from UTC with whether it is summer time, and its short name.', kinds.text())}${table('rules', 'What goes on after the last change, as POSIX writes it.', rules.text())}`;
const target = path.resolve(__dirname, '../lib/zone_tables.kon');
if (check === '--check') {
    assert.equal(fs.readFileSync(target, 'utf8').replaceAll('\r\n', '\n'), out, 'v2/lib/zone_tables.kon is not what this makes');
    console.log('v2/lib/zone_tables.kon is up to date');
} else {
    fs.writeFileSync(target, out);
    console.log(`zone_tables.kon: ${files.length} names, ${places.size} zones; letters: names ${names.length}, zones ${zones.length}, kinds ${kinds.text().length}, rules ${rules.text().length}`);
}
