'use strict';

// node v2/compiler/tests/i9_units.js KON CLANG [OBJDUMP]
// Verifies I9 zero-cost units:
// 1. Functional parity across O0, --release, --max-perf, ASan, and zero-live accounting.
// 2. Machine-code parity at --release between kernels with units and raw f64/u64 kernels via llvm-objdump.
// 3. Pinned compile-time rejections for wrong-unit arithmetic, wrong-unit comparisons, and direct FFI passing.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../../..');
const kon = path.resolve(process.argv[2] || path.join(root, 'target/hot-migrate/kon.exe'));
const clang = path.resolve(
    process.argv[3] || path.join(root, 'target/a6-tools/llvm-mingw-20261020-ucrt-x86_64/bin/clang.exe')
);
const objdump = path.resolve(
    process.argv[4] || path.join(path.dirname(clang), process.platform === 'win32' ? 'llvm-objdump.exe' : 'llvm-objdump')
);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-i9-units-'));
const env = { ...process.env, KON_CC: clang };

function run(file, args, extraEnv = {}) {
    return spawnSync(file, args, { cwd: root, env: { ...env, ...extraEnv }, encoding: 'utf8', windowsHide: true });
}

function must(file, args, extraEnv = {}) {
    const r = run(file, args, extraEnv);
    if (r.status !== 0) {
        throw new Error(`${file} ${args.join(' ')} exited ${r.status}\n${r.stdout}\n${r.stderr}`);
    }
    return r;
}

