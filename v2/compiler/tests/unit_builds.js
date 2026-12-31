'use strict';

// Unit builds (docs/v3/roadmap/INCREMENTAL_CACHE.md): KON_UNITS=1 `--large-program` builds lower only the units whose
// source changed, take the other units' facts from the manifest and link their objects as they are. Each scenario
// edits a five-module program, builds it incrementally, checks which units were lowered, and compares the output
// byte for byte with a clean build of the same sources. A newly unsound borrow in a caller must still be rejected.
// A program that writes an attribute a unit build does not take is refused; the word in a comment or a text is not.
// With --compiler (not in the gate, some ten minutes): the compiler itself, clean and after edits, and what a unit-built one makes.
// spec: 26.60/the-result-of-an-incremental-build-is, 26.60/an-unchanged-unit-is-not-lowered-again, 26.60/a-unit-build-refuses-a-program-with
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const itself = process.argv.includes('--compiler');
const [compiler, clang] = process.argv.slice(2).filter(p => p !== '--compiler').map(p => path.resolve(p));
assert.ok(compiler && clang, 'usage: node v2/compiler/tests/unit_builds.js KON CLANG [--compiler]');
const root = path.resolve(__dirname, '../../..');

const base = {
    'main.kon': `import "a.kon" as a
import "b.kon" as b
import "c.kon" as c
import "d.kon" as d

func main(): i32 {
    var bag = a.Bag { items: list[], total: 0, extra: list[] }
    a.fill(edit bag, 5)
    print(c.run(view bag))
    print(b.twice(21))
    if d.even(10) { print("even") } else { print("odd") }
    return 0
}
`,
    'a.kon': `pub const SCALE: i64 = 2

pub struct Bag {
    items: List<i64>
    total: i64
    extra: List<i64>
}

pub func fill(bag: edit Bag, n: i64) {
    for i in 0..n { bag.items.add(i * 3) }
    bag.total = n
}

pub func head(bag: view Bag): i64 {
    if bag.items.length == 0 { return 0 }
    return bag.items[0]
}
`,
    'b.kon': `import "a.kon" as a

pub func twice(x: i64): i64 {
    return x * 2
}

pub func listOf(bag: view a.Bag): view List<i64> from bag {
    return view bag.items
}
`,
    'c.kon': `import "a.kon" as a
import "b.kon" as b

pub func run(bag: view a.Bag): i64 {
    var sum: i64 = 0
    for i in 0..bag.items.length { sum = sum + b.twice(bag.items[i]) }
    var local = a.Bag { items: list[1, 2], total: 0, extra: list[3] }
    let v = b.listOf(view local)
    local.extra.add(4)
    let seen = v.length
    return sum * a.SCALE + a.head(view bag) + (seen as i64) + (local.extra.length as i64)
}
`,
    'd.kon': `import "e.kon" as e

pub func even(n: i64): bool {
    var trail: List<i64> = list[]
    trail.add(n)
    if n == 0 { return true }
    return e.odd(n - 1)
}
`,
    'e.kon': `import "d.kon" as d

pub func odd(n: i64): bool {
    if n == 0 { return false }
    return d.even(n - 1)
}
`,
};

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-unit-builds-'));
const cache = path.join(work, 'cache');
fs.mkdirSync(cache);
const env = { ...process.env, KON_CC: clang, KON_UNITS: '1', KON_BUILD_TIMINGS: '1', KON_OBJECT_CACHE: cache };
const source = path.join(work, 'src');
const output = path.join(work, 'out.exe');

function write(files) {
    fs.rmSync(source, { recursive: true, force: true });
    fs.mkdirSync(source);
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(source, name), text);
}

function build(more = []) {
    const r = spawnSync(compiler, ['build', path.join(source, 'main.kon'), '--large-program', '-o', output, ...more],
        { env, encoding: 'utf8', timeout: 300000, windowsHide: true, maxBuffer: 16 << 20 });
    const rounds = [...r.stdout.matchAll(/K2-UNITS: lowering (\d+)\/(\d+)( all)?/g)].map(m => ({ lowered: +m[1], units: +m[2], all: !!m[3] }));
    return { status: r.status, text: r.stdout + r.stderr, rounds };
}

