'use strict';
// node v2/compiler/tests/lsp_session.js KON [SEEDS [FIRST_SEED]]
// A warm `kon lsp` must say what a new one would. Random edits (good, badly typed, half typed) go through a workspace of
// modules with an import ring, generics, overloads, interfaces, contexts, closures and contracts. After each edit the
// diagnostics of every open document equal those of a server started on the same texts. Then: an edit inside a function
// lowers one module, and a signature change reaches the modules that use it.
// spec: 26.25/kon-lsp-answers-from-a-checked-program, 26.25/synchronization
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Server } = require('../../../benchmarks/v3/lsp/client.js');

const kon = path.resolve(process.argv[2]);
const seeds = Number(process.argv[3] || 6);
const first = Number(process.argv[4] || 1);
const steps = 40;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-session-'));

const base = {
    'shapes.kon': `pub interface Shape {
    func area(view self): i64
    func grow(edit self, by: i64)
}
pub struct Box2 implements Shape {
    pub w: i64
    pub h: i64
    pub func area(view self): i64 { return self.w * self.h }
    pub func grow(edit self, by: i64) { self.w = self.w + by }
}
pub struct Cell<T> { pub value: T
    pub count: u64 }
pub func wrap<T>(value: T): Cell<T> { return Cell<T> { value: take value, count: 1 } }
pub func twice(x: i64): i64 { return x * 2 }
pub func twice(x: f64): f64 { return x * 2.0 }
pub const LIMIT: u64 = 4
pub struct Grid<const N: u64> implements Copy { pub cells: [i32; N] }
pub func filled<const N: u64>(value: i32): Grid<N> { return Grid<N> { cells: [value; N] } }
func secret(): i64 { return 7 }
pub func bonus(x: i64): i64 { return x + secret() }
pub func scored<T>(value: T, by: i64): i64 where T: Copy { return bonus(by) }
const func half(x: u64): u64 { return x / 2 }
pub const HALF: u64 = half(LIMIT)
`,
    // even and odd import each other.
    'even.kon': `import "odd.kon" as odd
import "shapes.kon" as shapes
pub func even(n: u64): bool {
    if n == 0 { return true }
    return odd.odd(n - 1)
}
pub func more(x: i64): i64 { return shapes.bonus(x) }
pub func sized(b: view shapes.Box2): i64 { return b.area() + shapes.twice(b.w) }
`,
    'odd.kon': `import "even.kon" as even
pub func odd(n: u64): bool {
    if n == 0 { return false }
    return even.even(n - 1)
}
pub func first(names: view List<String>): view String from names { return view names[0] }
`,
    'world.kon': `import "shapes.kon" as shapes
pub struct World { pub boxes: List<shapes.Box2>
    pub log: u64
    pub names: List<String> }
pub func note(by: u64) with w: edit World { w.log += by }
pub func add(width: i64) with w: edit World {
    w.boxes.add(shapes.Box2 { w: width, h: 2 })
    note(1)
}
pub func total(): i64 with w: view World {
    var sum: i64 = 0
    for b in w.boxes { sum += b.area() }
    return sum
}
@pure
pub func mixed(a: i64, b: i64): i64 { return shapes.twice(a) + b }
`,
    'main.kon': `import "shapes.kon" as shapes
import "world.kon" as world
import "even.kon" as even
import "odd.kon" as odd
func area_of(s: view dyn shapes.Shape): i64 { return s.area() }
func apply(f: Func<i64, i64>, x: i64): i64 { return f(x) }
func update() with w: edit world.World {
    world.add(3)
    world.note(2)
}
@noalloc
func quick(x: i64): i64 { return world.mixed(x, 1) }
func main(): i32 {
    var w = world.World { boxes: list[], log: 0, names: list[] }
    update(w: edit w)
    w.names.add(String("n"))
    let held = odd.first(view w.names)
    let size = held.byteLength
    let cell = shapes.wrap<String>(String("c"))
    let grid = shapes.filled<3>(5)
    let box = shapes.Box2 { w: 2, h: 3 }
    let total = world.total(w: view w) + area_of(view box as dyn shapes.Shape) + even.sized(view box)
    let added = apply(func(x: i64): i64 { return x + 1 }, quick(2))
    if shapes.scored<bool>(true, 1) + even.more(1) != 16 || shapes.HALF != 2 { return 2 }
    if even.even(4) && size == 1 && cell.count == 1 && grid.cells[0] == 5 && total == 22 && added == 6 { return 0 }
    return 1
}
`,
};
// A change and its undoing, as [file, text, replacement].
const swaps = [
    ['shapes.kon', 'return self.w * self.h }', 'let t = self.w\n        return t * self.h }'],
    ['shapes.kon', 'pub func twice(x: i64): i64 { return x * 2 }', 'pub func twice(x: i64): i64 { return x + x }'],
    ['shapes.kon', 'pub func twice(x: i64): i64 {', 'pub func twice(x: i64, again: i64): i64 {'],
    ['shapes.kon', 'pub func twice(x: i64): i64 {', 'pub func thrice(x: i64): i64 {'],
    ['shapes.kon', 'pub w: i64\n', 'pub w: i32\n'],
    ['shapes.kon', 'pub h: i64\n', 'pub h: i64\n    pub d: i64\n'],
    ['shapes.kon', 'func secret(): i64 { return 7 }', 'func secret(): i64 { return "x" }'],
    ['shapes.kon', 'func secret(): i64', 'pub func secret(): i64'],
    ['shapes.kon', 'func secret(): i64', 'func secret(): i32'],
    ['shapes.kon', 'func secret(): i64', 'func secrets(): i64'],
    ['shapes.kon', 'pub func bonus(x: i64): i64 {', 'pub func bonus(x: i32): i64 {'],
    ['shapes.kon', 'pub func bonus(x: i64): i64 {', 'func bonus(x: i64): i64 {'],
    ['shapes.kon', 'pub func bonus(x: i64): i64 {', 'pub func bonus(x: i64, y: i64): i64 { return x + y }\npub func bonus(x: i64): i64 {'],
    ['shapes.kon', 'pub func bonus(x: i64): i64 {', '@noalloc\npub func bonus(x: i64): i64 {'],
    ['shapes.kon', 'pub func bonus(x: i64)', 'func fresh(): i64 { return secret() }\npub func other(): i64 { return fresh() }\npub func bonus(x: i64)'],
    ['shapes.kon', 'return bonus(by) }', 'return bonus("by") }'],
    ['shapes.kon', 'const func half(x: u64): u64 { return x / 2 }', 'const func half(x: u64): u64 { return x / 0 }'],
    ['even.kon', 'pub func more(x: i64)', 'func secret(): i64 { return 1 }\npub func more(x: i64)'],
    ['even.kon', 'pub func more(x: i64): i64', 'pub func more(x: i64): i32'],
    ['shapes.kon', 'count: 1 } }', 'count: "1" } }'],
    ['shapes.kon', 'pub struct Cell<T> {', 'pub struct Cell<T> where T: Copy {'],
    ['shapes.kon', 'pub const LIMIT: u64 = 4', 'pub const LIMIT: u64 = 5'],
    ['shapes.kon', 'func grow(edit self, by: i64)\n}', 'func grow(edit self, by: i64)\n    func name(view self): u64\n}'],
    ['shapes.kon', '[value; N] } }', '[value; N + 1] } }'],
    ['even.kon', 'return odd.odd(n - 1)', 'return odd.odd(n)'],
    ['even.kon', 'return odd.odd(n - 1)', 'return odd.missing(n - 1)'],
    ['even.kon', 'pub func even(n: u64): bool {', 'pub func even(n: u32): bool {'],
    ['even.kon', 'import "shapes.kon" as shapes\n', ''],
    ['odd.kon', 'return even.even(n - 1)', 'return !even.even(n)'],
    ['odd.kon', 'view String from names { return view names[0] }', 'String { return names[0].clone() }'],
    ['odd.kon', 'view String from names { return', 'view String { return'],
    ['odd.kon', 'import "even.kon" as even\n', 'import "even.kon" as even\nimport "shapes.kon" as shapes\n'],
    ['world.kon', 'w.log += by', 'w.log += by + 1'],
    ['world.kon', 'with w: edit World { w.log', 'with w: view World { w.log'],
    ['world.kon', 'note(1)\n', 'note(1)\n    note("x")\n'],
    ['world.kon', 'return shapes.twice(a) + b', 'let s = String("a")\n    return shapes.twice(a) + b'],
    ['world.kon', '@pure\n', ''],
    ['world.kon', 'pub log: u64', 'log: u64'],
    ['main.kon', 'world.add(3)', 'world.add(3)\n    world.add(4)'],
    ['main.kon', 'world.note(2)', 'world.note("2")'],
    ['main.kon', 'let size = held.byteLength\n', 'w.names.add(String("m"))\n    let size = held.byteLength\n'],
    ['main.kon', 'String("c"))', 'String("c"), 1)'],
    ['main.kon', 'shapes.filled<3>(5)', 'shapes.filled<2 + 1>(5)'],
    ['main.kon', 'return x + 1 }', 'return x + 1.5 }'],
    ['main.kon', '@noalloc', '@deterministic'],
    ['main.kon', 'import "odd.kon" as odd\n', 'import "od.kon" as odd\n'],
];
const junk = ['{', '}', '(', ')', '"', 'let', 'x', ' 1 +', 'view ', 'take ', '\n', '.', ': i64', 'return ', ' as u32'];

