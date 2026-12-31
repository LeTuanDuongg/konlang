'use strict';
// The compact trap sites (docs/v3/research/PURE_KON_RUNTIME.md §16; v2/compiler/trap_table_v2.kon).
//  1. The compiler itself, built with --fast-dev: the table and the module's text say the same of every site, in the
//     same order: kind, function, file and line of each trap, function and line of each call.
//  2. The same program with --kon-opt, which inlines, removes and shares: each trap the table names is one the text has, and each
//     frame is a place in that function that calls or traps.
//  3. In both: every call of the reporter has an entry and every trap entry is such a call, with ud2 after it. No
//     relocation is in the image for the table, and no entry is out of order.
//  4. The reporter's own lookup, taken from the module's text, finds each of those sites, and nothing one byte
//     before or after them. It is made by Clang and by Konpiler.
//  5. Entries changed on purpose (kind, line, place, function) are each noticed by 1.
//  6. --no-debug-traps: at most one bare trap for a function.
// usage: node v2/compiler/tests/trap_table.js KON CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { image, read } = require('./trap_table_read.js');
const [kon, clang] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: trap_table.js KON CLANG');
const root = path.resolve(__dirname, '../../..');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/trap-table-'));
const at = name => path.join(work, name);
function run(exe, args, more = {}, encoding = 'utf8') {
    const r = spawnSync(exe, args, { cwd: root, env: { ...process.env, KON_CC: clang, ...more }, encoding, windowsHide: true, timeout: 500000, maxBuffer: 256 << 20 });
    assert.ifError(r.error);
    return r;
}
function good(exe, args, more, encoding) {
    const r = run(exe, args, more, encoding);
    assert.equal(r.status, 0, path.basename(exe) + ' ' + args.join(' ') + '\n' + r.stdout + r.stderr);
    return r.stdout;
}
const program = 'v2/compiler/cli_v2.kon';
const host = path.join(path.dirname(kon), 'runtime/host.o');
const build = (flags, name) => {
    good(kon, ['build', program, '-o', at(name + '.exe'), ...flags, '--link', host], { KON_SAVE_IR: at(name + '.ll'), KON_DCE: '0' });
    return at(name + '.exe');
};

