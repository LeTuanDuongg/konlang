// Run-length packing of a tile row, as a web editor ships it.
export function pack(row) {
    const out = [];
    for (let i = 0; i < row.length;) {
        let end = i + 1;
        while (end < row.length && row[end] === row[i] && end - i < 255) end++;
        out.push(end - i, row[i]);
        i = end;
    }
    return new Uint8Array(out);
}
export function unpack(data) {
    if (data.length % 2 !== 0) return null;
    const out = [];
    for (let i = 0; i < data.length; i += 2) {
        if (data[i] === 0) return null;
        for (let k = 0; k < data[i]; k++) out.push(data[i + 1]);
    }
    return new Uint8Array(out);
}
export function mixId(x, y, seed) {
    let h = BigInt.asUintN(64, BigInt(x) * 0x9e3779b97f4a7c15n ^ BigInt(y) * 0xbf58476d1ce4e5b9n ^ seed);
    h ^= h >> 31n;
    return BigInt.asUintN(64, h * 0x94d049bb133111ebn);
}
export const shade = (light, gamma) => Math.fround(Math.fround(light * gamma) + 0.25);
