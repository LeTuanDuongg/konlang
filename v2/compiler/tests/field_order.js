'use strict';
// X1.9, the order of a struct's fields in memory (v2/compiler/field_order_v2.kon, spec 26.110), in --kon-opt images.
//  1. moved.kon: the types with a hole to fill get smaller, those and no others, and the program does the same as with the
//     written order, as a plain build and as a --fast-dev build. What the backend promises about sizes is of the new ones.
//  2. seen.kon with seen.c: 21 types something can see keep their order, and Kon and C agree on them.
//  3. One small program whose type moves, and the same with one observer more, of each kind: then it does not move. What
//     only reads fields by name is no observer.
//  4. No type moves with KON_LAYOUT=0, KON_DCE=0, --debug-info, --fast-dev, --shared or proofs saved beside the program.
//  5. `@layout(fixed)` stands on a struct or an enum, once, with that one word.
//  6. A trap in a moved field reports as before; saved bytes and the trust report.
//  7. Random programs: structs, enums, generics, owned and plain fields.
// With --sweep, instead: every library test and every fixture that is a program of its own, with the pass and without it.
// usage: node v2/compiler/tests/field_order.js KON CLANG [SEED] [--sweep]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const args = process.argv.slice(2).filter(a => a !== '--sweep');
const sweep = process.argv.includes('--sweep');
const [kon, clang] = args.slice(0, 2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: field_order.js KON CLANG [SEED] [--sweep]');
const seed = /^\d+$/.test(args[2] || '') ? Number(args[2]) : 10500;
const root = path.resolve(__dirname, '../../..');
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/field_order');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/field-order-'));
const lanes = Number(process.env.KON_TEST_LANES) || Math.min(4, Math.max(1, os.cpus().length >> 2));

function run(exe, list, extra, cwd, limit) {
    return new Promise(done => execFile(exe, list, { cwd: cwd || root, env: { ...process.env, KON_CC: clang, ...extra }, encoding: 'utf8', windowsHide: true, timeout: limit || 300000, maxBuffer: 64 << 20 },
        (error, stdout, stderr) => done({ status: error ? error.code ?? error.signal : 0, stdout, stderr, text: (stdout + stderr).replace(/\r\n/g, '\n') })));
}
async function build(file, name, flags, extra) {
    const exe = path.join(work, name + '.exe');
    const r = await run(kon, ['build', file, '-o', exe, ...flags], { KON_BUILD_TIMINGS: '1', ...extra });
    const line = /K2-LAYOUT: (\d+) of (\d+) types have their fields in another order(.*)/.exec(r.text);
    const moved = line ? [...line[3].matchAll(/; (\w+): (\d+) bytes, (\d+) now/g)].map(m => ({ name: m[1], from: Number(m[2]), to: Number(m[3]) })) : [];
    if (line) assert.equal(moved.length, Number(line[1]), line[0]);
    return { ...r, exe, reported: !!line, moved, all: line ? Number(line[2]) : 0 };
}
async function good(file, name, flags, extra) {
    const b = await build(file, name, flags, extra);
    assert.equal(b.status, 0, `${file} ${flags.join(' ')}\n${b.text}`);
    return b;
}
async function pool(jobs, width = lanes) {
    let next = 0;
    await Promise.all(Array.from({ length: width }, async () => { while (next < jobs.length) await jobs[next++](); }));
}
const off = { KON_LAYOUT: '0' };
const told = b => b.moved.map(m => `${m.name} ${m.from} ${m.to}`).sort();