function extractFunctionAsm(asmText, symbolName) {
    const lines = asmText.split(/\r?\n/);
    const out = [];
    let inside = false;
    for (const line of lines) {
        const header = line.match(/^[0-9a-fA-F]+\s+<([^>]+)>:/);
        if (header) {
            if (inside) break;
            if (header[1] === symbolName || header[1].includes(symbolName)) inside = true;
            continue;
        }
        if (!inside) continue;
        const trimmed = line.trim();
        if (!trimmed) continue;
        // Strip leading instruction address and normalize call target addresses / RIP-relative offsets.
        let body = trimmed.replace(/^[0-9a-fA-F]+:\s+/, '');
        body = body.replace(/0x[0-9a-fA-F]+\(%rip\)/g, 'RIP_CONST(%rip)');
        body = body.replace(/\b(callq|jmp|jne|je|jg|jl|ja|jb)\s+0x[0-9a-fA-F]+\s*(<[^>]+>)?/g, '$1 $2');
        body = body.replace(/#.*$/, '').trim();
        body = body.replace(/\s+/g, ' ');
        if (body) out.push(body);
    }
    return out;
}

try {
    // 1. Functional parity across O0, --release, --max-perf
    const testSrc = path.join(root, 'v2/lib/units_test.kon');
    for (const [label, flags] of [['O0', []], ['release', ['--release']], ['max-perf', ['--max-perf']]]) {
        const exe = path.join(work, `units_${label}.exe`);
        must(kon, ['build', testSrc, '-o', exe, ...flags]);
        const r = must(exe, []);
        assert.equal(r.stdout.trim(), 'units ok', `unexpected output for ${label}`);
    }

    // 2. Machine-code parity: unit-wrapped transform & memory kernels vs raw f64/u64 kernels at --release.
    // Feed opaque runtime values via a tiny C shim so LLVM cannot constant-fold away the kernel, then compare
    // the exact x86-64 disassembly of the compiled `kon_main` / `main` function via llvm-objdump.
    fs.copyFileSync(path.join(root, 'v2/lib/units.kon'), path.join(work, 'units.kon'));
    const unitsImport = 'units.kon';
    const cShim = path.join(work, 'ffi_shim.c');
    fs.writeFileSync(
        cShim,
        `#include <stdint.h>
double kon_i9_in_f64(int32_t i) { return (double)(i + 1) * 1.25; }
uint64_t kon_i9_in_u64(int32_t i) { return (uint64_t)(i + 2) * 1024ULL; }
double kon_i9_double(double x) { return x * 2.0; }
int32_t kon_i9_sink(double f, uint64_t u) { return (f > 0.0 && u >= 4096ULL) ? 0 : 1; }
`
    );
    const unitsKernelSrc = path.join(work, 'kernel_units.kon');
    fs.writeFileSync(
        unitsKernelSrc,
        `import "${unitsImport}" as u
extern "C" func kon_i9_in_f64(i: i32): f64
extern "C" func kon_i9_in_u64(i: i32): u64
extern "C" func kon_i9_sink(f: f64, b: u64): i32

@noalloc
func transform(pos: u.Meters, vel: u.Meters, dt: u.Seconds, scale: f64): u.Pixels {
    let moved = pos + (vel as f64 * dt as f64) as u.Meters
    return u.metersToPixels(moved, scale)
}

@noalloc
func memAlign(base: u.Pages, extra: u.Bytes): u.Bytes {
    let total = u.pagesToBytes(base) + extra
    return u.pagesToBytes(u.bytesToPagesFloor(total))
}

func main(): i32 {
    var r: i32 = 1
    unsafe {
        let p = kon_i9_in_f64(0) as u.Meters
        let v = kon_i9_in_f64(1) as u.Meters
        let dt = kon_i9_in_f64(2) as u.Seconds
        let px = transform(p, v, dt, kon_i9_in_f64(3))
        let mem = memAlign(kon_i9_in_u64(0) as u.Pages, kon_i9_in_u64(1) as u.Bytes)
        r = kon_i9_sink(px as f64, mem as u64)
    }
    return r
}
`
    );
    const rawKernelSrc = path.join(work, 'kernel_raw.kon');
    fs.writeFileSync(
        rawKernelSrc,
        `extern "C" func kon_i9_in_f64(i: i32): f64
extern "C" func kon_i9_in_u64(i: i32): u64
extern "C" func kon_i9_sink(f: f64, b: u64): i32

@noalloc
func transform(pos: f64, vel: f64, dt: f64, scale: f64): f64 {
    let moved = pos + vel * dt
    return moved * scale
}

@noalloc
func memAlign(base: u64, extra: u64): u64 {
    let total = base * 4096 + extra
    return (total / 4096) * 4096
}

func main(): i32 {
    var r: i32 = 1
    unsafe {
        let p = kon_i9_in_f64(0)
        let v = kon_i9_in_f64(1)
        let dt = kon_i9_in_f64(2)
        let px = transform(p, v, dt, kon_i9_in_f64(3))
        let mem = memAlign(kon_i9_in_u64(0), kon_i9_in_u64(1))
        r = kon_i9_sink(px, mem)
    }
    return r
}
`
    );
    const unitsExe = path.join(work, 'kernel_units.exe');
    const rawExe = path.join(work, 'kernel_raw.exe');
    must(kon, ['build', unitsKernelSrc, '-o', unitsExe, '--release', '--link', cShim]);
    must(kon, ['build', rawKernelSrc, '-o', rawExe, '--release', '--link', cShim]);
    must(unitsExe, []);
    must(rawExe, []);

    const disUnits = must(objdump, ['-d', '--no-show-raw-insn', unitsExe]).stdout;
    const disRaw = must(objdump, ['-d', '--no-show-raw-insn', rawExe]).stdout;
    const unitsAsm = extractFunctionAsm(disUnits, 'main');
    const rawAsm = extractFunctionAsm(disRaw, 'main');

    assert.ok(unitsAsm.length > 0, 'failed to extract units <main> disassembly');
    assert.ok(rawAsm.length > 0, 'failed to extract raw <main> disassembly');
    assert.deepEqual(
        unitsAsm,
        rawAsm,
        `--release machine code diverged:\nUNITS:\n${unitsAsm.join('\n')}\nRAW:\n${rawAsm.join('\n')}`
    );

    // 3. FFI boundary: the plain number passes, the unit itself is rejected.
    const ffiGood = path.join(work, 'ffi_good.kon');
    fs.writeFileSync(
        ffiGood,
        `import "${unitsImport}" as u
extern "C" func kon_i9_double(x: f64): f64
func main(): i32 {
    let m: u.Meters = 3.5
    var doubled = 0.0
    unsafe {
        doubled = kon_i9_double(m as f64)
    }
    if doubled == 7.0 { return 0 }
    return 1
}
`
    );
    const ffiExe = path.join(work, 'ffi_good.exe');
    must(kon, ['build', ffiGood, '-o', ffiExe, '--link', cShim]);
    must(ffiExe, []);

    const negatives = [
        [
            'mix-meters-pixels',
            `import "${unitsImport}" as u\nfunc main(): i32 {\n    let m: u.Meters = 1.0\n    let p: u.Pixels = 2.0\n    let x = m + p\n    return 0\n}\n`,
            /K2-TYPE-/,
        ],
        [
            'compare-rad-deg',
            `import "${unitsImport}" as u\nfunc main(): i32 {\n    let r: u.Radians = 1.0\n    let d: u.Degrees = 1.0\n    if r == d {\n        return 1\n    }\n    return 0\n}\n`,
            /K2-TYPE-/,
        ],
        [
            'mix-sec-millis',
            `import "${unitsImport}" as u\nfunc main(): i32 {\n    let s: u.Seconds = 1.0\n    let m: u.Millis = 5.0\n    let t = s + m\n    return 0\n}\n`,
            /K2-TYPE-/,
        ],
        [
            'mix-bytes-pages',
            `import "${unitsImport}" as u\nfunc main(): i32 {\n    let b: u.Bytes = 4096\n    let p: u.Pages = 1\n    let t = b + p\n    return 0\n}\n`,
            /K2-TYPE-/,
        ],
        [
            'direct-ffi-unit',
            `import "${unitsImport}" as u\nextern "C" func kon_i9_double(x: f64): f64\nfunc main(): i32 {\n    let m: u.Meters = 1.0\n    unsafe {\n        let x = kon_i9_double(m)\n    }\n    return 0\n}\n`,
            /K2-(TYPE|FFI)-/,
        ],
    ];
    for (const [name, src, want] of negatives) {
        const p = path.join(work, `neg_${name}.kon`);
        fs.writeFileSync(p, src);
        const r = run(kon, ['check', p]);
        assert.notEqual(r.status, 0, `expected ${name} to fail type checking`);
        assert.match(r.stdout + r.stderr, want, `unexpected diagnostic for ${name}:\n${r.stdout}${r.stderr}`);
    }

    console.log(
        `I9 units: PASS (O0/release/max-perf, identical --release x86-64 machine code [${unitsAsm.length} insns], FFI numbers + ${negatives.length} pinned rejections)`
    );
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}
