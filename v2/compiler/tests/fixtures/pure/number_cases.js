'use strict';
// A Kon program that reads numbers and writes them through the C library a Windows program links: strtod, strtof,
// strtoull, the printf formats Kon uses (through __stdio_common_vsprintf), a float put in a
// text, fmod, fmodf and fmaf. Built
// once with the UCRT and once with Kon's own (crt_numbers.kon), the two must print the same lines
// (docs/v3/research/PURE_KON_RUNTIME.md §10).
//
// The texts: edge cases; doubles and floats written shortest, to 17 and 25 digits and in full; values exactly halfway
// between two doubles or two floats, and a hair above and below; random digit strings with random exponents;
// hexadecimal floats. Seeded, so the same program every time.

function cases(count = 1500) {
    let seed = 0x9e3779b97f4a7c15n;
    const next = () => {
        seed ^= seed << 13n; seed &= (1n << 64n) - 1n;
        seed ^= seed >> 7n;
        seed ^= seed << 17n; seed &= (1n << 64n) - 1n;
        return seed;
    };
    const below = n => Number(next() % BigInt(n));
    const view = new DataView(new ArrayBuffer(8));
    const asDouble = bits => { view.setBigUint64(0, bits); return view.getFloat64(0); };
    const asFloat = bits => { view.setUint32(0, Number(bits & 0xffffffffn)); return view.getFloat32(0); };
    // m * 2^e exactly, as decimal text.
    const exact = (m, e) => {
        if (e >= 0) return (m << BigInt(e)).toString();
        const digits = (m * 5n ** BigInt(-e)).toString().padStart(-e + 1, '0');
        return `${digits.slice(0, digits.length + e)}.${digits.slice(digits.length + e)}`;
    };
    // Halfway between a positive finite float of `precision` bits (its bits) and the next, exactly, then 1 unit of the
    // last of `extra` more digits above and below.
    const halfway = (bits, precision, exponentBits) => {
        const fractionBits = BigInt(precision - 1);
        const fraction = bits & ((1n << fractionBits) - 1n);
        const biased = Number(bits >> fractionBits);
        const bias = (1 << (exponentBits - 1)) - 1;
        let m = fraction, e = 1 - bias - (precision - 1);
        if (biased !== 0) { m = fraction | (1n << fractionBits); e = biased - bias - (precision - 1); }
        const mid = exact(2n * m + 1n, e - 1);
        const scale = e - 1 >= 0 ? 0 : 1 - e;
        const whole = (2n * m + 1n) * (e - 1 >= 0 ? 2n ** BigInt(e - 1) : 5n ** BigInt(scale)) * 10000n;
        const place = (n, s) => { const d = n.toString().padStart(s + 5, '0'); return `${d.slice(0, d.length - s - 4)}.${d.slice(d.length - s - 4)}`; };
        return [mid, place(whole + 1n, scale), place(whole - 1n, scale)];
    };
    const texts = ['0', '-0', '+0.0', '1', '-1', '0.1', '0.5', '1e-400', '-1e-400', '1e400', '-1e400', 'inf', '-Infinity', 'INF', 'infinite',
        'nan', '-nan', 'NaN(123)', 'nan(', '0x1.8p3', '-0x1p-1074', '0x.8p-1074', '0x1.fffffffffffffp1023', '0x1.fffffffffffff8p1023',
        '0X1P+4', '0x', '0xg', '0x1p', '  12abc', '\t\n 7.5e+2x', '', '.', '+.e5', '-.5', '5.', '1e', '1e+', '1e-', '1E5', '.e1',
        '2.2250738585072011e-308', '2.2250738585072012e-308', '2.2250738585072014e-308', '4.9e-324', '2.4703282292062327e-324',
        '2.4703282292062328e-324', '7.4109846876186982e-324', '1.7976931348623157e308', '1.7976931348623158e308',
        '1.7976931348623159e308', '3.4028235e38', '3.4028236e38', '3.40282356779733661637539395458142568448e38', '1.4e-45',
        '7.0064923216240854e-46', '7.0064923216240862e-46', '1.17549435e-38', '9007199254740993', '9007199254740992.5',
        '18014398509481985', '123456789012345678901234567890', '0.000000000000000000000000000000000000001',
        '1' + '0'.repeat(400) + 'e-400', '0.' + '0'.repeat(320) + '1', '9'.repeat(900), '1.' + '0'.repeat(1000) + '1',
        '4.' + '9'.repeat(799) + 'e-324', '1e22', '1e23', '8.98846567431158e307', '6.103515625e-05', '1.0000000000000002',
        '1.00000000000000011102230246251565404236316680908203125', '1.00000000000000011102230246251565404236316680908203124',
        '1.00000000000000011102230246251565404236316680908203126', '00000000123.4500000', '-00.0001e+0004'];
    for (let i = 0; i < count; i++) {
        let bits = next();
        if (i % 3 === 0) bits = (bits & 0x800fffffffffffffn) | (BigInt(1023 - 70 + below(140)) << 52n);
        const d = asDouble(bits);
        if (Number.isFinite(d)) {
            texts.push(String(d), d.toPrecision(17), d.toPrecision(25), d.toExponential(30));
            if (i % 4 === 0 && d !== 0) texts.push(...halfway(bits & 0x7fffffffffffffffn, 53, 11));
        }
        const f = asFloat(next() >> 32n);
        if (Number.isFinite(f)) {
            texts.push(String(f), f.toPrecision(9));
            if (i % 3 === 0 && f !== 0) {
                view.setFloat32(0, Math.abs(f));
                texts.push(...halfway(BigInt(view.getUint32(0)), 24, 8));
            }
        }
        const digits = Array.from({ length: 1 + below(30) }, () => below(10)).join('');
        const point = below(digits.length + 1);
        texts.push(`${digits.slice(0, point)}.${digits.slice(point)}e${below(700) - 350}`);
        texts.push(`0x${next().toString(16).slice(0, 1 + below(16))}.${next().toString(16).slice(0, below(8))}p${below(2200) - 1100}`);
    }
    const integers = ['0', '18446744073709551615', '18446744073709551616', '99999999999999999999', '-1', '-18446744073709551615', '  +42xyz',
        '0x1f', '0X1F', '017', '-0x8000000000000000', '', 'zz', '12345678901234567890123'];
    for (let i = 0; i < 200; i++) integers.push(next().toString(), (next() % 1000000n).toString(), `-${next() % 100n}`);
    const pairs = [];
    const special = [0n, 0x8000000000000000n, 0x7ff0000000000000n, 0xfff0000000000000n, 0x7ff8000000000000n, 1n, 0x000fffffffffffffn,
        0x0010000000000000n, 0x3ff0000000000000n, 0x4024000000000000n, 0x7fefffffffffffffn, 0xbff0000000000000n, 0xc024000000000000n,
        0xfff8000000000000n, 0x7ff0000000000001n, 0x800fffffffffffffn];
    for (const a of special) for (const b of special) pairs.push([a, b]);
    for (let i = 0; i < 600; i++) {
        let a = next(), b = next();
        if (i % 2 === 0) { a = (a & 0x800fffffffffffffn) | (BigInt(1000 + below(100)) << 52n); b = (b & 0x800fffffffffffffn) | (BigInt(1000 + below(100)) << 52n); }
        pairs.push([a, b]);
    }
    const quote = t => `"${[...Buffer.from(t, 'latin1')].map(c => c === 34 || c === 92 ? `\\${String.fromCharCode(c)}` : c === 123 ? '{{' : c === 125 ? '}}' :
        c === 9 ? '\\t' : c === 10 ? '\\n' : c === 13 ? '\\r' : String.fromCharCode(c)).join('')}"`;
    return `// Written by v2/compiler/tests/fixtures/pure/number_cases.js: numbers through the C library, the same with the UCRT and Kon's.
extern "C" func GetProcessHeap(): u64
extern "C" func HeapAlloc(heap: u64, flags: u32, bytes: u64): *u8
extern "C" func strtod(text: *u8, end: *u8): f64
extern "C" func strtof(text: *u8, end: *u8): f32
extern "C" func strtoull(text: *u8, end: *u8, base: i32): u64
extern "C" func __stdio_common_vsprintf(options: u64, buffer: *u8, room: u64, format: *u8, locale: *u8, arguments: *u8): i32
extern "C" func fmod(x: f64, y: f64): f64
extern "C" func fmodf(x: f32, y: f32): f32
extern "C" func fmaf(x: f32, y: f32, z: f32): f32

func room(): *u8 {
    unsafe { return HeapAlloc(GetProcessHeap(), 8, 4096) }
}
func put(p: *u8, at: u64, value: u8) {
    unsafe { *((p as u64 + at) as *u8) = value }
}
func get(p: *u8, at: u64): u8 {
    unsafe { return *((p as u64 + at) as *u8) }
}
func put64(p: *u8, at: u64, value: u64) {
    unsafe { *((p as u64 + at) as *u64) = value }
}
func get64(p: *u8, at: u64): u64 {
    unsafe { return *((p as u64 + at) as *u64) }
}
func address(p: *u8): u64 {
    unsafe { return p as u64 }
}
func at(p: *u8, offset: u64): *u8 {
    unsafe { return (p as u64 + offset) as *u8 }
}
func copy(p: *u8, text: str) {
    for i in 0..text.byteLength { put(p, i, text.byte(i)) }
    put(p, text.byteLength, 0)
}
func shown(p: *u8, length: i32): String {
    var bytes: List<u8> = list[]
    var n: u64 = 0
    if length > 0 { n = length as u64 }
    if n > 4000 { n = 4000 }
    for i in 0..n { bytes.add(get(p, i)) }
    let text = String.fromBytes(take bytes).unwrap()
    return "{length} {text}"
}
func formatted(out: *u8, format: *u8, arguments: *u8, how: str, value: u64) {
    var length: i32 = 0
    unsafe { length = __stdio_common_vsprintf(38, out, 4000, format, 0 as *u8, arguments) }
    let text = shown(out, length)
    print("{how} {text}")
}

func main(): i32 {
    let texts: List<str> = list[${texts.map(quote).join(', ')}]
    let integers: List<str> = list[${integers.map(quote).join(', ')}]
    let pairs: List<u64> = list[${pairs.map(([a, b]) => `${a}, ${b}`).join(', ')}]
    let text = room()
    let end = room()
    let out = room()
    let format = room()
    let arguments = room()
    unsafe { *(arguments as *u64) = 0 }
    let formats: List<str> = list["%.17g", "%.9g", "%g", "%.3g", "%.25g", "%.0g", "%.40g", "%G", "%.17g\\n"]
    for i in 0..texts.length {
        copy(text, texts[i])
        var d = 0.0
        var used: u64 = 0
        unsafe { d = strtod(text, end) }
        used = get64(end, 0) - address(text)
        let db = d.bits()
        print("d {db} {used}")
        var f: f32 = 0.0
        unsafe { f = strtof(text, end) }
        used = get64(end, 0) - address(text)
        let fbits = f.bits()
        print("f {fbits} {used}")
        for k in 0..formats.length {
            copy(format, formats[k])
            put64(arguments, 0, d.bits())
            formatted(out, format, arguments, "g", d.bits())
        }
        copy(format, "%.*g")
        put64(arguments, 0, (i % 19) as u64)
        put64(arguments, 8, d.bits())
        formatted(out, format, arguments, "p", d.bits())
        copy(format, "%.9g")
        put64(arguments, 0, (f as f64).bits())
        formatted(out, format, arguments, "s", 0)
        // The fewest digits that read back, by std/number and by runtime/io.c.
        print("n {d} {f}")
    }
    for i in 0..integers.length {
        copy(text, integers[i])
        let bases: List<i32> = list[0, 10, 16]
        for b in 0..bases.length {
            let base = bases[b]
            var v: u64 = 0
            unsafe { v = strtoull(text, end, base) }
            let used = get64(end, 0) - address(text)
            print("u {base} {v} {used}")
        }
        unsafe { put64(arguments, 0, strtoull(text, end, 10)) }
        let specs: List<str> = list["%lld", "%llu", "%llx", "%d", "%u", "%x", "%5d", "%-5d|", "%05lld"]
        for s in 0..specs.length {
            copy(format, specs[s])
            formatted(out, format, arguments, "i", 0)
        }
    }
    var k: u64 = 0
    while k + 1 < pairs.length {
        let a = f64.fromBits(pairs[k])
        let b = f64.fromBits(pairs[k + 1])
        var r = 0.0
        unsafe { r = fmod(a, b) }
        let fa = f32.fromBits(pairs[k] as u32)
        let fb = f32.fromBits(pairs[k + 1] as u32)
        let fc = f32.fromBits((pairs[k] >> 32) as u32)
        var q: f32 = 0.0
        var m: f32 = 0.0
        unsafe {
            q = fmodf(fa, fb)
            m = fmaf(fa, fb, fc)
        }
        let rb = r.bits()
        let qb = q.bits()
        let mb = m.bits()
        print("m {rb} {qb} {mb}")
        k += 2
    }
    return 0
}
`;
}
module.exports = cases;
if (require.main === module) process.stdout.write(cases(Number(process.argv[2]) || undefined));