async function movedTypes() {
    const file = path.join(fixtures, 'moved.kon');
    const ir = path.join(work, 'moved.ll');
    const on = await good(file, 'moved-on', ['--kon-opt'], { KON_SAVE_IR: ir });
    assert.deepEqual(told(on), ['Event 80 64', 'Holder 56 40', 'Mixed 24 16', 'Names 88 64', 'Slot 24 16']);
    const whole = path.join(work, 'whole.ll');
    const others = [await good(file, 'moved-off', ['--kon-opt'], off), await good(file, 'moved-plain', []), await good(file, 'moved-fast', ['--fast-dev']),
        await good(file, 'moved-all-fields', ['--kon-opt'], { KON_DEAD_FIELDS: '0', KON_SAVE_IR: whole })];
    const said = await run(on.exe, []);
    assert.equal(said.status, 0, said.text);
    assert.match(said.text, /^small 1\nbig 11\nother 111\nrow 9 \d+\nheld true 4 18 77 false 30\.5 9\n[^]*\nrest 42 19 36\n$/);
    for (const b of others) {
        const r = await run(b.exe, []);
        assert.deepEqual([r.text, r.status], [said.text, 0], b.exe);
    }
    assert.ok(others[3].moved.length >= 5, 'the order does not depend on KON_DEAD_FIELDS');
    const text = fs.readFileSync(ir, 'utf8');
    for (const made of [text, fs.readFileSync(whole, 'utf8')]) {
        const promised = [...made.matchAll(/dereferenceable\((\d+)\)/g)].map(m => Number(m[1]));
        assert.ok(promised.includes(16) && !promised.includes(24), 'sizes promised: ' + promised);
    }
    // The written order stays as far as it can: Mixed is small, other, half, big.
    assert.match(text, /^%t\d+ = type \{ i8, i8, i16, i64 \}$/m);
    console.log(`field order: ${on.moved.length} of ${on.all} types of moved.kon are smaller, those and no others; the same output in 5 kinds of build: PASS`);
}
async function seenTypes() {
    const file = path.join(fixtures, 'seen.kon');
    const link = ['--kon-opt', '--link', path.join(fixtures, 'seen.c')];
    const on = await good(file, 'seen-on', link);
    const without = await good(file, 'seen-off', link, off);
    assert.ok(on.reported);
    assert.deepEqual(told(on), [], 'a type something can see has another order');
    assert.equal((await run(on.exe, [])).text, 'order ok 70\n');
    assert.ok(fs.readFileSync(on.exe).equals(fs.readFileSync(without.exe)), 'nothing moved, yet another image');
    console.log(`field order: all ${on.all} types of seen.kon stay as written, and Kon and C agree on them: PASS`);
}

