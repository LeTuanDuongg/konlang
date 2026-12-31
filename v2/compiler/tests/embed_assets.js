'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { gzipSync } = require('node:zlib');
const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
const work = fs.mkdtempSync(path.join(__dirname, '../../../target/h6-'));
const root = path.join(work, 'project');
const at = name => path.join(root, name);
const asset = at('asset.bin');
const main = at('main.kon');
const exe = at(process.platform === 'win32' ? 'program.exe' : 'program');
const sample = Buffer.from([0, 255, 128, 42]);
const marker = Buffer.from(Array.from({ length: 64 }, (_, i) => (i * 59 + 128) & 255));

function run(program, args) {
    const result = spawnSync(program, args, {
        cwd: work, env: { ...process.env, KON_CC: clang }, encoding: 'utf8', timeout: 60000, windowsHide: true,
    });
    assert.ifError(result.error);
    return { code: result.status, message: result.stdout + result.stderr };
}
function ok(program, args) {
    const result = run(program, args);
    assert.equal(result.code, 0, result.message);
}
function reject(expression) {
    fs.writeFileSync(main, 'func main(): i32 {\n    let bytes = ' + expression + '\n    return 0\n}\n');
    const result = run(kon, ['check', main]);
    assert.notEqual(result.code, 0, result.message);
    assert.match(result.message, /K2-CONST-001: .*main\.kon:2:28/);
}
try {
    fs.mkdirSync(root);
    fs.mkdirSync(at('modules'));
    fs.writeFileSync(asset, sample);
    fs.writeFileSync(at('modules/data.kon'), 'pub const Data: [u8; 4] = embedBytes("asset.bin")\n');
    fs.writeFileSync(main, 'import "modules/data.kon" as data\n' + [
        'const func baked(): u8 {',
        '    let bytes = data.Data',
        '    return bytes[2]',
        '}',
        'const Middle: u8 = baked()',
        'func main(): i32 {',
        '    let bytes = data.Data',
        '    if bytes[0] != (0 as u8) || bytes[1] != (255 as u8) || Middle != (128 as u8) || bytes[3] != (42 as u8) { return 1 }',
        '    return 0',
        '}',
    ].join('\n') + '\n');
    for (const flags of [[], ['--release']]) {
        fs.writeFileSync(asset, sample);
        ok(kon, ['build', main, '-o', exe, ...flags]);
        fs.unlinkSync(asset);
        ok(exe, []);
    }

    // The gzip trailer stores the original size in little-endian form.
    // Validate its signature while computing a scalar constant from raw data.
    const compressed = gzipSync(Buffer.from('KonLang baked asset\n'.repeat(32)));
    fs.writeFileSync(main, 'const Payload: [u8; ' + compressed.length + '] = embedBytes("asset.bin")\n' + [
        'const func decodedSize(): u64 {',
        '    let bytes = Payload',
        '    if bytes[0] != (31 as u8) || bytes[1] != (139 as u8) { return 0 }',
        '    let start: u64 = ' + (compressed.length - 4),
        '    return (bytes[start] as u64) | ((bytes[start + 1] as u64) << 8) |',
        '        ((bytes[start + 2] as u64) << 16) | ((bytes[start + 3] as u64) << 24)',
        '}',
        'const Size: u64 = decodedSize()',
        'func main(): i32 { return (Size as i32) - 640 }',
    ].join('\n') + '\n');
    assert.equal(compressed.readUInt32LE(compressed.length - 4), 640);
    for (const flags of [[], ['--release']]) {
        fs.writeFileSync(asset, compressed);
        ok(kon, ['build', main, '-o', exe, ...flags]);
        fs.unlinkSync(asset);
        ok(exe, []);
    }

    // A runtime index prevents the optimized build from replacing the bytes
    // with a scalar constant. Reading the PE section checks the emitted data.
    if (process.platform === 'win32') {
        fs.writeFileSync(asset, marker);
        fs.writeFileSync(main, 'pub const Data: [u8; 64] = embedBytes("asset.bin")\n' +
            'func lookup(i: u64): u8 { let bytes = Data\n    return bytes[i]\n}\n' +
            'func main(): i32 { return (lookup(1) as i32) - 187 }\n');
        ok(kon, ['build', main, '-o', exe]);
        const pe = fs.readFileSync(exe);
        const header = pe.readUInt32LE(0x3c) + 4;
        let section = header + 20 + pe.readUInt16LE(header + 16);
        let found = false;
        for (let i = 0; i < pe.readUInt16LE(header + 2); i++, section += 40) {
            if (pe.subarray(section, section + 8).toString().replace(/\0+$/, '') !== '.rdata') continue;
            const start = pe.readUInt32LE(section + 20);
            found = pe.subarray(start, start + pe.readUInt32LE(section + 16)).includes(marker);
        }
        assert.ok(found, 'the literal bytes must be in a read-only section');
    }

    fs.writeFileSync(path.join(work, 'outside.bin'), sample);
    fs.symlinkSync(work, at('escape'), process.platform === 'win32' ? 'junction' : 'dir');
    reject('embedBytes("missing.bin")');
    reject('embedBytes("../outside.bin")');
    reject('embedBytes(' + JSON.stringify(path.join(work, 'outside.bin').replaceAll('\\', '/')) + ')');
    reject('embedBytes("escape/outside.bin")');
    reject('embedBytes(String("asset.bin"))');
    fs.writeFileSync(asset, Buffer.alloc(262144, 255));
    fs.writeFileSync(main, 'const Asset: [u8; 262144] = embedBytes("asset.bin")\n' +
        'func lookup(i: u64): i32 { let bytes = Asset\n    return bytes[i] as i32\n}\n' +
        'func main(): i32 { return lookup(262143) - 255 }\n');
    for (const flags of [[], ['--release']]) {
        ok(kon, ['build', main, '-o', exe, ...flags]);
        ok(exe, []);
    }
    fs.writeFileSync(main, Array.from({length:5},(_, i) =>
        'const Asset' + i + ': [u8; 262144] = embedBytes("asset.bin")').join('\n') + '\nfunc main(): i32 { return 0 }\n');
    const overBudget = run(kon, ['check', main]);
    assert.notEqual(overBudget.code, 0, overBudget.message);
    assert.match(overBudget.message, /K2-CONST-001: limit: .* at .*main\.kon:5:41/);
    fs.writeFileSync(asset, Buffer.alloc(262145));
    reject('embedBytes("asset.bin")');
    console.log('H6 asset bytes: O0/O2, CTFE, imports, offline execution and confinement passed');
} finally {
    fs.rmSync(work, { recursive: true });
}
