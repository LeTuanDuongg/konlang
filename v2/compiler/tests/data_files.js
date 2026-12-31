'use strict';
// `import "level.json" as level` and `import "items.csv" as items`: types taken from the project's data files while
// compiling (X6.17, docs/v3/language/DATA_FILES.md; data_v2.kon, std/table.kon).
//  1. The struct has the file's fields and types, `read` gives the file's own values back, checked against JSON.parse.
//  2. A field that is not there is an error at its use, with the line of the file; so is one the file gives no type for.
//  3. A text of another shape is an `err` while the program runs, never a trap or a wrong value.
//  4. The file is an input of the build: a change of its shape builds again (unit builds too), one of its values does not
//     change the program.
//  5. A file that is no JSON or CSV is an error at its line. A file outside the project is refused, whatever way leads there.
//  6. The editor goes from a name to its line in the file, and renames nothing there.
//  7. Random files: every one gives a module that compiles and reads its own file. Damaged ones are refused, never a crash.
// spec: 26.112/a-data-file-is-a-module, 26.112/types, 26.112/what-gives-no-field, 26.112/read, 26.112/an-input-of-the-build, 26.112/only-files-of-the-project
// spec: 26.112/the-separator
// usage: node v2/compiler/tests/data_files.js KON CLANG [SEED]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, seedArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/data_files.js KON CLANG [SEED]');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg) };
delete env.KON_SOURCE_OVERLAY;
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.realpathSync(fs.mkdtempSync(path.join(root, 'target/data-files-')));
const at = name => path.join(work, name);
const write = (name, text) => { fs.mkdirSync(path.dirname(at(name)), { recursive: true }); fs.writeFileSync(at(name), text); };
function run(program, args, more = {}) {
    const r = spawnSync(program, args, { cwd: work, env: { ...env, ...more }, encoding: 'utf8', timeout: 240000, windowsHide: true });
    assert.ifError(r.error);
    return { status: r.status, text: (r.stdout + r.stderr).replace(/\r\n/g, '\n') };
}
const built = (file, exe, more) => { const r = run(kon, ['build', file, '-o', at(exe), '--fast-dev'], more); assert.equal(r.status, 0, r.text); return r; };
const refused = (file, ...words) => {
    const r = run(kon, ['check', file]);
    assert.notEqual(r.status, 0, `accepted: ${fs.readFileSync(at(file), 'utf8')}`);
    for (const w of words) assert.ok(r.text.includes(w), `expected "${w}": ${r.text}`);
    return r.text;
};
let checks = 0;
const step = async (name, body) => { await body(); checks++; console.log(`  ${name}`); };

