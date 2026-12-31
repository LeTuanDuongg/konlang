'use strict';
// Kernel-1 hardware operations (docs/v3/roadmap/OMNI_5_BARE_METAL.md).
// usage: node v2/compiler/tests/hardware_ops.js COMPILER OWN_EMIT CLANG
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

assert.equal(process.argv.length, 5, 'usage: node v2/compiler/tests/hardware_ops.js COMPILER OWN_EMIT CLANG');
const [kon, emitter, clang] = process.argv.slice(2).map(value => path.resolve(value));
const root = path.resolve(__dirname, '../../..');
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/hardware');
const suffix = process.platform === 'win32' ? '.exe' : '';
const objdump = path.join(path.dirname(fs.realpathSync(clang)), 'llvm-objdump' + suffix);
const work = fs.mkdtempSync(path.join(root, 'target/hardware-ops-'));
const env = { ...process.env, KON_CC: clang };

function run(program, args, extra = {}) {
    return spawnSync(program, args, { cwd: root, env: { ...env, ...extra }, encoding: 'utf8', timeout: 120_000, windowsHide: true, maxBuffer: 64 << 20 });
}

function disassemble(file) {
    const result = run(objdump, ['-d', '--no-show-raw-insn', file]);
    assert.equal(result.status, 0, result.stderr);
    const functions = {};
    let current = null;
    for (const line of result.stdout.split(/\r?\n/)) {
        const header = /^[0-9a-f]+ <([^>]+)>:$/.exec(line);
        if (header) { current = functions[header[1]] = []; continue; }
        const instruction = /^\s*[0-9a-f]+:\s+(.+)$/.exec(line);
        if (current && instruction) current.push(instruction[1].replace(/\s+/g, ' ').trim());
    }
    return functions;
}

function expectSequence(functions, name, expected) {
    const body = (functions[name] || []).filter(text => !/^(int3|nop)/.test(text));
    let at = 0;
    for (const text of body) if (at < expected.length && text.startsWith(expected[at])) at += 1;
    assert.equal(at, expected.length, `${name}: expected ${expected.join(' | ')} in\n${body.join('\n')}`);
}

// x86-64: the hosted compiler builds a shared library whose exports keep each operation.
const library = path.join(work, 'x86' + (process.platform === 'win32' ? '.dll' : '.so'));
let result = run(kon, ['build', path.join(fixtures, 'x86.kon'), '-o', library, '--release', '--shared']);
assert.equal(result.status, 0, result.stdout + result.stderr);
const x86 = disassemble(library);
expectSequence(x86, 'k_cli', ['cli']);
expectSequence(x86, 'k_sti', ['sti']);
expectSequence(x86, 'k_hlt', ['hlt']);
expectSequence(x86, 'k_pause', ['pause']);
expectSequence(x86, 'k_lgdt', ['lgdt']);
expectSequence(x86, 'k_lidt', ['lidt']);
expectSequence(x86, 'k_out8', ['outb %al, %dx']);
expectSequence(x86, 'k_out16', ['outw %ax, %dx']);
expectSequence(x86, 'k_out32', ['outl %eax, %dx']);
expectSequence(x86, 'k_in8', ['inb %dx, %al']);
expectSequence(x86, 'k_in16', ['inw %dx, %ax']);
expectSequence(x86, 'k_in32', ['inl %dx, %eax']);
expectSequence(x86, 'k_rdmsr', ['rdmsr', 'shlq $0x20, %rdx', 'orq %rdx, %rax']);
expectSequence(x86, 'k_wrmsr', ['shrq $0x20, %rdx', 'wrmsr']);
expectSequence(x86, 'k_read_cr3', ['movq %cr3,']);
expectSequence(x86, 'k_write_cr3', ['movq', 'retq']);
assert.ok(x86.k_write_cr3.some(text => /%cr3$/.test(text)), 'k_write_cr3 writes cr3');
// Both volatile stores survive in order, then the fence, then the volatile load.
expectSequence(x86, 'k_mmio', ['movl $0x1, (', 'movl $0x2, (', 'lock', 'movl (']);

// AArch64: the emitted LLVM assembles for a freestanding AArch64 target.
result = run(emitter, [], { KON_OWN_FILE: path.join(fixtures, 'aarch64.kon') });
assert.equal(result.status, 0, result.stderr);
assert.match(result.stdout, /call void asm sideeffect "wfi"/);
assert.match(result.stdout, /store volatile i32 [^\n]*, align 4/);
assert.match(result.stdout, /load volatile i32, [^\n]*, align 4/);
assert.match(result.stdout, /fence release/);
assert.doesNotMatch(result.stdout, /declare [^\n]*@kon_(cpu|port|volatile|fence)_/);
const ll = path.join(work, 'aarch64.ll');
const object = path.join(work, 'aarch64.o');
fs.writeFileSync(ll, result.stdout);
result = run(clang, ['--target=aarch64-none-elf', '-mstrict-align', '-O2', '-c', '-Wno-override-module', ll, '-o', object]);
assert.equal(result.status, 0, result.stderr);
const arm = disassemble(object);
expectSequence(arm, 'k_wfi', ['wfi']);
expectSequence(arm, 'k_eret', ['eret']);
expectSequence(arm, 'k_mmio', ['str', 'dmb ish', 'ldr']);

// Negatives: a call outside unsafe is pinned by line and column; a mismatched declaration fails closed.
result = run(kon, ['build', path.join(fixtures, 'outside-unsafe.kon'), '-o', path.join(work, 'outside.dll'), '--shared']);
assert.notEqual(result.status, 0);
assert.match(result.stdout + result.stderr, /K2-UNSAFE-001: unsafe: .* at .*outside-unsafe\.kon:4:5/);
result = run(kon, ['build', path.join(fixtures, 'wrong-width.kon'), '-o', path.join(work, 'wrong.dll'), '--shared']);
assert.notEqual(result.status, 0);
assert.match(result.stdout + result.stderr, /K2-CODEGEN: .*no machine code can be made of this function at .*wrong-width\.kon:\d+/);

fs.rmSync(work, { recursive: true, force: true });
console.log('Kernel-1 hardware operations: 16 x86-64 and 3 AArch64 sequences matched; unsafe and width negatives pinned');
