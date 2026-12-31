'use strict';
// node v2/unicode/from_libunibreak.js FOLDER
// Writes generated/breaks.json and generated/break-cases.txt: the line and word breaking properties of Unicode 17.0.0 and the
// official cases for both, taken from the src/ of libunibreak 8.0.1 (FOLDER). LineBreak.txt, WordBreakProperty.txt,
// EastAsianWidth.txt and the two tests are not in data/, and nothing is downloaded. Its files are read as text.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const sha256 = {
    'linebreakdata.c': '4b244988558f6a4157c5100b44018fb28f4b820d131c5ad480995821c6cfa7a7',
    'linebreakauxdata.c': 'f581bab71c47a5dd696c03bb1f4688adfde18eef51a850095657584a73d7842c',
    'eastasianwidthdata.c': '88b8bf1f4a34d2e7aa101bc696dcc1b2cc70f4b8b4ac685ca50901ce7cbe6a29',
    'wordbreakdata.c': 'f2ca7d91066f3516eac1236c77f506e29e0cca8458481bb99f4286906f895f2e',
    'LineBreakTest.txt': '946d375cee196407ee13f954f793a744c988543b7f4f87d7a624152286484fd3',
    'WordBreakTest.txt': '04ea14dcd15076f44fddc43b29bce51cff383f852d990884e42e94ad63727f43',
};
const folder = process.argv[2];
if (!folder) { console.error('Usage: node v2/unicode/from_libunibreak.js folder-of-libunibreak/src'); process.exit(2); }
const files = {};
for (const [name, sum] of Object.entries(sha256)) {
    const data = fs.readFileSync(path.join(folder, name));
    assert.equal(createHash('sha256').update(data).digest('hex'), sum, name);
    files[name] = data.toString('utf8');
    assert(files[name].includes('-17.0.0.txt'), `${name} is not of Unicode 17.0.0`);
}
const table = (file, name) => {
    const start = files[file].indexOf(` ${name}[] = {`);
    assert(start > 0, name);
    return files[file].slice(start, files[file].indexOf('\n};', start));
};
const ranges = (file, name) => [...table(file, name).matchAll(/\{\s*0x([0-9A-F]+),\s*0x([0-9A-F]+)(?:,\s*[A-Z]+_(\w+))?\s*\}/g)]
    .map(([, first, last, value]) => [parseInt(first, 16), parseInt(last, 16), ...value ? [value] : []]);

// Neighbours with one value become one range.
function joined(rows) {
    const out = [];
    for (const [first, last, value] of rows.sort((a, b) => a[0] - b[0])) {
        const before = out[out.length - 1];
        if (before) assert(before[1] < first);
        if (before && before[1] === first - 1 && before[2] === value) before[1] = last;
        else out.push(value === undefined ? [first, last] : [first, last, value]);
    }
    return out;
}
const plane = [...table('linebreakdata.c', 'lb_prop_bmp').matchAll(/LBP_(\w+)/g)].map(row => row[1]);
assert.equal(plane.length, 65536);
const line = joined([...plane.map((value, c) => [c, c, value]), ...ranges('linebreakdata.c', 'lb_prop_supplementary').filter(row => row[2] !== 'Undefined')])
    .filter(row => row[2] !== 'XX' && row[2] !== 'SG');
const wide = joined(ranges('eastasianwidthdata.c', 'eaw_prop').filter(row => 'FWH'.includes(row[2])).map(row => row.slice(0, 2)));
const out = {
    schema_version: 1, unicode_version: '17.0.0', source: 'libunibreak 8.0.1', source_sha256: sha256, line, wide,
    first_quote: ranges('linebreakauxdata.c', 'lb_prop_pi_qu'), last_quote: ranges('linebreakauxdata.c', 'lb_prop_pf_qu'),
    south_east_marks: ranges('linebreakauxdata.c', 'lb_prop_sa_cm'), reserved_pictures: ranges('linebreakauxdata.c', 'lb_prop_potential_emoji'),
    word: joined(ranges('wordbreakdata.c', 'wb_prop_default').filter(row => row[2] !== 'Undefined')),
};
// One range a line keeps the changes of a new version readable.
fs.writeFileSync(path.join(__dirname, 'generated/breaks.json'), `{\n${Object.entries(out).map(([key, value]) => `"${key}":${Array.isArray(value)
    ? `[\n${value.map(row => JSON.stringify(row)).join(',\n')}\n]` : JSON.stringify(value)}`).join(',\n')}\n}\n`);

// Each case on a line: "L" or "W", then the scalars with "|" where a break belongs and "." where none does.
let cases = '# The official LineBreakTest-17.0.0.txt (L) and WordBreakTest-17.0.0.txt (W), as v2/unicode/from_libunibreak.js writes them.\n';
let count = 0;
for (const [name, letter] of [['LineBreakTest.txt', 'L'], ['WordBreakTest.txt', 'W']]) for (const row of files[name].split(/\r?\n/)) {
    const text = row.split('#')[0].trim();
    if (!text) continue;
    const parts = text.split(/\s+/);
    assert(parts[0] === (letter === 'L' ? '×' : '÷') && parts[parts.length - 1] === '÷', text);
    cases += letter + parts.slice(1, -1).map(part => part === '×' ? '.' : part === '÷' ? '|' : parseInt(part, 16).toString(16)).join('') + '\n';
    count++;
}
fs.writeFileSync(path.join(__dirname, 'generated/break-cases.txt'), cases);
console.log(`${line.length} ranges of lines, ${out.word.length} of words, ${wide.length} of width, ${count} cases`);
