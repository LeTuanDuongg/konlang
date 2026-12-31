// node adapters.mjs RUNTIME.js PROGRAM.wasm HOST.wasm
// The page's side of adapters.kon, from the C ABI of wasm32 alone: a struct of one number is that number, any other is the
// address of a copy, one that is given back comes through a hidden first address, whole numbers below 32 bits have their sign
// (but inside a struct of one number, where the bits above are left open), a slice is an address and a count of 64 bits. Writes PROGRAM.wasm.said with the functions here, and HOST.wasm.said with those
// that adapters_host.kon exports: there each struct and slice is carried from the one memory into the other and back.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [runtime, program, other] = process.argv.slice(2);
const { KonHost } = await import(pathToFileURL(path.resolve(runtime)).href);

const count = n => { if (typeof n !== 'bigint') throw Error(`a count that is a ${typeof n}`); return Number(n); };
const whole = x => { if (!Number.isInteger(x)) throw Error(`${x} is no whole number`); return x; };
function page(host) {
    const at = () => new DataView(host.exports.memory.buffer);
    const i32 = p => at().getInt32(p, true), f64 = p => at().getFloat64(p, true);
    const set32 = (p, x) => at().setInt32(p, x, true), set64 = (p, x) => at().setFloat64(p, x, true);
    return {
        page_sum(xs, n, bias) { let sum = BigInt(whole(bias)); for (let i = 0; i < count(n); i++) sum += BigInt(i32(xs + i * 4)); return sum; },
        page_fill(xs, n, start) { for (let i = 0; i < count(n); i++) at().setFloat32(xs + i * 4, start + i, true); },
        page_mix(which, xs, n, scale, big, to, m) {
            let a = BigInt(which);
            for (let i = 0; i < count(n); i++) a += BigInt(i32(xs + i * 16));
            for (let i = 0; i < count(m); i++) at().setBigInt64(to + i * 8, a * BigInt(i + 1) - (scale === 0.5 ? 1000n : 0n), true);
            return big - n * 10n - m;
        },
        page_small(a, b, c, d, e, xs, n) {
            let sum = a * 3 + b * 5 + c * 7 + d * 11 + (e ? 13 : 0);
            for (let i = 0; i < count(n); i++) sum += at().getUint8(xs + i);
            return BigInt(sum);
        },
        page_alone: (a, b) => (b >> 1) + a,
        page_i8: (xs, n) => at().getInt8(xs),
        page_u8: (xs, n) => at().getUint8(xs),
        page_i16: (xs, n) => at().getInt16(xs, true),
        page_u16: (xs, n) => at().getUint16(xs, true),
        page_flag: (xs, n) => at().getUint8(xs),
        page_real: (xs, n) => f64(xs) + f64(xs + 8),
        page_one: v => v * 2,
        page_deep: v => v - 1,
        page_tiny: v => Math.trunc((v << 24 >> 24) / 3),
        page_word: v => v / 7n,
        page_yes: v => v ^ 1,
        page_wide(out, one) { at().setFloat32(out, at().getFloat32(one, true) + 0.5, true); },
        page_packed(out, one) {
            at().setUint8(out, at().getUint8(one) - 1);
            at().setUint32(out + 1, at().getUint32(one + 1, true) + 7, true);
            at().setInt16(out + 5, at().getInt16(one + 5, true) * 100, true);
        },
        page_pair(out, pair) {
            const a = i32(pair), b = f64(pair + 8);
            set32(pair, 99);
            set64(pair + 8, 99);
            set32(out, a + 1);
            set64(out + 8, b * 4);
        },
        page_make(out, a, b) { set32(out, a * 2); set64(out + 8, b * 2); },
        page_packet(out, value, by) {
            new Uint8Array(host.exports.memory.buffer).copyWithin(out, value, value + 48);
            at().setUint8(out, at().getUint8(value) ^ 1);
            set64(out + 8, f64(value + 8) * 2);
            at().setInt16(out + 16, at().getInt16(value + 16, true) * by, true);
            set32(out + 28, i32(value + 20) + 8);
            set32(out + 40, i32(value + 36));
            set32(out + 44, i32(value + 44) - 1);
        },
        page_move(out, points, n, by, name, length) {
            for (let i = 0; i < count(n); i++) {
                set32(points + i * 8, i32(points + i * 8) + i32(by));
                set32(points + i * 8 + 4, i32(points + i * 8 + 4) + i32(by + 4));
            }
            set32(out, i32(points + count(n) * 8 - 8));
            set32(out + 4, at().getUint8(name) + count(length));
        },
        page_tag: value => at().getInt16(value + 16, true) * -5,
        page_place: one => at().getUint8(one) + at().getUint8(i32(one + 4) + 1) + i32(one + 8),
        page_linked: pair => i32(pair) * 3,
    };
}
// What each argument is: 0 a number, N the address of N bytes, -N the address of a slice whose elements have N bytes, before
// its count.
const forms = {
    page_sum: [-4, 0, 0], page_fill: [-4, 0, 0], page_mix: [0, -16, 0, 0, 0, -8, 0], page_small: [0, 0, 0, 0, 0, -1, 0], page_alone: [0, 0], page_i8: [-1, 0], page_u8: [-1, 0],
    page_i16: [-2, 0], page_u16: [-2, 0], page_flag: [-1, 0], page_real: [-8, 0], page_one: [0], page_deep: [0], page_tiny: [0], page_word: [0], page_yes: [0],
    page_wide: [16, 16], page_packed: [7, 7], page_pair: [16, 16], page_make: [16, 0, 0], page_packet: [48, 48, 0], page_tag: [48], page_move: [8, -8, 0, 8, -1, 0],
    page_place: [12], page_linked: [16],
};
async function carried(host, bytes) {
    const guest = await new KonHost({ print() {} }).load(bytes);
    const out = {}, right = page(host);
    for (const [name, form] of Object.entries(forms)) {
        out[name] = (...given) => {
            const inside = guest.exports.memory.grow(1) * 65536, moved = [];
            let free = inside + 16;
            const from = () => new Uint8Array(host.exports.memory.buffer), to = () => new Uint8Array(guest.exports.memory.buffer);
            const carry = (at, length) => {
                const here = free;
                to().set(from().subarray(at, at + length), here);
                free += length + 31 & ~15;
                moved.push([at, here, length]);
                return here;
            };
            const args = given.map((x, i) => form[i] === 0 ? x : carry(x, form[i] < 0 ? -form[i] * count(given[i + 1]) : form[i]));
            if (name === 'page_place') {
                const view = new DataView(guest.exports.memory.buffer);
                view.setInt32(args[0] + 4, carry(view.getInt32(args[0] + 4, true), 2), true);
                moved.length = 0;
            }
            const wanted = name === 'page_tag' || form.every(x => x === 0) ? right[name](...given) : undefined;
            const result = guest.exports[name](...args);
            // What comes back as a number is what a page expects, sign and all.
            if (wanted !== undefined && result !== wanted) throw Error(`${name} gives ${result}`);
            for (const [at, here, length] of moved) from().set(to().subarray(here, here + length), at);
            return result;
        };
    }
    return out;
}
for (const [file, own] of [[program, page], [other, host => carried(host, fs.readFileSync(other))]]) {
    const said = [];
    const host = new KonHost({ print: text => said.push(text + '\n') });
    try {
        const functions = await own(host), plain = host.imports.bind(host);
        host.imports = () => { const all = plain(); Object.assign(all.env, functions); return all; };
        await host.load(fs.readFileSync(program));
        try { said.push(`= exit ${host.start() ?? 0}\n`); } catch (error) { said.push(`= trap ${error.message}\n`); }
    } catch (error) { said.push(`= invalid ${error.message}\n`); }
    fs.writeFileSync(file + '.said', said.join(''));
}