const level = `{
  "width": 32, "height": 18,
  "name": "Cave \\"one\\" {x}",
  "gravity": 9.5,
  "tile-size": 16,
  "comment": null,
  "spawn_point": { "x": 1, "y": 2.5 },
  "enemies": [
    { "kind": "bat", "at": { "x": 1, "y": 2 }, "drops": ["key", "coin"] },
    { "kind": "boss", "at": { "x": 7, "y": 3 }, "drops": [], "health": 400 }
  ],
  "tags": [],
  "id": 123456789012345678,
  "mixed": [1, "a"],
  "grid": [[1, 2], [3]],
  "open": true
}
`;
const items = 'name,price,stock,rare,zip,sale price\nsword,12.5,3,true,007,1\n"bow, ""long""",-7,,false,100,2\n';
const readFile = `func file(path: str): String {
    var bytes: List<u8> = list[]
    if !sys.readFile(path, edit bytes) { return String("") }
    let made = String.fromBytes(take bytes)
    if made.isNone() { return String("") }
    return (take made).unwrap()
}
`;
const program = `import "std/sys.kon" as sys
import "data/level.json" as level
import "data/items.csv" as items
${readFile}func corner(p: view level.SpawnPoint): f64 { return p.x as f64 + p.y }
func main(): i32 {
    let text = file("data/level.json")
    let made = level.read(text.sliceBytes(0, text.byteLength))
    if made.isErr() {
        let code = (take made).unwrapError()
        print("level: err {code}")
    } else {
        let l = (take made).unwrap()
        let c = corner(view l.spawn_point)
        print("{l.width} {l.height} {l.name} {l.gravity} {c} {l.grid.length} {l.grid[1][0]} {l.open}")
        for e in l.enemies {
            var health: i64 = -1
            if e.health.isSome() { health = e.health.unwrap() }
            print("{e.kind} {e.at.x} {e.at.y} {e.drops.length} {health}")
        }
    }
    let rows = file("data/items.csv")
    let table = items.read(rows.sliceBytes(0, rows.byteLength))
    if table.isErr() {
        let line = (take table).unwrapError()
        print("items: err {line}")
    } else {
        for i in (take table).unwrap() {
            var stock: i64 = -1
            if i.stock.isSome() { stock = i.stock.unwrap() }
            print("{i.name}|{i.price}|{stock}|{i.rare}|{i.zip}")
        }
    }
    return 0
}
`;
write('app/kon.toml', '[package]\nname = "app"\nversion = "0.1.0"\n');
write('app/data/level.json', level);
write('app/data/items.csv', items);
write('app/main.kon', program);
const says = (exe, more = {}) => { const r = spawnSync(at(exe), [], { cwd: at('app'), env: { ...env, ...more }, encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stdout + r.stderr); return r.stdout.replace(/\r\n/g, '\n'); };
const right = `32 18 Cave "one" {x} 9.5 3.5 2 3 true\nbat 1 2 2 -1\nboss 7 3 0 400\nsword|12.5|3|true|007\nbow, "long"|-7|-1|false|100\n`;

(async () => {
    await step('fields and types of a JSON and a CSV file, and their own values read back', () => {
        built('app/main.kon', 'main.exe');
        assert.equal(says('main.exe'), right);
    });

    await step('a wrong name is an error at its use, with the line of the file', () => {
        const use = (body, ...words) => {
            write('app/wrong.kon', `import "data/level.json" as level\nimport "data/items.csv" as items\n${body}\nfunc main(): i32 { return 0 }\n`);
            return refused('app/wrong.kon', 'K2-TYPE-002', 'wrong.kon:3:', ...words);
        };
        use('func f(l: view level.File): i64 { return l.widht }', 'did you mean `width`, at level.json:2?');
        use('func f(l: view level.File): i64 { return l.spawn_point.z }', '`SpawnPoint` has the names that stand at level.json:7, and this is none of them');
        use('func f(l: view level.File): String { return l.enemies[0].kid.clone() }', 'did you mean `kind`, at level.json:9?');
        use('func f(r: view items.Row): f64 { return r.prise }', 'did you mean `price`, at items.csv:1?');
        use('func f(l: view level.File): i64 { return l.comment }', 'level.json:6 has it, but it gives no field: it is null');
        use('func f(l: view level.File): i64 { return l.id }', 'level.json:13 has it, but it gives no field: a number of it is larger');
        use('func f(l: view level.File): u64 { return l.tags.length }', 'level.json:12 has it, but it gives no field: it is an empty list');
        use('func f(l: view level.File): u64 { return l.mixed.length }', 'level.json:14 has it, but it gives no field: it is not the same kind');
        use('func f(): level.SpawnPoint { return level.SpawnPoint { x: 1, yy: 2.0 } }', '`yy` is not defined', 'level.json:7');
        // The type of a field is the file's: a fraction is not a whole number.
        use('func f(l: view level.File): i64 { return l.gravity }', 'f64');
    });

    await step('a text of another shape is an err', () => {
        const bad = (name, text, want) => {
            const old = fs.readFileSync(at(`app/data/${name}`), 'utf8');
            write(`app/data/${name}`, text);
            const got = says('main.exe');
            assert.ok(got.includes(want), `${text}\nexpected ${want}: ${got}`);
            write(`app/data/${name}`, old);
        };
        bad('level.json', level.replace('"width": 32', '"width": "32"'), 'level: err 1');
        bad('level.json', level.replace('"width": 32, ', ''), 'level: err 1');
        bad('level.json', level.replace('"width": 32', '"width": 1.5'), 'level: err 2');
        bad('level.json', level.replace('"kind": "boss"', '"kind": null'), 'level: err 1');
        bad('level.json', level.replace('"health": 400', '"health": "many"'), 'level: err 1');
        bad('level.json', '[]', 'level: err 1');
        bad('level.json', '3', 'level: err 1');
        bad('level.json', '', 'level: err 4');
        bad('level.json', level.slice(0, 60), 'level: err 4');
        bad('items.csv', items.replace('price', 'cost'), 'items: err 1');
        bad('items.csv', items.replace('12.5', 'dear'), 'items: err 2');
        bad('items.csv', items.replace(',false,', ',no,'), 'items: err 3');
        bad('items.csv', items + 'axe,1\n', 'items: err 4');
        bad('items.csv', items + '"axe,1,1,true,1,1\n', 'items: err 4');
        bad('items.csv', items.replace(',3,', ',9223372036854775808,'), 'items: err 2');
        bad('items.csv', '', 'items: err 1');
        // The same columns in another order, more of them, Windows line ends and a byte order mark are the same shape.
        bad('items.csv', '\ufeffnew,zip,rare,stock,price,name\r\n1,9,true,4,2,axe\r\n', 'axe|2|4|true|9');
        // A member that some enemies do not have may be missing in all of them; an unknown one is not looked at.
        bad('level.json', level.replace(', "health": 400', ', "extra": [1]'), 'boss 7 3 0 -1');
    });

    await step('other separators, and rows written back', () => {
        const cells = [['name', 'price', 'stock', 'rare', 'sale price'], ['sword, "long"', '12.5', '3', 'true', '1'], ['two\nlines; and\ta tab|', '-0.1', '', 'false', '2'], ['', '1e300', '-9223372036854775808', 'true', '3']];
        const quoted = (c, s) => c.includes(s) || /["\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c;
        const files = { 'a.csv': ',', 'b.csv': ';', 'c.tsv': '\t', 'd.csv': '|' };
        for (const [name, s] of Object.entries(files)) write(`sep/${name}`, cells.map(row => row.map(c => quoted(c, s)).join(s)).join('\n') + '\n');
        const names = Object.keys(files);
        write('sep/main.kon', `import "std/sys.kon" as sys
${names.map((n, i) => `import "${n}" as t${i}\n`).join('')}${readFile}func main(): i32 {
${names.map((n, i) => `    let f${i} = file("sep/${n}")
    let r${i} = t${i}.read(f${i}.sliceBytes(0, f${i}.byteLength))
    if r${i}.isErr() { return ${i + 1} }
    let rows${i} = (take r${i}).unwrap()
    let out${i} = t${i}.write(view rows${i})
    print("{rows${i}.length} {rows${i}[1].stock.isNone()}")
    var b${i}: List<u8> = list[]
    b${i}.addAll(out${i}.sliceBytes(0, out${i}.byteLength))
    if !sys.writeFile("sep/out${i}", view b${i}) { return 20 }
`).join('')}    // Each reads what another wrote: the separator is the text's own, not the file's.
    let other = t0.read(out1.sliceBytes(0, out1.byteLength))
    if other.isErr() { return 9 }
    let back = (take other).unwrap()
    let again = t0.write(view back)
    if again != out0 { return 10 }
    return 0
}
`);
        built('sep/main.kon', 'sep.exe');
        const r = run(at('sep.exe'), []);
        assert.equal(r.status, 0, r.text);
        assert.equal(r.text, '3 true\n'.repeat(4));
        // The column `sale price` gave no field; the empty text is told from a missing cell by its quotes.
        const kept = cells.map(row => row.slice(0, 4));
        names.forEach((n, i) => assert.equal(fs.readFileSync(at(`sep/out${i}`), 'utf8'), kept.map(row => row.map((c, k) => c === '' && k === 0 ? '""' : quoted(c, files[n]).replace('1e300', '1e+300')).join(files[n])).join('\n') + '\n'));
    });

    await step('the file is an input of the build, unit builds too', () => {
        for (const more of [{}, { KON_UNITS: '1' }]) {
            const build = () => run(kon, ['build', 'app/main.kon', '-o', at('again.exe'), ...(more.KON_UNITS ? ['--large-program'] : ['--fast-dev'])], more);
            let r = build();
            assert.equal(r.status, 0, r.text);
            assert.equal(says('again.exe'), right);
            write('app/data/level.json', level.replace('"width"', '"breadth"'));
            r = build();
            assert.notEqual(r.status, 0, 'a field that went away was not noticed');
            assert.ok(r.text.includes('main.kon:21:') && r.text.includes('`l.width` is not defined here'), r.text);
            write('app/data/level.json', level.replace('"width": 32', '"width": 32.5'));
            r = build();
            assert.equal(r.status, 0, r.text);
            assert.ok(says('again.exe').startsWith('32.5 18'), 'the new type was not taken');
            write('app/data/level.json', level);
            assert.equal(build().status, 0);
            assert.equal(says('again.exe'), right);
        }
        // Other values of the same types are the same program.
        write('app/data/level.json', level.replace('32', '33').replace('9.5', '1.25'));
        built('app/main.kon', 'values.exe');
        assert.ok(says('values.exe').startsWith('33 18'));
        write('app/data/level.json', level);
    });

    await step('a file that gives no type hides no other mistake', () => {
        for (const [name, text] of [['torn.json', '{"a": 1,}'], ['torn.csv', 'a,b\n1,"x']]) {
            write(`app/data/${name}`, text);
            write('app/several.kon', `import "data/${name}" as torn\nfunc two(): i64 { return "x" }\nfunc main() {\n    print(torn.a)\n    let q: i64 = zork\n}\n`);
            const r = run(kon, ['check', 'app/several.kon']);
            const at = r.text.split('\n').filter(line => line.startsWith('K2-')).map(line => line.match(/:(\d+):\d+\s*$/)[1]);
            assert.deepEqual(at, [name.endsWith('csv') ? '2' : '1', '2', '5'], r.text);
        }
    });

    await step('a file that gives no type is an error at its line', () => {
        write('app/bad.kon', 'import "data/bad.json" as bad\nfunc main(): i32 { return 0 }\n');
        const json = (text, place, words) => { write('app/data/bad.json', text); refused('app/bad.kon', 'K2-DATA-001', `bad.json:${place}`, words); };
        json('{\n  "a": 1,\n  "b": tru\n}', '3:8', 'this is not JSON');
        json('{"a": 1,}', '1:9', 'this is not JSON');
        json('{"a": 01}', '1:7', 'this is not JSON');
        json('{"a": 1}\nx', '2:1', 'this is not JSON');
        json('', '1:1', 'this is not JSON');
        json("{'a': 1}", '1:2', 'this is not JSON');
        json('{"a": "\\q"}', '1:8', 'this is not JSON');
        json('{"a": 1,\n "a": 2}', '2:2', 'the same name stands twice');
        json('[1, 2]', '1:1', 'an object, or a list of objects');
        json('[]', '1:1', 'an object, or a list of objects');
        json('{"a": null}', '1:1', 'nothing in this file gives a field');
        json('{"a": ' + '['.repeat(100) + ']'.repeat(100) + '}', '1:', 'more than 64');
        write('app/bad.kon', 'import "data/bad.csv" as bad\nfunc main(): i32 { return 0 }\n');
        const csv = (text, place, words) => { write('app/data/bad.csv', text); refused('app/bad.kon', 'K2-DATA-001', `bad.csv:${place}`, words); };
        csv('a,b\n1,2\n3\n', '3:1', 'this is not CSV');
        csv('a,b\n1,"2\n3,4\n', '2:1', 'this is not CSV');
        csv('a,b,a\n1,2,3\n', '1:5', 'two columns have this name');
        csv('a b,1\n1,2\n', '1:1', 'nothing in this file gives a field');
        csv(Buffer.from([97, 10, 255, 10]), '1:1', 'not UTF-8');
    });

    await step('only files of the project', () => {
        write('other/secret.json', '{"a": 1}');
        write('app/src/deep.kon', 'import "../data/level.json" as level\nfunc main(): i32 { return 0 }\n');
        assert.equal(run(kon, ['check', 'app/src/deep.kon']).status, 0, 'a file above the source, in the project');
        write('app/out.kon', 'import "../other/secret.json" as s\nfunc main(): i32 { return 0 }\n');
        refused('app/out.kon', 'K2-DATA-002', 'out.kon:1:', 'not in the project');
        write('app/out.kon', 'import "data/../../other/secret.json" as s\nfunc main(): i32 { return 0 }\n');
        refused('app/out.kon', 'K2-DATA-002');
        write('app/out.kon', 'import "/etc/secret.json" as s\nfunc main(): i32 { return 0 }\n');
        refused('app/out.kon');
        write('app/out.kon', 'import "https://example.org/secret.json" as s\nfunc main(): i32 { return 0 }\n');
        refused('app/out.kon');
        write('app/out.kon', 'import "data/none.json" as s\nfunc main(): i32 { return 0 }\n');
        refused('app/out.kon', 'cannot find this file');
        // A link in the project to a folder outside it.
        fs.symlinkSync(at('other'), at('app/link'), 'junction');
        write('app/out.kon', 'import "link/secret.json" as s\nfunc main(): i32 { return 0 }\n');
        refused('app/out.kon', 'K2-DATA-002');
        // Without a kon.toml the project is the folder of the program.
        write('plain/main.kon', 'import "../other/secret.json" as s\nfunc main(): i32 { return 0 }\n');
        refused('plain/main.kon', 'K2-DATA-002');
        write('plain/secret.json', '{"a": 1}');
        write('plain/main.kon', 'import "secret.json" as s\nfunc main(): i32 { return 0 }\n');
        assert.equal(run(kon, ['check', 'plain/main.kon']).status, 0);
        // A data file is no program.
        assert.notEqual(run(kon, ['check', 'plain/secret.json']).status, 0);
        assert.equal(run(kon, ['build', 'app/main.kon', '-o', at('safe.exe'), '--safe-only']).status, 0);
        // A file never holds the text of a module itself: Kon code in a .json is no JSON.
        write('app/data/bad.json', '// Made by the compiler from the values in this file (spec 26.112).\npub func f(): i32 { return 1 }\n');
        write('app/bad.kon', 'import "data/bad.json" as bad\nfunc main(): i32 { return bad.f() }\n');
        refused('app/bad.kon', 'K2-DATA-001', 'bad.json:1:1');
    });

    await step('the editor: from a name to the file, no rename there, errors with the code', async () => {
        const server = spawn(kon, ['lsp'], { cwd: work, env, windowsHide: true });
        let data = Buffer.alloc(0); const waiting = new Map(); const notes = [];
        server.stdout.on('data', chunk => {
            data = Buffer.concat([data, chunk]);
            for (;;) {
                const head = data.indexOf('\r\n\r\n'); if (head < 0) return;
                const length = +/Content-Length: (\d+)/i.exec(data.subarray(0, head).toString())[1];
                if (data.length < head + 4 + length) return;
                const message = JSON.parse(data.subarray(head + 4, head + 4 + length).toString()); data = data.subarray(head + 4 + length);
                if (message.id !== undefined && waiting.has(message.id)) { waiting.get(message.id)(message); waiting.delete(message.id); } else notes.push(message);
            }
        });
        const send = m => { const b = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m })); server.stdin.write(`Content-Length: ${b.length}\r\n\r\n`); server.stdin.write(b); };
        let id = 0;
        const ask = (method, params) => new Promise((done, no) => { const n = ++id; const t = setTimeout(() => no(new Error(`${method}: no answer`)), 60000); waiting.set(n, m => { clearTimeout(t); done(m); }); send({ id: n, method, params }); });
        try {
            await ask('initialize', { processId: null, rootUri: pathToFileURL(at('app')).href, capabilities: {} });
            send({ method: 'initialized', params: {} });
            const uri = pathToFileURL(at('app/edit.kon')).href;
            const text = 'import "data/level.json" as level\nfunc f(l: view level.File): f64 { return l.gravity }\nfunc main(): i32 { return 0 }\n';
            write('app/edit.kon', text);
            send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'kon', version: 1, text } } });
            const place = { textDocument: { uri }, position: { line: 1, character: 45 } };
            const found = (await ask('textDocument/definition', place)).result;
            assert.equal(found.length, 1);
            assert.ok(decodeURIComponent(found[0].uri).endsWith('data/level.json'), found[0].uri);
            assert.deepEqual(found[0].range, { start: { line: 3, character: 2 }, end: { line: 3, character: 9 } });
            const renamed = await ask('textDocument/rename', { ...place, newName: 'pull' });
            assert.ok(renamed.error, JSON.stringify(renamed));
        } finally { server.stdin.end(); server.kill(); }
    });

    await step('kon freeze keeps calls with values of these types', () => {
        write('app/calls.kon', `import "std/sys.kon" as sys
import "data/level.json" as level
func area(l: view level.File): i64 { return l.width * l.height + l.enemies.length as i64 }
func main(): i32 {
    let text = "{{\\"width\\":3,\\"height\\":4,\\"name\\":\\"n\\",\\"gravity\\":1,\\"spawn_point\\":{{\\"x\\":0,\\"y\\":0}},\\"enemies\\":[],\\"grid\\":[],\\"open\\":false}}"
    let made = level.read(text)
    if made.isErr() { return 1 }
    let l = (take made).unwrap()
    if area(view l) != 12 { return 2 }
    return 0
}
`);
        let r = run(kon, ['freeze', 'app/calls.kon', 'area']);
        assert.equal(r.status, 0, r.text);
        assert.equal(JSON.parse(fs.readFileSync(at('app/frozen/calls.area.json'), 'utf8')).cases[0].given.l.height, 4);
        r = run(kon, ['test', 'app/calls.kon']);
        assert.equal(r.status, 0, r.text);
    });

    await step('random files give modules that read them', () => {
        let seed = +(seedArg ?? 10640);
        const next = n => { seed = (seed * 48271) % 2147483647; return seed % n; };
        const names = ['a', 'b_c', 'item', 'Kind', 'list', 'type', 'x-y', 'read', 'json', 'node', 'doc', 'File', 'self', 'str', 'none', 'at', 'row', 'v1', '', 'é', 'toJson', 'i64', 'main', 'String', 'fill1'];
        const value = depth => {
            const k = next(depth > 3 ? 6 : 9);
            if (k === 0) return null;
            if (k === 1) return next(2) === 1;
            if (k === 2) return next(2000) - 1000;
            if (k === 3) return (next(2000) - 1000) / 8;
            if (k === 4) return 9007199254740992 - next(3);
            if (k === 5) return ['', 'x', '"{y}"\\', 'dòng\n2', '\u0001'][next(5)];
            if (k === 6) return Array.from({ length: next(4) }, () => value(depth + 1));
            return object(depth + 1);
        };
        const object = depth => { const o = {}; for (let i = next(6); i > 0; i--) o[names[next(names.length)]] = value(depth); return o; };
        const same = depth => { const o = object(depth); return Array.from({ length: 1 + next(4) }, () => { const c = structuredClone(o); for (const k of Object.keys(c)) if (next(5) === 0) delete c[k]; return c; }); };
        let used = 0;
        // Several files a program: one build says the same for all of them.
        const count = 60; const uses = []; let head = 'import "std/sys.kon" as sys\n';
        for (let i = 0; i < count; i++) {
            const what = next(3) === 0 ? same(0) : { ...object(0), always: next(100) };
            write(`rnd/f${i}.json`, JSON.stringify(what, null, next(3)));
            write('rnd/one.kon', `import "f${i}.json" as f\nfunc main(): i32 { return 0 }\n`);
            const r = run(kon, ['check', 'rnd/one.kon']);
            if (r.status !== 0) { assert.ok(/nothing in this file gives|list of objects/.test(r.text), `${JSON.stringify(what)}\n${r.text}`); continue; }
            used++;
            head += `import "f${i}.json" as f${i}\n`;
            uses.push(`    let t${i} = file("rnd/f${i}.json")\n    let r${i} = f${i}.read(t${i}.sliceBytes(0, t${i}.byteLength))\n    if r${i}.isErr() { print("f${i}.json does not read itself") }\n`);
        }
        write('rnd/all.kon', `${head}${readFile}func main(): i32 {\n${uses.join('')}    return 0\n}\n`);
        built('rnd/all.kon', 'all.exe');
        const r = run(at('all.exe'), []);
        assert.equal(r.status, 0, r.text);
        assert.equal(r.text, '');
        assert.ok(used > count / 2, `only ${used} files gave a type`);
        console.log(`    ${used} of ${count} random files gave a type`);
    });

    await step('damaged files: refused when JSON.parse refuses them, and never the end of the compiler', () => {
        let seed = +(seedArg ?? 10641);
        const next = n => { seed = (seed * 48271) % 2147483647; return seed % n; };
        const marks = ['{', '}', '[', ']', '"', '\\', ',', ':', '-', '0', 'e', '.', '\n', '\u0000', 'null', '\t', ' ', '\r', '//', '1e999', '\\ud800', '\u007f'];
        write('dmg/one.kon', 'import "d.json" as d\nfunc main(): i32 { return 0 }\n');
        write('dmg/two.kon', 'import "d.csv" as d\nfunc main(): i32 { return 0 }\n');
        const damaged = text => { let t = text; for (let i = 1 + next(2); i > 0; i--) { const p = next(t.length); t = t.slice(0, p) + (next(3) ? marks[next(marks.length)] : '') + t.slice(p + next(3)); } return t; };
        let bad = 0;
        for (let i = 0; i < 80; i++) {
            const text = damaged(level);
            write('dmg/d.json', text);
            const r = run(kon, ['check', 'dmg/one.kon']);
            let valid = true; try { JSON.parse(text); } catch { valid = false; }
            const said = r.status === 0 ? 'taken' : /K2-DATA-001/.test(r.text) ? 'refused' : 'broken';
            assert.notEqual(said, 'broken', `${text}\n${r.status} ${r.text}`);
            if (!valid) { bad++; assert.equal(said, 'refused', `taken, and no JSON:\n${text}`); }
        }
        assert.ok(bad > 30, `only ${bad} were damaged`);
        for (let i = 0; i < 40; i++) {
            const text = damaged(items);
            write('dmg/d.csv', text);
            const r = run(kon, ['check', 'dmg/two.kon']);
            assert.ok(r.status === 0 || /K2-DATA-001/.test(r.text), `${text}\n${r.status} ${r.text}`);
        }
    });

    await step('keys that are data: `?map`', () => {
        for (const name of ['keyed.kon', 'keyed.json', 'counts.json', 'prices.json']) write(`keyed/${name}`, fs.readFileSync(path.join(__dirname, 'fixtures/data', name), 'utf8'));
        built('keyed/keyed.kon', 'keyed.exe');
        const r = run(at('keyed.exe'), []);
        assert.equal(r.status, 0, `keyed.kon: check ${r.status}\n${r.text}`);
        write('keyed/none.kon', 'import "none.json?map" as none_\nfunc main(): i32 { return 0 }\n');
        write('keyed/none.json', '{}');
        refused('keyed/none.kon', 'K2-DATA-001', '?map needs a nonempty JSON object');
    });

    console.log(`data files: ${checks} groups pass`);
    fs.rmSync(work, { recursive: true, force: true });
})().catch(e => { console.error(e); process.exitCode = 1; });
