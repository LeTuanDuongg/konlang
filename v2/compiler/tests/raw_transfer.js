'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const emitter = path.resolve(process.argv[2]);
const clang = path.resolve(process.argv[3]);
const sourceArgument = process.argv[4] === '--source-argument';
const work = fs.mkdtempSync(path.join(root, 'target/raw-transfer-'));
const env = { ...process.env, PATH: [path.dirname(clang),
    path.resolve(path.dirname(clang), '../x86_64-w64-mingw32/bin'), process.env.PATH].join(path.delimiter),
    ASAN_OPTIONS: 'detect_leaks=0:halt_on_error=1' };
function run(program, args, overrides = {}) {
    const result = spawnSync(program, args, { cwd: root, env: { ...env, ...overrides },
        encoding: 'utf8', timeout: 60000, maxBuffer: 64 << 20, windowsHide: true });
    assert.ifError(result.error);
    return result;
}
try {
    if (process.platform === 'win32') {
        for (const name of ['libclang_rt.asan_dynamic-x86_64.dll', 'libc++.dll', 'libunwind.dll']) {
            fs.copyFileSync(path.join(path.dirname(clang), name), path.join(work, name));
        }
    }
    for (const name of ['native-box-raw-v2', 'native-raw-parts-v2', 'native-raw-empty-v2', 'native-runtime-allocation-ffi']) {
        const source = path.join(__dirname, 'fixtures', name + '.kon');
        const emitted = run(emitter, sourceArgument ? [source] : [], { KON_OWN_FILE: source });
        assert.equal(emitted.status, 0, name + ': ' + emitted.stdout + emitted.stderr);
        const ir = path.join(work, name + '.ll');
        fs.writeFileSync(ir, emitted.stdout.replace(/^(define [^\r\n]+) \{$/gm, '$1 sanitize_address {'));
        const exe = path.join(work, name + '.exe');
        const inputs = [ir, path.join(__dirname, 'fixtures/raw-parts.c'),
            ...['io', 'text', 'alloc'].map(file => path.join(root, 'v2/runtime', file + '.c'))];
        const objects = inputs.map((file, index) => {
            const object = path.join(work, name + '-' + index + '.o');
            const compiled = run(clang, ['-O1', '-fsanitize=address', '-Wno-override-module', '-c', file, '-o', object]);
            assert.equal(compiled.status, 0, compiled.stderr);
            return object;
        });
        const built = run(clang, ['-fsanitize=address', ...objects, '-o', exe]);
        assert.equal(built.status, 0, built.stderr);
        const result = run(exe, []);
        assert.equal(result.status, 0, name + ': ' + result.stdout + result.stderr);
        console.log('PASS ASan: ' + name);
    }
    const wrongAbi = path.join(__dirname, 'fixtures/reject-runtime-allocation-abi.kon');
    const incompatible = run(emitter, sourceArgument ? [wrongAbi] : [], { KON_OWN_FILE: wrongAbi });
    assert.equal(incompatible.status, 3, 'runtime allocator declaration with incompatible ABI must be refused');
    console.log('PASS rejection: runtime allocator ABI');
    for (const name of ['raw-parts-safe', 'raw-box-safe', 'raw-list-moved', 'raw-view-escape']) {
        const source = path.join(__dirname, 'fixtures', name + '.kon');
        const result = run(emitter, sourceArgument ? [source] : [], { KON_OWN_FILE: source });
        assert.ok(result.status === 3 || result.status === 4,
            name + ': expected frontend/ownership rejection, got ' + result.status);
        console.log('PASS rejection: ' + name);
    }
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}
