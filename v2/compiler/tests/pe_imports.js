'use strict';
// Lists the DLLs and functions a Windows x86-64 image imports, and its TLS directory, from its own bytes
// (docs/v3/research/PURE_KON_RUNTIME.md §10). With --system-only it fails when any DLL is not one of Windows' own
// system DLLs, or is the UCRT or msvcrt.
//
// usage: node v2/compiler/tests/pe_imports.js IMAGE... [--system-only] [--quiet]
const fs = require('node:fs');

const SYSTEM = new Set(['kernel32.dll', 'ntdll.dll', 'user32.dll', 'shell32.dll', 'advapi32.dll', 'ws2_32.dll',
    'gdi32.dll', 'winmm.dll', 'ole32.dll', 'secur32.dll', 'crypt32.dll', 'bcrypt.dll', 'userenv.dll', 'kernelbase.dll']);

function read(file) {
    const b = fs.readFileSync(file);
    const nt = b.readUInt32LE(60);
    if (b.readUInt32LE(nt) !== 0x4550 || b.readUInt16LE(nt + 24) !== 0x20b) throw new Error(`${file}: not a PE32+ image`);
    const sections = [];
    const count = b.readUInt16LE(nt + 6);
    const first = nt + 24 + b.readUInt16LE(nt + 20);
    for (let i = 0; i < count; i++) {
        const at = first + i * 40;
        sections.push({ name: b.toString('latin1', at, at + 8).replace(/\0+$/, ''), virtualSize: b.readUInt32LE(at + 8),
            rva: b.readUInt32LE(at + 12), rawSize: b.readUInt32LE(at + 16), raw: b.readUInt32LE(at + 20) });
    }
    const offset = rva => {
        for (const s of sections) if (rva >= s.rva && rva < s.rva + Math.max(s.virtualSize, s.rawSize)) return s.raw + rva - s.rva;
        throw new Error(`${file}: address ${rva.toString(16)} is in no section`);
    };
    const cstring = at => b.toString('latin1', at, b.indexOf(0, at));
    const dir = n => ({ rva: b.readUInt32LE(nt + 24 + 112 + n * 8), size: b.readUInt32LE(nt + 24 + 116 + n * 8) });
    const imports = [];
    const imp = dir(1);
    if (imp.rva) {
        for (let at = offset(imp.rva); ; at += 20) {
            const lookup = b.readUInt32LE(at);
            const name = b.readUInt32LE(at + 12);
            if (!lookup && !name) break;
            const functions = [];
            for (let p = offset(lookup || b.readUInt32LE(at + 16)); ; p += 8) {
                const entry = b.readBigUInt64LE(p);
                if (entry === 0n) break;
                if (entry >> 63n) functions.push(`#${Number(entry & 0xffffn)}`);
                else functions.push(cstring(offset(Number(entry)) + 2));
            }
            imports.push({ dll: cstring(offset(name)), functions });
        }
    }
    const tls = dir(9);
    let threads = null;
    if (tls.rva) {
        const at = offset(tls.rva);
        const base = b.readBigUInt64LE(nt + 24 + 24);
        threads = { start: b.readBigUInt64LE(at) - base, end: b.readBigUInt64LE(at + 8) - base, index: b.readBigUInt64LE(at + 16) - base,
            callbacks: b.readBigUInt64LE(at + 24) - base, zeroFill: b.readUInt32LE(at + 32), characteristics: b.readUInt32LE(at + 36) };
    }
    return { file, sections, imports, threads };
}

if (require.main === module) {
    const args = process.argv.slice(2);
    const systemOnly = args.includes('--system-only');
    const quiet = args.includes('--quiet');
    let bad = 0;
    for (const file of args.filter(a => !a.startsWith('--'))) {
        const image = read(file);
        if (!quiet) {
            console.log(file);
            for (const s of image.sections) console.log(`  section ${s.name.padEnd(8)} rva ${s.rva.toString(16)} size ${s.virtualSize} stored ${s.rawSize}`);
            if (image.threads) console.log(`  tls ${JSON.stringify(image.threads, (k, v) => typeof v === 'bigint' ? `0x${v.toString(16)}` : v)}`);
            for (const i of image.imports) console.log(`  ${i.dll}: ${i.functions.length} ${i.functions.join(' ')}`);
        }
        for (const i of image.imports) {
            if (!SYSTEM.has(i.dll.toLowerCase())) {
                console.log(`${file}: imports from ${i.dll}, which is not a system DLL`);
                bad++;
            }
        }
    }
    if (systemOnly && bad) process.exit(1);
}
module.exports = { read, SYSTEM };
