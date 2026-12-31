'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const [compiler, clang] = process.argv.slice(2).map(value => path.resolve(value));
assert.ok(compiler && clang, 'usage: node toolchain.js KON CLANG');
const directory = fs.mkdtempSync(path.join(root, 'target/toolchain-'));
try {
    const source = path.join(directory, 'main.kon');
    const output = path.join(directory, process.platform === 'win32' ? 'main.exe' : 'main');
    fs.writeFileSync(source, 'func main(): i32 { return 3 }\n');
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
        if (/^(KON_CC|KON_CLANG|PATH)$/i.test(key)) delete env[key];
    }
    env.PATH = path.dirname(clang) + path.delimiter + (process.env.PATH || '');
    const build = overrides => spawnSync(compiler, ['build', source, '--release', '-o', output], {
        cwd: directory, env: { ...env, ...overrides }, encoding: 'utf8', timeout: 60000
    });
    const found = build({});
    assert.equal(found.status, 0, found.stdout + found.stderr);
    assert.equal(spawnSync(output, [], { timeout: 10000 }).status, 3);
    const product = fs.readFileSync(output);
    const missing = build({ KON_CC: path.join(directory, 'missing-clang') });
    assert.equal(missing.status, 10, missing.stdout + missing.stderr);
    assert.match(missing.stdout, /K2-TOOLCHAIN: cannot start .*missing-clang/);
    assert.doesNotMatch(missing.stdout, /K2-OPTIMIZE/);
    assert.deepEqual(fs.readFileSync(output), product);
    console.log('toolchain: PATH fallback and missing KON_CC diagnostic passed');
} finally {
    fs.rmSync(directory, { recursive: true, force: true });
}
