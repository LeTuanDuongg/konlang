'use strict';

// X1.1 `@schedule` (spec 26.95, docs/v3/language/SCHEDULES.md): a loop nest and, apart from it, how it runs.
//  1. The compiler proves the schedules of the thirteen nests of fixtures/schedule/cases.kon. In four modes each runs beside its plain
//     nest on random sizes from 0 up (seeds 10550 to 10553): the same bits. A list that is too short stops both at the same line.
//  2. Schedules that would change a result are refused, and the message names the two rounds. What cannot be proved, or has no
//     rule, is refused at its place; without z3 every schedule is.
//  3. The proof does not trust what the compiler wrote: twenty hand-written scheduled nests with one planted mistake each are refused.
//  4. parallelRows, on which `parallel(...)` stands, by itself.
// With `--bench` it prints times, plain nest against schedule.
// usage: node v2/compiler/tests/schedule.js KON CLANG Z3 [--bench]
// spec: 26.95/schedule-stands-before-func-name-out-edit, 26.95/schedule, 26.95/meaning, 26.95/proof, 26.95/sizes
// spec: 26.95/refused, 26.95/a-nest-scheduled-by-hand-is-proved, 26.48/schedule-tile-i-64-order-i-j
// spec: 26.22/on-windows-x86-64-kon-opt-cpu
// spec: 26.35/parallelrows-rows-size-workers-body-is-the
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, z3Arg, mode] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/schedule.js KON CLANG Z3 [--bench]');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_Z3: path.resolve(z3Arg) };
for (const name of ['KON_OWN_FILE', 'KON_OWN_LIBRARY', 'KON_UNITS']) delete env[name];
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/schedule-'));
const exe = name => path.join(work, name + (process.platform === 'win32' ? '.exe' : ''));
const fixture = name => path.join(__dirname, 'fixtures/schedule', name + '.kon');
const links = ['--link', path.join(root, 'v2/lib/sys.c'), '--link', path.join(root, 'v2/runtime/scoped_thread.c')];

function start(bin, args, more = {}) {
    return new Promise((done, failed) => {
        const child = spawn(bin, args, { cwd: root, env: { ...env, ...more }, windowsHide: true, timeout: 600000 });
        let output = '';
        child.stdout.on('data', data => { output += data; });
        child.stderr.on('data', data => { output += data; });
        child.on('error', failed);
        child.on('close', status => done({ status, output: output.replaceAll('\r', '') }));
    });
}
async function run(bin, args, status = 0) {
    const r = await start(bin, args);
    assert.equal(r.status, status, `${path.basename(bin)} ${args.join(' ')}: exit ${r.status}\n${r.output}`);
    return r.output;
}
// Three at a time (or KON_TEST_LANES): other work shares the machine.
async function each(items, task) {
    const queue = [...items];
    await Promise.all(Array.from({ length: Number(process.env.KON_TEST_LANES || 3) }, async () => { while (queue.length) await task(queue.shift()); }));
}

