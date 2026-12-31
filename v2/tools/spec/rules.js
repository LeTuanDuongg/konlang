'use strict';
// The rules of the specification and the tests that name them (extra roadmap X6.12, v2/tools/spec/README.md).
//
//   node v2/tools/spec/rules.js [SPEC.md]       the gate row: fails when a rule without a test is new, or a test names none
//   node v2/tools/spec/rules.js --list [26.35]  every rule with its number, its name and its tests
//   node v2/tools/spec/rules.js --untested [26] those without one
//   node v2/tools/spec/rules.js --shorten       takes rules that have a test now, or are gone, off untested.txt
//   node v2/tools/spec/rules.js --self-test     faults planted in small specifications have to be found
//
// The text of the specification is read and never written. A rule is a numbered item, a bullet, a row of a table, or a paragraph
// that says what must, cannot or is refused, in a section that lays down the language. Its number is its section and its place
// there (`26.35#4`), for reading; its name is the section and its first words (`26.35/shared-is-only-ever-a-view`), which stays
// when a rule is put before it. A test names the rules it tests in a comment: `spec: 26.35/shared-is-only-ever-a-view`.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../../..');

// Sections that lay down nothing: history, plans, lists of examples, and what was removed.
const NOT_RULES = new Map([
    ['13', 'how V1 source was moved to V2; V1 is gone'],
    ['14', 'a list of tests to write'],
    ['15', 'the order of the work'],
    ['17', 'an example'],
    ['18', 'which design decision is built where'],
    ['22', 'examples'],
    ['23', 'why it was decided so'],
    ['24', 'examples'],
    ['26.7', 'removed'],
]);
const NORMATIVE = /\b(must|must not|cannot|can not|may not|never|always|only|refused|refuses|reject|rejects|rejected|not allowed|is an error|illegal|invalid|required|requires)\b|`K2-[A-Z]+-\d+`/i;

const plain = text => text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '');
function nameOf(text) {
    // What stands in bold at the start says what the rule is about; else its first words do.
    const bold = /^\*\*(.+?)\*\*/s.exec(text);
    const words = plain(bold ? bold[1] : text).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
    return words.slice(0, bold ? 8 : 7).join('-') || 'unnamed';
}

function rulesOf(text) {
    const out = [];
    let section = '', skipped = true, code = false, block = null, table = 0;
    const counts = new Map(), names = new Map();
    const add = (kind, words, line) => {
        if (skipped || !section) return;
        const place = (counts.get(section) ?? 0) + 1;
        counts.set(section, place);
        const base = `${section}/${nameOf(words)}`, again = (names.get(base) ?? 0) + 1;
        names.set(base, again);
        out.push({ number: `${section}#${place}`, id: again === 1 ? base : `${base}-${again}`, section, kind, line, text: plain(words).replace(/\s+/g, ' ').trim() });
    };
    const flush = () => {
        if (!block) return;
        if (block.kind !== 'paragraph' || NORMATIVE.test(block.text.replace(/^Tests?: .*$/gm, ''))) add(block.kind, block.text, block.line);
        block = null;
    };
    text.replaceAll('\r', '').split('\n').forEach((raw, i) => {
        const line = i + 1;
        if (/^\s*(```|~~~)/.test(raw)) { if (!code) flush(); code = !code; return; }
        if (code) return;
        const head = /^(#{2,5}) +(?:§)?(\d+(?:\.\d+)*[A-Z]?)?\.? *(.*)$/.exec(raw);
        if (head) {
            flush();
            table = 0;
            // A heading without a number belongs to the section it is in.
            if (head[2]) section = head[2];
            const chain = section.split('.').map((_, k, all) => all.slice(0, k + 1).join('.'));
            skipped = chain.some(part => NOT_RULES.has(part)) || /\(removed\)/i.test(head[3]);
            return;
        }
        if (/^\|/.test(raw)) {
            if (table === 0) flush();
            // The head of a table and the line under it are none.
            if (++table > 2) add('row', raw.replace(/^\|\s*/, '').replace(/\s*\|\s*$/, '').replace(/\s*\|\s*/g, ' | '), line);
            return;
        }
        table = 0;
        if (!raw.trim()) { flush(); return; }
        const item = /^(?:(\d+)\. +|[-*] +)(.*)$/.exec(raw);
        if (item) {
            flush();
            if (/^Tests?: /.test(item[2])) return;
            block = { kind: item[1] ? 'item' : 'bullet', text: item[2], line };
        } else if (block) block.text += '\n' + raw.trim();
        // `**Revision 1.4 ...` tells what was approved when.
        else if (!/^(Tests?: |>|---|!\[|<|\*\*Revision \d)/.test(raw)) block = { kind: 'paragraph', text: raw.trim(), line };
    });
    flush();
    return out;
}

// `spec: 26.35/name, 26.42/other` in a comment of a test, on one line or each on its own.
function namedBy(files) {
    const out = new Map(), bad = [];
    for (const [file, text] of files) {
        text.split('\n').forEach((line, i) => {
            const at = /(?:\/\/|#|\*)\s*spec:\s*(\S.*?)\s*(?:\*\/)?\s*$/.exec(line);
            if (!at) return;
            for (const name of at[1].split(/[\s,]+/).filter(Boolean)) {
                if (!/^\d+(\.\d+)*[A-Z]?\/[a-z0-9-]+$/.test(name)) { bad.push(`${file}:${i + 1}: \`${name}\` is not the name of a rule, such as 26.35/shared-is-only-ever-a-view`); continue; }
                if (!out.has(name)) out.set(name, []);
                if (!out.get(name).includes(file)) out.get(name).push(file);
                out.get(name).place ??= `${file}:${i + 1}`;
            }
        });
    }
    return { names: out, bad };
}

