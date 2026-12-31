'use strict';
// node v2/compiler/tests/lsp_editor.js KON
// What `kon lsp` adds to a page: inlay hints compared with a golden rendering, also while a line is being typed;
// completions of overloads, of `dyn` methods and after `dyn`; and every quick fix applied, after which the diagnostic
// is gone for the server and `kon check` accepts the file; and the names inside texts and patterns, each place of them.
// spec: 26.25/let-x-for-v-in-without-a, 26.25/f-x-where-the-parameter-is-a, 26.25/xs-add-1-o-unwrap-edit-or
// spec: 26.25/return-x-where-an-owned-local-leaves, 26.25/a-call-of-a-function-with-contexts, 26.25/completion
// spec: 26.25/quick-fixes, 26.25/k2-own-001-clone-the-value-where, 26.25/k2-own-002-write-take
// spec: 26.25/k2-borrow-001-k2-borrow-004-copy, 26.25/k2-borrow-002-make-the-variable-var
// spec: 26.25/k2-borrow-003-add-the-parameter-to, 26.25/k2-call-001-write-edit-or-view
// spec: 26.25/k2-type-002-convert-a-number-with, 26.25/k2-match-001-add-a-arm
// spec: 26.25/k2-taint-001-pass-the-value-through, 26.106/in-an-editor
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Server } = require('../../../benchmarks/v3/lsp/client.js');

const root = path.resolve(__dirname, '../../..');
const kon = path.resolve(process.argv[2]);
const fixtures = path.join(__dirname, 'fixtures/editor');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-editor-'));
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const offset = (text, p) => text.split('\n').slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.character;
const place = (text, at) => { const before = text.slice(0, at).split('\n'); return { line: before.length - 1, character: before.at(-1).length }; };
function applied(text, edits) {
    for (const e of [...edits].sort((a, b) => offset(text, b.range.start) - offset(text, a.range.start))) {
        text = text.slice(0, offset(text, e.range.start)) + e.newText + text.slice(offset(text, e.range.end));
    }
    return text;
}
async function rendered(server, doc, range) {
    const whole = { start: { line: 0, character: 0 }, end: place(doc.text, doc.text.length) };
    const hints = await server.request('textDocument/inlayHint', { textDocument: { uri: doc.uri }, range: range || whole });
    return applied(doc.text, hints.map(h => ({ range: { start: h.position, end: h.position }, newText: `«${h.label}»` })));
}

async function hints(server) {
    const file = path.join(fixtures, 'hints.kon');
    const golden = path.join(fixtures, 'hints.expected.txt');
    const doc = await server.open(file, read(file));
    assert.deepEqual(doc.diagnostics, []);
    const shown = await rendered(server, doc);
    if (process.env.KON_UPDATE) fs.writeFileSync(golden, shown);
    assert.equal(shown, read(golden));
    // Only the lines asked for.
    const part = await rendered(server, doc, { start: { line: 8, character: 0 }, end: { line: 9, character: 0 } });
    assert.equal(part.split("«").length, 2, part);
    // A half-typed line keeps every other hint, in its new place.
    const at = doc.text.indexOf('    let name = label()');
    const typed = '    let half = world.\n';
    await server.edit(doc, at, 0, typed);
    assert.ok(doc.diagnostics.length > 0);
    const kept = await rendered(server, doc);
    const want = shown.replace('    let name«', typed + '    let name«');
    assert.equal(kept, want);
    await server.edit(doc, at, typed.length, '');
    assert.deepEqual(doc.diagnostics, []);
    assert.equal(await rendered(server, doc), shown);
    return shown.split('«').length - 1;
}

