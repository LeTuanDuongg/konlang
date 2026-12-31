'use strict';
// Values shown in a form. Random numbers in random forms against exact arithmetic, the calls by hand against the form, unit
// builds in which a form comes, changes and goes, the editor. The fixtures: accept-numbers and accept-kinds what each form
// shows, accept-written `{a=}`, accept-around macros, async, generic functions.
// spec: 26.106/what-a-form-says, 26.106/what-suits-the-type, 26.106/how-it-is-rounded, 26.106/where-the-form-starts,
// spec: 26.106/the-text-before-the-value, 26.106/by-hand, 26.106/what-is-refused
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('./session.js');
const sections = require('./sections.js');

const words = new DataView(new ArrayBuffer(8));
const valueOf = bits => { words.setBigUint64(0, bits); return words.getFloat64(0); };
const bitsOf = value => { words.setFloat64(0, value); return words.getBigUint64(0); };
// Exactly: the value is a whole number times a power of two, so its decimals are a division of whole numbers.
function fixed(bits, digits) {
    const minus = bits >> 63n ? '-' : '', power = Number(bits >> 52n & 2047n);
    if (power === 2047) return bits & 0xfffffffffffffn ? null : `${minus}inf`;
    const part = (bits & 0xfffffffffffffn) + (power ? 1n << 52n : 0n), lift = BigInt(power || 1) - 1075n;
    let above = part * 10n ** BigInt(digits), below = 1n;
    if (lift >= 0n) above <<= lift; else below <<= -lift;
    let whole = above / below;
    const rest = above % below * 2n;
    if (rest > below || rest === below && whole & 1n) whole++;
    const text = whole.toString().padStart(digits + 1, '0');
    return minus + (digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text);
}
const wide = (text, form, number) => {
    if (!form.width) return text;
    const room = Math.max(0, form.width - [...text].length);
    if (form.zeros && !text.includes('n')) return text.replace(/^[+-]?/, sign => sign + '0'.repeat(room));
    const side = form.zeros ? '>' : form.side || (number ? '>' : '<');
    const before = side === '>' ? room : side === '^' ? Math.floor(room / 2) : 0;
    return ' '.repeat(before) + text + ' '.repeat(room - before);
};
const signed = (text, form) => form.plus && !/^[+-]/.test(text) ? `+${text}` : text;
const spelled = form => `${form.side || ''}${form.plus ? '+' : ''}${form.zeros ? '0' : ''}${form.width || ''}${form.digits === undefined ? '' : `.${form.digits}`}${form.base || ''}`;