const main_ = 'func main(): i32 { return 0 }\n';
const simd = 'import "std/simd.kon" as simd\n';
const nest = (schedule, body, head = 'x: edit List<f32>, a: view List<f32>, h: u64, w: u64') => `${simd}@schedule(${schedule})\nfunc f(${head}) {\n    ${body}\n}\n`;
const two = body => `for i in 1..h { for j in 1..w - 1 { ${body} } }`;
const flat = body => `for i in 0..h { for j in 0..w { ${body} } }`;
const copy = flat('x[i * w + j] = a[i * w + j]');
// name, text, what the message says; two rounds are named by numbers z3 finds.
const ROUNDS = /the round i = \d+, j = \d+ (reads|writes) `x\[\d+\]`, which the round i = \d+, j = \d+ (reads|writes) before it/;
const REFUSED = [
    // Rounds that would change places.
    ['stencil_tiles', nest('tile(i, 8, j, 8)', two('x[i * w + j] = x[(i - 1) * w + j + 1] + a[i * w + j]')), ROUNDS],
    ['stencil_order', nest('order(j, i)', two('x[i * w + j] = x[(i - 1) * w + j + 1] + a[i * w + j]')), ROUNDS],
    ['stencil_ahead', nest('order(j, i)', flat('x[i * w + j] = x[(i + 1) * w + j - j] + a[i * w + j]')), /rounds?/],
    ['running_sum', nest('vector(j)', flat('x[i * w + j + 1] = x[i * w + j] + a[i * w + j]')), ROUNDS],
    ['four_back', nest('vector(j)', flat('x[i * w + j + 4] = x[i * w + j] + a[i * w + j]')), ROUNDS],
    ['rows_that_meet', nest('parallel(i)', flat('x[i * w + j] = x[j] + a[i * w + j]')), ROUNDS],
    ['same_place', nest('order(j, i)', flat('x[i + j] = a[i * w + j]')), ROUNDS],
    ['float_sum', nest('order(j, i)', 'for i in 0..h { for j in 0..w { x[0] += a[i * w + j] } }'), ROUNDS],
    ['float_sum_lanes', nest('vector(j)', 'for i in 0..h { for j in 0..w { x[i] += a[i * w + j] } }'), 'each after the one before it'],
    ['parallel_sum', nest('parallel(i)', 'for i in 0..h { for j in 0..w { x[j] += a[i * w + j] } }'), 'two rounds of that loop write the same element'],
    // What a schedule says.
    ['no_such_loop', nest('tile(k, 8)', copy), '@schedule'],
    ['no_such_word', nest('unroll(j, 8)', copy), '@schedule'],
    ['twice', nest('vector(j), vector(j)', copy), '@schedule'],
    ['half_an_order', nest('order(i)', copy), '@schedule'],
    ['outer_vector', nest('vector(i)', copy), '@schedule'],
    ['inner_parallel', nest('parallel(j)', copy), '@schedule'],
    ['tile_of_none', nest('tile(i, 0)', copy), '@schedule'],
    ['blocks_for_both', nest('parallel(i), vector(i)', 'for i in 0..h { x[i] = a[i] }', 'x: edit List<f32>, a: view List<f32>, h: u64'), 'runs in blocks'],
    ['nothing_asked', `${simd}@schedule\nfunc f(x: edit List<f32>, n: u64) {\n    for i in 0..n { x[i] = 1.0 }\n}\n`, '@schedule'],
    // What a nest is.
    ['starts_later', nest('parallel(i)', two('x[i * w + j] = a[i * w + j]')), 'counts from 0'],
    ['sometimes', nest('tile(i, 8)', flat('var v: f32 = 0.0\n        if a[i * w + j] > 0.0 { v = a[i * w + j + 1] }\n        x[i * w + j] = v')), 'only an `if` reads'],
    ['goes_down', nest('tile(i, 8)', flat('x[i * w + j] = a[h * w - 1 - j]')), 'one that goes down'],
    ['strange_index', nest('tile(i, 8)', flat('x[i * w + j] = a[(i * j) % 7]')), '@schedule'],
    ['by_a_list', nest('order(j, i)', flat('x[i * w + j] = a[b[i]]'), 'x: edit List<f32>, a: view List<f32>, b: view List<u64>, h: u64, w: u64'), '@schedule'],
    ['two_stores', nest('tile(i, 8)', flat('x[i * w + j] = 1.0\n        x[i * w + j] = a[i * w + j]')), '@schedule'],
    ['leaves', nest('tile(i, 8)', flat('if a[i * w + j] > 1.0 { return }\n        x[i * w + j] = 1.0')), '@schedule'],
    ['three_corners', nest('tile(i, 8)', 'for i in 0..h { for j in i..w { x[i * w + j] = a[i * w + j] } }'), '@schedule'],
    ['two_nests', nest('tile(i, 8)', `${copy}\n    ${copy}`), '@schedule'],
    ['a_view', nest('tile(i, 8)', copy, 'x: view List<f32>, a: view List<f32>, h: u64, w: u64'), 'first the list the nest writes'],
    ['gives_back', `${simd}@schedule(tile(i, 8))\nfunc f(x: edit List<f32>, n: u64): u64 {\n    for i in 0..n { x[i] = 1.0 }\n    return n\n}\n`, '@schedule'],
    ['big_steps', nest('vector(j)', 'for i in 0..h { for j in 0..w { x[j * h + i] = a[j * h + i] } }'), 'moves by one with that loop'],
    ['any_type', `${simd}@schedule(tile(i, 8))\nfunc f<T>(x: edit List<T>, a: view List<T>, n: u64) {\n    for i in 0..n { x[i] = a[i] }\n}\n`, '@schedule'],
    ['counter', nest('vector(j)', flat('x[i * w + j] = a[i * w + j] + (j as f32)')), 'no loop counter as a value'],
    ['outer_counter', nest('vector(j)', flat('let row = i as f32\n        x[i * w + j] = a[i * w + j] * row')), 'no loop counter as a value'],
    ['counter_asked', nest('vector(j)', flat('var v = a[i * w + j]\n        if i > 1 { v = 0.0 }\n        x[i * w + j] = v')), 'no loop counter as a value'],
    ['no_import', nest('vector(j)', copy).replace(simd, ''), 'needs `import'],
    ['longs', nest('vector(j)', copy, 'x: edit List<i64>, a: view List<i64>, h: u64, w: u64'), 'f32, i32 and u32'],
    ['a_function', `func g(v: f32): f32 { return v + 1.0 }\n` + nest('vector(j)', flat('x[i * w + j] = g(a[i * w + j])')).replace(simd, '').replace(/^/, simd), 'functions of elements are'],
    ['signed_bytes', nest('order(j, i)', copy, 'x: edit List<i8>, a: view List<i8>, h: u64, w: u64'), 'whole numbers of 32 and 64 bits'],
    ['on_struct', `@schedule(tile(i, 8))\nstruct P implements Copy {\n    x: f32\n}\n`, '@schedule'],
];