async function completions(server) {
    const file = path.join(work, 'complete.kon');
    fs.copyFileSync(path.join(fixtures, 'shapes.kon'), path.join(work, 'shapes.kon'));
    const text = [
        'import "shapes.kon" as shapes',
        'struct Holder { circle: shapes.Circle',
        '    items: List<u64> }',
        'func pick(a: i32): i32 { return a }',
        'func pick(a: i32, b: bool): i32 { return a }',
        'func use(s: edit dyn shapes.Shape, h: view Holder) {',
        '    MARK',
        '}',
        'func main(): i32 { return 0 }',
        '',
    ].join('\n');
    const clean = text.replace('    MARK\n', '');
    const doc = await server.open(file, clean);
    assert.deepEqual(doc.diagnostics, []);
    const at = text.indexOf('    MARK');
    const ask = async typed => {
        // As typing does: the page is broken when the request comes.
        await server.edit(doc, at, 0, typed + '\n');
        const result = await server.request('textDocument/completion', { textDocument: { uri: doc.uri }, position: place(doc.text, at + typed.length) });
        await server.edit(doc, at, typed.length + 1, '');
        assert.deepEqual(doc.diagnostics, []);
        return result.items;
    };
    const shown = items => items.map(i => i.label + (i.labelDetails ? i.labelDetails.detail : '')).sort();
    assert.deepEqual(shown(await ask('    let x = shapes.sca')), [
        'scaled(c: view Circle, by: f32): f32', 'scaled(c: view Circle, by: f32, again: f32): f32', 'scaled(x: i32): i32']);
    assert.deepEqual(shown(await ask('    pic')), ['pick(a: i32): i32', 'pick(a: i32, b: bool): i32']);
    assert.deepEqual(shown(await ask('    s.')), ['area(view self): f32', 'grow(edit self, by: f32): unit']);
    assert.deepEqual(shown(await ask('    s.g')), ['grow(edit self, by: f32): unit']);
    // The free functions that take a circle first stand beside its methods (spec 26.90).
    assert.deepEqual(shown(await ask('    h.circle.')), ['area(view self): f32', 'grow(edit self, by: f32): unit', 'r',
        'scaled(c: view Circle, by: f32): f32', 'scaled(c: view Circle, by: f32, again: f32): f32']);
    assert.deepEqual(shown(await ask('    let c = h.circle as dyn shapes.')), ['Shape']);
    assert.deepEqual(shown(await ask('    let c = h.circle as dyn sh')), ['shapes']);
    assert.deepEqual(shown(await ask('    let hidden = shapes.hid')), []);
    // In a call: its forms, the argument one is at, and no word of what stands before the dot.
    const help = async typed => {
        await server.edit(doc, at, 0, typed + '\n');
        const result = await server.request('textDocument/signatureHelp', { textDocument: { uri: doc.uri }, position: place(doc.text, at + typed.length) });
        await server.edit(doc, at, typed.length + 1, '');
        if (!result) return null;
        const one = result.signatures[result.activeSignature];
        if (!one) return '';
        const now = one.parameters[result.activeParameter];
        return `${result.signatures.length} ${one.label} | ${now ? one.label.slice(now.label[0], now.label[1]) : '-'}`;
    };
    assert.equal(await help('    pick('), '2 pick(a: i32): i32 | a: i32');
    assert.equal(await help('    pick(1, '), '2 pick(a: i32, b: bool): i32 | b: bool');
    assert.equal(await help('    pick(list[1, 2].length, '), '2 pick(a: i32, b: bool): i32 | b: bool');
    assert.equal(await help('    pick(pick(1), '), '2 pick(a: i32, b: bool): i32 | b: bool');
    assert.equal(await help('    pick(1, list['), '2 pick(a: i32, b: bool): i32 | b: bool');
    assert.equal(await help('    shapes.scaled(h.circle, '), '3 scaled(c: view Circle, by: f32): f32 | by: f32');
    assert.equal(await help('    s.grow('), '1 grow(edit self, by: f32): unit | by: f32');
    assert.equal(await help('    h.circle.scaled('), '2 scaled(c: view Circle, by: f32): f32 | by: f32');
    assert.equal(await help('    let a = 1'), null);
    assert.equal(await help('    nobody('), '');
    const module = shown(await ask('    shapes.'));
    for (const name of ['Circle', 'Shape', 'Pair']) assert.ok(module.includes(name), `${name} in ${module}`);
}