// What is wrong, and what the list may lose. `kept` is the list of rules known to have no test.
function judge(rules, named, kept) {
    const known = new Map(rules.map(r => [r.id, r]));
    const wrong = [...named.bad];
    for (const [name, files] of named.names) if (!known.has(name)) wrong.push(`${files.place}: no rule of the specification is called ${name}`);
    const untested = rules.filter(r => !named.names.has(r.id));
    const listed = new Set(kept), gone = kept.filter(name => !known.has(name));
    if (listed.size !== kept.length) wrong.push('untested.txt has a line twice');
    // A rule whose first words were changed is another name in the same section: as many new names as old ones left are taken.
    const spare = new Map();
    for (const name of gone) spare.set(name.split('/')[0], (spare.get(name.split('/')[0]) ?? 0) + 1);
    const renamed = [], fresh = [];
    for (const rule of untested) {
        if (listed.has(rule.id)) continue;
        const left = spare.get(rule.section) ?? 0;
        if (left > 0) { spare.set(rule.section, left - 1); renamed.push(rule); } else fresh.push(rule);
    }
    for (const rule of fresh) wrong.push(`${rule.number} has no test and is not in untested.txt: ${rule.id}\n    ${rule.text.slice(0, 150)}`);
    const shorter = [...untested.filter(r => listed.has(r.id)), ...renamed];
    return { wrong, untested, fresh, renamed, shorter: shorter.map(r => r.id), spare: kept.length - shorter.length };
}

