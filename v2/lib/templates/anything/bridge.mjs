// Made by kon anything bridge: the Kon port of @NAME@ for Node, through the addon kon_node.node beside this file.
//   import { kon, shadow } from './@NAME@_kon.mjs';
//   kon.NAME(...)                              the port's result; null where it gives no value
//   const NAME = shadow('NAME', original)      the original's result, with the port run beside it
// i64 and u64 are BigInt, bytes Uint8Array. KON_SHADOW chooses what a shadowed function does: "diff" (as when unset)
// logs the calls on which the two differ, "record" logs every call, "off" runs the original alone, and "kon" gives the
// port's result without the original. The log is KON_SHADOW_LOG, or @NAME@_shadow.jsonl beside this file. It holds the
// calls' arguments: keep it private.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const functions = @FUNCTIONS@;
const here = path.dirname(fileURLToPath(import.meta.url));
const addon = createRequire(import.meta.url)('./kon_node.node');
const library = new Uint8Array(Buffer.from(path.join(here, '@NAME@.dll') + '\0', 'utf16le'));
const isData = kind => kind === 'bytes' || kind === 'text';

function putNumber(view, at, kind, value) {
    if (kind === 'f64') view.setFloat64(at, value, true);
    else if (kind === 'f32') view.setFloat32(at, value, true);
    else if (kind === 'bool') view.setBigUint64(at, value ? 1n : 0n, true);
    else {
        const whole = BigInt(value), width = Number(kind.slice(1));
        // One that does not fit its type is an error, not cut.
        if ((kind[0] === 'i' ? BigInt.asIntN(width, whole) : BigInt.asUintN(width, whole)) !== whole) throw new RangeError(`${whole} does not fit ${kind}`);
        view.setBigInt64(at, BigInt.asIntN(64, whole), true);
    }
}
function getNumber(view, kind) {
    switch (kind) {
        case 'f64': return view.getFloat64(0, true);
        case 'f32': return view.getFloat32(0, true);
        case 'bool': return view.getUint8(0) !== 0;
        case 'i64': return view.getBigInt64(0, true);
        case 'u64': return view.getBigUint64(0, true);
        case 'i32': return view.getInt32(0, true);
        case 'u32': return view.getUint32(0, true);
        case 'i16': return view.getInt16(0, true);
        case 'u16': return view.getUint16(0, true);
        case 'i8': return view.getInt8(0);
        default: return view.getUint8(0);
    }
}

function make(name, parameters, result) {
    const address = addon.find(library, new Uint8Array(Buffer.from(`kon_${name}_block\0`, 'utf8')));
    return (...given) => {
        if (given.length !== parameters.length) throw new TypeError(`${name} takes ${parameters.length} arguments`);
        const data = given.map((value, index) => parameters[index] === 'text' ? Buffer.from(value, 'utf8') : parameters[index] === 'bytes' ? value : null);
        const slots = parameters.reduce((sum, kind) => sum + (isData(kind) ? 2 : 1), 0);
        const block = new Uint8Array(slots * 8 + data.reduce((sum, value) => sum + (value ? value.length : 0), 0) || 8);
        const view = new DataView(block.buffer);
        let slot = 0, end = slots * 8;
        parameters.forEach((kind, index) => {
            if (!isData(kind)) { putNumber(view, slot++ * 8, kind, given[index]); return; }
            view.setBigUint64(slot++ * 8, BigInt(end), true);
            view.setBigUint64(slot++ * 8, BigInt(data[index].length), true);
            block.set(data[index], end);
            end += data[index].length;
        });
        let out = new Uint8Array(isData(result) ? 256 : 8);
        for (;;) {
            const given = Number(addon.call(address, block, out));
            if (given < 0) return null;
            if (!isData(result)) return getNumber(new DataView(out.buffer), result);
            if (given <= out.length) return result === 'text' ? Buffer.from(out.buffer, 0, given).toString('utf8') : out.slice(0, given);
            out = new Uint8Array(given);
        }
    };
}

export const kon = Object.fromEntries(Object.entries(functions).map(([name, [parameters, result]]) => [name, make(name, parameters, result)]));

const scratch = new DataView(new ArrayBuffer(8));
function word(kind, value) {
    if (value === null || value === undefined) return '!';
    if (kind === 'f64') { scratch.setFloat64(0, value); return '0x' + scratch.getBigUint64(0).toString(16).padStart(16, '0'); }
    if (kind === 'f32') { scratch.setFloat32(0, value); return '0x' + scratch.getUint32(0).toString(16).padStart(8, '0'); }
    if (isData(kind)) return 'x:' + Buffer.from(value, 'utf8').toString('hex');
    return String(value);
}
function log(entry) {
    fs.appendFileSync(process.env.KON_SHADOW_LOG || path.join(here, '@NAME@_shadow.jsonl'), JSON.stringify(entry) + '\n');
}

/** The original function with the port run beside it. A failure of the port or of the log never reaches the caller,
    except a Kon trap, which ends the process: pass `kon anything gate` before shadowing a program that matters. */
export function shadow(name, original) {
    const [parameters, result] = functions[name];
    return (...given) => {
        const mode = process.env.KON_SHADOW || 'diff';
        if (mode === 'kon') return kon[name](...given);
        if (mode === 'off') return original(...given);
        let words = null, value, raised, failed = false;
        try { words = parameters.map((kind, index) => word(kind, given[index])); } catch { /* not a call of these types */ }
        try { value = original(...given); } catch (error) { failed = true; raised = error; }
        if (words) {
            try {
                const wanted = failed ? '!' : word(result, value);
                const got = word(result, kon[name](...given));
                if (mode === 'record' || wanted !== got) log({ function: name, arguments: words, result: wanted, port: got, from: 'shadow' });
            } catch (error) {
                try { log({ function: name, arguments: words, result: '', port: `${error.name}: ${error.message}`, from: 'shadow' }); } catch { /* nowhere to log */ }
            }
        }
        if (failed) throw raised;
        return value;
    };
}
