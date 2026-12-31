'use strict';
// A Kon program that calls the C maths functions on many inputs and prints the result bits, one line per call. Built
// with the UCRT and with Kon's crt_math.kon, the two outputs are compared function by function in ulps
// (v2/compiler/tests/pure_numbers.js; docs/v3/research/PURE_KON_RUNTIME.md §10).
const ONE = ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'exp', 'exp2', 'expm1', 'log', 'log2', 'log10', 'sinh', 'cosh', 'tanh',
    'cbrt', 'floor', 'ceil', 'trunc', 'round', 'fabs'];
const TWO = ['atan2', 'pow', 'hypot', 'fmod', 'copysign'];
const FLOAT_ONE = ['sinf', 'cosf', 'tanf', 'asinf', 'acosf', 'atanf', 'expf', 'exp2f', 'logf', 'log2f', 'log10f', 'floorf', 'ceilf', 'fabsf', 'cbrtf', 'tanhf'];
const FLOAT_TWO = ['atan2f', 'powf', 'fmodf', 'hypotf'];

function cases(count = 400) {
    let seed = 0x2545f4914f6cdd1dn;
    const next = () => {
        seed ^= seed << 13n; seed &= (1n << 64n) - 1n;
        seed ^= seed >> 7n;
        seed ^= seed << 17n; seed &= (1n << 64n) - 1n;
        return seed;
    };
    const view = new DataView(new ArrayBuffer(8));
    // The NaN among the inputs is Kon's one NaN (spec 26.15), whose sign Kon and the UCRT read alike.
    const bitsOf = d => { if (Number.isNaN(d)) return 0xfff8000000000000n; view.setFloat64(0, d); return view.getBigUint64(0); };
    const inputs = [0, -0, 1, -1, 0.5, -0.5, 2, 10, 100, 1e-300, 5e-324, 1e300, Math.PI, Math.PI / 2, Math.PI / 4, 3 * Math.PI / 2,
        1e6, 1e22, 1.7976931348623157e308, Infinity, -Infinity, NaN, 0.1, 0.7, 0.99999, 1.00001, 709.7, 710, -745.1, -746, 1e-10, 2.5, -2.5,
        3.5, 0.49999999999999994, 4503599627370496.5, 22.5, -0.75, 1.5707963267948966, 6.283185307179586, 1e15 + 0.3, 88.7, -103.9];
    for (let i = 0; i < count; i++) {
        const r = Number(next() >> 11n) / 2 ** 53;
        inputs.push((r - 0.5) * 2, (r - 0.5) * 20, (r - 0.5) * 2000, r * 700, Math.exp((r - 0.5) * 1400));
        view.setBigUint64(0, next());
        const any = view.getFloat64(0);
        if (Number.isFinite(any)) inputs.push(any);
    }
    const fbits = d => { if (Number.isNaN(d)) return 0xffc00000; view.setFloat32(0, d); return view.getUint32(0); };
    const a = inputs.map(bitsOf), f = inputs.map(fbits);
    const one = name => `        show("${name}", ${name}(x).bits())`;
    const two = name => `        show("${name}", ${name}(x, y).bits())`;
    const oneF = name => `        show("${name}", ${name}(fx).bits() as u64)`;
    const twoF = name => `        show("${name}", ${name}(fx, fy).bits() as u64)`;
    return `// Written by v2/compiler/tests/fixtures/pure/math_cases.js: the C maths on many inputs, as bits.
${ONE.map(n => `extern "C" func ${n}(x: f64): f64`).join('\n')}
${TWO.map(n => `extern "C" func ${n}(x: f64, y: f64): f64`).join('\n')}
${FLOAT_ONE.map(n => `extern "C" func ${n}(x: f32): f32`).join('\n')}
${FLOAT_TWO.map(n => `extern "C" func ${n}(x: f32, y: f32): f32`).join('\n')}

func show(name: str, bits: u64) {
    print("{name} {bits}")
}

func main(): i32 {
    let inputs: List<u64> = list[${a.join(', ')}]
    let floats: List<u32> = list[${f.join(', ')}]
    for i in 0..inputs.length {
        let x = f64.fromBits(inputs[i])
        let y = f64.fromBits(inputs[(i * 7 + 3) % inputs.length])
        let fx = f32.fromBits(floats[i])
        let fy = f32.fromBits(floats[(i * 7 + 3) % inputs.length])
        unsafe {
${ONE.map(one).join('\n')}
${TWO.map(two).join('\n')}
${FLOAT_ONE.map(oneF).join('\n')}
${FLOAT_TWO.map(twoF).join('\n')}
        }
    }
    return 0
}
`;
}
module.exports = { cases, ONE, TWO, FLOAT_ONE, FLOAT_TWO };
if (require.main === module) process.stdout.write(cases(Number(process.argv[2]) || undefined));