// What is put before `struct Spot`, among the declarations, and in main; then the type stays. Nothing but this differs.
const observers = {
    'an extern pointer': ['', 'extern "C" func peek(at: *Spot): i32', ''],
    'an extern value': ['', 'extern "C" func peek(at: Spot): i32', ''],
    'an extern result': ['', 'extern "C" func peek(): Spot', ''],
    'an exported function': ['', 'export func peek(at: Spot): u64 { return at.b }', ''],
    'inside an exported struct': ['', 'struct Around implements Copy { spot: Spot }\nexport func peek(at: Around): u64 { return at.spot.b }', ''],
    'a raw pointer': ['', '', 'unsafe {\n        let spot: view Spot = view s\n        let at = spot as *Spot as u64\n        if at == 0 { return 1 }\n    }'],
    sizeOf: ['', '', 'if sizeOf<Spot>() != 24 { return 1 }'],
    alignOf: ['', '', 'if alignOf<Spot>() != 8 { return 1 }'],
    'the size of what holds it': ['', 'struct Around implements Copy { spot: Spot }', 'if sizeOf<Around>() != 24 { return 1 }'],
    'the offsets of fieldsOf': ['', '', 'var last: u64 = 0\n    for f in fieldsOf<Spot>() { last = f.offset }\n    if last != 16 { return 1 }'],
    '@packed': ['@packed\n', '', ''],
    '@align': ['@align(16)\n', '', ''],
    '@snapshot': ['@snapshot\n', '', ''],
    '@layout(fixed)': ['@layout(fixed)\n', '', ''],
};
const spot = ([before, beside, inside]) => `${before}struct Spot implements Copy {
    a: u8
    b: u64
    c: u8
}
${beside}
func main(): i32 {
    var s = Spot { a: 0, b: 0, c: 9 }
    for i in 0..(3 as u64) {
        s.a = i as u8
        s.b = i * 5
    }
    ${inside}
    print("spot {s.a} {s.b} {s.c}")
    return 0
}
`;
// What only looks at fields by name, or says something for the compiler to check: the type moves all the same.
const blind = {
    'an @pure function': ['', '@pure\nfunc sum(at: view Spot): u64 { return at.a as u64 + at.b }', 'if sum(view s) != 12 { return 1 }'],
    'an @ensures': ['', '@ensures(made => made.b == n)\nfunc make(n: u64): Spot { return Spot { a: 1, b: n, c: 2 } }', 'if make(3).b != 3 { return 1 }'],
    'a List and addAll': ['', '', 'var xs: List<Spot> = list[s]\n    let more: List<Spot> = list[s, s]\n    xs.addAll(more.slice(0, more.length))\n    if xs[2].b != 10 { return 1 }'],
    'threads': ['', 'func work(at: edit Spot) { at.b += 1 }', 'var xs: List<Spot> = list[s, s, s]\n    parallelFor(edit xs, 1, work)\n    if xs[2].b != 11 { return 1 }'],
};
async function oneObserver() {
    const file = path.join(work, 'plain.kon');
    fs.writeFileSync(file, spot(['', '', '']));
    assert.deepEqual(told(await good(file, 'plain', ['--kon-opt'])), ['Spot 24 16'], 'without an observer the type moves');
    await pool(Object.entries(observers).map(([name, parts], i) => async () => {
        const at = path.join(work, `observer-${i}.kon`);
        fs.writeFileSync(at, spot(parts));
        const b = await good(at, `observer-${i}`, ['--kon-opt']);
        assert.ok(b.reported, name);
        assert.deepEqual(told(b), [], name + ' does not keep the layout');
        assert.equal((await run(b.exe, [])).text, 'spot 2 10 9\n', name);
    }));
    await pool(Object.entries(blind).map(([name, parts], i) => async () => {
        const at = path.join(work, `blind-${i}.kon`);
        fs.writeFileSync(at, spot(parts));
        const b = await good(at, `blind-${i}`, ['--kon-opt']);
        assert.deepEqual(told(b), ['Spot 24 16'], name + ' keeps the layout');
        assert.equal((await run(b.exe, [])).text, 'spot 2 10 9\n', name);
    }));
    console.log(`field order: each of ${Object.keys(observers).length} observers by itself keeps the written order, and ${Object.keys(blind).length} that see fields by name only do not: PASS`);
}
async function switches() {
    const folder = path.join(work, 'proved');
    fs.mkdirSync(path.join(folder, '.kon/proofs'), { recursive: true });
    const file = path.join(work, 'switch.kon');
    fs.writeFileSync(file, spot(['', '', '']));
    const copy = path.join(folder, 'switch.kon');
    fs.copyFileSync(file, copy);
    await pool([[file, ['--kon-opt'], off], [file, ['--kon-opt'], { KON_DCE: '0' }], [file, ['--kon-opt', '--debug-info'], {}], [file, ['--fast-dev'], {}], [copy, ['--kon-opt'], {}], [file, [], {}]]
        .map(([from, flags, extra], i) => async () => {
            const b = await good(from, 'switch-' + i, flags, extra);
            assert.ok(!b.reported, `types moved: ${flags} ${JSON.stringify(extra)}`);
            assert.equal((await run(b.exe, [])).text, 'spot 2 10 9\n');
        }));
    const library = path.join(work, 'library.kon');
    fs.writeFileSync(library, spot(['', '', '']).replace('func main(): i32', 'export func work(): i32'));
    const shared = await run(kon, ['build', library, '--kon-opt', '--shared', '-o', path.join(work, 'library.o')], { KON_BUILD_TIMINGS: '1' });
    assert.ok(shared.status === 0 && !shared.text.includes('K2-LAYOUT'), shared.text);
    console.log('field order: off with KON_LAYOUT=0, KON_DCE=0, --debug-info, --fast-dev, --shared, saved proofs and without --kon-opt: PASS');
}
// spec: 26.110/only-when-nothing-can-tell, 26.110/only-when-it-gets-smaller, 26.110/only-the-places-change
// spec: 26.110/layout-fixed, 26.110/builds-that-keep-the-written-order, 26.110/limits
async function words() {
    const wrong = { 'no word': '@layout\n', 'another word': '@layout(loose)\n', 'a number': '@layout(4)\n', 'a text': '@layout("fixed")\n', 'two words': '@layout(fixed, fixed)\n', twice: '@layout(fixed)\n@layout(fixed)\n' };
    await pool(Object.entries(wrong).map(([name, before], i) => async () => {
        const at = path.join(work, `wrong-${i}.kon`);
        fs.writeFileSync(at, spot([before, '', '']));
        const r = await run(kon, ['check', at]);
        assert.notEqual(r.status, 0, name + ' is accepted');
        assert.match(r.text, /^K2-(ATTR-001|SYN-\d+)/m, name + '\n' + r.text);
    }));
    const at = path.join(work, 'wrong-func.kon');
    fs.writeFileSync(at, spot(['', '@layout(fixed)', '']));
    assert.match((await run(kon, ['check', at])).text, /^K2-ATTR-001/m);
    console.log(`field order: @layout refuses ${Object.keys(wrong).length} wrong forms and a function: PASS`);
}
async function reports() {
    const trap = path.join(work, 'trap.kon');
    fs.writeFileSync(trap, `struct Item implements Copy {
    tag: u8
    grid: [u64; 3]
    last: u8
}
func main(): i32 {
    var xs: List<Item> = list[Item { tag: 1, grid: [1, 2, 3], last: 4 }]
    let at = xs[0].grid[2] + 5
    print("before {xs[0].last}")
    xs[0].grid[at] = 1
    print("after {xs[0].tag}")
    return 0
}
`);
    const [a, b] = [await good(trap, 'trap-on', ['--kon-opt'], { KON_DEAD_FIELDS: '0' }), await good(trap, 'trap-off', ['--kon-opt'], off)];
    assert.deepEqual(told(a), ['Item 40 32']);
    const [x, y] = [await run(a.exe, []), await run(b.exe, [])];
    assert.notEqual(y.status, 0);
    assert.match(y.text, /^before 4\n[^]*trap\.kon:10/);
    assert.deepEqual([x.text, x.status], [y.text, y.status]);

    // Generated methods go through the fields in the written order, wherever they lie.
    const saved = path.join(work, 'saved.kon');
    fs.writeFileSync(saved, `import "std/save_bytes.kon" as saving
struct Hero derive(Copy, SaveBytes) {
    a: u8
    b: u64
    c: u8
}
struct Rank derive(Copy, Equal, Hash, Order, Show) {
    a: u8
    b: u64
    c: u8
}
func main(): i32 {
    var bytes: List<u8> = list[]
    let hero = Hero { a: 1, b: 2, c: 3 }
    hero.saveTo(edit bytes)
    for i in 0..bytes.length { print("{bytes[i]}") }
    let one = Rank { a: 1, b: 2, c: 3 }
    let two = Rank { a: 1, b: 2, c: 4 }
    let hashed = one.hash()
    print("{one} {hashed}")
    if one.equals(view two) || one.compare(view two) != -1 { return 1 }
    return 0
}
`);
    const [s, t] = [await good(saved, 'saved-on', ['--kon-opt']), await good(saved, 'saved-off', ['--kon-opt'], off)];
    assert.ok(told(s).includes('Rank 24 16'), told(s).join() + '\n' + s.text);
    const [u, v] = [await run(s.exe, []), await run(t.exe, [])];
    assert.deepEqual([u.text, u.status], [v.text, 0]);

    // The trust report names every type that moved.
    const plain = path.join(work, 'plain.kon');
    const trust = await good(plain, 'trust', ['--kon-opt', '--trust-report']);
    assert.ok(trust.text.includes('types whose fields lie in another order, to be smaller: 1\n  Spot: 24 bytes, 16 now\n'), trust.text);
    console.log('field order: the same trap report and the same bytes, text and hash from generated methods; the trust report names what moved: PASS');
}