function unitFolder() {
    const found = fs.readdirSync(cache).filter(n => n.startsWith('units-'));
    assert.equal(found.length, 1, `one unit folder in ${cache}: ${found}`);
    return path.join(cache, found[0]);
}

function clean() {
    for (const n of fs.readdirSync(cache).filter(n => n.startsWith('units-'))) fs.rmSync(path.join(cache, n), { recursive: true, force: true });
}

function run() {
    const r = spawnSync(output, [], { encoding: 'utf8', timeout: 60000, windowsHide: true });
    assert.equal(r.status, 0, `program exited ${r.status}: ${r.stdout}${r.stderr}`);
    return r.stdout.replace(/\r/g, '');
}

// Builds `files` from the cache left by `before`, checks the rounds, then a clean build of the same files: same bytes.
function scenario(name, before, files, expect) {
    write(before);
    clean();
    const more = expect.link ? ['--link', expect.link] : [];
    const first = build(more);
    assert.equal(first.status, 0, `${name}: first build failed\n${first.text}`);
    assert.ok(first.rounds.length >= 1 && first.rounds[0].all, `${name}: first build lowers every unit`);
    write(files);
    const step = build(more);
    if (expect.rejected) {
        assert.notEqual(step.status, 0, `${name}: an incremental build accepted a newly unsound program`);
        assert.match(step.text, expect.rejected, `${name}: wrong diagnostic\n${step.text}`);
        clean();
        const cold = build();
        assert.notEqual(cold.status, 0, `${name}: a clean build accepted it too`);
        assert.match(cold.text, expect.rejected, `${name}: clean build gives another diagnostic\n${cold.text}`);
        return;
    }
    assert.equal(step.status, 0, `${name}: incremental build failed\n${step.text}`);
    expect.rounds(step.rounds, name);
    const incremental = fs.readFileSync(output);
    const printed = run();
    clean();
    const cold = build(more);
    assert.equal(cold.status, 0, `${name}: clean build failed\n${cold.text}`);
    assert.ok(Buffer.compare(incremental, fs.readFileSync(output)) === 0, `${name}: incremental and clean outputs differ`);
    assert.equal(run(), printed, `${name}: outputs print differently`);
    if (expect.printed) assert.match(printed, expect.printed, `${name}: printed`);
}

function edited(file, from, to) {
    const out = { ...base };
    assert.ok(out[file].includes(from), `fixture ${file} lacks ${from}`);
    out[file] = out[file].replace(from, to);
    return out;
}

function oneUnit(rounds, name) {
    assert.equal(rounds.length, 1, `${name}: one round, got ${JSON.stringify(rounds)}`);
    assert.equal(rounds[0].lowered, 1, `${name}: one unit lowered, got ${JSON.stringify(rounds)}`);
}

