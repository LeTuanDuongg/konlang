'use strict';
// Kernel-2a declaration attributes (docs/v3/roadmap/OMNI_5_BARE_METAL.md).
// usage: node v2/compiler/tests/attributes.js COMPILER OWN_EMIT CLANG
// spec: 26.48/packed-struct-no-gaps-between-fields-a, 26.48/align-n-struct-aligned-to-n-bytes
// spec: 26.48/link-name-name-extern-export-func-the, 26.48/asm-code-constraints-extern-its-body-is
// spec: 26.48/naked-extern-with-asm-no-entry-or, 26.48/section-name-function-naked-extern-placed-in
// spec: 26.48/interrupt-function-an-interrupt-handler, 26.48/panic-handler-function-called-when-a-program
// spec: 26.48/an-attribute-stands-on-its-own-line
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

assert.equal(process.argv.length, 5, 'usage: node v2/compiler/tests/attributes.js COMPILER OWN_EMIT CLANG');
const [kon, emitter, clang] = process.argv.slice(2).map(value => path.resolve(value));
const root = path.resolve(__dirname, '../../..');
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/attributes');
const suffix = process.platform === 'win32' ? '.exe' : '';
const tools = path.dirname(fs.realpathSync(clang));
const work = fs.mkdtempSync(path.join(root, 'target/attributes-'));
const env = { ...process.env, KON_CC: clang };

function run(program, args, extra = {}) {
    return spawnSync(program, args, { cwd: root, env: { ...env, ...extra }, encoding: 'utf8', timeout: 120_000, windowsHide: true, maxBuffer: 64 << 20 });
}

// The emitted LLVM carries every attribute.
let result = run(emitter, [], { KON_OWN_FILE: path.join(fixtures, 'functions.kon'), KON_OWN_LIBRARY: '1' });
assert.equal(result.status, 0, result.stderr);
const ll = result.stdout;
const hex = text => Array.from(Buffer.from(text), byte => '\\' + byte.toString(16).toUpperCase().padStart(2, '0')).join('');
const section = name => `section "${hex(name)}"`;
const symbol = name => `@"${hex(name)}"`;
assert.match(ll, new RegExp(`define internal i64 @f\\d+\\(\\) ${section('.text.boot').replace(/\\/g, '\\\\')} \\{`), 'internal body in .text.boot');
assert.ok(ll.includes(`${symbol('boot_entry')}() ${section('.text.boot')} {`), 'exported wrapper in .text.boot');
assert.ok(ll.includes(symbol('kon_published_name') + '('), 'link_name publishes the exported function');
assert.ok(!ll.includes(symbol('renamed') + '('), 'the Kon name is not published');
assert.ok(ll.includes(`declare i64 ${symbol('GetTickCount64')}()`), 'link_name declares the C symbol');
assert.ok(ll.includes(`define internal i64 ${symbol('ticks')}() {`), 'the Kon name forwards internally');
assert.ok(ll.includes(`x86_intrcc void ${symbol('isr_timer')}(ptr byval([5 x i64]) align 8 %frame) {`), 'interrupt handler');
assert.ok(ll.includes(`x86_intrcc void ${symbol('isr_fault')}(ptr byval([5 x i64]) align 8 %frame, i64 %code) ${section('.text.isr')} {`), 'interrupt handler with error code and section');

// The object keeps the sections and symbols; the handlers return with iretq.
const source = path.join(work, 'functions.ll');
const object = path.join(work, 'functions.o');
fs.writeFileSync(source, ll);
result = run(clang, ['-O2', '-c', '-Wno-override-module', source, '-o', object]);
assert.equal(result.status, 0, result.stderr);
result = run(path.join(tools, 'llvm-objdump' + suffix), ['-h', object]);
assert.equal(result.status, 0, result.stderr);
assert.match(result.stdout, /\.text\.boot/);
assert.match(result.stdout, /\.text\.isr/);
result = run(path.join(tools, 'llvm-nm' + suffix), [object]);
assert.equal(result.status, 0, result.stderr);
assert.match(result.stdout, / T kon_published_name\r?$/m);
assert.match(result.stdout, / U GetTickCount64\r?$/m);
assert.doesNotMatch(result.stdout, / T renamed\r?$/m);
result = run(path.join(tools, 'llvm-objdump' + suffix), ['-d', '--no-show-raw-insn', object]);
assert.equal(result.status, 0, result.stderr);
for (const name of ['isr_timer', 'isr_fault']) {
    const body = result.stdout.split(`<${name}>:`)[1];
    assert.ok(body, name + ' disassembled');
    const end = body.search(/\n\n|\n[0-9a-f]+ </);
    assert.match(body.slice(0, end < 0 ? undefined : end), /iretq/, name + ' returns with iretq');
}