// One diagnostic, the fix to choose, and what `check` adds. `left` is the text after the fix, where it matters.
const cases = [
    { name: 'own-002 take', code: 'K2-OWN-002', fix: /explicit `take`/, text: 'func eat(s: String) { }\nfunc main(): i32 {\n    let m = String("a")\n    eat(m)\n    return 0\n}\n', has: 'eat(take m)' },
    { name: 'own-001 clone', code: 'K2-OWN-001', fix: /Clone the value here/, text: 'func eat(s: String) { }\nfunc main(): i32 {\n    let m = String("a")\n    eat(take m)\n    if m.byteLength == 1 { return 0 }\n    return 1\n}\n', has: 'eat(m.clone())' },
    { name: 'borrow-001 copy', code: /K2-BORROW-00[14]/, fix: /Copy the value/, text: 'struct P implements Copy { x: i64 }\nfunc main(): i32 {\n    var p = P { x: 1 }\n    let held = view p\n    p.x = 2\n    if held.x == 1 { return 0 }\n    return 1\n}\n', has: 'let held = p\n' },
    { name: 'borrow-001 clone', code: /K2-BORROW-00[14]/, fix: /Clone the value instead/, text: 'func main(): i32 {\n    var s = String("a")\n    let held = view s\n    s.append("b")\n    if held.byteLength == 1 { return 0 }\n    return 1\n}\n', has: 'let held = s.clone()' },
    { name: 'borrow-002 var', code: 'K2-BORROW-002', fix: /`var`/, text: 'func main(): i32 {\n    let s = String("a")\n    s.append("b")\n    return 0\n}\n', has: 'var s = ' },
    { name: 'borrow-002 parameter', code: 'K2-BORROW-002', fix: /parameter as `edit`/, text: 'func more(s: view String) { s.append("b") }\nfunc main(): i32 { return 0 }\n', has: 's: edit String' },
    { name: 'borrow-003 from', code: 'K2-BORROW-003', fix: /lent from `b`/, text: 'func pick(a: view String, b: view String): view String from a { return b }\nfunc main(): i32 { return 0 }\n', has: 'from (a, b)' },
    { name: 'call-001 edit', code: 'K2-CALL-001', fix: /edit/, text: 'func more(l: edit List<i64>) { l.add(1) }\nfunc main(): i32 {\n    var l = list[1]\n    more(l)\n    return 0\n}\n', has: 'more(edit l)' },
    { name: 'type-002 as', code: 'K2-TYPE-002', fix: /as u64/, text: 'func main(): i32 {\n    let n: i32 = 3\n    let m: u64 = n\n    return 0\n}\n', has: ': u64 = n as u64' },
    { name: 'type-002 as sum', code: 'K2-TYPE-002', fix: /as i64/, text: 'func wide(a: i32, b: i32): i64 { return a + b }\nfunc main(): i32 { return 0 }\n', has: 'return (a + b) as i64' },
    { name: 'type-002 String', code: 'K2-TYPE-002', fix: /owned `String`/, text: 'func name(x: str): String { return x }\nfunc main(): i32 { return 0 }\n', has: 'return String(x)' },
    { name: 'type-002 some', code: 'K2-TYPE-002', fix: /`some\(\.\.\.\)`/, text: 'func name(x: i32): Option<i32> { return x }\nfunc main(): i32 { return 0 }\n', has: 'return some(x)' },
    { name: 'type-002 spelling', code: 'K2-TYPE-002', fix: /Change it to `counter`/, text: 'func main(): i32 {\n    let counter = 1\n    return countr as i32\n}\n', has: 'return counter as i32' },
    { name: 'import std', code: 'K2-TYPE-002', fix: /std\/units\.kon/, text: 'func main(): i32 {\n    let m = units.millisToSeconds(1500.0)\n    return 0\n}\n', has: 'import units\n' },
    { name: 'import beside', code: 'K2-TYPE-002', fix: /shapes\.kon/, text: 'func main(): i32 { return shapes.scaled(0) }\n', has: 'import shapes\n' },
    { name: 'use-002 on purpose', code: 'K2-USE-002', fix: /on purpose/, text: 'func save(): Result<i64, String> { return err("full") }\nfunc main(): i32 {\n    save()\n    return 0\n}\n', has: 'let _ = save()' },
    { name: 'use-002 name', code: 'K2-USE-002', fix: /on purpose/, text: 'func save(): Result<i64, String> { return err("full") }\nfunc main(): i32 {\n    let saved = save()\n    return 0\n}\n', has: 'let _ = save()' },
    { name: 'use-003 await', code: 'K2-USE-003', fix: /Wait for it/, text: 'import "std/future.kon" as future\nasync func work() { print(1) }\nasync func all() {\n    work()\n    print(2)\n}\nfunc main(): i32 { return 0 }\n', has: 'await work()' },
    { name: 'match arm', code: 'K2-MATCH-001', fix: /fallback wildcard/, text: 'enum E { A\n    B }\nfunc main(): i32 {\n    let e = E.A\n    match e {\n        E.A => { return 0 }\n    }\n    return 1\n}\n', has: '_ => {}' },
    { name: 'taint existing', code: 'K2-TAINT-001', strict: true, fix: /through `clean`/, text: 'extern "C" func kon_taint_source_id(): i64\nextern "C" func kon_taint_sink_exec(v: i64)\n@sanitize\nfunc clean(raw: i64): i64 { return raw % 100 }\nfunc main(): i32 {\n    unsafe { let raw = kon_taint_source_id()\n        kon_taint_sink_exec(raw) }\n    return 0\n}\n', has: 'kon_taint_sink_exec(clean(raw))' },
    { name: 'taint new', code: 'K2-TAINT-001', strict: true, fix: /Add a `@sanitize`/, text: 'extern "C" func kon_taint_source_id(): i64\nextern "C" func kon_taint_sink_exec(v: i64)\nfunc main(): i32 {\n    unsafe { let raw = kon_taint_source_id()\n        kon_taint_sink_exec(raw) }\n    return 0\n}\n', has: 'let safe: Option<i64> = none' },
];
async function fixes(server) {
    for (const c of cases) {
        const file = path.join(work, c.name.replace(/ /g, '-') + '.kon');
        fs.writeFileSync(file, c.text);
        const doc = await server.open(file, c.text);
        const matches = code => c.code instanceof RegExp ? c.code.test(code) : c.code === code;
        const found = doc.diagnostics.find(d => matches(d.code));
        assert.ok(found, `${c.name}: ${JSON.stringify(doc.diagnostics)}`);
        const actions = await server.request('textDocument/codeAction', { textDocument: { uri: doc.uri }, range: found.range, context: { diagnostics: [found] } });
        const fix = actions.find(a => c.fix.test(a.title));
        assert.ok(fix, `${c.name}: ${JSON.stringify([found.message, actions.map(a => a.title)])}`);
        assert.equal(fix.kind, 'quickfix');
        const text = applied(c.text, fix.edit.changes[doc.uri]);
        assert.ok(text.includes(c.has), `${c.name}:\n${text}`);
        await server.edit(doc, 0, doc.text.length, text);
        assert.deepEqual(doc.diagnostics.map(d => [d.code, d.message]), [], `${c.name}:\n${text}`);
        fs.writeFileSync(file, text);
        const checked = spawnSync(kon, ['check', file, ...(c.strict ? ['--strict-taint'] : [])], { cwd: root, encoding: 'utf8', windowsHide: true });
        assert.equal(checked.status, 0, `${c.name}: ${checked.stdout}${checked.stderr}\n${text}`);
        server.notify('textDocument/didClose', { textDocument: { uri: doc.uri } });
    }
}