// What a unit build does not take, each written as a program writes it: the words, the code of the refusal, the source.
const point = 'struct Point {\n    n: u64\n    @ghost\n    seen: u64\n}\n';
const refusing = [
    ['ghost', 'K2-GHOST-001', point],
    ['always', 'K2-RULE-001', '@always(true)\nfunc step(n: i64): i64 { return n }\n'],
    ['within', 'K2-RULE-001', '@within(5.s, true)\nfunc step(n: i64): i64 { return n }\n'],
    ['simulation', 'K2-RULE-001', '@simulation(start: begin, rate: 60)\nfunc step(n: i64): i64 { return n }\n'],
    ['diff', 'K2-ATTR-004', '@diff\nfunc square(x: f64): f64 { return x * x }\n'],
    ['schedule', 'K2-SCHEDULE-001', '@schedule(order(i, j))\nfunc fill(n: i64): i64 { return n }\n'],
    ['multi', 'K2-MULTI-001', '@multi\nfunc sum(n: i64): i64 { return n }\n'],
    ['saved', 'K2-SAVED-001', '@saved\nstruct Kept { n: i64 }\n'],
];
function attributes() {
    // The words in line comments, block comments, texts, raw texts and behind an `@` that a text ends with: nothing.
    const spoken = { ...base };
    const names = refusing.map(([word]) => '@' + word);
    spoken['b.kon'] = `// ${names.join(' ')} @schedule(order(j, i))\n/* ${names.join('\n@ ')}\n   /* ${names[0]} */ */\n` + spoken['b.kon'].replace('    return x * 2',
        `    let said = "${names.join(' ')} @"\n    let ghost = said.byteLength as i64 // @ghost\n    let raw = """\n        ${names.join('\n        ')}\n        """\n    return x * 2 + (ghost - ghost) + (raw.byteLength as i64) * 0`);
    scenario('words that are no attributes', base, spoken, { rounds(rounds, name) { assert.ok(!rounds.at(-1).all, `${name}: not every unit`); } });
    const again = { ...spoken, 'b.kon': spoken['b.kon'].replace('return x * 2', 'return x * 3') };
    scenario('an edit beside such words', spoken, again, { rounds: oneUnit });

    // std/future.kon speaks of `@saved` in a comment, so until 2026-12-23 no program that waits was taken.
    const waiting = { ...base };
    waiting['main.kon'] = `import "std/future.kon" as future\nimport "w.kon" as w\n` + base['main.kon'].replace('    return 0\n', `    var cx = future.context()
    var frame = w.work(2)
    for i in 0..10 {
        match (take frame).poll(edit cx) {
            future.Poll.Ready(value) => {
                print("{value} {i}")
                return 0
            }
            future.Poll.Pending(next) => { frame = take next }
        }
    }
    return 1
`);
    waiting['w.kon'] = `import "std/future.kon" as future
import "b.kon" as b
struct Step implements future.Future<i32> {
    left: i32
    pub func poll(take self, cx: edit future.Context): future.Poll<i32, Step> {
        if self.left == 0 { return future.Poll<i32, Step>.Ready(7) }
        future.yieldNow(edit cx)
        return future.Poll<i32, Step>.Pending(Step { left: self.left - 1 })
    }
}
func step(left: i32): Step { return Step { left: left } }
pub async func work(n: i32): i32 {
    let a: i32 = await step(n)
    return a + n + (b.twice(1) as i32)
}
`;
    scenario('a program that waits, another unit edited', waiting, { ...waiting, 'b.kon': waiting['b.kon'].replace('x * 2', 'x * 3') }, { rounds: oneUnit });
    scenario('a program that waits, its frame edited', waiting, { ...waiting, 'w.kon': waiting['w.kon'].replace('return a + n', 'return a * n') },
        { rounds(rounds, name) { assert.ok(rounds.length > 0, name); } });

    // Each comes with an edit of a unit that was built without it; a refusal leaves what is kept as it was.
    let refusals = 0;
    write(base);
    clean();
    assert.equal(build().status, 0, 'base build');
    for (const [word, code, text] of refusing) {
        for (const lead of ['@', '@ ', '@\t', '@/* why */', '@ /* a /* b */ */ ']) {
            write({ ...base, 'e.kon': base['e.kon'] + '\n' + text.replace('@' + word, lead + word) });
            const r = build();
            assert.notEqual(r.status, 0, `${lead}${word}: a unit build took it`);
            assert.ok(r.text.includes(code) && r.text.includes('KON_UNITS=1'), `${lead}${word}: another refusal\n${r.text}`);
            refusals++;
        }
    }
    // The name comes from a macro's argument: the text has no such attribute.
    write({ ...base, 'e.kon': base['e.kon'] + '\npub macro made(K: name, f: name) {\n    @K\n    func f(x: f64): f64 { return x * x }\n}\nmade!(diff, square)\n' });
    clean();
    const made = build();
    assert.ok(made.status !== 0 && made.text.includes('K2-ATTR-004') && made.text.includes('KON_UNITS=1'), `an attribute that a macro was given\n${made.text}`);
    refusals++;

    // Any other build erases `@ ghost` as it does `@ghost`: the same bytes, and none of the program without the word.
    const whole = { ...env, KON_UNITS: '' };
    const image = lead => {
        const at = path.join(work, 'one.kon');
        fs.writeFileSync(at, point.replace('@ghost', lead) + 'func main(): i32 {\n    var all: List<Point> = list[]\n    all.add(Point { n: 1, seen: 2 })\n    print(all[0].n)\n    return 0\n}\n');
        const r = spawnSync(compiler, ['build', at, '-o', output, '--release'], { env: whole, encoding: 'utf8', timeout: 300000, windowsHide: true });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        return fs.readFileSync(output);
    };
    const plain = image('@ghost');
    for (const lead of ['@ ghost', '@/* */ghost']) assert.ok(plain.equals(image(lead)), `${lead} is not erased as @ghost is`);
    return refusals;
}