// ---------- random programs ----------
function randomProgram(number) {
    let state = BigInt(number) * 0x9E3779B97F4A7C15n & 0xFFFFFFFFFFFFFFFFn;
    const roll = n => {
        state = (state ^ (state << 13n)) & 0xFFFFFFFFFFFFFFFFn;
        state ^= state >> 7n;
        state = (state ^ (state << 17n)) & 0xFFFFFFFFFFFFFFFFn;
        return Number((state >> 11n) % BigInt(n));
    };
    const scalars = ['u8', 'i16', 'u32', 'i64', 'u64', 'f32', 'f64', 'bool', 'u8', 'u16'];
    const out = [];
    const types = [];
    const value = (type, k) => {
        if (type === 'bool') return k % 2 ? 'true' : 'false';
        if (type === 'str') return `"t${'x'.repeat(k % 5)}"`;
        if (type === 'String') return `String("s${'y'.repeat(k % 7)}")`;
        if (type === 'List<u8>') return `list[${k % 200}, 3]`;
        if (type[0] === 'f') return `(${k % 100}.5 as ${type})`;
        if (scalars.includes(type)) return `(${k % 100} as ${type})`;
        const list = /^\[(\w+); (\d)\]$/.exec(type);
        if (list) return `[${Array.from({ length: Number(list[2]) }, (_, i) => value(list[1], k + i)).join(', ')}]`;
        const option = /^Option<(\w+)>$/.exec(type);
        if (option) return k % 3 ? `some(${value(option[1], k)})` : 'none';
        const generic = /^G<(\w+)>$/.exec(type);
        if (generic) return `${type} { on: ${k % 2 ? 'true' : 'false'}, item: ${value(generic[1], k)}, tag: ${k % 50}, off: ${k % 3 ? 'true' : 'false'} }`;
        return `make${type}(${k % 100})`;
    };
    const hash = (type, place) => {
        if (type === 'bool') return [`    if ${place} { h = mix(h, 1) }`];
        if (type === 'str' || type === 'String') return [`    h = mix(h, ${place}.byteLength)`];
        if (type === 'List<u8>') return [`    h = mix(h, ${place}[0] as u64)`];
        if (type[0] === 'f') return [`    h = mix(h, (${place} * 2.0) as u64)`];
        if (scalars.includes(type)) return [`    h = mix(h, ${place} as u64)`];
        const list = /^\[(\w+); (\d)\]$/.exec(type);
        if (list) return hash(list[1], `${place}[${roll(Number(list[2]))}]`);
        if (/^Option</.test(type)) return [`    if ${place}.isSome() { h = mix(h, 3) }`];
        const generic = /^G<(\w+)>$/.exec(type);
        if (generic) return [...hash('bool', place + '.on'), ...hash(generic[1], place + '.item'), ...hash('u16', place + '.tag'), ...hash('bool', place + '.off')];
        return [`    h = mix(h, hash${type}(view ${place}))`];
    };
    const pickType = (owned, copies, s) => {
        const scalar = scalars[roll(scalars.length)];
        const pick = roll(14);
        if (pick === 8) return `[${scalar}; ${2 + roll(3)}]`;
        if (pick === 9) return `Option<${scalar}>`;
        if (pick === 10) return 'str';
        if (pick === 11) return `G<${scalar}>`;
        if (pick === 12 && copies.length) return copies[roll(copies.length)];
        if (pick === 13 && owned) return ['String', 'List<u8>'][roll(2)];
        return scalar;
    };
    out.push('struct G<T> {', '    on: bool', '    item: T', '    tag: u16', '    off: bool', '}');
    const count = 4 + roll(3);
    const copies = [];
    for (let s = 0; s < count; s++) {
        const name = 'S' + s;
        const owned = roll(3) === 0;
        // G<T> owns nothing here, yet it is not Copy.
        let fields = Array.from({ length: 2 + roll(6) }, (_, i) => ({ name: 'f' + i, type: pickType(owned, copies, s), read: roll(5) < 4 }));
        if (!owned) fields = fields.map(f => /^G</.test(f.type) ? { ...f, type: 'u16' } : f);
        types.push({ name, fields, owned });
        out.push(`struct ${name}${owned ? '' : ' implements Copy'} {`, ...fields.map(f => `    ${f.name}: ${f.type}`), '}');
        out.push(`func make${name}(k: u32): ${name} {`, `    return ${name} { ${fields.map(f => `${f.name}: ${value(f.type, roll(100))}`).join(', ')} }`, '}');
        out.push(`func hash${name}(x: view ${name}): u64 {`, '    var h: u64 = 7', ...fields.filter(f => f.read).flatMap(f => hash(f.type, 'x.' + f.name)), '    return h', '}');
        if (!owned) copies.push(name);
    }
    // One enum whose cases hold several values.
    const cases = Array.from({ length: 2 + roll(3) }, (_, i) => ({ name: 'C' + i, types: Array.from({ length: 1 + roll(5) }, () => pickType(true, copies, 0)) }));
    out.push('enum E {', '    Nothing', ...cases.map(c => `    ${c.name}(${c.types.join(', ')})`), '}');
    out.push('func hashE(x: view E): u64 {', '    var h: u64 = 9', '    match x {', ...cases.flatMap(c => [
        `        ${c.name}(${c.types.map((_, i) => 'v' + i).join(', ')}) => {`, ...c.types.flatMap((t, i) => hash(t, 'v' + i)), '        }']), '        E.Nothing => { h = 5 }', '    }', '    return h', '}');
    const body = [];
    for (const { name, fields, owned } of types) {
        const l = 'l' + name;
        body.push(`    var ${l}: List<${name}> = list[]`, `    for i in 0..(${3 + roll(5)} as u32) { ${l}.add(make${name}(i)) }`);
        for (let k = 0; k < 8; k++) {
            const f = fields[roll(fields.length)];
            const at = roll(3);
            const kind = roll(6);
            if (kind < 3) body.push(`    ${l}[${at}].${f.name} = ${value(f.type, roll(100))}`);
            if (kind === 3 && !owned) body.push(`    ${l}[${at}] = ${l}[${roll(3)}]`);
            if (kind === 4) body.push(`    ${l}.insert(${at}, make${name}(${roll(9)}))`, `    if true { let out_ = ${l}.remove(${roll(3)})`, `        h = mix(h, hash${name}(view out_)) }`);
            if (kind === 5) body.push(`    for edit x in ${l} { x.${f.name} = ${value(f.type, roll(100))} }`);
        }
        body.push(`    let e${name}: Option<${name}> = some(make${name}(1))`, `    match view e${name} {`, `        some(x) => { h = mix(h, hash${name}(x)) }`, '        none => { h = 0 }', '    }');
        body.push(`    var b${name} = Box(make${name}(2))`, `    let u${name} = unbox(take b${name})`, `    h = mix(h, hash${name}(view u${name}))`);
        if (!owned) body.push(`    var a${name}: [${name}; 2] = [${l}[0], ${l}[2]]`, `    a${name}[1].${fields[0].name} = ${value(fields[0].type, 9)}`, `    h = mix(h, hash${name}(view a${name}[1]))`);
        body.push(`    for i in 0..${l}.length { h = mix(h, hash${name}(view ${l}[i])) }`, `    print("${name} {h}")`);
    }
    body.push('    var es: List<E> = list[E.Nothing]');
    for (const c of cases) body.push(`    es.add(E.${c.name}(${c.types.map(t => value(t, roll(100))).join(', ')}))`);
    body.push('    for i in 0..es.length { h = mix(h, hashE(view es[i])) }', '    print("E {h}")');
    return `func mix(h: u64, x: u64): u64 { return (h ^ (x & 65535)) % 1000000007 * 31 + 1 }\n${out.join('\n')}\nfunc main(): i32 {\n    var h: u64 = 1\n${body.join('\n')}\n    return 0\n}\n`;
}
async function randomPrograms() {
    let moved = 0, all = 0, saved = 0;
    const count = 24;
    await pool(Array.from({ length: count }, (_, i) => async () => {
        const file = path.join(work, `random-${seed + i}.kon`);
        fs.writeFileSync(file, randomProgram(seed + i));
        const on = await good(file, `random-on-${i}`, ['--kon-opt'], i % 3 ? {} : { KON_DEAD_FIELDS: '0' });
        const base = await good(file, `random-base-${i}`, i % 2 ? [] : ['--kon-opt'], off);
        const [x, y] = [await run(on.exe, []), await run(base.exe, [])];
        assert.equal(y.status, 0, file + '\n' + y.text);
        assert.deepEqual([x.text, x.status], [y.text, y.status], file);
        for (const m of on.moved) { assert.ok(m.to < m.from, `${file}: ${m.name} ${m.from} -> ${m.to}`); saved += m.from - m.to; }
        moved += on.moved.length;
        all += on.all;
    }));
    assert.ok(moved > 60, 'the random programs hardly move any type: ' + moved);
    console.log(`field order: ${count} random programs from seed ${seed}, ${moved} of ${all} types moved, ${saved} bytes less, the same output as in the written order: PASS`);
}