// What the refusal of a counter names instead: the numbers in a list, or no lanes.
const COUNTED = [
    ['in_a_list', nest('vector(j)', flat('x[i * w + j] = a[i * w + j] * numbers[i] + numbers[j]'), 'x: edit List<f32>, a: view List<f32>, numbers: view List<f32>, h: u64, w: u64')],
    ['no_lanes', nest('tile(i, 8), order(j, i)', flat('x[i * w + j] = a[i * w + j] * (i as f32) + (j as f32)'))],
];

// A scheduled nest as the compiler writes them, by hand. The mark on `f__fits` has it proved.
const right = `${simd}@schedule
func f__fits(x__length: u64, a__length: u64, h: u64, w: u64): bool {
    if h > 2147483648 { return false }
    if w > 2147483648 { return false }
    if h <= 1 { return false }
    if w <= 0 { return false }
    if (h - 1) * w + w - 1 >= x__length { return false }
    if (h - 1) * w + w - 1 >= a__length { return false }
    return true
}
func f__plain(x: edit List<f32>, a: view List<f32>, h: u64, w: u64) {
    for i in 1..h { for j in 0..w { x[i * w + j] = x[(i - 1) * w + j] + a[i * w + j] } }
}
func f__lanes(up: simd.F32x8, add: simd.F32x8): simd.F32x8 { return up + add }
func f(x: edit List<f32>, a: view List<f32>, h: u64, w: u64) {
    if !f__fits(x.length, a.length, h, w) {
        f__plain(edit x, a, h, w)
        return
    }
    let a__s = a.slice(0, a.length)
    var x__s = x.editSlice(0, x.length)
    for j__t16 in 0 as u64..(w + 15) / 16 {
        for i in 1 as u64..h {
            var j__from: u64 = j__t16 * 16
            var j__to: u64 = j__t16 * 16 + 16
            if j__to > w { j__to = w }
            let j__whole = (j__to - j__from) / 8
            for j__v in 0 as u64..j__whole {
                let j = j__from + j__v * 8
                let v = f__lanes(simd.F32x8 { v: x__s.simdLoad8((i - 1) * w + j) }, simd.F32x8 { v: a__s.simdLoad8(i * w + j) })
                v.store(edit x__s, i * w + j)
            }
            for j in j__from + j__whole * 8..j__to { x__s[i * w + j] = x__s[(i - 1) * w + j] + a__s[i * w + j] }
        }
    }
}
`;
const ONCE = 'does not run every round of the plain nest once';
const SIZES = 'an index can be outside its list';
const PLANTED = [
    ['last_block', '(w + 15) / 16', 'w / 16', ONCE],
    ['blocks_overlap', 'j__t16 * 16\n', 'j__t16 * 8\n', /every round|change|before it|another element/],
    ['no_rest', 'for j in j__from + j__whole * 8..j__to', 'for j in j__to..j__to', ONCE],
    ['rest_twice', 'for j in j__from + j__whole * 8..j__to', 'for j in j__from..j__to', ONCE],
    ['rest_short', 'j__whole * 8..j__to', 'j__whole * 8 + 1..j__to', ONCE],
    ['first_row', 'for i in 1 as u64..h {', 'for i in 2 as u64..h {', ONCE],
    ['row_too_many', 'for i in 1 as u64..h {', 'for i in 1 as u64..h + 1 {', /every round|outside its list/],
    ['no_end', 'if j__to > w { j__to = w }', '', /every round|outside its list|before it/],
    ['other_sum', 'return up + add', 'return up - add', 'computes something else'],
    ['turned_lanes', 'return up + add', 'return up + add.shuffle<0, 1, 2, 3, 4, 5, 7, 6>()', 'computes something else'],
    ['other_rest', '= x__s[(i - 1) * w + j] + a__s[i * w + j]', '= x__s[(i - 1) * w + j] + a__s[i * w + j] + 0.5', 'computes something else'],
    ['other_read', 'a__s.simdLoad8(i * w + j)', 'a__s.simdLoad8(i * w + j + 1)', /reads other elements|computes something else/],
    ['other_write', 'v.store(edit x__s, i * w + j)', 'v.store(edit x__s, (i - 1) * w + j)', 'writes another element'],
    ['no_length', '    if (h - 1) * w + w - 1 >= a__length { return false }\n', '', SIZES],
    ['one_too_few', '(h - 1) * w + w - 1 >= x__length', '(h - 1) * w + w - 2 >= x__length', SIZES],
    ['no_limit', '    if h > 2147483648 { return false }\n', '', /outside its list|did not decide/],
    ['says_yes', '    if h > 2147483648 { return false }\n', '    if h > 7 { return true }\n', 'not a question about sizes'],
    ['sizes_turned', 'f__plain(edit x, a, h, w)', 'f__plain(edit x, a, w, h)', 'the plain nest does not run as it is'],
    ['runs_on', 'f__plain(edit x, a, h, w)\n        return', 'f__plain(edit x, a, h, w)', '@schedule'],
    ['only_sometimes', 'v.store(edit x__s, i * w + j)', 'if h > 5 { v.store(edit x__s, i * w + j) }', '@schedule'],
];
// The same nest read one place further right: only the order of the blocks makes it wrong.
const AHEAD = right.replaceAll('(i - 1) * w + j', '(i - 1) * w + j + 1').replaceAll('w - 1 >=', 'w >=');