function random(seed) {
    let state = seed >>> 0;
    return n => { state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0; return ((state ^ (state >>> 13)) >>> 0) % n; };
}
const running = [];
const key = list => list.map(d => JSON.stringify([d.code, d.message, d.range, (d.relatedInformation || []).map(r => [r.location, r.message])])).sort();

async function start(texts, order) {
    const server = new Server(kon);
    running.push(server);
    await server.request('initialize', { capabilities: {}, initializationOptions: { strictTaint: true } });
    const docs = {};
    for (const name of order) docs[name] = await server.open(path.join(work, name), texts[name]);
    await server.request('kon/stats');
    return { server, docs };
}
const said = (session, order) => Object.fromEntries(order.map(name => [name, key(session.server.latest.get(session.docs[name].uri) || [])]));

// How many modules each edit lowers: what was typed in, and what can notice.
async function reach(order) {
    const { server, docs } = await start(base, ['main.kon', 'shapes.kon', 'odd.kon']);
    const lowered = async (name, from, to) => {
        const doc = docs[name], at = doc.text.indexOf(from);
        assert.ok(at >= 0, from);
        await server.edit(doc, at, from.length, to);
        const found = [...server.latest.values()].flat().map(d => d.message);
        const [stats] = (await server.request('kon/stats')).filter(s => s.used);
        await server.edit(doc, at, to.length, from);
        if (process.env.KON_TRACE) console.error(JSON.stringify(stats));
        return [found.length, stats.lowered, stats.units];
    };
    assert.deepEqual(await lowered('shapes.kon', 'return x * 2 }', 'return x + x }'), [0, 1, 5], 'a body');
    assert.deepEqual(await lowered('shapes.kon', 'func secret()', 'func apart(): i64 { return 1 }\nfunc secret()'), [0, 1, 5], 'a private function');
    assert.deepEqual(await lowered('shapes.kon', 'func secret()', 'pub func apart(): i64 { return 1 }\nfunc secret()'), [0, 1, 5], 'a public function nobody names');
    // Only main.kon names it.
    assert.deepEqual(await lowered('odd.kon', 'pub func first(names: view List<String>): view String from names {', '@noalloc\npub func first(names: view List<String>): view String from names {'), [0, 2, 5], 'a declaration one module names');
    assert.deepEqual(await lowered('shapes.kon', 'pub w: i64\n', 'pub w: i64\n    d: i64\n').then(r => r[0] > 0), true, 'a type');
    assert.equal(await server.stop(), 0);
}
// Modules that are not open are read from disk, again when the editor says they changed.
async function disk() {
    const { server, docs } = await start(base, ['main.kon']);
    const main = docs['main.kon'];
    const now = () => (server.latest.get(main.uri) || []).length;
    const shapes = path.join(work, 'shapes.kon');
    const told = async (method, params) => { server.notify(method, params); await server.request('kon/stats'); };
    const { pathToFileURL } = require('node:url');
    const uri = pathToFileURL(shapes).href;
    fs.writeFileSync(shapes, base['shapes.kon'].replace('pub func filled', 'pub func filed'));
    await told('workspace/didChangeWatchedFiles', { changes: [{ uri, type: 2 }] });
    assert.equal(now(), 1, 'a module changed on disk');
    // The open text wins over the file, until it is closed.
    server.notify('textDocument/didOpen', { textDocument: { uri, languageId: 'kon', version: 1, text: base['shapes.kon'] } });
    await server.request('kon/stats');
    assert.equal(now(), 0, 'the open text');
    await told('textDocument/didClose', { textDocument: { uri } });
    assert.equal(now(), 1, 'closed');
    fs.rmSync(shapes);
    await told('workspace/didChangeWatchedFiles', { changes: [{ uri, type: 3 }] });
    assert.ok([...server.latest.values()].some(d => d.length > 0), 'the module is gone');
    fs.writeFileSync(shapes, base['shapes.kon']);
    await told('workspace/didChangeWatchedFiles', { changes: [{ uri, type: 1 }] });
    assert.equal(now(), 0, 'the module is back');
    fs.writeFileSync(shapes, base['shapes.kon'].replace('pub func filled', 'pub func filed'));
    await told('textDocument/didSave', { textDocument: { uri: main.uri } });
    assert.equal(now(), 1, 'a save reads the files again');
    fs.writeFileSync(shapes, base['shapes.kon']);
    assert.equal(await server.stop(), 0);
}