// The compiler, built from a copy of its sources: clean, unchanged, and after an edit of a body and of a signature and a
// type; each incremental build against a clean one. Then the last one and a whole build of the same sources make the
// same programs. Every build has the same output path, which the image names.
function compilerItself() {
    const tree = path.join(work, 'tree');
    for (const dir of ['compiler', 'ownership', 'ir', 'lib', 'diagnostics', 'migration', 'dist', 'bootstrap', 'tools/port']) {
        const from = path.join(root, 'v2', dir);
        if (fs.existsSync(from)) fs.cpSync(from, path.join(tree, dir), { recursive: true, filter: f => !/[\\/]tests([\\/]|$)/.test(path.relative(from, f)) });
    }
    const beside = path.dirname(compiler);
    const folder = path.join(work, 'made');
    fs.mkdirSync(folder);
    for (const n of fs.readdirSync(beside)) if (/^(std|runtime|unicode)$|\.(a|dll)$/.test(n)) fs.cpSync(path.join(beside, n), path.join(folder, n), { recursive: true });
    const exe = path.join(folder, 'kon.exe');
    const make = units => {
        const r = spawnSync(compiler, ['build', path.join(tree, 'compiler/cli_v2.kon'), '--large-program', '-o', exe, '--link', path.join(beside, 'runtime/host.o')],
            { cwd: root, env: { ...env, KON_UNITS: units }, encoding: 'utf8', timeout: 1200000, windowsHide: true, maxBuffer: 16 << 20 });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        const rounds = [...r.stdout.matchAll(/K2-UNITS: lowering (\d+)\/(\d+)( all)?/g)].map(m => ({ lowered: +m[1], units: +m[2], all: !!m[3] }));
        return { rounds, image: fs.readFileSync(exe) };
    };
    // The compiler that is run is a copy with 64 MB of stack: without optimization its frames are too large for the 1 MB a
    // program has, in a whole build as in units.
    const deep = path.join(path.dirname(exe), 'deep.exe');
    const use = (args, more = {}) => {
        const image = fs.readFileSync(exe);
        const header = image.readUInt32LE(60) + 24;
        assert.equal(image.readUInt16LE(header), 0x20b);
        image.writeBigUInt64LE(64n << 20n, header + 72);
        fs.writeFileSync(deep, image);
        const r = spawnSync(deep, args, { cwd: root, env: { ...env, KON_UNITS: '', KON_BUILD_TIMINGS: '', ...more }, encoding: 'utf8', timeout: 600000, windowsHide: true, maxBuffer: 64 << 20 });
        return { status: r.status, said: r.stdout + r.stderr };
    };
    const change = (file, pairs) => {
        const at = path.join(tree, 'compiler', file);
        let text = fs.readFileSync(at, 'utf8');
        for (const [from, to] of pairs) {
            assert.equal(text.split(from).length, 2, `${file} has not one ${from}`);
            text = text.replace(from, () => to);
        }
        fs.writeFileSync(at, text);
    };
    const against = (name, step) => {
        clean();
        const cold = make('1');
        assert.ok(cold.rounds[0].all, name);
        assert.ok(cold.image.equals(step.image), `${name}: incremental and clean compilers differ`);
        console.log(`  ${name}: ${step.rounds.map(r => `${r.lowered} of ${r.units}${r.all ? ' (all)' : ''}`).join(', then ')} units lowered, the bytes of a clean build`);
    };
    clean();
    const first = make('1');
    assert.ok(first.rounds[0].all && first.rounds[0].units > 100, JSON.stringify(first.rounds));
    const same = make('1');
    assert.deepEqual(same.rounds, [{ lowered: 0, units: first.rounds[0].units, all: false }], 'nothing changed');
    against('nothing changed', same);

    change('explain_v2.kon', [['usage: kon explain [', 'usage of a changed body: kon explain [']]);
    const body = make('1');
    assert.deepEqual(body.rounds, [{ lowered: 1, units: first.rounds[0].units, all: false }], 'a body');
    assert.match(use(['explain']).said, /usage of a changed body: kon explain/);
    against('a changed body', body);

    change('explain_v2.kon', [['pub func run(): i32 {\n', 'pub struct Asked {\n    before: i64\n    first: u64\n}\npub func run(asked: Asked): i32 {\n    if asked.before != 7 { return 9 }\n'], ['var index: u64 = 2\n', 'var index = asked.first\n']]);
    change('cli_v2.kon', [['return explain.run()', 'return explain.run(explain.Asked { before: 7, first: 2 })']]);
    const signature = make('1');
    assert.ok(signature.rounds[0].all, 'a signature lowers every unit');
    assert.equal(use(['explain', 'K2-TYPE-002']).status, 0);
    change('explain_v2.kon', [['    before: i64\n    first: u64\n', '    first: u64\n    wide: [i64; 4]\n    before: i64\n']]);
    change('cli_v2.kon', [['before: 7, first: 2 }', 'before: 7, first: 2, wide: [1, 2, 3, 4] }']]);
    const layout = make('1');
    assert.ok(layout.rounds[0].all, 'a type lowers every unit');
    const explained = use(['explain', 'K2-TYPE-002']);
    assert.equal(explained.status, 0, explained.said);
    against('a changed signature and type', layout);

    // What the two compilers make and say.
    const programs = ['v2/compiler/tests/fixtures/native-match.kon', 'v2/lib/gltf_test.kon', 'v2/lib/physics3d_bench.kon', 'v2/compiler/tests/fixtures/cached/forms.kon'];
    const wrong = path.join(work, 'wrong.kon');
    fs.writeFileSync(wrong, 'func main(): i32 {\n    let a: u64 = "text"\n    return missing\n}\n');
    const results = () => {
        const out = [explained.said === use(['explain', 'K2-TYPE-002']).said, use(['check', wrong]).said, use(['check', 'v2/compiler/spirv_ir_v2.kon']).said];
        for (const file of programs) {
            for (const mode of ['--fast-dev', '--kon-opt', '--large-program']) {
                const at = path.join(work, 'program.exe');
                fs.rmSync(at, { force: true });
                const r = use(['build', file, '-o', at, mode], { KON_OBJECT_CACHE: path.join(work, 'objects') });
                assert.equal(r.status, 0, `${file} ${mode}: ${r.said}`);
                out.push(`${file} ${mode}`, r.said, fs.readFileSync(at).toString('base64'));
            }
        }
        return out;
    };
    const kept = fs.readFileSync(exe);
    assert.ok(kept.equals(layout.image));
    const unitsMade = results();
    const whole = make('');
    assert.equal(whole.rounds.length, 0, 'a whole build has no units');
    const wholeMade = results();
    assert.equal(unitsMade.length, wholeMade.length);
    unitsMade.forEach((value, i) => assert.ok(value === wholeMade[i], `unit-built and whole-built compilers differ in ${i}: ${unitsMade[i - 1]}`.slice(0, 300)));
    console.log(`  the unit-built compiler and the whole-built one make the same bytes of ${programs.length} programs in 3 kinds of build, and say the same`);
}