const rows = body => fs.readFileSync(fixture('bad_rows'), 'utf8').replace('BODY', body);
const BAD_ROWS = [
    ['prints', 'parallelRows(n.editSlice(0, 2), 1, 2, shout)', 'K2-'],
    ['other_type', 'parallelRows(n.editSlice(0, 2), 1, 2, other)', 'K2-TYPE'],
    ['no_index', 'parallelRows(n.editSlice(0, 2), 1, 2, noindex)', 'K2-TYPE'],
    ['a_view', 'parallelRows(n.slice(0, 2), 1, 2, shout)', 'K2-TYPE'],
    ['no_size', 'parallelRows(n.editSlice(0, 2), 2, shout)', 'K2-TYPE'],
];

async function main() {
    const build = (name, flags) => run(kon, ['build', fixture(name), ...flags, '-o', exe(name + flags.join('')), ...links]);
    if (mode === '--bench') {
        for (const flags of [['--release'], ['--kon-opt']]) {
            await build('cases', flags);
            console.log(flags[0] + '\n' + (await run(exe('cases' + flags[0]), ['bench'])).trim());
        }
        return;
    }
    const check = async (name, text, more, ...words) => {
        const file = path.join(work, name + '.kon');
        fs.writeFileSync(file, text);
        return start(kon, ['check', file, ...words], more);
    };
    const says = (output, words) => words instanceof RegExp ? words.test(output) : output.includes(words);

    // 1 and 4.
    const modes = [[], ['--release'], ['--kon-opt'], ['--fast-dev']];
    await each(modes.flatMap(flags => [['cases', flags], ['rows', flags]]), ([name, flags]) => build(name, flags));
    for (const flags of modes) {
        const said = await run(exe('cases' + flags.join('')), ['check']);
        assert.ok(said.includes('GOOD') && !said.includes('DIFFERENT'), said);
        assert.ok((await run(exe('rows' + flags.join('')), [])).includes('rows ok'));
        console.log(`@schedule ${flags[0] || 'plain build'}: 13 nests, 240 rounds of random sizes, the bits of the plain nest; parallelRows: PASS`);
    }
    const stops = await Promise.all(['short', 'plain'].map(word => start(exe('cases--kon-opt'), [word])));
    const trap = r => /trap: index out of bounds at (cases\.kon:\d+)/.exec(r.output)?.[1];
    assert.ok(stops.every(r => r.status !== 0 && !r.output.includes('NOT STOPPED')) && trap(stops[0]) && trap(stops[0]) === trap(stops[1]), stops.map(r => r.output).join('\n'));
    console.log(`@schedule: a list one element too short stops the program at ${trap(stops[0])}, as the plain nest does: PASS`);

    // 2.
    const wrong = [];
    await each(REFUSED, async ([name, text, words]) => {
        const r = await check('refuse_' + name, text + main_);
        if (r.status === 0 || !r.output.includes('K2-SCHEDULE-001') || !says(r.output, words)) wrong.push(`${name}: expected "${words}"\n${r.output}`);
        else if (process.env.KON_TEST_SAY) console.log(name + ': ' + r.output.split('\n')[0]);
    });
    assert.equal(wrong.length, 0, wrong.join('\n'));
    const alone = await check('alone', nest('order(j, i)', copy) + main_, { KON_Z3: path.join(work, 'nowhere.exe') });
    assert.ok(alone.status !== 0 && alone.output.includes('z3 was not found'), alone.output);
    // Four doubles at once and lists of bytes, each size against one number at a time.
    const wide = [['--fast-dev'], ['--kon-opt'], ...(process.platform === 'win32' ? [['--kon-opt', '--cpu=x86-64-v3']] : [])];
    await each(wide, async flags => {
        await build('wide', flags);
        await run(exe('wide' + flags.join('')), []);
    });
    console.log(`@schedule: four doubles at once and lists of bytes, ${wide.length} ways of building: PASS`);
    const units = await start(kon, ['build', fixture('cases'), '--large-program', '-o', exe('units'), ...links], { KON_UNITS: '1' });
    assert.ok(units.status !== 0 && units.output.includes('K2-SCHEDULE-001') && units.output.includes('KON_UNITS=1'), units.output);
    console.log(`@schedule: ${REFUSED.length + 2} refusals pinned, seven with the two rounds that would change places: PASS`);
    for (const [name, text] of COUNTED) {
        const r = await check(name, text + main_);
        assert.equal(r.status, 0, `${name}\n${r.output}`);
    }
    console.log('@schedule: numbers read from a list have lanes, and a nest without `vector` may use its counters: PASS');

    // 3.
    const good = await check('right', right + main_);
    assert.equal(good.status, 0, good.output);
    await each([...PLANTED.map(([name, from, to, words]) => {
        assert.ok(right.includes(from), name);
        return [name, right.replace(from, to), words];
    }), ['ahead', AHEAD, ROUNDS]], async ([name, text, words]) => {
        const r = await check('planted_' + name, text + main_);
        if (r.status === 0 || !r.output.includes('K2-SCHEDULE-001') || !says(r.output, words)) wrong.push(`${name}: expected "${words}"\n${r.output}`);
        else if (process.env.KON_TEST_SAY) console.log(name + ': ' + r.output.split('\n')[0]);
    });
    assert.equal(wrong.length, 0, wrong.join('\n'));
    console.log(`@schedule: a nest scheduled by hand is accepted, ${PLANTED.length + 1} with a planted mistake are refused: PASS`);

    // Eight lanes wrap where the plain nest stops: with `--check-overflow` a number has to fit, or `@wraps` says that it may not.
    const words32 = 'x: edit List<i32>, a: view List<i32>, h: u64, w: u64';
    const sum = flat('x[i * w + j] = a[i * w + j] + 1'), fits = flat('x[i * w + j] = (a[i * w + j] & 255) + 1');
    for (const [name, text, word, right] of [['sum_lanes', nest('vector(j)', sum, words32), '--check-overflow', false], ['sum_lanes_free', nest('vector(j)', sum, words32), '--no-check-overflow', true],
        ['sum_lanes_wraps', nest('vector(j)', sum, words32).replace('@schedule', '@wraps\n@schedule'), '--check-overflow', true], ['sum_one_by_one', nest('order(j, i)', sum, words32), '--check-overflow', true],
        ['sum_fits', nest('vector(j)', fits, words32), '--check-overflow', true], ['floats', nest('tile(i, 8), vector(j)', copy), '--check-overflow', true]]) {
        const r = await check(name, text + main_, {}, word);
        if (right) assert.equal(r.status, 0, `${name}\n${r.output}`);
        else assert.ok(r.status !== 0 && r.output.includes('K2-SCHEDULE-001') && r.output.includes('@wraps'), `${name}\n${r.output}`);
    }
    console.log('@schedule --check-overflow: lanes with a sum that may not fit refused unless the nest says @wraps: PASS');

    await each(BAD_ROWS, async ([name, body, words]) => {
        const r = await check('rows_' + name, rows(body));
        assert.ok(r.status !== 0 && r.output.includes(words), `${name}: expected ${words}\n${r.output}`);
    });
    console.log(`parallelRows: ${BAD_ROWS.length} wrong bodies and arguments refused: PASS`);
}
main().then(() => fs.rmSync(work, { recursive: true, force: true })).catch(error => {
    console.error(error);
    process.exit(1);
});
