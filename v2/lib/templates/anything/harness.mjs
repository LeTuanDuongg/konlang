// Answers calls to the original JavaScript functions of a pack, for `kon anything`: JSON-RPC 2.0, one request a line on
// standard input and one answer a line on standard output. Values are words (std/port_wire.kon), so no bit is lost.
// i64 and u64 are BigInt, bytes Uint8Array. A session is one request: the calls on one handle, answered together.
// usage: node harness.mjs PACK.json
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

class Outside extends Error {}
const view = new DataView(new ArrayBuffer(8));

function decode(kind, word) {
    if (/^[iu]64$/.test(kind)) return BigInt(word);
    if (/^[iu]/.test(kind)) return Number(word);
    if (kind === 'f64') { view.setBigUint64(0, BigInt(word)); return view.getFloat64(0); }
    if (kind === 'f32') { view.setUint32(0, Number(word)); return view.getFloat32(0); }
    if (kind === 'bool') return word === 'true';
    const data = Buffer.from(word.slice(2), 'hex');
    return kind === 'bytes' ? new Uint8Array(data) : data.toString('utf8');
}

function encode(kind, value) {
    if (kind === 'none') return 'ok';
    if (/^[iu]/.test(kind)) {
        const width = BigInt(kind.slice(1));
        if (typeof value === 'number' ? !Number.isSafeInteger(value) : typeof value !== 'bigint') throw new Outside(`${String(value)} is not ${kind}`);
        const whole = BigInt(value);
        const [low, high] = kind[0] === 'i' ? [-(1n << width - 1n), (1n << width - 1n) - 1n] : [0n, (1n << width) - 1n];
        if (whole < low || whole > high) throw new Outside(`${whole} does not fit ${kind}`);
        return String(whole);
    }
    if (kind === 'f64' || kind === 'f32') {
        if (typeof value !== 'number') throw new Outside(`${typeof value} is not ${kind}`);
        if (kind === 'f64') { view.setFloat64(0, value); return '0x' + view.getBigUint64(0).toString(16).padStart(16, '0'); }
        view.setFloat32(0, value);
        return '0x' + view.getUint32(0).toString(16).padStart(8, '0');
    }
    if (kind === 'bool') {
        if (typeof value !== 'boolean') throw new Outside(`${typeof value} is not bool`);
        return String(value);
    }
    if (kind === 'text') {
        if (typeof value !== 'string' || !value.isWellFormed()) throw new Outside(`${typeof value} is not text`);
        return 'x:' + Buffer.from(value, 'utf8').toString('hex');
    }
    if (!(value instanceof Uint8Array)) throw new Outside(`${typeof value} is not bytes`);
    return 'x:' + Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('hex');
}

const packPath = path.resolve(process.argv[2]);
const pack = JSON.parse(fs.readFileSync(packPath, 'utf8'));
// What the original prints must not mix with the answers.
for (const name of ['log', 'info', 'debug']) console[name] = console.error;
process.stdout.write = process.stderr.write.bind(process.stderr);
const original = await import(pathToFileURL(path.resolve(path.dirname(packPath), pack.original.module)).href);
const typeOf = parameter => typeof parameter === 'string' ? parameter : parameter.type;
const find = wanted => wanted.split('.').reduce((value, part) => value?.[part], original) ?? original.default?.[wanted];
const values = (item, words) => (item.parameters ?? []).map((kind, index) => decode(typeOf(kind), words[index]));
const attempt = (item, call) => {
    try { return call(); } catch (error) { if (!item.fails) throw error; return null; }
};
// The words between ";": those that open the handle, then each call's number and arguments. A class is made with new.
function runSession(words) {
    const steps = [[]];
    for (const word of words) if (word === ';') steps.push([]); else steps.at(-1).push(word);
    const { open, close } = pack.session;
    const target = find(open.original ?? open.name);
    const isClass = /^class\b/.test(Function.prototype.toString.call(target));
    const given = values(open, steps[0]);
    const handle = attempt(open, () => isClass ? new target(...given) : target(...given));
    if (handle === undefined || handle === null) return '!';
    const answers = ['ok'];
    for (const [number, ...rest] of steps.slice(1)) {
        const item = pack.functions[Number(number)];
        const value = attempt(item, () => handle[item.original ?? item.name](...values(item, rest)));
        answers.push((value === undefined || value === null) && item.result !== 'none' ? '!' : encode(item.result, value));
    }
    if (close) handle[close]();
    return answers.join('\t');
}
const functions = new Map((pack.session ? [] : pack.functions).map(item => {
    const wanted = item.original ?? item.name;
    const target = find(wanted);
    if (typeof target !== 'function') throw new Error(`${pack.original.module} has no function ${wanted}`);
    return [item.name, { target, parameters: item.parameters.map(typeOf), result: item.result }];
}));
const answers = [];
for (const line of fs.readFileSync(0, 'utf8').split('\n')) {
    if (!line) continue;
    const request = JSON.parse(line);
    const reply = { jsonrpc: '2.0', id: request.id };
    try {
        if (pack.session) {
            reply.result = runSession(request.params);
            answers.push(JSON.stringify(reply));
            continue;
        }
        const { target, parameters, result } = functions.get(request.method);
        const value = target(...parameters.map((kind, index) => decode(kind, request.params[index])));
        reply.result = value === undefined || value === null ? '!' : encode(result, value);
    } catch (error) {
        reply.error = { code: error instanceof Outside ? -32001 : -32000, message: `${error?.name}: ${error?.message}` };
    }
    answers.push(JSON.stringify(reply));
}
fs.writeSync(1, answers.join('\n') + '\n');
