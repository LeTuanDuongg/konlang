'use strict';
// The four normal forms and case folding from generated/normal.json, plainly written: arrays of scalars in and out. The
// generator of std/unicode's tables asks it which scalars stay as they are.
const S = 0xac00, L = 0x1100, V = 0x1161, T = 0x11a7;

function normal(data) {
    const map = rows => new Map(rows.map(row => [row[0], row.slice(1)]));
    const canonical = map(data.canonical), compatible = map(data.compatible), fold = map(data.fold);
    const classes = new Map();
    for (const [first, last, value] of data.combining_class) for (let c = first; c <= last; c++) classes.set(c, value);
    const pairs = new Map(data.compose.map(([a, b, c]) => [a * 0x110000 + b, c]));
    const classOf = c => classes.get(c) || 0;
    const parts = (c, compat) => {
        if (c >= S && c < S + 11172) {
            const at = c - S, tail = at % 28;
            return [L + Math.floor(at / 588), V + Math.floor(at % 588 / 28), ...(tail ? [T + tail] : [])];
        }
        return compat && compatible.get(c) || canonical.get(c) || [c];
    };
    const together = (a, b) => {
        if (a >= L && a < L + 19 && b >= V && b < V + 21) return S + ((a - L) * 21 + b - V) * 28;
        if (a >= S && a < S + 11172 && (a - S) % 28 === 0 && b > T && b < T + 28) return a + b - T;
        return pairs.get(a * 0x110000 + b);
    };
    const decompose = (text, compat) => {
        const out = text.flatMap(c => parts(c, compat));
        for (let i = 0; i < out.length;) {
            let end = i + 1;
            if (classOf(out[i])) {
                while (end < out.length && classOf(out[end])) end++;
                out.slice(i, end).sort((a, b) => classOf(a) - classOf(b)).forEach((c, k) => { out[i + k] = c; });
            }
            i = end;
        }
        return out;
    };
    const compose = text => {
        const out = [];
        let starter = -1, before = 0;
        for (const c of text) {
            const value = classOf(c);
            const joined = starter >= 0 && (starter === out.length - 1 || before < value && before) && together(out[starter], c);
            if (joined) { out[starter] = joined; continue; }
            if (!value) starter = out.length;
            before = value;
            out.push(c);
        }
        return out;
    };
    return {
        classOf, canonical, compatible, fold, pairs,
        NFD: text => decompose(text, false), NFKD: text => decompose(text, true),
        NFC: text => compose(decompose(text, false)), NFKC: text => compose(decompose(text, true)),
        FOLD: text => text.flatMap(c => fold.get(c) || [c]),
    };
}
module.exports = { normal };
