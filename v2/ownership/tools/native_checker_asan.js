// Instrument the canonical ownership implementation, including its migrated suites.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const [emitter, clang, scratch] = process.argv.slice(2, 5).map(p => path.resolve(p));
const sourceArgument = process.argv[5];
assert(!sourceArgument || sourceArgument === '--source-argument', 'unknown emitter input mode');
assert(emitter && clang && scratch, 'usage: node native_checker_asan.js OWN_EMIT CLANG SCRATCH [--source-argument]');
fs.mkdirSync(scratch, { recursive: true });
if (process.platform === 'win32') {
    for (const name of ['libclang_rt.asan_dynamic-x86_64.dll', 'libc++.dll', 'libunwind.dll']) {
        const source = path.join(path.dirname(clang), name), destination = path.join(scratch, name);
        if (source !== destination) fs.copyFileSync(source, destination);
    }
}
const env = { ...process.env, PATH: path.dirname(clang) + path.delimiter + process.env.PATH };
if (process.platform === 'win32') env.ASAN_OPTIONS = 'detect_leaks=0';
function run(program, args, overrides = {}) {
    const result = spawnSync(program, args, { cwd: root, env: { ...env, ...overrides },
        encoding: 'utf8', timeout: 120000, maxBuffer: 1 << 27 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${program}: ${result.stdout}\n${result.stderr}`);
    return result.stdout;
}
for (const name of ['native-own-check', 'native-own-digest', 'native-own-lower', 'native-effect-budget', 'native-ir-byte-budget']) {
    const source = path.join(root, 'v2/compiler/tests/fixtures', name + '.kon');
    const emitted = run(emitter, sourceArgument ? [source] : [], { KON_OWN_FILE: source });
    let instrumented = 0;
    const ir = emitted.replace(/^(define [^\r\n]+) \{$/gm, (_, definition) => {
        instrumented++;
        return definition + ' sanitize_address {';
    });
    assert(instrumented > 0, 'no LLVM functions were instrumented');
    const file = path.join(scratch, name + '-asan.ll');
    const binary = path.join(scratch, name + '-asan' + (process.platform === 'win32' ? '.exe' : ''));
    fs.writeFileSync(file, ir);
    const sourceText = fs.readFileSync(source, 'utf8');
    const links = [...sourceText.matchAll(/^\/\/ link: (.+)$/gm)].map(match => path.join(root, match[1].trim()));
    if (process.platform === 'win32') links.push(...[...sourceText.matchAll(/^\/\/ link-windows: (.+)$/gm)].map(match => match[1].trim()));
    run(clang, ['-O1', '-fsanitize=address', '-Wno-override-module', file,
        ...links, path.join(path.dirname(emitter), 'kon-runtime.a'), '-o', binary]);
    run(binary, []);
    console.log(`${name}: ASan PASS (${instrumented} functions instrumented)`);
}
