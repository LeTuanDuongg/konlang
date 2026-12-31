'use strict';
// Compares two outputs of math_cases.js line by line: per function, how many results are the same bits, how many
// differ by 1 ulp, and the largest difference (NaNs of any payload count as the same).
function ordered(bits, float) {
    // The float's bits as a number that grows with the value, so a difference is a count of ulps.
    const sign = float ? 1n << 31n : 1n << 63n;
    return bits & sign ? -(bits & (sign - 1n)) : bits;
}
function compare(a, b) {
    const left = a.trim().split('\n'), right = b.trim().split('\n');
    if (left.length !== right.length) throw new Error(`${left.length} lines against ${right.length}`);
    const table = {};
    for (let i = 0; i < left.length; i++) {
        const [name, x] = left[i].split(' '), [other, y] = right[i].split(' ');
        if (name !== other) throw new Error(`line ${i + 1}: ${name} against ${other}`);
        const float = name.endsWith('f') && name !== 'modf';
        const row = table[name] || (table[name] = { calls: 0, same: 0, one: 0, worst: 0n, example: '' });
        row.calls++;
        let bx = BigInt(x), by = BigInt(y);
        const nan = (v) => float ? (v & 0x7fffffffn) > 0x7f800000n : (v & 0x7fffffffffffffffn) > 0x7ff0000000000000n;
        if (bx === by || nan(bx) && nan(by)) { row.same++; continue; }
        const d = ordered(bx, float) - ordered(by, float);
        const ulps = d < 0n ? -d : d;
        if (ulps === 1n) row.one++;
        if (ulps > row.worst) { row.worst = ulps; row.example = `line ${i + 1}: ${x} against ${y}`; }
    }
    return table;
}
module.exports = compare;
if (require.main === module) {
    const fs = require('node:fs');
    const table = compare(fs.readFileSync(process.argv[2], 'utf8'), fs.readFileSync(process.argv[3], 'utf8'));
    for (const [name, r] of Object.entries(table)) {
        console.log(`${name.padEnd(9)} ${String(r.calls).padStart(6)} calls  ${String(r.same).padStart(6)} same  ${String(r.one).padStart(5)} by 1 ulp  worst ${r.worst} ${r.worst > 1n ? r.example : ''}`);
    }
}