module.exports = ({ job, run, kon, root, work, env, memory }) => {
    const library = path.relative(work, path.join(root, 'v2/lib/format.kon')).replace(/\\/g, '/');
    for (const seed of [10873, 10874]) job(`random forms, seed ${seed}`, async () => {
        let state = seed;
        const below = n => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 12) % n; };
        const wideBits = () => BigInt(below(65536)) << 48n | BigInt(below(65536)) << 32n | BigInt(below(65536)) << 16n | BigInt(below(65536));
        const float = () => {
            switch (below(8)) {
                case 0: return wideBits();                                                        // any bits at all
                case 1: return bitsOf(below(2000) / 8 - 100);                                     // often in the middle
                case 2: return bitsOf((below(2000) * 2 + 1) / 2 ** (1 + below(12)));
                case 3: return bitsOf(below(100000) / 1000 * (below(2) ? 1 : -1));                // as people write them
                case 4: return bitsOf(10 ** below(20) - 10 ** -below(12));                        // nines
                case 5: return BigInt(below(3));                                                  // the smallest there are
                case 6: return bitsOf(2 ** (50 + below(16)) + below(1000));                       // about where decimals end
                default: return [bitsOf(-0), bitsOf(Infinity), bitsOf(-Infinity), 0x7fefffffffffffffn, 0x0010000000000000n, 0x000fffffffffffffn][below(6)];
            }
        };
        const shape = number => {
            const form = {};
            if (below(3)) { form.width = 1 + below(24); if (number && below(3) === 0) form.zeros = true; else if (below(2)) form.side = '<>^'[below(3)]; }
            if (number && below(4) === 0) form.plus = true;
            return form;
        };
        const lines = [], says = [];
        while (lines.length < 420) {
            const form = shape(true);
            let bits = float();
            form.digits = below(4) ? below(6) : below(40);
            if (fixed(bits, 0) === null) bits = bitsOf(0.1);
            lines.push(`    let v${lines.length} = f64.fromBits(${bits})\n    print("[{v${lines.length}:${spelled(form)}}]")\n`);
            says.push(`[${wide(signed(fixed(bits, form.digits), form), form, true)}]`);
        }
        for (const [type, size, minus] of [['i8', 8n, 1], ['i16', 16n, 1], ['i32', 32n, 1], ['i64', 64n, 1], ['u8', 8n, 0], ['u16', 16n, 0], ['u32', 32n, 0], ['u64', 64n, 0]]) for (let i = 0; i < 30; i++) {
            const bits = wideBits() >> BigInt(below(64)) & (1n << size) - 1n;
            let value = minus && bits >> size - 1n ? bits - (1n << size) : bits;
            if (value === -(1n << 63n)) value = 5n;
            const form = shape(true), n = lines.length;
            let text = signed(value.toString(), form);
            if (below(2)) {
                form.base = 'xXb'[below(3)];
                form.plus = false;
                text = (value & (1n << size) - 1n).toString(form.base === 'b' ? 2 : 16);
                if (form.base === 'X') text = text.toUpperCase();
            }
            if (!spelled(form)) form.width = 2;
            lines.push(`    let v${n}: ${type} = ${value}\n    print("[{v${n}:${spelled(form)}}]")\n`);
            says.push(`[${wide(text, form, true)}]`);
        }
        for (let i = 0; i < 40; i++) {
            const text = ['', 'a', 'héé', '名前', 'a long text here', 'x y'][below(6)], form = shape(false), n = lines.length;
            if (!form.width) form.width = 3;
            lines.push(`    let v${n} = String("${text}")\n    print("[{v${n}:${spelled(form)}}]")\n`);
            says.push(`[${wide(text, form, false)}]`);
        }
        const functions = [];
        for (let i = 0; i < lines.length; i += 20) functions.push(`func f${functions.length}() {\n${lines.slice(i, i + 20).join('')}}\n`);
        const file = path.join(work, `forms-${seed}.kon`), out = path.join(work, `forms-${seed}.exe`);
        fs.writeFileSync(file, `${functions.join('')}func main() {\n${functions.map((_, i) => `    f${i}()\n`).join('')}}\n`);
        for (const flags of [[], ['--fast-dev'], ['--kon-opt'], ['--release']]) {
            const built = await run(kon, ['build', file, '-o', out, ...flags]);
            assert.equal(built.status, 0, built.output);
            assert.deepEqual((await run(out, [])).output.trimEnd().split(/\r?\n/), says, `${flags}`);
        }
        if (memory) await memory(file);
    });
    // The form is the calls by hand: optimised, the same code.
    job('the calls by hand', async () => {
        const file = path.join(work, 'hand.kon'), image = path.join(work, 'hand.exe');
        const made = async (text, flags) => {
            fs.writeFileSync(file, `import "${library}" as format\nfunc main(): i32 {\n    var sum: u64 = 0\n    for i in 0..(9 as i32) {\n        let a = (i as f64) * 1.75\n        let t = ${text}\n        print(t)\n        sum += t.byteLength\n    }\n    return sum as i32\n}\n`);
            const built = await run(kon, ['build', file, '-o', image, ...flags]);
            assert.equal(built.status, 0, built.output);
            return { ...await run(image, []), parts: sections(fs.readFileSync(image)) };
        };
        for (const flags of [['--kon-opt'], ['--release']]) for (const [form, calls] of [['{a:>8.2}', 'format.right(format.fixed(a, 2), 8)'], ['{i:^+5}', 'format.middle(format.signed("{i}"), 5)'],
            ['{i:08b}', 'format.zeros(format.binary(format.bitsOf(i as i64, 32)), 8)']]) {
            const one = await made(`"${form}"`, flags), other = await made(calls, flags);
            assert.equal(one.output, other.output);
            const code = made => made.parts.find(([name]) => name === '.text')[1];
            assert.equal(code(one), code(other), `${form} ${flags}`);
        }
    });
    // A build that keeps what did not change: the form is part of the file's key, and so is a name that `{a=}` shows.
    job('builds that keep units', async () => {
        const folder = path.join(work, 'units'), out = path.join(folder, 'main.exe');
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(path.join(folder, 'main.kon'), 'import "part.kon" as part\nfunc main() { print(part.text(2.5)) }\n');
        const more = { env: { ...env, KON_UNITS: '1', KON_OBJECT_CACHE: path.join(folder, 'cache') } };
        for (const [body, says] of [
            ['    return "{a}"', '2.5'], ['    return "{a:.2}"', '2.50'], ['    return "{a:.3}"', '2.500'], ['    return "{a:.3}!"', '2.500!'],
            ['    let more = a + 1.0\n    return "{more=:.1}"', 'more=3.5'], ['    let next = a + 1.0\n    return "{next=:.1}"', 'next=3.5'], ['    let next = a + 1.0\n    return "{next=}"', 'next=3.5'],
            ['    return "{a}"', '2.5'], ['    return "{a:6}"', '   2.5'],
        ]) {
            fs.writeFileSync(path.join(folder, 'part.kon'), `pub func text(a: f64): String {\n${body}\n}\n`);
            const built = await run(kon, ['build', path.join(folder, 'main.kon'), '--large-program', '-o', out], more);
            assert.equal(built.status, 0, built.output);
            assert.equal((await run(out, [])).output.trimEnd(), says, body);
        }
    });
    // A form allocates, and a function that must not says where the form stands.
    job('where nothing may allocate', async () => {
        const file = path.join(work, 'noalloc.kon');
        fs.writeFileSync(file, '@noalloc\nfunc size(a: f64): u64 {\n    let t = "{a:.1}"\n    return t.byteLength\n}\nfunc main() { print(size(1.0)) }\n');
        const refused = await run(kon, ['check', file]);
        assert.notEqual(refused.status, 0);
        assert.match(refused.output, /K2-EFFECT-001: @noalloc function size reaches heap allocation/);
        assert.match(refused.output, /calls fixed at .*noalloc\.kon:3:14/);
    });
    // A form asks for no import, and lint, fmt and fix leave it as it is.
    job('the tools', async () => {
        const file = path.join(work, 'tools.kon'), text = 'func main() {\n    let a = 1.5\n    print("{a:>8.2} {a =:.1} {a   :.1}")\n}\n';
        fs.writeFileSync(file, text);
        const lint = await run(kon, ['lint', file]);
        assert.equal(lint.status, 0, lint.output);
        assert.equal(lint.output.trim().replace(/^.*no findings.*$/i, ''), '', lint.output);
        assert.equal((await run(kon, ['fmt', '--stdout', file])).output.replace(/\r/g, ''), text);
    });
    job('the editor', async () => {
        const text = 'func main() {\n    let count = 1.5\n    let wide = "{count:>8.2} {count=}"\n    print(wide)\n    print("{count}")\n}\n';
        const file = path.join(work, 'names.kon');
        fs.writeFileSync(file, text);
        const { answers, diagnostics } = session(kon, env, file, text, [['hover', 2, 18], ['definition', 3, 11]]);
        assert.deepEqual(diagnostics, []);
        assert.match(JSON.stringify(answers[0]), /f64/);
        assert.deepEqual(answers[1].map(item => item.range.start.line), [2]);
        const wrong = text.replace('.2}', 'x}');
        fs.writeFileSync(file, wrong);
        const refused = session(kon, env, file, wrong, []).diagnostics;
        assert.equal(refused.length, 1);
        assert.equal(refused[0].code, 'K2-FORMAT-001');
        assert.deepEqual([refused[0].range.start.line, refused[0].range.start.character], [2, 23]);
        // A form that is typed into a file that had none brings its library with it.
        fs.writeFileSync(file, text.replace('{count:>8.2} {count=}', '{count}'));
        assert.deepEqual(session(kon, env, file, text.replace('{count:>8.2} {count=}', '{count}'), [], text).diagnostics, []);
    });
};