try {
    if (itself) {
        compilerItself();
        console.log('Unit builds of the compiler: PASS');
        return;
    }
    const refusals = attributes();

    // A literal in one body: only that unit is lowered.
    scenario('body literal', base, edited('b.kon', 'x * 2', 'x * 3'), { rounds: oneUnit });

    // A module with an instance of a generic function that calls a function value, and one with a `dyn` method call:
    // editing another module lowers neither, though the build has no body for the instance or the table's methods.
    const generic = { ...base };
    generic['a.kon'] += `
pub interface Sized { func size(view self): i64 }
pub struct Crate implements Sized { side: i64
    pub func size(view self): i64 { return self.side } }
pub func largest<T>(values: view List<T>, score: Func<T, i64>): i64 where T: Copy {
    var best: i64 = 0
    for v in values { let s = score(v)
        if s > best { best = s } }
    return best
}
pub func measure(s: view dyn Sized): i64 { return s.size() }
`;
    generic['c.kon'] = generic['c.kon'].replace('    let seen = v.length\n', `    let seen = v.length
    let crate = a.Crate { side: 4 }
    sum += a.largest<i64>(v, func(x: i64): i64 { return x * 2 }) + a.measure(view crate as dyn a.Sized)
`);
    const genericBody = { ...generic, 'b.kon': generic['b.kon'].replace('x * 2', 'x * 3') };
    scenario('instance and dyn skipped', generic, genericBody, { rounds: oneUnit });
    const instanceUser = { ...generic, 'c.kon': generic['c.kon'].replace('return x * 2', 'return x * 5') };
    scenario('instance user edited', generic, instanceUser, { rounds: oneUnit });

    // The module that declares a generic function is edited, and then a caller asks for an instance no unit had: each
    // unit holds the instances it uses, so both link (before 2026-12-22 the declaring unit held them, and neither did).
    const declaring = { ...generic, 'a.kon': generic['a.kon'].replace('bag.items.add(i * 3)', 'bag.items.add(i * 4)') };
    scenario('module of a generic function edited', generic, declaring, { rounds: oneUnit });
    const newInstance = { ...generic, 'b.kon': generic['b.kon'].replace('return x * 2', `let few: List<i32> = list[1, 5]
    return x * a.largest<i32>(view few, func(v: i32): i64 { return (v as i64) - 3 })`) };
    scenario('a new instance', generic, newInstance, { rounds(rounds, name) { assert.ok(!rounds[rounds.length - 1].all, `${name}: not every unit`) } });

    // The body now allocates: its effect and attribute facts change, so its callers' units are lowered too.
    scenario('facts change', base, edited('b.kon', 'return x * 2', 'var held: List<i64> = list[x]\n    return held[0] * 2'), {
        rounds(rounds, name) {
            assert.ok(rounds.length >= 2, `${name}: a second round for the callers, got ${JSON.stringify(rounds)}`);
            assert.ok(!rounds[rounds.length - 1].all, `${name}: not every unit`);
            assert.ok(rounds[rounds.length - 1].lowered >= 2, `${name}: callers lowered, got ${JSON.stringify(rounds)}`);
        },
    });

    // An exported function: each unit that calls it holds a copy, and C calls the one in the program's own object. Until
    // 2026-12-23 an edit of its body left the callers' copies as they were, and one of another unit took it from the image.
    const exporting = { ...base };
    exporting['b.kon'] += `
pub func third(n: i64): i64 { return n * 3 }
pub export func shown(n: i64): i64 {
    let values: List<i64> = list[n, 2]
    let more = func(v: i64): i64 { return v + 100 }
    return third(more(values[0])) + values[1]
}
`;
    exporting['c.kon'] = exporting['c.kon'].replace('return sum * a.SCALE', 'return b.shown(1) * 0 + b.shown(2) + sum * a.SCALE');
    exporting['main.kon'] = exporting['main.kon'].replace('func main(): i32 {\n', 'extern "C" func from_c(): i64\nfunc main(): i32 {\n    unsafe { print(from_c()) }\n');
    const linked = path.join(work, 'from_c.c');
    fs.writeFileSync(linked, 'long long shown(long long);\nlong long from_c(void) { return shown(5); }\n');
    const change = (file, from, to) => {
        assert.equal(exporting[file].split(from).length, 2, from);
        return { ...exporting, [file]: exporting[file].replace(from, to) };
    };
    const all = { rounds(rounds, name) { assert.ok(rounds.at(-1).all, `${name}: every unit holds or may hold a copy`); }, link: linked };
    scenario('an exported body', exporting, change('b.kon', '+ values[1]', '+ values[1] * 1000'), { ...all, printed: /^2315\n/ });
    scenario('a closure in an exported body', exporting, change('b.kon', 'v + 100', 'v + 200'), { ...all, printed: /^617\n/ });
    scenario('a unit beside an exported function', exporting, change('e.kon', 'return false', 'return n == 1'), { rounds: oneUnit, link: linked, printed: /^317\n/ });
    // What it calls allocates now: the units with a copy read other facts of it.
    scenario('facts under an exported function', exporting, change('b.kon', 'return n * 3', 'var held: List<i64> = list[n]\n    return held[0] * 3'),
        { rounds(rounds, name) { assert.ok(rounds.length > 0, name); }, link: linked, printed: /^317\n/ });

    // A signature changes: every unit is lowered.
    const signature = edited('b.kon', 'pub func twice(x: i64): i64 {', 'pub func twice(x: i64, scale: i64 = 2): i64 {');
    scenario('signature', base, signature, { rounds(rounds, name) { assert.ok(rounds[0].all, `${name}: all units`) } });

    // A struct layout changes: every unit is lowered.
    const layout = edited('a.kon', '    extra: List<i64>\n', '    extra: List<i64>\n    spare: i64\n');
    layout['main.kon'] = layout['main.kon'].replace('total: 0, extra: list[] }', 'total: 0, extra: list[], spare: 0 }');
    layout['c.kon'] = layout['c.kon'].replace('total: 0, extra: list[3] }', 'total: 0, extra: list[3], spare: 0 }');
    scenario('layout', base, layout, { rounds(rounds, name) { assert.ok(rounds[0].all, `${name}: all units`) } });

    // A constant changes: every unit is lowered.
    scenario('constant', base, edited('a.kon', 'SCALE: i64 = 2', 'SCALE: i64 = 3'), { rounds(rounds, name) { assert.ok(rounds[0].all, `${name}: all units`) } });

    // Mutual recursion across two units: the allocation leaves `even`, whose facts depended on `odd`'s, which depend on
    // `even`'s. The result must be the clean build's, not a fixed point the cache remembered.
    scenario('cycle shrinks', base, edited('d.kon', '    var trail: List<i64> = list[]\n    trail.add(n)\n', ''), {
        rounds(rounds, name) { assert.ok(rounds.length >= 1, name) },
    });
    scenario('cycle grows', edited('d.kon', '    var trail: List<i64> = list[]\n    trail.add(n)\n', ''), base, {
        rounds(rounds, name) { assert.ok(rounds.length >= 1, name) },
    });

    // The callee now returns its other parameter: the caller's view outlives an edit of `q`, which must be rejected.
    scenario('newly unsound borrow', base, edited('b.kon', '    return view bag.items\n', '    return view bag.extra\n'), { rejected: /K2-BORROW/ });

    // The callee begins to move a borrow from one field to another behind its `edit` parameter, two units below the caller.
    // No signature changes, but the caller, which was right, now keeps a view of a list that is gone (finding 62).
    const moving = {
        'b.kon': `pub struct Two {
    pub a: view List<i64>
    pub b: view List<i64>
    pub n: u64
}
pub func step(w: edit Two) { w.n += 1 }
`,
        'a.kon': `import "b.kon" as b

pub func walk(w: edit b.Two) { b.step(edit w) }
`,
        'main.kon': `import "a.kon" as a
import "b.kon" as b

func gone(x: List<i64>) { }
func main() {
    let p: List<i64> = list[1]
    let q: List<i64> = list[2, 3]
    var w = b.Two { a: view p, b: view q, n: 0 }
    a.walk(edit w)
    gone(take q)
    print(w.a.length + w.n)
}
`,
    };
    scenario('a callee begins to move a borrow', moving, { ...moving, 'b.kon': moving['b.kon'].replace('w.n += 1', 'w.a = w.b') }, { rejected: /K2-BORROW-001/ });

    // A damaged manifest or a missing object: the build still matches a clean one.
    write(base);
    clean();
    assert.equal(build().status, 0, 'base build');
    const manifest = path.join(unitFolder(), 'manifest');
    fs.writeFileSync(manifest, fs.readFileSync(manifest).subarray(0, 40));
    const damaged = build();
    assert.equal(damaged.status, 0, `damaged manifest: ${damaged.text}`);
    assert.ok(damaged.rounds[0].all, 'a damaged manifest starts over');
    const objects = fs.readdirSync(unitFolder()).filter(n => /^u\d+-/.test(n));
    fs.rmSync(path.join(unitFolder(), objects[0]));
    const missing = build();
    assert.equal(missing.status, 0, `missing object: ${missing.text}`);
    assert.ok(!missing.rounds[0].all && missing.rounds[0].lowered === 1, `a missing object relowers its unit: ${JSON.stringify(missing.rounds)}`);
    const nothing = build();
    assert.ok(!nothing.rounds[0].all && nothing.rounds[0].lowered === 0, `an unchanged program lowers nothing: ${JSON.stringify(nothing.rounds)}`);

    // spec: 26.60/with-debug-information-or-failure-history-the
    // A debug program has debug information unless told otherwise, so a comment lowers its unit. In a hot-reload build,
    // which has none, it lowers nothing (tree_key.js).
    for (const more of [[], ['--trace-failure']]) {
        write(base);
        clean();
        assert.equal(build(more).status, 0, `base build ${more}`);
        write(edited('b.kon', 'pub func twice', '// twice\npub func twice'));
        const commented = build(more);
        assert.equal(commented.status, 0, commented.text);
        assert.equal(commented.rounds.at(-1).lowered, 1, `a comment, ${more}: ${JSON.stringify(commented.rounds)}`);
    }
    write(base);
    clean();
    assert.equal(build().status, 0, 'base build');

    // `caller()` (spec 26.158) is a text with a line in it, so a line more is a unit to lower, also without debug information.
    const placed = path.join(source, 'placed.kon');
    for (let line = 2; line < 5; line++) {
        fs.writeFileSync(placed, `func play(at: str = caller()): str { return at }\n${'\n'.repeat(line - 2)}func main() { print(play()) }\n`);
        const made = spawnSync(compiler, ['build', placed, '--release', '-o', output], { env: { ...env, KON_UNITS: '1' }, encoding: 'utf8', timeout: 300000, windowsHide: true });
        assert.equal(made.status, 0, made.stdout + made.stderr);
        assert.equal(spawnSync(output, [], { encoding: 'utf8' }).stdout.trim(), `placed.kon:${line}`);
    }

    // KON_CACHE_VERIFY=1 rebuilds the same sources cleanly in a cache of its own and compares every object key.
    write(edited('b.kon', 'x * 2', 'x * 5'));
    const verified = spawnSync(compiler, ['build', path.join(source, 'main.kon'), '--large-program', '-o', output],
        { env: { ...env, KON_CACHE_VERIFY: '1' }, encoding: 'utf8', timeout: 300000, windowsHide: true, maxBuffer: 16 << 20 });
    assert.equal(verified.status, 0, `verified build: ${verified.stdout}${verified.stderr}`);
    assert.match(verified.stdout, /K2-UNITS: verified 6 units against a clean build, 0 differ/, verified.stdout);
    assert.ok(!fs.readdirSync(cache).some(n => n.startsWith('verify-')), 'the verification cache is removed');

    console.log('Unit builds: body, facts, signature, layout, constant, recursive-cycle edits match clean builds byte for byte; unsound borrow, damaged manifest, missing object and KON_CACHE_VERIFY handled; ' + refusals + ' attributes refused, their words in comments and texts are not');
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}
