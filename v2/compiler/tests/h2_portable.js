'use strict';

// node v2/compiler/tests/h2_portable.js KON CLANG
// Verifies H2 shared `@portable` CPU/GPU functions:
// 1. Same `@portable` function compiles to native CPU x86-64 AND Khronos SPIR-V 1.3 (`--target spirv`, magic 0x07230203).
// 2. Non-GPU `@portable` functions (allocating String/List, extern FFI, recursion) are rejected with K2-PORTABLE-001.
// spec: 26.48/portable-function-may-run-on-the-cpu
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../../..');
const kon = path.resolve(process.argv[2]);
const clang = path.resolve(process.argv[3]);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-h2-portable-'));
const env = { ...process.env, KON_CC: clang };

function runKon(args) {
    return spawnSync(kon, args, { cwd: root, env, encoding: 'utf8', windowsHide: true });
}

try {
    // 1. Dual CPU + GPU SPIR-V compilation of the SAME `@portable` function!
    const dualFile = path.join(work, 'portable_math.kon');
    fs.writeFileSync(
        dualFile,
        `@portable
pub func combine(a: f32, b: f32): f32 {
    return a * b
}

func main(): i32 {
    let out = combine(3.0 as f32, 4.0 as f32)
    if out > 11.9 && out < 12.1 {
        print("cpu_portable_ok")
        return 0
    }
    return 1
}
`
    );
    const cpuExe = path.join(work, 'portable_cpu.exe');
    const spvOut = path.join(work, 'portable_gpu.spv');
    const rCpu = runKon(['build', dualFile, '-o', cpuExe, '--release']);
    assert.equal(rCpu.status, 0, `CPU build failed:\n${rCpu.stdout}${rCpu.stderr}`);
    const execCpu = spawnSync(cpuExe, [], { encoding: 'utf8', windowsHide: true });
    assert.equal(execCpu.status, 0);
    assert.equal(execCpu.stdout.trim(), 'cpu_portable_ok');

    const rGpu = runKon(['build', dualFile, '--target', 'spirv', '-o', spvOut]);
    assert.equal(rGpu.status, 0, `SPIR-V build failed:\n${rGpu.stdout}${rGpu.stderr}`);
    const spv = fs.readFileSync(spvOut);
    assert.ok(spv.length >= 20 && spv.length % 4 === 0, 'invalid SPIR-V byte length');
    assert.equal(spv.readUInt32LE(0), 0x07230203, 'expected Khronos SPIR-V magic 0x07230203');
    assert.equal(spv.readUInt32LE(4), 0x00010300, 'expected SPIR-V 1.3 version');

    // 2. Pinned K2-PORTABLE-001 rejections for heap types, FFI, and recursion!
    const negatives = [
        [
            'heap-string',
            `@portable
func badHeap(x: i32): String {
    return String("nope")
}
func main(): i32 { return 0 }
`,
        ],
        [
            'recursion',
            `@portable
func badRec(n: i32): i32 {
    if n <= 0 { return 1 }
    return n * badRec(n - 1)
}
func main(): i32 { return 0 }
`,
        ],
        [
            'extern-ffi',
            `extern "C" func host_fn(): i32
@portable
func badFfi(): i32 {
    var v: i32 = 0
    unsafe { v = host_fn() }
    return v
}
func main(): i32 { return 0 }
`,
        ],
    ];
    for (const [name, src] of negatives) {
        const p = path.join(work, `neg_${name}.kon`);
        fs.writeFileSync(p, src);
        const r = runKon(['check', p]);
        assert.notEqual(r.status, 0, `expected ${name} to fail`);
        assert.match(r.stdout + r.stderr, /K2-PORTABLE-001/, `missing K2-PORTABLE-001 for ${name}:\n${r.stdout}${r.stderr}`);
    }

    console.log(`H2 @portable: PASS (same function compiled to x86-64 CPU + SPIR-V 1.3 [${spv.length} bytes] + ${negatives.length} pinned K2-PORTABLE-001 rejections)`);
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}