// `«1:name»` is a place of the name with the number 1. From each place all of them are found, and renamed.
const marked = {
    'names.kon': `import "keys.kon" as «1:keys»
const «2:Most»: i64 = 90
const «25:Word»: str = "go"
const «26:Table»: [i64; 2] = [1, 2]
const «27:Count»: u64 = «26:Table».length + «1:keys».«28:Row».length
struct «3:Hero» {
    «4:name»: String
    «5:life»: i64
    func «6:hurt»(view self): bool {
        return self.«5:life» < 30
    }
}
func «7:mood»(«8:n»: i64): str {
    print("{«8:n»} of {«2:Most»}, {«1:keys».«9:Left»}")
    return if «8:n» < 30 { "weak" } else { "strong" }
}
func «10:made»(«11:n»: i64): «3:Hero» {
    return «3:Hero» { «4:name»: String("An"), «5:life»: «11:n» }
}
func «12:read»(«13:n»: i64): Result<i64, i64> {
    return if «13:n» > 0 { ok(«13:n») } else { err(«13:n») }
}
func «14:turn»(«15:n»: i64): str {
    return match «15:n» {
        «1:keys».«9:Left» | «2:Most» => { "one" }
        0..«1:keys».«9:Left» => { "two" }
        «16:rest» => { «7:mood»(«16:rest») }
    }
}
macro both(value: expr) {
    let held = value
    print("{held} and {held}")
}
func main() {
    let «17:hero» = «10:made»(20)
    let «18:part» = 2.5
    let «19:all» = [1, 2, 3]
    let «20:at»: u64 = 1
    print("{{part}} é\\n😀x {«18:part»:.1} {«18:part»=} {«18:part»=:.3} {{{«18:part»}}}")
    print("{«17:hero».«4:name»} is {«7:mood»(«17:hero».«5:life»)}: {«17:hero».«6:hurt»()} {«19:all»[«20:at»] + «20:at» as i64} {«17:hero».«4:name».byteLength}")
    print("""
        {part} stays
        """)
    let ok(«21:got») = «12:read»(2) else err(«22:why») {
        print("{«22:why»} no {«10:made»(«22:why»).«5:life»}")
        return
    }
    print(match "go" { «25:Word» => { «25:Word».byteLength } _ => { «26:Table».length + «1:keys».«28:Row».length + «27:Count» } })
    print(«1:keys».«28:Row»[1] + «26:Table»[0])
    for one in «26:Table» { print("{«25:Word»} {one}") }
    both!(«21:got»)
    both!("{«21:got»}")
    print("{«1:keys».«23:shown»(«21:got»)} {«14:turn»(«21:got»)} {«10:made»(3).«5:life»}")
}
`,
    'keys.kon': 'pub const «28:Row»: [i64; 3] = [1, 2, 3]\npub const «9:Left»: i64 = 37\npub func «23:shown»(«24:n»: i64): String {\n    return "{«24:n»} and {«9:Left»}"\n}\n',
};
async function names(server) {
    const docs = [];
    const spots = [];
    for (const [name, source] of Object.entries(marked)) {
        let text = '';
        for (const part of source.split(/(«\d+:\w+»)/)) {
            const word = /^«(\d+):(\w+)»$/.exec(part);
            if (word) spots.push({ name, group: +word[1], at: text.length, word: word[2] });
            text += word ? word[2] : part;
        }
        fs.writeFileSync(path.join(work, name), text);
        docs.push({ name, text });
    }
    for (const doc of docs.reverse()) doc.open = await server.open(path.join(work, doc.name), doc.text);
    const found = name => docs.find(doc => doc.name === name);
    for (const doc of docs) assert.deepEqual(doc.open.diagnostics, [], doc.name);
    const say = list => list.map(one => `${one.name}:${one.at}`).sort();
    for (const spot of spots) {
        const group = spots.filter(one => one.group === spot.group);
        const { open, text } = found(spot.name);
        const where = { textDocument: { uri: open.uri }, position: place(text, spot.at) };
        const back = range => found(docs.find(doc => doc.open.uri === range.uri).name);
        const refs = await server.request('textDocument/references', { ...where, context: { includeDeclaration: true } });
        assert.deepEqual(refs.map(ref => `${back(ref).name}:${offset(back(ref).text, ref.range.start)}`).sort(), say(group), `${spot.word} at ${spot.name}:${spot.at}`);
        const [definition] = await server.request('textDocument/definition', where);
        assert.equal(`${back(definition).name}:${offset(back(definition).text, definition.range.start)}`, `${group[0].name}:${Math.min(...group.filter(one => one.name === group[0].name).map(one => one.at))}`.replace(/^names(.*)$/, [9, 23, 28].includes(spot.group) ? `keys.kon:${group.filter(one => one.name === 'keys.kon')[0].at}` : 'names$1'), spot.word);
        const { documentChanges } = await server.request('textDocument/rename', { ...where, newName: [2, 9, 25, 26, 27, 28].includes(spot.group) ? 'Another' : 'another' });
        const edits = documentChanges.flatMap(change => change.edits.map(edit => ({ name: back(change.textDocument).name, at: offset(back(change.textDocument).text, edit.range.start), length: edit.newText.length })));
        assert.deepEqual(say(edits), say(group), `rename of ${spot.word} at ${spot.name}:${spot.at}`);
    }
    // A new name that another place of a text would then mean is refused.
    const file = path.join(work, 'caught.kon');
    const text = 'func main() {\n    let part = 1\n    let life = 2\n    print("{part} {life}")\n}\n';
    const caught = await server.open(file, text);
    for (const at of [text.indexOf('life'), text.lastIndexOf('life')]) {
        await assert.rejects(server.request('textDocument/rename', { textDocument: { uri: caught.uri }, position: place(text, at), newName: 'part' }), /change binding/);
    }
    // In a pattern a new name could make a comparison out of a name, or the other way round (spec 26.126).
    const compared = 'const Most: i64 = 9\nfunc turn(n: i64): i64 {\n    return match n {\n        Most => { 1 }\n        rest => { rest }\n    }\n}\nfunc main() {\n    print("{turn(3)}")\n}\n';
    const pattern = await server.open(path.join(work, 'compared.kon'), compared);
    for (const [at, newName] of [[compared.indexOf('Most'), 'most'], [compared.lastIndexOf('Most'), 'most'], [compared.indexOf('rest'), 'Most']]) {
        await assert.rejects(server.request('textDocument/rename', { textDocument: { uri: pattern.uri }, position: place(compared, at), newName }), /change binding/);
    }
    // Many texts before a function do not hide it.
    const long = 'func shown(a: i64) {\n' + '    print("{a} {a + 1} {a} {a} {a} {a}")\n'.repeat(60) + '}\nfunc later(count: i64): i64 {\n    return count + 1\n}\nfunc main() {\n    shown(later(1))\n}\n';
    const many = await server.open(path.join(work, 'many.kon'), long);
    const refs = await server.request('textDocument/references', { textDocument: { uri: many.uri }, position: place(long, long.indexOf('count')), context: { includeDeclaration: true } });
    assert.equal(refs.length, 2);
    return spots.length;
}

(async () => {
    const server = new Server(kon);
    try {
        await server.request('initialize', { capabilities: {}, initializationOptions: { strictTaint: true } });
        const count = await hints(server);
        console.log(`inlay hints: ${count} equal to the golden page, and kept while a line is typed: PASS`);
        await completions(server);
        console.log('completions: overloads with their signatures, dyn methods, chains, private names left out: PASS');
        console.log(`names in texts and patterns: ${await names(server)} places, each found and renamed from every other: PASS`);
        await fixes(server);
        console.log(`quick fixes: ${cases.length} applied, each then accepted by kon check: PASS`);
        assert.equal(await server.stop(), 0);
    } finally {
        server.child.kill();
        fs.rmSync(work, { recursive: true, force: true });
    }
})().catch(e => { console.error(e); process.exitCode = 1; });