function testFiles() {
    const out = [];
    const walk = folder => {
        for (const entry of fs.readdirSync(path.join(root, folder), { withFileTypes: true })) {
            const name = `${folder}/${entry.name}`;
            if (entry.isDirectory()) { if (!['node_modules', 'games', 'target'].includes(entry.name)) walk(name); continue; }
            if (!/\.(js|kon|c)$/.test(entry.name)) continue;
            // A test: a program of a tests or testdata folder, or a file that is called one.
            if (/\/(tests|testdata|fixtures|conformance)\//.test(name) || /_test\.|test\.js$/.test(name)) out.push([name, fs.readFileSync(path.join(root, name), 'utf8')]);
        }
    };
    for (const folder of ['v2', 'editors']) walk(folder);
    return out;
}

const listPath = path.join(__dirname, 'untested.txt');
const readList = () => fs.readFileSync(listPath, 'utf8').replaceAll('\r', '').split('\n').filter(l => l && !l.startsWith('#'));

function selfTest() {
    const assert = require('node:assert/strict');
    const spec = '## 1. A\n\n1. **First thing.** It must hold.\n2. Second.\n\nA story.\n\nNobody may ever do this; it is refused.\n\nTests: `x.js` must run.\n\n| a | b |\n| - | - |\n| `one` | 1 |\n\n```kon\n- not a rule, must\n```\n\n### 1.1 B\n\n- Second.\n- Second.\n  It goes on, never alone.\n\n### 1.2 C (removed)\n\n- Gone.\n\n## 14. List\n\n- No rule, must.\n';
    const rules = rulesOf(spec), ids = rules.map(r => r.id);
    assert.deepEqual(ids, ['1/first-thing', '1/second', '1/nobody-may-ever-do-this-it-is', '1/one-1', '1.1/second', '1.1/second-it-goes-on-never-alone']);
    assert.deepEqual(rules.map(r => r.number), ['1#1', '1#2', '1#3', '1#4', '1.1#1', '1.1#2']);
    const mark = text => namedBy([['t.js', text]]);
    const none = mark('');
    let faults = 0;
    const finds = (what, got, words) => { assert.ok(got.wrong.some(w => w.includes(words)), `${what}: ${got.wrong.join('; ')}`); faults++; };
    assert.deepEqual(judge(rules, none, ids).wrong, []);
    finds('a new rule without a test', judge(rulesOf(spec + '\n## 2. D\n\n- A new one.\n'), none, ids), '2/a-new-one');
    finds('a new rule in an old section', judge(rulesOf(spec.replace('2. Second.', '2. Second.\n3. Third.')), none, ids), '1/third');
    finds('a rule taken off the list by hand', judge(rules, none, ids.slice(1)), '1/first-thing');
    finds('a test that names no rule', judge(rules, mark('// spec: 1/never-written'), ids), 't.js:1: no rule of the specification is called 1/never-written');
    finds('a mark that is no name', judge(rules, mark('// spec: first thing'), ids), 'is not the name of a rule');
    finds('a rule that lost its test', judge(rules, none, ids.filter(i => i !== '1/second')), '1/second');
    finds('two new names for one old', judge(rulesOf(spec.replace('**First thing.**', '**Other thing.**').replace('2. Second.', '2. Second.\n3. Third.')), none, ids), 'has no test');
    // What is allowed: a mark, other words at the start of a rule, a rule put before others, a rule taken out.
    assert.deepEqual(judge(rules, mark('// spec: 1/second, 1.1/second\n  # spec: 1/one-1'), ids).shorter.length, ids.length - 3);
    const other = judge(rulesOf(spec.replace('**First thing.**', '**Other thing.**')), none, ids);
    assert.deepEqual([other.wrong, other.renamed.map(r => r.id)], [[], ['1/other-thing']]);
    assert.deepEqual(judge(rulesOf(spec.replace('1. **First', '1. Zero.\n2. **First')), mark('// spec: 1/zero'), ids).wrong, []);
    assert.deepEqual(judge(rulesOf(spec.replace('2. Second.\n', '')), none, ids).wrong, []);
    console.log(`Rules of the specification: ${faults} planted faults found`);
}

function main(args) {
    if (args[0] === '--self-test') { selfTest(); return 0; }
    // The gate names the file, so that its control can give another.
    let spec = 'docs/KON_V2_SPEC.md';
    if (args.length === 1 && args[0].endsWith('.md')) spec = args.shift();
    if (args.length === 0) selfTest();
    const rules = rulesOf(fs.readFileSync(path.join(root, spec), 'utf8'));
    const named = namedBy(testFiles());
    if (args[0] === '--list' || args[0] === '--untested') {
        for (const rule of rules) {
            if (args[1] && rule.section !== args[1] && !rule.section.startsWith(args[1] + '.')) continue;
            const tests = named.names.get(rule.id);
            if (args[0] === '--untested' && tests) continue;
            console.log(`${rule.number}\t${rule.id}\t${tests ? tests.join(', ') : '-'}\n    ${rule.text.slice(0, 200)}`);
        }
        return 0;
    }
    if (args.length > 0 && args[0] !== '--shorten') { console.error('usage: rules.js [SPEC.md | --list [SECTION] | --untested [SECTION] | --shorten | --self-test]'); return 2; }
    const got = judge(rules, named, fs.existsSync(listPath) ? readList() : []);
    if (args[0] === '--shorten') {
        if (got.wrong.length > 0) { console.error(got.wrong.join('\n')); console.error('untested.txt is as it was: it only gets shorter'); return 1; }
        const order = new Map(rules.map((r, i) => [r.id, i]));
        const lines = got.shorter.sort((a, b) => order.get(a) - order.get(b));
        fs.writeFileSync(listPath, HEADER + lines.join('\n') + '\n');
        console.log(`untested.txt: ${lines.length} rules, ${got.spare} fewer`);
        return 0;
    }
    if (got.wrong.length > 0) {
        console.error(got.wrong.join('\n'));
        console.error('\nName the test of a new rule in the test: `// spec: SECTION/name` (rules.js --list SECTION shows the names). untested.txt only gets shorter.');
        return 1;
    }
    const tested = rules.length - got.untested.length;
    console.log(`Rules of the specification: ${rules.length}, ${tested} named by a test, ${got.untested.length} without one` +
        (got.spare > 0 ? ` (${got.spare} fewer than untested.txt says: run --shorten)` : '') + ': PASS');
    return 0;
}
const HEADER = '# Rules of docs/KON_V2_SPEC.md that no test names yet (v2/tools/spec/rules.js). This list only gets shorter: a new rule\n# comes with its test. Taking a line out by hand fails the gate unless a test names the rule.\n';
module.exports = { rulesOf, namedBy, judge, HEADER };
if (require.main === module) process.exitCode = main(process.argv.slice(2));
