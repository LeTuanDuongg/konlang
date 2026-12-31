'use strict';
// `await` in loops and branches (docs/v3/language/ASYNC_MODEL.md, spec 26.46).
//  1. fixtures/await_flow/: what is refused, with its place, and what runs, in four build modes (expected_programs.js). A loan, a
//     raw pointer or a moved value over an `await` is refused wherever it stands.
//  2. Random async functions with loops, branches, patterns, owned lists and every way out of them, against the same text
//     without `async` and `await`: the same values, however often a frame gives way. Each frame is also dropped after every
//     number of polls it can wait for. With an emitter, no block is left after any of these drops.
//  3. A loop whose futures are always ready gives way, and does not grow the stack.
// usage: node v2/compiler/tests/await_flow.js KON CLANG [--emit OWN_EMIT] [--seeds FIRST COUNT]
// spec: 26.46/await-call-waits-for-the-future-of, 26.46/a-name-that-is-used-after-an, 26.46/a-borrow-or-a-raw-pointer-may
// spec: 26.46/a-loop-gives-way-after-128-rounds, 26.46/dropping-a-future-that-has-not-finished, 26.46/the-call-is-f-of-the-same, 26.46/lent-at-each-poll
// spec: 26.46/defer-try-closures-region-and-export-are
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { programs, run, kon, root } = require('./expected_programs.js');
const args = process.argv.slice(2), at = args.indexOf('--seeds');
const [first, count] = at < 0 ? [10400, 24] : [Number(args[at + 1]), Number(args[at + 2])];
const emitter = args.includes('--emit') ? path.resolve(args[args.indexOf('--emit') + 1]) : null;

