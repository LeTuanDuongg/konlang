'use strict';
// X1.10, struct fields nothing reads (v2/compiler/dead_fields_v2.kon, spec 26.43), in --kon-opt images.
//  1. gone.kon: every field named `gone_...` and no other leaves the image, and the program does the same as without the
//     pass, as a plain build and as a --fast-dev build. What the backend promises about sizes is of the smaller structs.
//  2. seen.kon with seen.c: every field stays, each for another reason; the image is byte for byte the one without the pass.
//  3. A trap in the value stored, in the way to the field, or in an index of the field itself: the same report and lines.
//  4. No field goes with KON_DEAD_FIELDS=0, KON_DCE=0, --debug-info, --fast-dev, or proofs saved beside the program.
//  5. Random programs: structs in structs, arrays, enums, lists and generics, some fields stored and never read.
// With --sweep, instead: every library test and every fixture that is a program of its own, with the pass and without it.
// usage: node v2/compiler/tests/dead_fields.js KON CLANG [SEED] [--sweep]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const args = process.argv.slice(2).filter(a => a !== '--sweep');
const sweep = process.argv.includes('--sweep');
const [kon, clang] = args.slice(0, 2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: dead_fields.js KON CLANG [SEED] [--sweep]');
const seed = /^\d+$/.test(args[2] || '') ? Number(args[2]) : 10560;
const root = path.resolve(__dirname, '../../..');
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/dead_fields');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/dead-fields-'));
const lanes = Number(process.env.KON_TEST_LANES) || Math.min(4, Math.max(1, os.cpus().length >> 2));

