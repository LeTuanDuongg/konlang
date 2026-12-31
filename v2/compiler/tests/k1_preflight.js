'use strict';

// Exercise existing K1 module tests without editing or staging the drafts.
// This subset does not certify API review, fuzz coverage or I7 doctests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const [compiler, emitter, clang, ...modules] = process.argv.slice(2);
assert.ok(modules.length, 'usage: k1_preflight.js COMPILER OWN_EMIT CLANG MODULE ...');
const work = fs.mkdtempSync(path.join(root, 'target/k1-preflight-'));
console.log(work);
const env = { ...process.env, KON_CC: path.resolve(clang) };
delete env.KON_OWN_FILE;
delete env.KON_OWN_LIBRARY;
function run(binary, args) {
    return execFileSync(path.resolve(binary), args, { cwd: root, env, encoding: 'utf8',
        timeout: 180000, windowsHide: true, maxBuffer: 16 << 20 });
}

for (const name of modules) {
    assert.match(name, /^[a-z][a-z0-9_]*(-fuzz)?$/);
    const fuzz = name.endsWith('-fuzz');
    const test = fuzz ? `v2/compiler/tests/fixtures/k1/${name}.kon` : `v2/lib/${name}_test.kon`;
    const source = fs.readFileSync(path.join(root, test), 'utf8');
    const moduleName = name.replace(/-fuzz$/, '');
    assert.match(source, new RegExp('^import "(?:[^"]*/)?' + moduleName + '\\.kon"', 'm'), test);
    const links = [...source.matchAll(/^\/\/ link: (.+)$/gm)].map(m => m[1].trim());
    if (!links.includes('v2/lib/sys.c')) links.push('v2/lib/sys.c');
    const args = links.flatMap(link => link.startsWith('-l') ? [link] : ['--link', link]);
    let baseline;
    for (const [mode, flags] of [['O0', []], ['O2', ['--release']], ['max', ['--max-perf']]]) {
        const exe = path.join(work, name + '-' + mode + '.exe');
        run(compiler, ['build', test, '-o', exe, ...flags, ...args]);
        const output = run(exe, []);
        if (mode === 'O0') baseline = output;
        assert.equal(output, baseline, name + ' ' + mode);
        console.log(name, mode, 'exit 0, stdout matched');
    }
    for (const mode of ['O0', 'O2']) {
        for (const tool of ['acct', 'asan']) {
            const flags = tool === 'acct' ? (mode === 'O0' ? ['--debug'] : [])
                : (mode === 'O2' ? ['--release'] : []);
            const log = run(process.execPath, [`benchmarks/v3/core/tools/${tool}_run.js`,
                path.resolve(emitter), path.resolve(clang), ...flags, test]);
            fs.writeFileSync(path.join(work, `${name}-${mode}-${tool}.log`), log);
            if (tool === 'acct') {
                assert.match(log, new RegExp('^' + path.basename(test, '.kon') + ' +exit 0 ', 'm'), log);
                assert.match(log, /live_blocks=0 live_bytes=0\b|\(no allocator activity\)/, log);
            } else assert.match(log, /ASan programs: 1 passed, 0 failed/, log);
            console.log(name, mode, log.trim());
        }
    }
}
