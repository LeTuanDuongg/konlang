'use strict';
// The correctly rounded float of a decimal text, by exact rational arithmetic (BigInt): the bits of the double
// (precision 53) or float (24), ties to even. The oracle when Kon's strtod and the UCRT's disagree.
function exactBits(text, precision) {
    const m = /^\s*([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?/.exec(text);
    const bias = precision === 53 ? 1023 : 127, fractionBits = precision - 1;
    const sign = m[1] === '-' ? 1n << BigInt(precision === 53 ? 63 : 31) : 0n;
    const digits = (m[2] || '') + (m[3] || '');
    let n = BigInt(digits || '0');
    let e10 = Number(m[4] || 0) - (m[3] || '').length;
    if (n === 0n) return sign;
    // value = n * 10^e10 = num / den
    let num = n, den = 1n;
    if (e10 >= 0) num *= 10n ** BigInt(e10); else den = 10n ** BigInt(-e10);
    // Find e2 with 2^(p-1) <= num / den * 2^-e2 < 2^p, clamped at the subnormal exponent.
    let e2 = num.toString(2).length - den.toString(2).length - fractionBits;
    const lowest = 1 - bias - fractionBits;
    const scaled = e => e >= 0 ? [num, den << BigInt(e)] : [num << BigInt(-e), den];
    for (;;) {
        if (e2 < lowest) e2 = lowest;
        const [a, b] = scaled(e2);
        const q = a / b;
        if (q >= 1n << BigInt(precision) && e2 >= lowest) { e2++; continue; }
        if (q < 1n << BigInt(fractionBits) && e2 > lowest) { e2--; continue; }
        const r = a - q * b;
        let mantissa = q;
        if (2n * r > b || 2n * r === b && (q & 1n) === 1n) mantissa++;
        if (mantissa === 1n << BigInt(precision)) { mantissa >>= 1n; e2++; }
        if (mantissa < 1n << BigInt(fractionBits)) return sign | mantissa;
        const biased = BigInt(e2 + fractionBits + bias);
        if (biased >= BigInt(2 * bias + 1)) return sign | (BigInt(2 * bias + 1) << BigInt(fractionBits));
        return sign | biased << BigInt(fractionBits) | (mantissa - (1n << BigInt(fractionBits)));
    }
}
module.exports = exactBits;
