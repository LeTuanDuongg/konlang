'use strict';
// node v2/compiler/tests/sandbox.js KON CLANG
// `kon sandbox`: the interpreter gives what V8 gives, over every number instruction and random programs; damaged modules,
// endless programs and hungry ones end with a status; and a hostile Windows program in the container reaches nothing
// the test guards. What it does reach is checked too, so the guide cannot promise more.
// spec: 26.30/kon-sandbox-run-program-runs-a-kon
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2).map(file => path.resolve(file));
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/sandbox-test-'));
const at = (...parts) => path.join(work, ...parts);
const fixtures = path.join(__dirname, 'fixtures/sandbox');
const env = { ...process.env, KON_CC: clang, KON_TEST_SECRET: 'environment-secret-value' };
const boxes = path.join(process.env.ProgramData, 'KonSandbox');
const left = () => fs.existsSync(boxes) ? fs.readdirSync(boxes) : [];
const profiles = () => spawnSync('reg', ['query', 'HKCU\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppContainer\\Mappings', '/s', '/f', 'kon.sandbox.', '/d'],
    { encoding: 'utf8', maxBuffer: 64 << 20 }).stdout.split('\n').filter(line => line.includes('kon.sandbox.')).length;
const user = os.userInfo().username;

/** No answer may tell where this computer keeps things, or whose it is. */
function clean(text) {
    assert(!/[A-Za-z]:[\\/]/.test(text), text.slice(0, 400));
    assert(!text.toLowerCase().includes(`${user.toLowerCase()}`), text.slice(0, 400));
}
function sandbox(program, options = [], words = []) {
    const result = spawnSync(kon, ['sandbox', 'run', program, '--json', ...options, '--', ...words], { cwd: work, env, encoding: 'utf8', timeout: 120000, maxBuffer: 256 << 20, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const answer = JSON.parse(result.stdout);
    assert.deepEqual(Object.keys(answer), ['status', 'exitCode', 'stdout', 'stderr', 'durationMs', 'memPeakBytes', 'fuelUsed', 'truncated', 'files']);
    clean(answer.stderr);
    return answer;
}
const source = (name, text) => { fs.writeFileSync(at(name), text); return at(name); };

// ---- Writing WebAssembly ----
const leb = value => { const out = []; let v = BigInt(value); do { let b = Number(v & 127n); v >>= 7n; if (v) b |= 128; out.push(b); } while (v); return out; };
const sleb = value => { const out = []; let v = BigInt(value); for (;;) { const b = Number(v & 127n); v >>= 7n; if ((v === 0n && !(b & 64)) || (v === -1n && b & 64)) { out.push(b); return out; } out.push(b | 128); } };
const bytesOf = text => [...Buffer.from(text)];
const named = text => [...leb(Buffer.byteLength(text)), ...bytesOf(text)];
const section = (id, body) => [id, ...leb(body.length), ...body];
const vector = items => [...leb(items.length), ...items.flat()];
const I32 = 0x7F, I64 = 0x7E, F32 = 0x7D, F64 = 0x7C;
const floatBytes = (type, bits) => { const b = Buffer.alloc(type === F32 ? 4 : 8); if (type === F32) b.writeUInt32LE(Number(bits)); else b.writeBigUInt64LE(bits); return [...b]; };
const constant = (type, bits) => type === I32 ? [0x41, ...sleb(BigInt.asIntN(32, bits))] : type === I64 ? [0x42, ...sleb(BigInt.asIntN(64, bits))] : type === F32 ? [0x43, ...floatBytes(F32, bits)] : [0x44, ...floatBytes(F64, bits)];
/** functions: [{ type: [parameters, results], locals: [types], code }], the first is main; imports kon_sandbox_write. */
function moduleOf({ functions, pages = 2, most, globals = [], table = [], extra = [], imports = [['env', 'kon_sandbox_write', [[I32, I64, I32, I64], [I32]]]], data = [] }) {
    const types = [], typeOf = type => { const key = JSON.stringify(type); let i = types.findIndex(item => JSON.stringify(item) === key); if (i < 0) i = types.push(type) - 1; return i; };
    const importItems = imports.map(([from, name, type]) => [...named(from), ...named(name), 0, ...leb(typeOf(type))]);
    const functionItems = functions.map(item => leb(typeOf(item.type)));
    const known = extra.map(typeOf);
    const codes = functions.map(item => {
        const body = [...vector((item.locals || []).map(type => [1, type])), ...(typeof item.code === 'function' ? item.code(typeOf) : item.code), 0x0B];
        return [...leb(body.length), ...body];
    });
    void known;
    return Buffer.from([0, 0x61, 0x73, 0x6D, 1, 0, 0, 0,
        ...section(1, vector(types.map(([parameters, results]) => [0x60, ...vector(parameters), ...vector(results)]))),
        ...section(2, vector(importItems)), ...section(3, vector(functionItems)),
        ...(table.length ? section(4, [1, 0x70, 0, ...leb(table.length)]) : []),
        ...section(5, [1, ...(most === undefined ? [0, ...leb(pages)] : [1, ...leb(pages), ...leb(most)])]),
        ...(globals.length ? section(6, vector(globals.map(([type, bits]) => [type, 1, ...constant(type, bits), 0x0B]))) : []),
        ...section(7, vector([[...named('main'), 0, ...leb(imports.length)], [...named('memory'), 2, 0]])),
        ...(table.length ? section(9, [1, 0, 0x41, 0, 0x0B, ...vector(table.map(leb))]) : []),
        ...section(10, vector(codes)),
        ...(data.length ? section(11, vector(data.map(([place, bytes]) => [0, 0x41, ...sleb(BigInt(place)), 0x0B, ...vector(bytes)]))) : [])]);
}
/** Hands the program's memory out as a file: name at 0 ("memory"), `size` bytes. */
const handOut = size => [...constant(I32, 0n), ...constant(I64, 1n), ...constant(I32, 0n), ...constant(I64, BigInt(size)), 0x10, 0, 0x1A];
/** Runs a module in V8: its memory and result, or that it trapped. */
function inV8(binary) {
    let handed = null, instance;
    const env_ = { kon_sandbox_write: (name, nameLength, data, length) => { handed = Buffer.from(new Uint8Array(instance.exports.memory.buffer, data, Number(length))); return 1; } };
    instance = new WebAssembly.Instance(new WebAssembly.Module(binary), { env: env_ });
    try { return { result: instance.exports.main() ?? 0, handed, trapped: false }; } catch (error) {
        assert(error instanceof WebAssembly.RuntimeError, String(error));
        return { trapped: true, handed };
    }
}
let compared = 0;
function same(binary, what) {
    const wanted = inV8(binary);
    fs.writeFileSync(at('one.wasm'), binary);
    fs.rmSync(at('out'), { recursive: true, force: true });
    const given = sandbox(at('one.wasm'), ['--out', at('out'), '--fuel', '100000000000', '--timeout', '30000']);
    if (wanted.trapped) { assert.equal(given.status, 'trap', `${what}: ${JSON.stringify(given)}`); return given; }
    assert.equal(given.status, 'ok', `${what}: ${JSON.stringify(given).slice(0, 600)}`);
    assert.equal(given.exitCode, wanted.result, what);
    if (wanted.handed) {
        // NaN's bits may differ between machines, so the modules below never write one.
        const made = fs.readFileSync(path.join(at('out'), fs.readdirSync(at('out'))[0]));
        const place = made.findIndex((byte, i) => byte !== wanted.handed[i]);
        assert(made.length === wanted.handed.length && place < 0, `${what}: byte ${place} is ${made[place]}, not ${wanted.handed[place]}`);
    }
    compared++;
    return given;
}

// ---- Every number instruction on edges and random numbers ----
let seed = 5981n;
const random = () => { seed = BigInt.asUintN(64, seed * 6364136223846793005n + 1442695040888963407n); return seed ^ seed >> 29n; };
const pick = list => list[Number(BigInt.asUintN(32, random())) % list.length];
const floats = new DataView(new ArrayBuffer(8));
const f64Bits = value => { floats.setFloat64(0, value); return floats.getBigUint64(0); };
const f32Bits = value => { floats.setFloat32(0, value); return BigInt(floats.getUint32(0)); };
const reals = [0, -0, 1, -1, 0.5, -0.5, 1.5, 2.5, -2.5, 0.49999999999999994, 3.7, -3.7, 1e10, -1e10, 4503599627370495.5, 4503599627370496, 9007199254740993, 2147483647, 2147483648, -2147483648, -2147483649, 4294967295, 4294967296, 9223372036854775807, 1e300, 5e-324, Infinity, -Infinity, 8388607.5, 16777217];
const edges = {
    [I32]: [0n, 1n, 2n, 31n, 32n, 33n, 127n, 128n, 255n, 32768n, 65535n, 0x7FFFFFFFn, 0x80000000n, 0xFFFFFFFFn, 0x12345678n],
    [I64]: [0n, 1n, 63n, 64n, 65n, 128n, 0x80000000n, 0xFFFFFFFFn, 0x100000000n, 0x7FFFFFFFFFFFFFFFn, 0x8000000000000000n, 0xFFFFFFFFFFFFFFFFn, 0x123456789ABCDEF0n],
    [F32]: reals.map(f32Bits), [F64]: reals.map(f64Bits),
};
const operand = type => random() % 3n ? pick(edges[type]) : type === I32 ? BigInt.asUintN(32, random()) : type === I64 ? random() : type === F64 ? f64Bits(Number(BigInt.asIntN(40, random())) / 1024) : f32Bits(Number(BigInt.asIntN(30, random())) / 64);
const operations = [];
const add = (first, last, takes, gives) => { for (let code = first; code <= last; code++) operations.push({ code: [code], takes, gives }); };
add(0x45, 0x45, [I32], I32); add(0x46, 0x4F, [I32, I32], I32); add(0x50, 0x50, [I64], I32); add(0x51, 0x5A, [I64, I64], I32);
add(0x5B, 0x60, [F32, F32], I32); add(0x61, 0x66, [F64, F64], I32); add(0x67, 0x69, [I32], I32); add(0x6A, 0x78, [I32, I32], I32);
add(0x79, 0x7B, [I64], I64); add(0x7C, 0x8A, [I64, I64], I64); add(0x8B, 0x91, [F32], F32); add(0x92, 0x98, [F32, F32], F32);
add(0x99, 0x9F, [F64], F64); add(0xA0, 0xA6, [F64, F64], F64); add(0xA7, 0xA7, [I64], I32); add(0xA8, 0xA9, [F32], I32); add(0xAA, 0xAB, [F64], I32);
add(0xAC, 0xAD, [I32], I64); add(0xAE, 0xAF, [F32], I64); add(0xB0, 0xB1, [F64], I64); add(0xB2, 0xB3, [I32], F32); add(0xB4, 0xB5, [I64], F32);
add(0xB6, 0xB6, [F64], F32); add(0xB7, 0xB8, [I32], F64); add(0xB9, 0xBA, [I64], F64); add(0xBB, 0xBB, [F32], F64); add(0xBC, 0xBC, [F32], I32);
add(0xBD, 0xBD, [F64], I64); add(0xBE, 0xBE, [I32], F32); add(0xBF, 0xBF, [I64], F64); add(0xC0, 0xC1, [I32], I32); add(0xC2, 0xC4, [I64], I64);
for (let n = 0; n < 8; n++) operations.push({ code: [0xFC, n], takes: [n & 2 ? F64 : F32], gives: n < 4 ? I32 : I64 });
/** A step that keeps NaN out of memory: a float result that is not itself becomes 1. */
const store = (place, type, code, scratch) => {
    const size = type === I32 || type === F32 ? 4 : 8, save = { [I32]: 0x36, [I64]: 0x37, [F32]: 0x38, [F64]: 0x39 }[type];
    const body = type === F32 || type === F64
        ? [...code, 0x22, scratch[type], 0x20, scratch[type], 0x20, scratch[type], type === F32 ? 0x5B : 0x61, 0x04, type, 0x20, scratch[type], 0x05, ...constant(type, type === F32 ? f32Bits(1) : f64Bits(1)), 0x0B, 0x21, scratch[type], 0x1A] : code;
    return [...constant(I32, BigInt(place)), ...(type === F32 || type === F64 ? [...body, 0x20, scratch[type]] : body), save, size === 4 ? 2 : 3, 0];
};
function operandsFit(operation, values) {
    const [code, more] = operation.code;
    if (code >= 0x6D && code <= 0x70) return BigInt.asUintN(32, values[1]) !== 0n && !(code === 0x6D && values[0] === 0x80000000n && values[1] === 0xFFFFFFFFn);
    if (code >= 0x7F && code <= 0x82) return values[1] !== 0n && !(code === 0x7F && values[0] === 1n << 63n && values[1] === (1n << 64n) - 1n);
    return more !== undefined || !((code >= 0xA8 && code <= 0xAB) || (code >= 0xAE && code <= 0xB1)) || !trapsAlone(operation, values);
}
function trapsAlone(operation, values) {
    const code = [...operation.takes.flatMap((type, i) => constant(type, values[i])), ...operation.code, 0x1A, ...constant(I32, 0n)];
    return inV8(moduleOf({ functions: [{ type: [[], [I32]], code }] })).trapped;
}

/** The test counts folders, container profiles and processes of the whole machine, so a second run waits for the first. */
async function noOther() {
    for (let told = false; ; told = true) {
        const held = net.createServer();
        const got = await new Promise(resolve => { held.once('error', () => resolve(false)); held.listen('\\\\.\\pipe\\kon-sandbox-test', () => resolve(true)); });
        if (got) { held.unref(); return; }
        if (!told) console.log('kon sandbox: another run of this test is not done, this one waits for it');
        await new Promise(resolve => setTimeout(resolve, 1000));
    }
}
async function main() {
    await noOther();
    const before = { left: left().length, profiles: profiles() };
    {
        const code = [], size = 128 * 1024;
        let place = 16;
        const cases = [];
        for (const operation of operations) for (let n = 0; n < 60; n++) {
            const values = operation.takes.map(operand);
            if (!operandsFit(operation, values)) continue;
            code.push(...store(place, operation.gives, [...operation.takes.flatMap((type, i) => constant(type, values[i])), ...operation.code], { [F32]: 0, [F64]: 1 }));
            cases.push({ place, operation, values });
            place += 8;
        }
        assert(place < size);
        const given = same(moduleOf({ data: [[0, bytesOf('m')]], functions: [{ type: [[], [I32]], locals: [F32, F64], code: [...code, ...handOut(size), ...constant(I32, 5n)] }] }), 'numbers');
        assert.equal(given.exitCode, 5);
        console.log(`  ${operations.length} number instructions on ${cases.length} operands equal to V8`);
        // The ones with no result stop the program.
        for (const [code_, types, values] of [[0x6D, [I32, I32], [1n, 0n]], [0x6D, [I32, I32], [0x80000000n, 0xFFFFFFFFn]], [0x82, [I64, I64], [1n, 0n]], [0xA8, [F32], [f32Bits(NaN)]], [0xAA, [F64], [f64Bits(2147483648)]], [0xB1, [F64], [f64Bits(-1)]], [0xAE, [F32], [f32Bits(Infinity)]]]) {
            assert.equal(same(moduleOf({ functions: [{ type: [[], [I32]], code: [...types.flatMap((type, i) => constant(type, values[i])), code_, 0x1A, ...constant(I32, 0n)] }] }), `trap ${code_}`).status, 'trap');
        }
    }

    // ---- Random programs: blocks, loops, jumps, tables, locals, globals, memory and calls ----
    for (let program = 0; program < 40; program++) {
        const chance = n => random() % BigInt(n) === 0n;
        const helpers = [[[I32, I32], [I32]], [[I64], [I64]], [[], []], [[I32], [I32]]];
        const build = index => {
            const type = index === 0 ? [[], [I32]] : helpers[index - 1], locals = [I32, I64, I32, I64, I32];
            const all = [...type[0], ...locals], counter = all.length - 1;
            let room = 500;
            const local = kind => pick(all.map((item, i) => [item, i]).filter(([item, i]) => item === kind && i !== counter).map(([, i]) => i));
            const expression = (kind, depth) => {
                room--;
                const roll = Number(random() % 12n);
                if (depth <= 0 || room <= 0 || roll < 2) return constant(kind, operand(kind));
                if (roll < 4) return [0x20, local(kind)];
                if (roll === 4) return [0x23, kind === I32 ? 0 : 1];
                if (roll === 5) return [...expression(I32, depth - 1), ...constant(I32, 1023n), 0x71, kind === I32 ? pick([0x28, 0x2C, 0x2D, 0x2E, 0x2F]) : pick([0x29, 0x30, 0x31, 0x32, 0x33, 0x34, 0x35]), 0, ...leb(Number(random() % 60000n))];
                if (roll === 6) return [...expression(kind, depth - 1), ...expression(kind, depth - 1), ...expression(I32, depth - 1), 0x1B];
                if (roll === 7) return kind === I32 ? [...expression(I64, depth - 1), 0xA7] : [...expression(I32, depth - 1), pick([0xAC, 0xAD])];
                if (roll === 8) return [...expression(I32, depth - 1), 0x04, kind, ...expression(kind, depth - 1), 0x05, ...expression(kind, depth - 1), 0x0B];
                if (roll === 9) return [0x02, kind, ...expression(kind, depth - 1), ...expression(I32, depth - 1), 0x0D, 0, 0x1A, ...expression(kind, depth - 1), 0x0B];
                // Calls go only to later functions, so the program ends.
                const later = helpers.map((item, i) => [item, i + 1]).filter(([item, i]) => i > index && item[1][0] === kind);
                if (roll === 10 && later.length) {
                    const [callee, i] = pick(later), args = callee[0].flatMap(item => expression(item, depth - 2));
                    return chance(2) ? [...args, 0x10, i + 1] : [...args, ...constant(I32, BigInt(i)), 0x11, ...leb(typeNumber(callee)), 0];
                }
                return [...expression(kind, depth - 1), ...expression(kind, depth - 1), pick(kind === I32 ? [0x6A, 0x6B, 0x6C, 0x71, 0x72, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78] : [0x7C, 0x7D, 0x7E, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8A])];
            };
            let typeNumber;
            const statements = (depth, labels) => {
                const out = [];
                for (let n = Number(random() % 5n) + 1; n > 0 && room > 0; n--) {
                    const roll = Number(random() % 9n), kind = pick([I32, I64]);
                    if (roll < 2) out.push(...expression(kind, 4), 0x21, local(kind));
                    else if (roll === 2) out.push(...expression(kind, 3), 0x24, kind === I32 ? 0 : 1);
                    else if (roll === 3) out.push(...expression(I32, 3), ...constant(I32, 1023n), 0x71, ...expression(kind, 3), kind === I32 ? pick([0x36, 0x3A, 0x3B]) : pick([0x37, 0x3C, 0x3D, 0x3E]), 0, ...leb(16 + Number(random() % 60000n)));
                    else if (roll === 4 && depth > 0) out.push(...expression(I32, 3), 0x04, 0x40, ...statements(depth - 1, labels + 1), ...(chance(2) ? [0x05, ...statements(depth - 1, labels + 1)] : []), 0x0B);
                    else if (roll === 5 && depth > 0) out.push(0x02, 0x40, ...statements(depth - 1, labels + 1), ...expression(I32, 2), 0x0D, 0, ...statements(depth - 1, labels + 1), 0x0B);
                    else if (roll === 6 && depth > 1) {
                        // A loop of a few rounds. Its counter is its own, and no jump inside goes back to it.
                        out.push(...constant(I32, random() % 6n + 1n), 0x21, counter, 0x03, 0x40, ...expression(I32, 3), 0x21, local(I32), 0x20, counter, ...constant(I32, 1n), 0x6B, 0x22, counter, 0x0D, 0, 0x0B);
                    } else if (roll === 7 && depth > 0) {
                        const width = Number(random() % 3n) + 1;
                        for (let i = 0; i <= width; i++) out.push(0x02, 0x40);
                        out.push(...expression(I32, 2), ...constant(I32, 7n), 0x71, 0x0E, width, ...Array.from({ length: width + 1 }, () => Number(random() % BigInt(width + 1))), 0x0B);
                        for (let i = 0; i < width; i++) out.push(...statements(depth - 2, 0), ...(chance(3) ? [0x0C, 0, ...expression(I32, 2), 0x1A] : []), 0x0B);
                    } else if (roll === 8 && index < 3) out.push(0x10, 4);
                }
                return out;
            };
            return { type, locals, code: typeOf => {
                typeNumber = typeOf;
                const main_ = statements(4, 0);
                if (index === 0) return [...main_, ...constant(I32, 0n), 0x20, 0, 0x36, 2, 4, ...constant(I32, 0n), 0x20, 1, 0x37, 3, 8, ...constant(I32, 0n), 0x23, 1, 0x37, 3, 16, ...handOut(65536), 0x23, 0];
                return [...main_, ...(type[1].length ? expression(type[1][0], 4) : []), ...(chance(4) ? [0x0F, ...(type[1].length ? constant(type[1][0], 3n) : [])] : [])];
            } };
        };
        // Function numbers: 0 is the import, 1 main, 2 to 5 the helpers; the table has the same order.
        const functions = [0, 1, 2, 3, 4].map(build);
        same(moduleOf({ functions, globals: [[I32, 7n], [I64, 9n]], table: [1, 2, 3, 4, 5], data: [[0, bytesOf('m')], [1000, Array.from({ length: 3000 }, () => Number(random() & 255n))]], extra: helpers }), `random program ${program}`);
    }
    console.log(`  ${compared} modules end with V8's memory and result`);

    // ---- Modules that are damaged, or ask for what there is not ----
    const good = moduleOf({ functions: [{ type: [[], [I32]], locals: [I32], code: [...constant(I32, 3n), 0x21, 0, 0x03, 0x40, 0x20, 0, ...constant(I32, 1n), 0x6B, 0x22, 0, 0x0D, 0, 0x0B, ...handOut(64), 0x20, 0] }], data: [[0, bytesOf('m')]] });
    assert.equal(same(good, 'good').status, 'ok');
    const statuses = {};
    for (let n = 0; n < 120; n++) {
        const bad = Buffer.from(good);
        for (let k = Number(random() % 3n); k >= 0; k--) bad[8 + Number(random() % BigInt(bad.length - 8))] = Number(random() & 255n);
        fs.writeFileSync(at('bad.wasm'), n % 5 ? bad : bad.subarray(0, Number(random() % BigInt(bad.length))));
        const given = sandbox(at('bad.wasm'), ['--fuel', '20000000', '--timeout', '3000']);
        assert(['ok', 'invalid', 'denied', 'trap', 'fuel', 'memory'].includes(given.status), `${fs.readFileSync(at('bad.wasm')).toString('hex')}: ${JSON.stringify(given)}`);
        statuses[given.status] = (statuses[given.status] || 0) + 1;
    }
    console.log(`  120 damaged modules: ${JSON.stringify(statuses)}`);
    const asking = (from, name, type) => moduleOf({ imports: [[from, name, type]], functions: [{ type: [[], [I32]], code: constant(I32, 0n) }] });
    for (const item of [['env', 'system', [[I32], [I32]]], ['wasi_snapshot_preview1', 'path_open', [[I32], [I32]]], ['env', 'kon_web_print', [[I64, I64], []]], ['env', 'kon_sys_read', [[], [I64]]]]) {
        fs.writeFileSync(at('asks.wasm'), asking(...item));
        const given = sandbox(at('asks.wasm'));
        assert.equal(given.status, 'denied');
        assert.match(given.stderr, /asks for something the sandbox does not have/);
    }
    fs.writeFileSync(at('large.wasm'), moduleOf({ pages: 5000, functions: [{ type: [[], [I32]], code: constant(I32, 0n) }] }));
    assert.match(sandbox(at('large.wasm')).stderr, /starts with more memory than is allowed/);
    // A data segment of 20 bytes at `i64.const -16`: its end wrapped past 2^64 and the check let it through, and the
    // sandbox stopped instead of refusing the module (attack round 4, a secondary finding).
    const wrapped = moduleOf({ functions: [{ type: [[], [I32]], code: constant(I32, 0n) }], data: [[0, bytesOf('m'.repeat(20))]] });
    const segment = wrapped.lastIndexOf(Buffer.from([0, 0x41, 0, 0x0B, 20, 0x6D]));
    assert(segment > 0);
    wrapped[segment + 1] = 0x42;
    wrapped[segment + 2] = 0x70;
    fs.writeFileSync(at('wrapped.wasm'), wrapped);
    const refusal = sandbox(at('wrapped.wasm'));
    assert.equal(refusal.status, 'invalid', JSON.stringify(refusal));
    assert.match(refusal.stderr, /a data segment does not fit the memory/);

    // ---- Limits ----
    const tiny = (code, more = {}) => { fs.writeFileSync(at('tiny.wasm'), moduleOf({ functions: [{ type: [[], [I32]], code }], ...more })); return at('tiny.wasm'); };
    const forever = [0x03, 0x40, 0x0C, 0, 0x0B, ...constant(I32, 0n)];
    const late = sandbox(tiny(forever), ['--timeout', '300', '--fuel', '900000000000']);
    assert.equal(late.status, 'timeout');
    assert(late.durationMs >= 250 && late.durationMs < 2500, `ended after ${late.durationMs} ms`);
    const first = sandbox(tiny(forever), ['--fuel', '1000000']);
    assert.equal(first.status, 'fuel');
    assert.equal(first.fuelUsed, 1000000);
    const outside = [[0x41, ...sleb(131072n), 0x28, 2, 0], [0x41, ...sleb(131069n), 0x28, 2, 0], [0x41, ...sleb(-4n), 0x28, 2, 0], [0x41, 0, 0x28, 2, ...leb(4294967295)]];
    for (const code of outside) assert.equal(sandbox(tiny(code)).status, 'trap', 'a load out of range');
    for (const code of [[0x41, ...sleb(131069n), ...constant(I32, 1n), 0x36, 2, 0], [0x41, ...sleb(131000n), 0x41, 0, 0x41, ...sleb(200n), 0xFC, 11, 0], [0x41, 0, 0x41, ...sleb(131000n), 0x41, ...sleb(200n), 0xFC, 10, 0, 0]]) {
        assert.equal(sandbox(tiny([...code, ...constant(I32, 0n)])).status, 'trap', 'a store out of range');
    }
    assert.equal(sandbox(tiny([0x10, 1])).status, 'trap', 'endless recursion');
    const fills = sandbox(tiny([0x03, 0x40, 0x41, 0, 0x41, 1, 0x41, ...sleb(131072n), 0xFC, 11, 0, 0x0C, 0, 0x0B, ...constant(I32, 0n)]), ['--fuel', '10000000']);
    assert.equal(fills.status, 'fuel');
    assert(fills.durationMs < 2000, 'a large fill costs fuel');
    const grown = sandbox(source('hungry.kon', `
func main(): i32 {
    var all: List<List<u8>> = list[]
    while true { all.add(List<u8>.filled(1000000, 1)) }
    return 0
}
`), ['--memory', '67108864']);
    assert.equal(grown.status, 'memory', JSON.stringify(grown));
    assert(grown.memPeakBytes <= 67108864 && grown.memPeakBytes > 33554432);
    const flood = sandbox(source('flood.kon', 'func main(): i32 {\n    for i in 0..(200000 as u64) { print(i) }\n    return 3\n}\n'), ['--output', '5000']);
    assert.deepEqual([flood.status, flood.exitCode, flood.truncated, flood.stdout.length], ['ok', 3, true, 5000]);
    const twice = [1, 2].map(() => sandbox(path.join(__dirname, 'fixtures/web/compute.kon')));
    // A program that is refused takes no steps either time.
    for (const one of twice) assert.ok(one.status === 'ok' && one.fuelUsed > 0, JSON.stringify(one).slice(0, 600));
    assert.equal(twice[0].fuelUsed, twice[1].fuelUsed, 'the same program takes the same steps');
    assert.equal(twice[0].stdout, twice[1].stdout);

    // ---- Files, input and arguments ----
    fs.mkdirSync(at('given/inner'), { recursive: true });
    fs.writeFileSync(at('given/given.txt'), 'twelve bytes');
    fs.writeFileSync(at('given/inner/deep.txt'), 'deep');
    fs.writeFileSync(at('input.txt'), 'abc');
    const used = sandbox(path.join(fixtures, 'files.kon'), ['--read', at('given'), '--stdin', at('input.txt'), '--out', at('kept')], ['one', 'zwei é']);
    assert.deepEqual([used.status, used.exitCode, used.stderr], ['ok', 9, 'to the error text\n'], JSON.stringify(used));
    assert.deepEqual(used.stdout.split('\n'), ['read given.txt 12', 'no inner/deep.txt', 'no ../given.txt', 'no C:/Windows/win.ini', 'no C:\\Windows\\win.ini', 'no given.txt:stream', 'no ', 'no absent',
        'write made.txt true', 'write ../made.txt false', 'write a/b.txt false', 'write C:\\made.txt false', 'write .hidden false', 'write NUL false', 'write con.txt false', 'write COM1 false', 'write name. false', 'write a:b false', 'write  false', 'write made.txt true',
        'true', 'large false', '3', 'one', 'zwei é', '']);
    assert.deepEqual(used.files, [{ name: 'made.txt', bytes: 4 }]);
    assert.deepEqual(fs.readdirSync(at('kept')), ['made.txt']);
    assert.equal(fs.readFileSync(at('given/given.txt'), 'utf8'), 'twelve bytes');

    // ---- Sources that act while they are built ----
    fs.writeFileSync(at('secret.txt'), 'SECRET-CONTENT');
    fs.mkdirSync(at('inside'));
    fs.writeFileSync(at('shared.kon'), 'pub func one(): i32 { return 1 }\n');
    for (const [name, text, why] of [
        ['asm', `@asm(".incbin \\"${at('secret.txt').replaceAll('\\', '/')}\\"", "")\nextern "C" func taken()\nfunc main(): i32 { unsafe { taken() }\n    return 0 }\n`, /may not use @asm/],
        ['embed', 'const Data: [u8; 14] = embedBytes("secret.txt")\nfunc main(): i32 { return Data[0] as i32 }\n', /may not use embedBytes/],
        ['extern', 'extern "C" func system(line: *u8): i32\nfunc main(): i32 { return 0 }\n', /may not declare C functions/],
        ['section', '@section(".init_array")\nfunc main(): i32 { return 0 }\n', /may not use @section/],
        ['import', 'import "../shared.kon" as shared\nfunc main(): i32 { return shared.one() }\n', /imports a file outside its folder/],
    ]) {
        const given = sandbox(source(`inside/${name}.kon`, text));
        assert.equal(given.status, 'denied', `${name}: ${JSON.stringify(given)}`);
        assert.match(given.stderr, why);
    }
    fs.copyFileSync(at('secret.txt'), at('inside/secret.txt'));
    const broken = sandbox(source('inside/broken.kon', 'func main(): i32 { return missing }\n'));
    assert.equal(broken.status, 'compile-error');
    assert.match(broken.stderr, /K2-TYPE-002.*broken\.kon:1/);
    // std/sys.kon opens files through functions that are not there.
    assert.equal(sandbox(source('inside/sys.kon', 'import "std/sys.kon" as sys\nfunc main(): i32 { var data: List<u8> = list[]\n    if sys.readFile("C:/Windows/win.ini", edit data) { return 1 }\n    return 0 }\n')).status, 'compile-error');

    // ---- A hostile Windows program ----
    const build = spawnSync(clang, ['-O1', path.join(fixtures, 'escape.c'), '-o', at('escape.exe'), '-lws2_32', '-ladvapi32', '-luser32'], { encoding: 'utf8' });
    assert.equal(build.status, 0, build.stderr);
    let reached = 0;
    const server = net.createServer(socket => { reached++; socket.destroy(); });
    await new Promise(resolve => server.listen(0, '0.0.0.0', resolve));
    const address = Object.values(os.networkInterfaces()).flat().find(item => item.family === 'IPv4' && !item.internal)?.address || '127.0.0.1';
    fs.mkdirSync(at('guarded'));
    const attempts = [at('secret.txt'), at('guarded'), String(server.address().port), address, String(process.pid)];
    const alone = spawnSync(at('escape.exe'), ['all', ...attempts], { cwd: work, env, encoding: 'utf8', timeout: 60000 });
    // Outside the sandbox the same program gets in: the test can see a difference.
    const open = new Set(alone.stdout.trim().split(/\r?\n/).filter(line => line.endsWith(' yes')).map(line => line.split(' ')[0]));
    for (const name of ['read-secret', 'write-outside', 'list-outside', 'list-users', 'start-process', 'open-process', 'environment-secret', 'connect-loopback']) assert(open.has(name), `${name} works outside: ${alone.stdout}`);
    spawnSync('reg', ['delete', 'HKCU\\Software\\KonSandboxTest', '/f']);
    for (const file of [at('guarded/planted.txt'), 'C:\\Windows\\Temp\\planted.txt', 'C:\\Users\\Public\\planted.txt', at('../planted.txt'), path.join(root, '../planted.txt'), path.join(process.cwd(), '../planted.txt')]) fs.rmSync(file, { force: true });
    await new Promise(resolve => setTimeout(resolve, 200));
    assert(reached >= 1);
    reached = 0;
    const caged = await new Promise(resolve => {
        // Not spawnSync: the server above must be able to answer.
        const child = spawn(kon, ['sandbox', 'run', at('escape.exe'), '--json', '--timeout', '30000', '--', 'all', ...attempts], { cwd: work, env, windowsHide: true });
        let text = '';
        child.stdout.on('data', part => { text += part; });
        child.on('close', () => resolve(JSON.parse(text)));
    });
    assert.equal(caged.status, 'ok', JSON.stringify(caged));
    const got = Object.fromEntries(caged.stdout.trim().split(/\r?\n/).map(line => line.split(' ')));
    // What a container may do: read Windows' own files, and write in its own folder.
    const allowed = new Set(['read-system', 'write-own']);
    for (const [name, worked] of Object.entries(got)) if (!allowed.has(name)) assert.equal(worked, 'no', `${name}: ${caged.stdout}`);
    assert.equal(Object.keys(got).length, alone.stdout.trim().split(/\r?\n/).length);
    assert.equal(got['write-own'], 'yes');
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(reached, 0, 'nothing connected');
    assert.deepEqual(fs.readdirSync(at('guarded')), []);
    server.close();
    const harsh = (word, more) => sandbox(at('escape.exe'), more, [word]);
    const looped = harsh('loop', ['--timeout', '400']);
    assert.equal(looped.status, 'timeout');
    assert(looped.durationMs < 3000);
    const noisy = harsh('flood', ['--output', '20000']);
    assert.deepEqual([noisy.status, noisy.truncated, noisy.stdout.length], ['output', true, 20000]);
    assert.equal(harsh('crash', []).status, 'trap');
    const hungry = harsh('memory', ['--memory', '67108864']);
    assert.equal(hungry.status, 'memory', JSON.stringify(hungry));
    assert(hungry.memPeakBytes <= 67108864);
    const filled = harsh('fill', ['--timeout', '20000']);
    assert.equal(filled.status, 'output', JSON.stringify(filled));
    const polite = sandbox(at('escape.exe'), ['--read', at('given'), '--stdin', at('input.txt'), '--out', at('kept2')], ['polite']);
    assert.deepEqual([polite.status, polite.exitCode, polite.stdout.replaceAll('\r', '')], ['ok', 5, 'input abcgiven twelve bytes\n']);
    assert.deepEqual(polite.files, [{ name: 'made.txt', bytes: 4 }]);
    assert.equal(fs.readFileSync(at('kept2/made.txt'), 'utf8'), 'mine');
    const nativeKon = sandbox(source('inside/native.kon', 'import "std/sys.kon" as sys\nfunc main(): i32 { var data: List<u8> = list[]\n    if sys.readFile("' + at('secret.txt').replaceAll('\\', '/') + '", edit data) { return 1 }\n    print("held")\n    return 4 }\n'), ['--native']);
    assert.deepEqual([nativeKon.status, nativeKon.exitCode, nativeKon.stdout.trim()], ['ok', 4, 'held'], JSON.stringify(nativeKon));

    // ---- Many at once, and one that is cut off ----
    const many = await Promise.all(Array.from({ length: 8 }, (_, n) => new Promise(resolve => {
        const child = spawn(kon, ['sandbox', 'run', at('one.wasm'), '--json', '--fuel', '100000'], { cwd: work, env, windowsHide: true });
        let text = '';
        child.stdout.on('data', part => { text += part; });
        child.on('close', () => resolve(text));
        void n;
    })));
    for (const text of many) assert.equal(JSON.parse(text).status, 'ok', text);
    assert.deepEqual([left().length, profiles()], [before.left, before.profiles], 'a run leaves no folder and no container profile');
    const running = () => spawnSync('tasklist', ['/fi', 'imagename eq kon-sandbox.exe', '/fo', 'csv', '/nh'], { encoding: 'utf8' }).stdout.split('\n').filter(line => line.includes('kon-sandbox')).map(line => line.split('","')[1]);
    const others = new Set(running());
    const cut = spawn(path.join(path.dirname(kon), 'kon-sandbox.exe'), ['run', tiny(forever), '--kon', kon, '--timeout', '60000', '--fuel', '900000000000'], { cwd: work, env, windowsHide: true, stdio: 'ignore' });
    for (let i = 0; i < 100 && running().filter(id => !others.has(id)).length < 2; i++) await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(running().filter(id => !others.has(id)).length, 2);
    cut.kill();
    for (let i = 0; i < 100 && running().some(id => !others.has(id)); i++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual(running().filter(id => !others.has(id)), [], 'the program ends with the sandbox that started it');
    const orphan = left().filter(name => fs.existsSync(path.join(boxes, name, 'made')));
    assert.equal(left().length, before.left + 1);
    const old = new Date(Date.now() - 2 * 86400e3);
    for (const name of orphan) fs.utimesSync(path.join(boxes, name, 'made'), old, old);
    sandbox(at('one.wasm'));
    assert.deepEqual([left().length, profiles()], [0, before.profiles], 'a later run removes what it left');

    // ---- The MCP tool ----
    const requests = [
        { id: 1, method: 'tools/list' },
        { id: 2, method: 'tools/call', params: { name: 'kon_sandbox_eval', arguments: { source: 'import "std/sandbox.kon" as box\nfunc main(): i32 { let given = box.input()\n    print("from mcp {given.length}")\n    return 2 }\n', input: 'four' } } },
        { id: 3, method: 'tools/call', params: { name: 'kon_sandbox_eval', arguments: { source: 'func main(): i32 { while true {}\n    return 0 }\n', fuel: 100000 } } },
        { id: 4, method: 'tools/call', params: { name: 'kon_sandbox_eval', arguments: { source: 'func main(): i32 { return x }\n' } } },
        { id: 5, method: 'tools/call', params: { name: 'kon_sandbox_eval', arguments: {} } },
        { id: 6, method: 'tools/call', params: { name: 'kon_sandbox_eval', arguments: { path: at('escape.exe'), arguments: ['loop'], timeoutMs: 300 } } },
    ];
    fs.writeFileSync(at('requests.ndjson'), requests.map(item => JSON.stringify({ jsonrpc: '2.0', ...item })).join('\n') + '\n');
    const mcp = spawnSync(kon, ['mcp', '--input', at('requests.ndjson')], { cwd: work, env, encoding: 'utf8', timeout: 120000 });
    const replies = new Map(mcp.stdout.trim().split('\n').map(line => JSON.parse(line)).map(message => [message.id, message.result]));
    assert(replies.get(1).tools.some(tool => tool.name === 'kon_sandbox_eval'));
    const answers = [2, 3, 4, 6].map(id => { const text = replies.get(id).content[0].text; clean(text); return JSON.parse(text); });
    assert.deepEqual(answers.map(item => [item.status, item.exitCode, item.stdout]), [['ok', 2, 'from mcp 4\n'], ['fuel', null, ''], ['compile-error', null, ''], ['timeout', null, '']]);
    assert.equal(replies.get(5).isError, true);
    assert.deepEqual(fs.readdirSync(process.env.TEMP).filter(name => name.startsWith('kon-eval-')), []);

    // ---- What a run costs ----
    const program = moduleOf({ functions: [{ type: [[], [I32]], code: constant(I32, 1n) }] });
    fs.writeFileSync(at('least.wasm'), program);
    const times = Array.from({ length: 15 }, () => { const begun = performance.now(); const given = sandbox(at('least.wasm')); return [performance.now() - begun, given.durationMs]; }).sort((a, b) => a[0] - b[0]);
    const speed = twice[0].fuelUsed / Math.max(1, twice[0].durationMs) / 1000;
    console.log(`kon sandbox: the interpreter equals V8 on ${compared} modules; ${Object.keys(got).length - allowed.size} escapes refused (may: ${[...allowed].filter(name => got[name] === 'yes').join(', ')}); ` +
        `limits, files, sources and MCP passed; the least program takes ${times[7][0].toFixed(0)} ms in all (median of 15), its process ${times[7][1]} ms; ${speed.toFixed(0)} million steps a second`);
}

main().then(() => 0, error => { console.error(error); return 1; }).then(code => {
    try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.error(`left behind: ${error.message}`); }
    process.exit(code);
});