// What the text says (KON_DCE=0: it is saved before unused functions are left out): for each function with an entry, its
// sites in order, as { kind, trap, frame }; `maybe` for an intrinsic, for `frem` and for the
// operations of std/simd, which may or may not be a call.
function told(file) {
    const texts = {}, owners = {}, functions = [];
    const bytes = s => Buffer.from(s.replace(/\\([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
    let current = null, line = 0;
    const lines = fs.readFileSync(file, 'latin1').split('\n');
    // Those --fast-dev puts into their callers (`whole_in` in fast_dev_v2.kon): asked to be, one block, nothing written,
    // nothing called but intrinsics.
    const inline = new Set();
    lines.forEach((l, i) => {
        const name = l.match(/^define .*?(@"[^"]*"|@[\w.$-]+)\(.*\) alwaysinline /)?.[1];
        if (!name) return;
        const body = lines.slice(i + 1, lines.indexOf('}', i));
        if (body.every(b => b.startsWith(' ') && !/^ +(store|br|switch) | alloca | call (?!<)|@(?!llvm\.)/.test(b))) inline.add(name);
    });
    for (const l of lines) {
        let m;
        if (l.startsWith('define ')) { current = { sites: [], desc: null }; line = 0; }
        else if (l.startsWith('}') && current) functions.push(current);
        else if (l.startsWith(';fn @')) functions[functions.length - 1].desc = l.match(/@kon\.j2\.fn\.(\d+)/)[1];
        else if (l.startsWith('@kon.j2.')) {
            if ((m = l.match(/^@kon\.j2\.(name|source)\.(\d+) = .*? c"(.*)"/))) texts[m[1] + m[2]] = bytes(m[3]);
            else if ((m = l.match(/^@kon\.j2\.fn\.(\d+) = .*@kon\.j2\.name\.(\d+), .*@kon\.j2\.source\.(\d+),/))) owners[m[1]] = [m[2], m[3]];
        } else if (current && (m = l.match(/^\s*;line (\d+)/))) line = +m[1];
        else if (current && l.startsWith('  ') && (m = l.match(/^  (?:%\S+ = )?(?:tail )?call .*?(@"[^"]*"|[@%][\w.$-]+)\(/))) {
            const trap = l.match(/@kon\.j2\.trap(?:\.at)?\(i64 (\d+)(?:, i64 (\d+), ptr @kon\.j2\.fn\.(\d+))?\)/);
            if (trap) current.sites.push({ kind: +trap[1], desc: trap[3] ?? null, line: trap[3] ? +trap[2] : 0, stands: trap[3] ? +trap[2] : line });
            else current.sites.push({ kind: 0, line, stands: line, maybe: m[1].startsWith('@llvm.') || inline.has(m[1]) });
        } else if (current && /^  %\S+ = frem /.test(l)) current.sites.push({ kind: 0, line, stands: line, maybe: true });
    }
    const place = (desc, line) => desc == null ? null : { name: texts['name' + owners[desc][0]], path: texts['source' + owners[desc][1]], line };
    // A helper of the runtime has no descriptor; its calls are no frames of a report, so only its traps have entries.
    return functions.map(f => f.sites.filter(s => s.kind || f.desc != null).map(s => ({ kind: s.kind, trap: s.kind ? place(s.desc, s.line) : null, frame: place(f.desc, s.stands), maybe: s.maybe })))
        .filter(sites => sites.some(s => !s.maybe));
}
const show = s => `${s.kind} ${s.trap ? `${s.trap.name} ${s.trap.path}:${s.trap.line}` : '-'} in ${s.frame ? `${s.frame.name} ${s.frame.path}:${s.frame.line}` : '-'}`;

// The machine code around each site.
function code(r, name) {
    const { b } = r.x, text = r.x.section('.text');
    const place = rva => rva - text.rva + text.raw;
    const reporters = new Map();
    let before = 0;
    for (const s of r.sites) {
        assert.ok(s.rva > before, `${name}: sites out of order`);
        before = s.rva;
        const p = place(s.rva);
        const direct = b[p - 5] === 232;
        assert.ok(direct || b[p - 2] === 255 || b[p - 3] === 255 || b[p - 4] === 255 || b[p - 6] === 255 || b[p - 7] === 255, `${name}: no call before ${s.rva}`);
        if (!s.kind) continue;
        assert.ok(direct, `${name}: a trap site that is no direct call`);
        assert.equal(b.readUInt16BE(p), 0x0f0b, `${name}: no ud2 after a trap site`);
        const target = s.rva + b.readInt32LE(p - 4);
        reporters.set(target, (reporters.get(target) || 0) + 1);
    }
    assert.equal(reporters.size, 1, `${name}: one reporter`);
    const [[target, count]] = reporters;
    let calls = 0;
    const traps = new Set(r.sites.filter(s => s.kind).map(s => s.rva));
    for (let p = b.indexOf(232, text.raw); p >= 0 && p + 5 <= text.raw + text.size; p = b.indexOf(232, p + 1)) {
        const after = p + 5 - text.raw + text.rva;
        if (after + b.readInt32LE(p + 1) !== target) continue;
        calls++;
        // The two older reporters, which nothing calls, end in this one.
        assert.ok(traps.has(after) || after > before || calls - count <= 2 && !traps.has(after), `${name}: a trap site with no entry at ${after}`);
    }
    assert.ok(calls >= count && calls <= count + 2, `${name}: ${calls} calls of the reporter, ${count} entries`);
    const loader = r.x.section('.reloc');
    if (loader) {
        const rdata = r.x.section('.rdata'), first = r.table.at - rdata.raw + rdata.rva;
        for (let p = loader.raw; p + 8 <= loader.raw + loader.size && b.readUInt32LE(p + 4) >= 8; p += b.readUInt32LE(p + 4)) {
            for (let k = 8; k < b.readUInt32LE(p + 4); k += 2) {
                const item = b.readUInt16LE(p + k), rva = b.readUInt32LE(p) + (item & 4095);
                assert.ok(!(item >> 12) || rva < first || rva >= first + r.table.paths, `${name}: the loader changes the table`);
            }
        }
    }
    return count;
}

function same(r, functions) {
    const lists = [];
    for (const s of r.sites) {
        if (!lists.length || lists[lists.length - 1].fn !== s.fn) lists.push({ fn: s.fn, sites: [] });
        lists[lists.length - 1].sites.push(s);
    }
    let i = 0;
    for (const wanted of functions) {
        const have = lists[i] ? lists[i].sites.map(show) : [];
        // Every number of table entries the text so far can stand for.
        let ends = new Set([0]);
        for (const s of wanted) {
            const spelled = show(s), next = new Set(s.maybe ? ends : []);
            for (const k of ends) if (have[k] === spelled) next.add(k + 1);
            assert.ok(next.size, `function ${i}: the text has "${spelled}", the table "${have[Math.max(...ends)]}"`);
            ends = next;
        }
        assert.ok(ends.has(have.length), `function ${i}: the table has "${have[Math.max(...ends)]}", which the text has not`);
        i++;
    }
    assert.equal(i, lists.length, 'as many functions in the table as in the text');
}

const plain = build(['--fast-dev'], 'plain');
const text = told(at('plain.ll'));
const plainTable = read(plain);
same(plainTable, text);
const plainTraps = code(plainTable, 'fast-dev');

const fast = build(['--kon-opt'], 'opt');
const optTable = read(fast);
const optTraps = code(optTable, 'kon-opt');
{
    const words = told(at('opt.ll')), traps = new Set(), frames = new Set();
    const spot = p => p ? `${p.name} ${p.path}:${p.line}` : '-';
    for (const f of words) for (const s of f) {
        if (s.kind) traps.add(s.kind + ' ' + spot(s.trap));
        frames.add(spot(s.frame));
    }
    for (const s of optTable.sites) {
        if (s.kind) assert.ok(traps.has(s.kind + ' ' + spot(s.trap)), 'kon-opt: the text has no trap ' + show(s));
        assert.ok(frames.has(spot(s.frame)), 'kon-opt: the text has no such frame: ' + show(s));
    }
}

// The reporter's lookup over the table of `r`, made by `make`; prints seven numbers for each of three addresses a site.
function lookup(r, ll, name, make) {
    const all = fs.readFileSync(ll, 'latin1');
    const part = n => { const s = all.indexOf(`define internal i64 @kon.j2.${n}(`); assert.ok(s > 0); return all.slice(s, all.indexOf('\n}\n', s) + 3); };
    const rdata = r.x.section('.rdata');
    const table = r.x.b.subarray(r.table.at, rdata.raw + rdata.size);
    const end = r.table.paths + 65536;
    const escape = b => Array.from(b, c => '\\' + (c < 16 ? '0' : '') + c.toString(16).toUpperCase()).join('');
    const wanted = Buffer.alloc(r.sites.length * 24);
    const known = new Set(r.sites.map(s => s.rva));
    r.sites.forEach((s, i) => [0, -1, 1].forEach((d, k) => wanted.writeBigInt64LE(BigInt(s.rva + d - r.table.base), i * 24 + k * 8)));
    const count = r.sites.length * 3, bytes = table.subarray(0, Math.min(end, table.length));
    const source = [
        `@table = internal constant [${bytes.length} x i8] c"${escape(bytes)}", align 8`,
        `@wanted = internal constant [${wanted.length} x i8] c"${escape(wanted)}", align 8`,
        'declare ptr @GetStdHandle(i32)', 'declare i32 @WriteFile(ptr, ptr, i32, ptr, ptr)', 'declare ptr @VirtualAlloc(ptr, i64, i32, i32)',
        (part('varint') + '\n' + part('site')).replaceAll('@kon.j2.lines', '@table'),
        `define i32 @main() {
entry:
  %written = alloca i32
  %room = call ptr @VirtualAlloc(ptr null, i64 ${count * 56}, i32 12288, i32 4)
  %offset32 = load i32, ptr @table
  %offset = sext i32 %offset32 to i64
  %table = ptrtoint ptr @table to i64
  %table4 = add i64 %table, 4
  %base = add i64 %table4, %offset
  br label %loop
loop:
  %i = phi i64 [ 0, %entry ], [ %i1, %loop ]
  %wp = getelementptr i64, ptr @wanted, i64 %i
  %w = load i64, ptr %wp
  %address = add i64 %base, %w
  %step = mul i64 %i, 56
  %out = getelementptr i8, ptr %room, i64 %step
  %site = getelementptr i8, ptr %out, i64 8
  %found = call i64 @kon.j2.site(i64 %address, ptr %site)
  store i64 %found, ptr %out
  %i1 = add i64 %i, 1
  %more = icmp ult i64 %i1, ${count}
  br i1 %more, label %loop, label %done
done:
  %handle = call ptr @GetStdHandle(i32 -11)
  %ok = call i32 @WriteFile(ptr %handle, ptr %room, i32 ${count * 56}, ptr %written, ptr null)
  ret i32 0
}
`].join('\n');
    fs.writeFileSync(at(name + '.ll'), source);
    make(at(name + '.ll'), at(name + '.exe'));
    const out = good(at(name + '.exe'), [], {}, 'buffer');
    assert.equal(out.length, count * 56, name);
    const names = new Map();
    const value = (i, k) => Number(out.readBigInt64LE(i * 56 + k * 8));
    r.sites.forEach((s, i) => {
        assert.equal(value(i * 3, 0), 1, `${name}: ${s.rva} not found`);
        assert.equal(value(i * 3, 1), s.kind, `${name}: kind at ${s.rva}`);
        for (const [place, k] of [[s.kind ? s.trap : null, 2], [s.frame, 4]]) {
            const owner = value(i * 3, k);
            if (k === 2 && !s.kind) continue;
            assert.equal(owner !== 0, place !== null, `${name}: function at ${s.rva}`);
            if (!place) continue;
            assert.equal(value(i * 3, k + 1), place.line, `${name}: line at ${s.rva}`);
            const spelled = place.name + ' ' + place.path;
            assert.equal(names.get(owner) ?? spelled, spelled, `${name}: name at ${s.rva}`);
            names.set(owner, spelled);
        }
        assert.equal(value(i * 3, 6), s.told, `${name}: what the stop at ${s.rva} tells`);
        for (const [d, k] of [[-1, 1], [1, 2]]) assert.equal(value(i * 3 + k, 0), known.has(s.rva + d) ? 1 : 0, `${name}: found at ${s.rva + d}`);
    });
}
const libraries = ['-lkernel32', '-w'];
lookup(plainTable, at('plain.ll'), 'lookup-plain', (ll, exe) => good(clang, [ll, '-o', exe, ...libraries]));
lookup(optTable, at('opt.ll'), 'lookup-opt', (ll, exe) => good(clang, ['-O2', ll, '-o', exe, ...libraries]));
good(kon, ['build', 'v2/compiler/tests/fixtures/fast-dev/translate.kon', '-o', at('translate.exe'), '--release', '--link', 'v2/lib/sys.c']);
lookup(optTable, at('opt.ll'), 'lookup-kon', (ll, exe) => {
    const made = good(at('translate.exe'), [ll, exe + '.obj', exe + '-rest.ll']).trim();
    assert.equal(made, '3 of 3', 'Konpiler makes the whole lookup');
    good(clang, [exe + '.obj', exe + '-rest.ll', '-o', exe, ...libraries]);
});

// Wrong entries, one at a time.
const { b } = plainTable.x;
const seen = [];
function planted(what, offset, change) {
    const old = b[offset];
    b[offset] = change(old);
    assert.notEqual(b[offset], old);
    let caught = false;
    try { same(read(b), text); } catch { caught = true; }
    b[offset] = old;
    assert.ok(caught, 'a wrong entry was not noticed: ' + what);
    seen.push(what);
}
const middle = plainTable.sites.filter(s => s.kind === 1 && b[s.info - 1] >> 4 < 12 && s.info - s.entry === 2);
for (const s of [middle[0], middle[middle.length >> 1], middle[middle.length - 1]]) {
    planted('kind', s.info - 1, v => v ^ 3);
    planted('line', s.info - 1, v => v + 32);
}
{
    // Its place is not in the text; the code shows it.
    const s = middle[middle.length >> 1];
    b[s.entry] ^= 1;
    assert.throws(() => code(read(b), 'planted'), /no call before|no ud2|one reporter|direct call|entries|no entry/);
    b[s.entry] ^= 1;
    seen.push('place');
}
planted('name', plainTable.table.at + b.readUInt32LE(plainTable.table.at + plainTable.table.names + 40) + 2, v => v ^ 1);
same(read(b), text);

// --no-debug-traps.
for (const mode of ['--fast-dev', '--kon-opt']) {
    good(kon, ['build', 'v2/lib/json_test.kon', '-o', at('bare.exe'), mode, '--no-debug-traps']);
    const x = image(at('bare.exe')), text = x.section('.text'), pdata = x.section('.pdata');
    let most = 0, bare = 0;
    for (let p = pdata.raw; p + 12 <= pdata.raw + pdata.size; p += 12) {
        const [start, end] = [x.b.readUInt32LE(p), x.b.readUInt32LE(p + 4)];
        if (!end) break;
        // Trap blocks are after the function's code: count the ud2 at its end.
        let q = end - text.rva + text.raw, n = 0;
        while (q - 2 >= start - text.rva + text.raw && x.b.readUInt16BE(q - 2) === 0x0f0b) { q -= 2; n++; }
        most = Math.max(most, n);
        bare += n;
    }
    assert.ok(bare >= 10 && most === 1, `${mode} --no-debug-traps: ${most} bare traps at the end of one function (${bare} in all)`);
}
fs.rmSync(work, { recursive: true, force: true });
console.log(`trap table: ${plainTable.sites.length} sites (${plainTraps} traps) of the --fast-dev compiler are what its text says, ${optTable.sites.length} (${optTraps}) of the --kon-opt one agree with it; the reporter's lookup finds each in both; ${seen.length} planted wrong entries noticed (${[...new Set(seen)].join(', ')})`);
