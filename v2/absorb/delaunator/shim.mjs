// delaunator behind functions that kon anything can call. index.js is the only file of the project here. It imports one function of
// robust-predicates, whose sign is all it uses; that is worked out below with whole numbers of any size, so nothing else is needed.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const here = import.meta.dirname, library = JSON.parse(fs.readFileSync(path.join(here, 'library.json')));
const sources = process.env.KON_ABSORB_SOURCES || createRequire(import.meta.url)('../sources.js')();
if (!sources) throw new Error('this needs the fetched sources in target/absorb/src');
const file = fs.readFileSync(path.join(sources, library.folder, library.files[0].path));
if (createHash('sha256').update(file).digest('hex') !== library.files[0].sha256) throw new Error('not the bytes library.json names');
globalThis.delaunatorPredicates = { orient2d };
const text = file.toString().replace("import {orient2d} from 'robust-predicates';", 'const {orient2d} = globalThis.delaunatorPredicates;');
const { default: Delaunator } = await import(`data:text/javascript;base64,${Buffer.from(text).toString('base64')}`);

// A double times 2^1074, which is whole.
const bits = new DataView(new ArrayBuffer(8));
function whole(x) {
    bits.setFloat64(0, x);
    const high = bits.getUint32(0), power = high >>> 20 & 2047;
    const size = (BigInt(high & 0xfffff | (power ? 0x100000 : 0)) << 32n | BigInt(bits.getUint32(4))) << BigInt(Math.max(power, 1) - 1);
    return high >>> 31 ? -size : size;
}
function orient2d(ax, ay, bx, by, cx, cy) {
    const one = (ay - cy) * (bx - cx), two = (ax - cx) * (by - cy);
    if (Math.abs(one - two) > 1e-14 * (Math.abs(one) + Math.abs(two))) return one - two;
    const [a, b, c, d, e, f] = [ax, ay, bx, by, cx, cy].map(whole);
    const turn = (b - f) * (c - e) - (a - e) * (d - f);
    return turn > 0n ? 1 : turn < 0n ? -1 : 0;
}

// The three lists, each after its length.
function run(points) {
    if (points.length % 2) return null;
    for (let i = 0; i < points.length; i++) {
        // The original does not look at its numbers; with these its result is not defined.
        if (!(Math.abs(points[i]) < 1e75)) return null;
        if (Math.abs(points[i]) < 1e-75) points[i] = 0;
    }
    const { triangles, halfedges, hull } = new Delaunator(points);
    const out = new Uint32Array(3 + triangles.length + halfedges.length + hull.length);
    let at = 0;
    for (const list of [triangles, halfedges, hull]) {
        out[at++] = list.length;
        out.set(list, at);
        at += list.length;
    }
    return new Uint8Array(out.buffer);
}

// Points on a small grid, a byte for x and one for y, so that many are at one place, in one line or on one circle; then moved and made
// smaller, so that they are so only nearly.
export function grid(bytes, side, by, away) {
    const points = new Float64Array(bytes.length >> 1 << 1);
    for (let i = 0; i < points.length; i++) points[i] = bytes[i] % side * by + away;
    return run(points);
}

export function file_(data) {
    if (data.length % 8) return null;
    return run(new Float64Array(new Uint8Array(data).buffer));
}