async function sweepAll() {
    const files = [];
    const walk = (dir, deep) => {
        for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
            const at = dir + '/' + entry.name;
            if (entry.isDirectory()) { if (deep) walk(at, true); } else if (entry.name.endsWith('.kon') && !/reject|field_order/.test(at)) files.push(at);
        }
    };
    walk('v2/lib', false);
    walk('v2/compiler/tests/fixtures', true);
    const programs = files.filter(f => /^func main\(/m.test(fs.readFileSync(path.join(root, f), 'utf8')));
    let built = 0, some = 0, types = 0, changing = 0;
    const wrong = [];
    await pool(programs.map((f, i) => async () => {
        const text = fs.readFileSync(path.join(root, f), 'utf8');
        const link = [...text.matchAll(/^\/\/ link: (\S+)/gm)].flatMap(m => ['--link', m[1]]);
        const on = await build(f, `sweep-on-${i}`, ['--kon-opt', ...link]);
        const drop = () => { for (const s of ['on', 'off']) fs.rmSync(path.join(work, `sweep-${s}-${i}.exe`), { force: true }); };
        if (on.status === 0) built++;
        if (!on.moved.length) return drop();
        const base = await build(f, `sweep-off-${i}`, ['--kon-opt', ...link], off);
        if (on.status !== 0) {
            if (base.status === 0) wrong.push(f + ': does not build\n' + on.text.slice(-400));
            return drop();
        }
        some++;
        types += on.moved.length;
        const say = async b => { const r = await run(b.exe, [], {}, work, 60000); return r.status + '\n' + r.text; };
        const [x, y] = [await say(on), await say(base)];
        // A program that prints times or random numbers says something else each time.
        if (x !== y) { if (y !== await say(base)) changing++; else wrong.push(`${f}: ${told(on)}\n${x.slice(0, 300)}\n--- in the written order\n${y.slice(0, 300)}`); }
        drop();
    }));
    console.log(`field order sweep: ${programs.length} programs, ${built} build; ${some} of them move ${types} types; ${changing} say something else each time`);
    assert.deepEqual(wrong, [], wrong.join('\n\n'));
}

(async () => {
    if (sweep) await sweepAll();
    else {
        await Promise.all([movedTypes(), seenTypes()]);
        await oneObserver();
        await Promise.all([switches(), words()]);
        await reports();
        await randomPrograms();
    }
    fs.rmSync(work, { recursive: true, force: true });
})().catch(e => { console.error(e); process.exit(1); });