function random(seed) {
    let x = BigInt(seed) * 6364136223846793005n + 1442695040888963407n;
    return n => { x = (x * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn; return Number((x >> 33n) % BigInt(n)); };
}

// One function: `n` and a list it owns come in, a number goes out; what it does is written down in `log` as it goes.
function make(next, name, callees) {
    let fresh = 0;
    const lines = [];
    const say = (depth, text) => lines.push('    '.repeat(depth) + text);
    const number = names => {
        const pick = next(4);
        if (pick === 0 || names.length === 0) return String(next(7));
        const a = names[next(names.length)];
        if (pick === 1) return a;
        if (pick === 2) return `(${a} + ${next(5)}) % 11`;
        return `(${a} * 3 + ${names[next(names.length)]}) % 13`;
    };
    const ask = names => [`${number(names)} % 2 == 0`, `${number(names)} > ${number(names)}`, `log.length % 3 == ${next(3)}`][next(3)];
    function wait(names) {
        const callee = callees.length > 0 && next(4) === 0 ? callees[next(callees.length)] : null;
        return callee ? `await ${callee}(${number(names)}, list[${number(names)}, ${number(names)}])` : `await tick(${next(4)}, ${number(names)})`;
    }
    function block(depth, known, vars, inLoop, budget) {
        const names = [...known], mine = [...vars];
        const size = 1 + next(4);
        for (let i = 0; i < size; i++) {
            const pick = next(budget > 0 ? 14 : 7);
            if (pick === 0) { const v = `v${fresh++}`; say(depth, `${next(2) ? 'var' : 'let'} ${v}: u64 = ${number(names)}`); if (lines.at(-1).trim().startsWith('var')) mine.push(v); names.push(v); }
            else if (pick === 1) say(depth, `log.add(${number(names)})`);
            else if (pick === 2 && mine.length > 0) say(depth, `${mine[next(mine.length)]} = ${number(names)}`);
            else if (pick === 3 && mine.length > 0) say(depth, `${mine[next(mine.length)]} = ${wait(names)}`);
            else if (pick === 4) { const v = `v${fresh++}`; say(depth, `let ${v}: u64 = ${wait(names)}`); names.push(v); }
            else if (pick === 5) say(depth, wait(names));
            else if (pick === 6) {
                // An owned text goes over the wait and is spent after it.
                const v = `t${fresh++}`;
                say(depth, `let ${v}: String = "text {log.length}"`);
                say(depth, `log.add(${wait(names).replace(/^await/, 'await')})`.replace(/log\.add\((await .*)\)$/, (_, w) => `let ${v}n: u64 = ${w}`));
                say(depth, `log.add(measure(take ${v}) + ${v}n)`);
            } else if (pick === 7 || pick === 8) {
                say(depth, `if ${ask(names)} {`);
                let leaves = block(depth + 1, names, mine, inLoop, budget - 1);
                if (next(2)) { say(depth, '} else {'); leaves = block(depth + 1, names, mine, inLoop, budget - 1) && leaves; } else leaves = false;
                say(depth, '}');
                // What follows two branches that both leave could never run, which is an error of its own.
                if (leaves) return true;
            } else if (pick === 9) {
                const v = `x${fresh++}`;
                say(depth, `if some(${v}) = await maybe(${number(names)}) {`);
                say(depth + 1, `let ${v}k: u64 = ${v}`);
                let leaves = block(depth + 1, [...names, `${v}k`], mine, inLoop, budget - 1);
                if (next(2)) { say(depth, '} else {'); leaves = block(depth + 1, names, mine, inLoop, budget - 1) && leaves; } else leaves = false;
                say(depth, '}');
                if (leaves) return true;
            } else if (pick === 10) {
                const v = `i${fresh++}`;
                say(depth, `for ${v} in 0..(${number(names)} % 4 as u64) {`.replace(/0\.\.\((.*) % 4 as u64\)/, '0..(($1) % 4 as u64)'));
                block(depth + 1, [...names, v], mine, true, budget - 1);
                say(depth, '}');
            } else if (pick === 11) {
                const v = `w${fresh++}`;
                say(depth, `var ${v}: u64 = ${next(4)}`);
                say(depth, `while ${v} > 0 {`);
                say(depth + 1, `${v} -= 1`);
                block(depth + 1, [...names, v], mine, true, budget - 1);
                say(depth, '}');
            } else if (pick === 12) {
                say(depth, `match ${number(names)} % 3 {`);
                let leaves = true;
                for (const arm of ['0', '1', '_']) {
                    say(depth + 1, `${arm} => {`);
                    leaves = block(depth + 2, names, mine, inLoop, budget - 1) && leaves;
                    say(depth + 1, '}');
                }
                say(depth, '}');
                if (leaves) return true;
            } else if (pick === 13) {
                const v = `y${fresh++}`;
                say(depth, `let some(${v}) = ${next(2) ? 'await maybe' : 'now'}(${number(names)}) else {`);
                say(depth + 1, inLoop && next(2) ? (next(2) ? 'break' : 'continue') : `return mixed(take log, ${number(names)})`);
                say(depth, '}');
                say(depth, `let ${v}k: u64 = ${v}`);
                names.push(`${v}k`);
            } else say(depth, `log.add(${number(names)} + 1)`);
        }
        const end = next(8);
        if (end === 0 && inLoop) { say(depth, next(2) ? 'break' : 'continue'); return true; }
        if (end === 1 && depth > 1) { say(depth, next(3) ? `return mixed(take log, ${number(names)})` : `return ${wait(names)}`); return true; }
        return false;
    }
    say(0, `async func ${name}(n: u64, items: List<u64>): u64 {`);
    say(1, 'var log: List<u64> = list[]');
    say(1, 'for i in 0..items.length { log.add(items[i] + n) }');
    say(1, 'var s0: u64 = n % 5');
    if (!block(1, ['n', 's0'], ['s0'], false, 3) && !block(1, ['n', 's0'], ['s0'], false, 3)) {
        say(1, 'log.add(s0)');
        say(1, 'return mixed(take log, s0)');
    }
    say(0, '}');
    return lines.join('\n') + '\n';
}
const HEAD = `import "std/future.kon" as future
struct Tick implements future.Future<u64> {
    left: u64
    value: u64
    func poll(take self, cx: edit future.Context): future.Poll<u64, Tick> {
        if self.left == 0 { return future.Poll<u64, Tick>.Ready(self.value) }
        future.yieldNow(edit cx)
        return future.Poll<u64, Tick>.Pending(Tick { left: self.left - 1, value: self.value })
    }
}
func tick(left: u64, value: u64): Tick { return Tick { left: left, value: value } }
func tickSync(left: u64, value: u64): u64 { return value }
func now(n: u64): Option<u64> {
    if n % 3 == 0 { return none }
    return some(n + 1)
}
async func maybe(n: u64): Option<u64> {
    await tick(n % 3, 0)
    return now(n)
}
func maybeSync(n: u64): Option<u64> { return now(n) }
func measure(text: String): u64 { return text.byteLength }
@wraps
func mixed(log: List<u64>, last: u64): u64 {
    var out: u64 = last + 7
    for i in 0..log.length { out = (out * 1099511628211) ^ log[i] }
    return out % 1000003
}
// Polls to the end, or drops the frame after \`most\` polls.
func drive<F>(frame: F, most: u64, polls: edit u64): Option<u64> where F: future.Future<u64> {
    var held: List<F> = list[]
    held.add(take frame)
    var cx = future.context()
    while polls < most {
        polls += 1
        let now_ = (held.pop()).unwrap()
        match (take now_).poll(edit cx) {
            future.Poll.Pending(next) => { held.add(take next) }
            future.Poll.Ready(value) => { return some(value) }
        }
        if !cx.again { return none }
        cx.again = false
    }
    return none
}
`;
function twin(text) {
    return text.replace(/^async func (\w+)/gm, 'func $1Sync').replace(/await (\w+)\(/g, '$1Sync(').replace(/^(\s*)(\w+Sync\(.*\))$/gm, '$1let gone{} = $2').replace(/gone\{\}/g, (() => { let n = 0; return () => `gone${n++}`; })());
}
function program(seed) {
    const next = random(seed), names = [];
    let text = HEAD;
    for (let k = 0; k < 4; k++) {
        const body = make(next, `f${k}`, names.slice());
        text += body + twin(body);
        names.push(`f${k}`);
    }
    text += `func main(): i32 {
    var drops: u64 = 0
    var frames: u64 = 0
    for n in 0..(6 as u64) {
${names.map(f => `        if true {
            var polls: u64 = 0
            let got = drive(${f}(n, list[n, 3]), 100000, edit polls)
            let wanted = ${f}Sync(n, list[n, 3])
            if got.isNone() || got.unwrap() != wanted {
                print("${f} {n} differs")
                return 1
            }
            frames += 1
            for most in 0..polls {
                if most > 40 { break }
                var none_: u64 = 0
                let cut = drive(${f}(n, list[n, 3]), most, edit none_)
                if cut.isSome() { return 2 }
                drops += 1
            }
        }
`).join('')}    }
    print("{frames} {drops > 20}")
    return 0
}
`;
    return text;
}

const extra = [];
let compared = 0;
for (let seed = first; seed < first + count; seed++) extra.push({ name: `random ${seed}`, go: async work => {
    // A folder of its own: the compiler puts ASan's DLL beside the program, and two builds at once would write the same file.
    const own = path.join(work, `random-${seed}`);
    fs.mkdirSync(own);
    const file = path.join(own, 'run.kon'), exe = path.join(own, 'run.exe');
    fs.writeFileSync(file, program(seed));
    for (const mode of [['--fast-dev'], ['--release'], ...(seed % 4 === 0 ? [[], ['--kon-opt'], ['--sanitize=address']] : [])]) {
        let done = await run(kon, ['build', file, '-o', exe, ...mode]);
        assert.equal(done.status, 0, `${file}: ${done.text}`);
        done = await run(exe, []);
        assert.deepEqual([done.status, done.text], [0, '24 true\n'], `${file} ${mode}`);
        compared++;
    }
    if (emitter && seed % 4 === 0) {
        const done = spawnSync(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emitter, process.argv[3], '--debug', path.relative(root, file)], { cwd: root, encoding: 'utf8', timeout: 300000 });
        assert.match(done.stdout, /exit 0 .*live_blocks=0 live_bytes=0/, done.stdout + done.stderr);
    }
} });
if (require.main === module) programs('await_flow', extra).then(counts => {
    if (counts) console.log(`await-flow: ${counts.reject} programs refused, ${counts.run} run the same in 4 kinds of build, ${count} random programs give what they give without await (${compared} builds): PASS`);
});
module.exports = { program };