// @asm externs are inline at each call; the @naked extern defines its symbol with no prologue.
result = run(emitter, [], { KON_OWN_FILE: path.join(fixtures, 'asm.kon'), KON_OWN_LIBRARY: '1' });
assert.equal(result.status, 0, result.stderr);
assert.ok(result.stdout.includes(`define void ${symbol('_start')}() naked ${section('.text.boot')} {`), 'naked boot entry');
assert.doesNotMatch(result.stdout, /declare [^\n]*@"\\70\\6F\\72\\74/, 'no declaration for the asm extern');
const asmSource = path.join(work, 'asm.ll');
const asmObject = path.join(work, 'asm.o');
fs.writeFileSync(asmSource, result.stdout);
result = run(clang, ['-O2', '-c', '-Wno-override-module', asmSource, '-o', asmObject]);
assert.equal(result.status, 0, result.stderr);
result = run(path.join(tools, 'llvm-objdump' + suffix), ['-d', '--no-show-raw-insn', asmObject]);
assert.equal(result.status, 0, result.stderr);
const body = name => (result.stdout.split(`<${name}>:`)[1] || '').split(/\n\s*\n/)[0];
assert.match(body('_start'), /^\s*\S+:\s+movq\s+\$0x90000, %rsp/m, '_start begins with the template, no prologue');
assert.match(body('_start'), /call/);
assert.match(body('kmain'), /outb\s+%al, %dx/);
assert.match(body('k_add'), /addq/);
assert.match(body('k_cycles'), /rdtsc/);
result = run(path.join(tools, 'llvm-objdump' + suffix), ['-h', asmObject]);
assert.match(result.stdout, /\.text\.boot/);
// The user-mode operations run on the host.
const runner = path.join(work, 'asm-run' + suffix);
result = run(kon, ['build', path.join(fixtures, 'asm-run.kon'), '-o', runner, '--release']);
assert.equal(result.status, 0, result.stdout + result.stderr);
result = run(runner, []);
assert.equal(result.status, 0, 'asm-run exit ' + result.status);

// @packed: an LLVM packed type, align 1 field access, and correct values alone and in a list.
assert.ok(ll.includes(' = type <{ i8, i32 }>'), 'Pair is a packed LLVM struct');
assert.match(ll, /load i32, ptr %p\d+\.field\d+, align 1/, 'packed field loads are align 1');
const packedRunner = path.join(work, 'packed-run' + suffix);
result = run(kon, ['build', path.join(fixtures, 'packed-run.kon'), '-o', packedRunner, '--release']);
assert.equal(result.status, 0, result.stdout + result.stderr);
assert.equal(run(packedRunner, []).status, 0, 'packed-run');

// @align: tail padding to the Kon size, an over-aligned local alloca, and correct values.
result = run(emitter, [], { KON_OWN_FILE: path.join(fixtures, 'align-run.kon') });
assert.equal(result.status, 0, result.stderr);
assert.match(result.stdout, / = type \{ i64, i64, \[48 x i8\] \}/, 'Page is padded to 64 bytes');
assert.match(result.stdout, /%l\d+ = alloca %t\d+, align 64/, 'Page locals are 64-byte aligned');
const alignRunner = path.join(work, 'align-run' + suffix);
result = run(kon, ['build', path.join(fixtures, 'align-run.kon'), '-o', alignRunner, '--release']);
assert.equal(result.status, 0, result.stdout + result.stderr);
assert.equal(run(alignRunner, []).status, 0, 'align-run');

// @panic_handler: a failed bounds check exits through the handler with code 1 and line 11; runtime helper
// traps dispatch as code 2.
result = run(emitter, [], { KON_OWN_FILE: path.join(fixtures, 'panic-run.kon') });
assert.equal(result.status, 0, result.stderr);
// The file goes as a pointer and a length, which every backend reads (FAST_DEV_BACKEND.md, stage 6).
assert.match(result.stdout, /call void @kon\.panic\(i64 1, ptr @panic\.source\.\d+, i64 \d+, i64 11\)/);
assert.match(result.stdout, /call void @kon\.panic\(i64 2, ptr null, i64 0, i64 0\)/);
assert.match(result.stdout, /@kon\.panic\.active = internal global i1 false/);
const panicRunner = path.join(work, 'panic-run' + suffix);
result = run(kon, ['build', path.join(fixtures, 'panic-run.kon'), '-o', panicRunner, '--release']);
assert.equal(result.status, 0, result.stdout + result.stderr);
assert.equal(run(panicRunner, []).status, 111, 'panic-run exits through the handler');

// Prod-3 finding: an extern named like the prelude's `fflush` reuses that declaration.
const flushRunner = path.join(work, 'extern-fflush' + suffix);
result = run(kon, ['build', path.join(fixtures, 'extern-fflush.kon'), '-o', flushRunner]);
assert.equal(result.status, 0, result.stdout + result.stderr);
assert.equal(run(flushRunner, []).status, 0, 'extern-fflush');

// Rejections are pinned by line and column.
const rejected = [
    ['unknown', 'K2-ATTR-001', '2:1'], ['unsupported', 'K2-ATTR-001', '2:1'], ['target', 'K2-ATTR-001', '2:1'],
    ['target-link', 'K2-ATTR-001', '2:1'], ['arguments-section', 'K2-ATTR-001', '2:1'],
    ['arguments-link', 'K2-ATTR-001', '2:1'], ['duplicate', 'K2-ATTR-001', '3:1'],
    ['signature-width', 'K2-ATTR-001', '2:1'], ['signature-export', 'K2-ATTR-001', '2:1'],
    ['signature-result', 'K2-ATTR-001', '2:1'], ['dangling', 'K2-SYN-003', '4:1'],
    ['asm-target', 'K2-ATTR-001', '2:1'], ['asm-constraints', 'K2-ATTR-001', '2:1'],
    ['naked-alone', 'K2-ATTR-001', '2:1'], ['naked-parameters', 'K2-ATTR-001', '2:1'],
    ['asm-unsafe', 'K2-UNSAFE-001', '6:5'],
    ['packed-borrow', 'K2-ATTR-002', '12:18'], ['packed-receiver', 'K2-ATTR-002', '17:5'],
    ['packed-owning', 'K2-ATTR-001', '2:1'], ['packed-enum', 'K2-ATTR-001', '2:1'],
    ['align-contained', 'K2-ATTR-001', '2:1'], ['align-list', 'K2-ATTR-001', '2:1'],
    ['align-power', 'K2-ATTR-001', '2:1'], ['align-below', 'K2-ATTR-001', '2:1'],
    ['panic-signature', 'K2-ATTR-001', '2:1'], ['panic-twice', 'K2-ATTR-001', '5:1'],
    ['link-self-alias', 'K2-ATTR-001', '5:1'],
];
for (const [name, code, at] of rejected) {
    result = run(kon, ['build', path.join(fixtures, name + '.kon'), '-o', path.join(work, name + '.dll'), '--shared']);
    assert.notEqual(result.status, 0, name + ' was accepted');
    const text = result.stdout + result.stderr;
    assert.ok(text.includes(`${code}: `) && text.includes(`${name}.kon:${at}`), `${name}: expected ${code} at ${at}, got\n${text}`);
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`Kernel-2a attributes: section, link_name, interrupt, asm, naked, packed, align and panic_handler emitted and kept in the object; asm ran on the host; ${rejected.length} rejections pinned`);
