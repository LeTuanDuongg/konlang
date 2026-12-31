'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [kon, clang] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
assert(kon && clang && process.env.KON_WASI_SYSROOT && process.env.KON_WASI_BUILTINS,
    'usage: set KON_WASI_SYSROOT and KON_WASI_BUILTINS, then run wasm_targets.js KON CLANG');
const env = { ...process.env, KON_CC: clang };
const target = path.join(root, 'target');
fs.mkdirSync(target, { recursive: true });
const work = fs.mkdtempSync(path.join(target, 'wasm-target-'));

function run(program, args, expected = 0, environment = env) {
    const result = spawnSync(program, args, { cwd: root, env: environment, encoding: 'utf8', timeout: 120_000 });
    assert.ifError(result.error);
    assert.equal(result.status, expected, result.stdout + result.stderr);
    return result.stdout;
}

function source(name, text) {
    const file = path.join(work, name + '.kon');
    fs.writeFileSync(file, text);
    return file;
}

function runWasi(executable, expected) {
    return run(process.execPath, ['-e', `
        const { readFileSync } = require('node:fs');
        const { WASI } = require('node:wasi');
        const wasi = new WASI({ version: 'preview1', returnOnExit: true });
        const module = new WebAssembly.Module(readFileSync(process.argv[1]));
        process.exitCode = wasi.start(new WebAssembly.Instance(module, wasi.getImportObject()));
    `, executable], expected);
}

try {
    const freestanding = source('freestanding', `
export func add(left: i32, right: i32): i32 {
    return left + right
}
export func pointerBytes(): u64 {
    return sizeOf<*u8>()
}
export func divide(left: i32, right: i32): i32 {
    return left / right
}
`);
    const wasi = source('wasi', `
func main(): i32 {
    if sizeOf<*u8>() != 4 { return 99 }
    let values: List<u64> = list[11, 31]
    print(values[0] + values[1])
    return 37
}
`);
    const hostedOnly = source('with_io', 'export func output() { print(42) }\n');
    const missing = path.join(work, 'missing-builtins.wasm');
    const result = run(kon, ['build', wasi, '--target', 'wasm32-wasi', '-o', missing], 2,
        { ...env, KON_WASI_BUILTINS: '' });
    assert.match(result, /K2-TARGET: set KON_WASI_SYSROOT and KON_WASI_BUILTINS/);
    assert(!fs.existsSync(missing));
    const channels = 'v2/compiler/tests/fixtures/scoped-runtime/scope-channels.kon';
    assert.match(run(kon, ['check', channels, '--target', 'wasm32-wasi'], 2),
        /K2-TARGET: scoped threads are unavailable/);
    const defaultSource = source('default', 'export func answer(): i32 { return 42 }\n');
    run(kon, ['build', defaultSource, '--target', 'wasm32-freestanding']);
    assert(fs.existsSync(path.join(work, 'default.wasm')));
    for (const [mode, flags] of [['O0', []], ['O2', ['--release']]]) {
        const raw = path.join(work, `freestanding-${mode}.wasm`);
        run(kon, ['build', freestanding, '--target', 'wasm32-freestanding', '-o', raw, ...flags]);
        const module = new WebAssembly.Module(fs.readFileSync(raw));
        assert.deepEqual(WebAssembly.Module.imports(module), []);
        const { add, divide, pointerBytes } = new WebAssembly.Instance(module).exports;
        assert.equal(add(19, 23), 42);
        assert.equal(pointerBytes(), 4n);
        assert.equal(add(2147483647, 1), -2147483648);
        assert.throws(() => divide(1, 0), WebAssembly.RuntimeError);

        const executable = path.join(work, `wasi-${mode}.wasm`);
        run(kon, ['build', wasi, '--target', 'wasm32-wasi', '-o', executable, ...flags]);
        const preview = new WebAssembly.Module(fs.readFileSync(executable));
        assert(WebAssembly.Module.exports(preview).some(entry => entry.name === '_start'));
        assert(WebAssembly.Module.imports(preview).some(entry => entry.module === 'wasi_snapshot_preview1'));
        assert.equal(runWasi(executable, 37).trim(), '42');
        const slices = path.join(work, `slices-${mode}.wasm`);
        run(kon, ['build', 'v2/compiler/tests/fixtures/ffi-slice/native-slices.kon',
            '--target', 'wasm32-wasi', '-o', slices, ...flags, '--link', 'v2/compiler/tests/ffi_slice.c']);
        assert.equal(runWasi(slices, 0).trim(), '');
        const rejected = path.join(work, `invalid-${mode}.wasm`);
        run(kon, ['build', hostedOnly, '--target', 'wasm32-freestanding', '-o', rejected, ...flags], 7);
        assert(!fs.existsSync(rejected));
        console.log(`${mode}: 32-bit layout, import-free exports, wrapping and division parity, and WASI output/exit passed`);
    }
} finally {
    assert.equal(path.dirname(work), target);
    fs.rmSync(work, { recursive: true, force: true });
}