function run(exe, list, extra, cwd, limit) {
    return new Promise(done => execFile(exe, list, { cwd: cwd || root, env: { ...process.env, KON_CC: clang, ...extra }, encoding: 'utf8', windowsHide: true, timeout: limit || 300000, maxBuffer: 64 << 20 },
        (error, stdout, stderr) => done({ status: error ? error.code ?? error.signal : 0, stdout, stderr, text: (stdout + stderr).replace(/\r\n/g, '\n') })));
}
async function build(file, name, flags, extra) {
    const exe = path.join(work, name + '.exe');
    const r = await run(kon, ['build', file, '-o', exe, ...flags], { KON_BUILD_TIMINGS: '1', ...extra });
    const line = /K2-FIELDS: (\d+) of (\d+) struct fields left out(?:: (.*))?/.exec(r.text);
    return { ...r, exe, reported: !!line, gone: line && line[3] ? line[3].split(' ') : [], all: line ? Number(line[2]) : 0 };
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
const off = { KON_DEAD_FIELDS: '0' };

async function goneFields() {
    const file = path.join(fixtures, 'gone.kon');
    const text = fs.readFileSync(file, 'utf8');
    const names = [...new Set(text.match(/^ {4}gone_\w+(?=:)/gm).map(s => s.trim()))].sort();
    const ir = path.join(work, 'gone.ll');
    const on = await good(file, 'gone-on', ['--kon-opt'], { KON_SAVE_IR: ir });
    const same = [on, await good(file, 'gone-off', ['--kon-opt'], off), await good(file, 'gone-plain', []), await good(file, 'gone-fast', ['--fast-dev'])];
    for (const b of same) assert.deepEqual([(await run(b.exe, [])).text, (await run(b.exe, [])).status], ['gone ok\n', 0], b.exe);
    assert.deepEqual([...new Set(on.gone.map(s => s.split('.')[1]))].sort(), names, 'the fields left out are not the `gone_` ones');
    assert.ok(fs.statSync(same[0].exe).size <= fs.statSync(same[1].exe).size);
    // Body is a Vec2 of one float, a u32 and a float now: 12 bytes, where it had more than 100.
    const promised = [...fs.readFileSync(ir, 'utf8').matchAll(/dereferenceable\((\d+)\)/g)].map(m => Number(m[1]));
    assert.ok(promised.includes(12) && Math.max(...promised) <= 48, 'sizes promised: ' + promised);
    console.log(`dead fields: ${on.gone.length} of ${on.all} fields of gone.kon leave the image, those and no others; the same output in 4 kinds of build: PASS`);
}
async function seenFields() {
    const file = path.join(fixtures, 'seen.kon');
    const link = ['--kon-opt', '--link', path.join(fixtures, 'seen.c')];
    const on = await good(file, 'seen-on', link);
    const without = await good(file, 'seen-off', link, off);
    assert.ok(on.reported);
    assert.deepEqual(on.gone, [], 'a field something can see left the image');
    assert.deepEqual([(await run(on.exe, [])).text], ['seen ok\n']);
    assert.ok(fs.readFileSync(on.exe).equals(fs.readFileSync(without.exe)), 'nothing left out, yet another image');
    console.log(`dead fields: all ${on.all} fields of seen.kon stay (C, exports, raw pointers, sizeOf, offsets, Flat, @packed, @align, @snapshot, loans, patterns, contracts, dyn, owned values, locks): PASS`);
}
const traps = {
    value: '    xs[0].gone = big / at(0)',
    path: '    xs[big as u64].gone = 1',
    index: '    xs[0].grid[big as u64] = 1',
    order: '    xs[at(3)].gone = at(4)',
};
async function trapReports() {
    await pool(Object.entries(traps).map(([name, line]) => async () => {
        const file = path.join(work, `trap-${name}.kon`);
        fs.writeFileSync(file, `struct Item implements Copy {
    gone: i32
    kept: i32
    grid: [i32; 3]
}
func at(n: i32): i32 {
    print("at {n}")
    return n
}
func most(): i32 {
    var n: i32 = 1
    for i in 0..30 { n = n * 2 }
    return n - 1 + n
}
func main(): i32 {
    var xs: List<Item> = list[Item { gone: 1, kept: 2, grid: [0, 0, 0] }]
    let big = most()
${line.replace('at(3)', 'at(3) as u64')}
    print("after {xs[0].kept}")
    return 0
}
`);
        const [a, b] = [await good(file, 'trap-on-' + name, ['--kon-opt']), await good(file, 'trap-off-' + name, ['--kon-opt'], off)];
        assert.deepEqual(a.gone, ['Item.gone', 'Item.grid'], name);
        const [x, y] = [await run(a.exe, []), await run(b.exe, [])];
        assert.notEqual(y.status, 0, name + '\n' + y.text);
        assert.match(y.text, new RegExp(`trap-${name}\\.kon:18`), name);
        assert.deepEqual([x.text, x.status], [y.text, y.status], name);
    }));
    console.log(`dead fields: ${Object.keys(traps).length} traps in a store that is left out report as before: PASS`);
}
async function switches() {
    const folder = path.join(work, 'proved');
    fs.mkdirSync(path.join(folder, '.kon/proofs'), { recursive: true });
    const file = path.join(fixtures, 'gone.kon');
    const copy = path.join(folder, 'gone.kon');
    fs.copyFileSync(file, copy);
    await pool([[file, ['--kon-opt'], off], [file, ['--kon-opt'], { KON_DCE: '0' }], [file, ['--kon-opt', '--debug-info'], {}], [file, ['--fast-dev'], {}], [copy, ['--kon-opt'], {}]]
        .map(([from, flags, extra], i) => async () => {
            const b = await good(from, 'switch-' + i, flags, extra);
            assert.ok(!b.reported, `fields were left out: ${flags} ${JSON.stringify(extra)}`);
            assert.equal((await run(b.exe, [])).text, 'gone ok\n');
        }));
    console.log('dead fields: off with KON_DEAD_FIELDS=0, KON_DCE=0, --debug-info, --fast-dev and saved proofs: PASS');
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
    const scalars = ['u8', 'i16', 'u32', 'i64', 'u64', 'f32', 'f64', 'bool'];
    const out = [];
    const structs = [];
    const value = (type, k) => {
        if (type === 'bool') return k % 2 ? 'true' : 'false';
        if (type === 'str') return `"t${k % 5}"`;
        if (type[0] === 'f') return `(${k % 100}.5 as ${type})`;
        if (scalars.includes(type)) return `(${k % 100} as ${type})`;
        const list = /^\[(\w+); (\d)\]$/.exec(type);
        if (list) return `[${Array.from({ length: Number(list[2]) }, (_, i) => value(list[1], k + i)).join(', ')}]`;
        const option = /^Option<(\w+)>$/.exec(type);
        if (option) return k % 3 ? `some(${value(option[1], k)})` : 'none';
        return `make${type}(${k % 100})`;
    };
    // Adds what a value holds to `h`.
    const hash = (type, place) => {
        if (type === 'bool') return [`    if ${place} { h = mix(h, 1) }`];
        if (type === 'str') return [`    h = mix(h, ${place}.byteLength)`];
        if (type[0] === 'f') return [`    h = mix(h, (${place} * 2.0) as u64)`];
        if (scalars.includes(type)) return [`    h = mix(h, ${place} as u64)`];
        const list = /^\[(\w+); (\d)\]$/.exec(type);
        if (list) return hash(list[1], `${place}[${roll(Number(list[2]))}]`);
        const option = /^Option<(\w+)>$/.exec(type);
        if (option) return [`    if ${place}.isSome() { h = mix(h, 3) }`];
        return [`    h = mix(h, hash${type}(view ${place}))`];
    };
    const count = 3 + roll(3);
    for (let s = 0; s < count; s++) {
        const name = 'S' + s;
        const fields = Array.from({ length: 2 + roll(6) }, (_, i) => {
            const pick = roll(10);
            const scalar = scalars[roll(scalars.length)];
            let type = scalar;
            if (pick === 6) type = `[${scalar}; ${2 + roll(3)}]`;
            if (pick === 7) type = `Option<${scalar}>`;
            if (pick === 8) type = 'str';
            if (pick >= 8 && s) type = pick === 9 ? 'S' + roll(s) : `[S${roll(s)}; 2]`;
            return { name: 'f' + i, type, read: roll(5) < 3 };
        });
        structs.push({ name, fields });
        out.push(`struct ${name} implements Copy {`, ...fields.map(f => `    ${f.name}: ${f.type}`), '}');
        out.push(`func make${name}(k: u32): ${name} {`, `    return ${name} { ${fields.map(f => `${f.name}: ${value(f.type, roll(100))}`).join(', ')} }`, '}');
        out.push(`func hash${name}(x: view ${name}): u64 {`, '    var h: u64 = 7', ...fields.filter(f => f.read).flatMap(f => hash(f.type, 'x.' + f.name)), '    return h', '}');
        // Not called: what it reads is not read.
        out.push(`func never${name}(x: view ${name}): u64 {`, '    var h: u64 = 7', ...fields.flatMap(f => hash(f.type, 'x.' + f.name)), '    return h', '}');
    }
    const body = [];
    for (const { name, fields } of structs) {
        const l = 'l' + name;
        body.push(`    var ${l}: List<${name}> = list[]`, `    for i in 0..(${3 + roll(5)} as u32) { ${l}.add(make${name}(i)) }`);
        for (let k = 0; k < 8; k++) {
            const f = fields[roll(fields.length)];
            const at = roll(3);
            const kind = roll(6);
            if (kind < 3) body.push(`    ${l}[${at}].${f.name} = ${value(f.type, roll(100))}`);
            if (kind === 3) body.push(`    ${l}[${at}] = ${l}[${roll(3)}]`);
            if (kind === 4) body.push(`    ${l}.insert(${at}, make${name}(${roll(9)}))`, `    ${l}.remove(${roll(3)})`);
            if (kind === 5) body.push(`    for edit x in ${l} { x.${f.name} = ${value(f.type, roll(100))} }`);
        }
        body.push(`    let e${name}: Option<${name}> = some(${l}[1])`, `    match e${name} {`, `        some(x) => { h = mix(h, hash${name}(view x)) }`, '        none => { h = 0 }', '    }');
        body.push(`    var a${name}: [${name}; 2] = [${l}[0], ${l}[2]]`, `    a${name}[1].${fields[0].name} = ${value(fields[0].type, 9)}`, `    h = mix(h, hash${name}(view a${name}[1]))`);
        body.push(`    for x in ${l} { h = mix(h, hash${name}(view x)) }`, `    print("${name} {h}")`);
    }
    return `func mix(h: u64, x: u64): u64 { return (h ^ (x & 65535)) % 1000000007 * 31 + 1 }\n${out.join('\n')}\nfunc main(): i32 {\n    var h: u64 = 1\n${body.join('\n')}\n    return 0\n}\n`;
}
async function randomPrograms() {
    let gone = 0, all = 0;
    const count = 24;
    await pool(Array.from({ length: count }, (_, i) => async () => {
        const file = path.join(work, `random-${seed + i}.kon`);
        fs.writeFileSync(file, randomProgram(seed + i));
        const on = await good(file, `random-on-${i}`, ['--kon-opt']);
        const base = await good(file, `random-base-${i}`, i % 2 ? [] : ['--kon-opt'], off);
        const [x, y] = [await run(on.exe, []), await run(base.exe, [])];
        assert.equal(y.status, 0, file + '\n' + y.text);
        assert.deepEqual([x.text, x.status], [y.text, y.status], file);
        gone += on.gone.length;
        all += on.all;
    }));
    assert.ok(gone > 60, 'the random programs hardly leave any field out: ' + gone);
    console.log(`dead fields: ${count} random programs from seed ${seed}, ${gone} of ${all} fields left out, the same output as with every field: PASS`);
}

async function sweepAll() {
    const files = [];
    const walk = (dir, deep) => {
        for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
            const at = dir + '/' + entry.name;
            if (entry.isDirectory()) { if (deep) walk(at, true); } else if (entry.name.endsWith('.kon') && !/reject|dead_fields/.test(at)) files.push(at);
        }
    };
    walk('v2/lib', false);
    walk('v2/compiler/tests/fixtures', true);
    const programs = files.filter(f => /^func main\(/m.test(fs.readFileSync(path.join(root, f), 'utf8')));
    let built = 0, left = 0, fields = 0, changing = 0;
    const wrong = [];
    await pool(programs.map((f, i) => async () => {
        const text = fs.readFileSync(path.join(root, f), 'utf8');
        const link = [...text.matchAll(/^\/\/ link: (\S+)/gm)].flatMap(m => ['--link', m[1]]);
        const on = await build(f, `sweep-on-${i}`, ['--kon-opt', ...link]);
        const drop = () => { for (const s of ['on', 'off']) fs.rmSync(path.join(work, `sweep-${s}-${i}.exe`), { force: true }); };
        // The other build is asked only when this one left something out or did not end well.
        if (on.status === 0) built++;
        if (on.status === 0 && !on.gone.length) return drop();
        if (on.status !== 0 && !on.reported) return drop();
        const base = await build(f, `sweep-off-${i}`, ['--kon-opt', ...link], off);
        if (on.status !== 0) {
            if (base.status === 0) wrong.push(f + ': does not build\n' + on.text.slice(-400));
            return drop();
        }
        left++;
        fields += on.gone.length;
        const say = async b => { const r = await run(b.exe, [], {}, work, 60000); return r.status + '\n' + r.text; };
        const [x, y] = [await say(on), await say(base)];
        // A program that prints times or random numbers says something else each time.
        if (x !== y) { if (y !== await say(base)) changing++; else wrong.push(`${f}: ${on.gone.join(' ')}\n${x.slice(0, 300)}\n--- without the pass\n${y.slice(0, 300)}`); }
        drop();
    }));
    console.log(`dead fields sweep: ${programs.length} programs, ${built} build; ${left} of them leave out ${fields} fields; ${changing} say something else each time`);
    assert.deepEqual(wrong, [], wrong.join('\n\n'));
}

(async () => {
    if (sweep) await sweepAll();
    else {
        await Promise.all([goneFields(), seenFields()]);
        await Promise.all([trapReports(), switches()]);
        await randomPrograms();
    }
    fs.rmSync(work, { recursive: true, force: true });
})().catch(e => { console.error(e); process.exit(1); });