(async () => {
    try {
        for (const [name, text] of Object.entries(base)) fs.writeFileSync(path.join(work, name), text);
        const ran = spawnSync(kon, ['check', path.join(work, 'main.kon')], { encoding: 'utf8', windowsHide: true });
        assert.equal(ran.status, 0, ran.stdout + ran.stderr);
        for (const [file, text, other] of swaps) assert.ok(base[file].includes(text), `${file}: ${text}`);
        const order = ['main.kon', 'world.kon', 'shapes.kon', 'even.kon', 'odd.kon'];
        let edits = 0, broken = 0, clean = 0;
        for (let seed = first; seed < first + seeds; seed++) {
            const pick = random(seed * 7919);
            const warm = await start(base, order);
            assert.deepEqual(said(warm, order), Object.fromEntries(order.map(n => [n, []])));
            const undo = [];
            for (let step = 0; step < steps; step++) {
                const turn = pick(10);
                let name, at, length, text;
                const undoing = undo.length > 0 && (turn < 4 || undo.length > 3);
                if (undoing) ({ name, at, length, text } = undo.pop());
                else if (turn < 8) {
                    const [file, from, to] = swaps[pick(swaps.length)];
                    name = file;
                    at = warm.docs[name].text.indexOf(from);
                    if (at < 0) continue;
                    length = from.length;
                    text = to;
                } else {
                    name = order[pick(order.length)];
                    at = pick(warm.docs[name].text.length);
                    length = pick(2) ? pick(4) : 0;
                    text = junk[pick(junk.length)];
                }
                const doc = warm.docs[name];
                // Edits are undone last first, so each undo finds its text where it was left.
                if (!undoing) undo.push({ name, at, length: text.length, text: doc.text.slice(at, at + length) });
                if (process.env.KON_TRACE) console.error(seed, step, name, at, length, JSON.stringify(text), undoing);
                await warm.server.edit(doc, at, length, text);
                await warm.server.request('kon/stats');
                edits++;
                const texts = Object.fromEntries(order.map(n => [n, warm.docs[n].text]));
                const cold = await start(texts, order);
                const a = said(warm, order), b = said(cold, order);
                try { assert.deepEqual(a, b); } catch (e) {
                    const kept = path.join(os.tmpdir(), `kon-session-failed-${seed}-${step}`);
                    fs.mkdirSync(kept, { recursive: true });
                    for (const n of order) fs.writeFileSync(path.join(kept, n), texts[n]);
                    console.error(`seed ${seed} step ${step}: ${name} at ${at} -${length} +${JSON.stringify(text)}; texts in ${kept}`);
                    throw e;
                }
                if (order.some(n => b[n].length)) broken++; else clean++;
                await cold.server.stop();
            }
            assert.equal(await warm.server.stop(), 0);
        }
        console.log(`warm session: ${edits} edits over ${seeds} seeds equal a new server (${clean} clean, ${broken} with diagnostics): PASS`);
        await reach(order);
        await disk();
        console.log('what an edit reaches, files that change on disk, documents closed and opened again: PASS');
    } finally { for (const s of running) s.child.kill();
        fs.rmSync(work, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
