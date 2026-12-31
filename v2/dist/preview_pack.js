'use strict';
// A build for the repository's own machines: it holds the sources of the standard library and of the runtime. It is not a
// download for others; that is v2/dist/build.js, which packs no source (docs/guide/CLOSED_PACKAGE.md).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const [buildArg, outputArg, sourceCommit] = process.argv.slice(2);
assert.ok(buildArg && outputArg && /^[0-9a-f]{40}$/.test(sourceCommit || ''),
    'usage: node kon-v2-preview-pack.js SELF_HOST_DIR OUTPUT_DIR SOURCE_COMMIT');
const build = path.resolve(buildArg);
const output = path.resolve(outputArg);
const win = process.platform === 'win32';
const suffix = win ? '.exe' : '';
const target = { win32: 'windows-x86_64', linux: 'linux-x86_64', darwin: 'macos-arm64' }[process.platform];
assert.ok(target && process.arch === (process.platform === 'darwin' ? 'arm64' : 'x64'));
const name = 'kon-v2-preview-' + sourceCommit.slice(0, 8) + '-' + target;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-v2-preview-'));
const stage = path.join(temp, name);
const smoke = path.join(temp, 'smoke');
fs.mkdirSync(stage);
fs.mkdirSync(smoke);
fs.mkdirSync(output, { recursive: true });
for (const item of ['kon' + suffix, 'kon-runtime.a', 'runtime', 'unicode', 'std']) {
    fs.cpSync(path.join(build, item), path.join(stage, item), { recursive: true });
}
for (const item of ['LICENSE', 'LICENSE-PROGRAMS.md', 'THIRD_PARTY_NOTICES.md']) {
    fs.copyFileSync(item, path.join(stage, item));
}
fs.writeFileSync(path.join(stage, 'hello.kon'),
    'func main(): i32 {\n    print("Hello from Kon V2!")\n    return 0\n}\n');
fs.writeFileSync(path.join(stage, 'PACKAGE_INFO.txt'),
    'Kon V2 compiler preview, for development only: it holds private sources. Do not pass it on.\nSource commit: ' + sourceCommit + '\nTarget: ' + target +
    '\nNative compilation requires a compatible Clang, linker and host SDK.\n');
function run(exe, args, cwd) {
    const result = spawnSync(exe, args, { cwd, encoding: 'utf8', timeout: 120000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout;
}
const archive = path.join(output, name + '.tar.gz');
run('tar', ['-czf', archive, '-C', temp, name]);
run('tar', ['-xzf', archive, '-C', smoke]);
const installed = path.join(smoke, name);
const hello = path.join(installed, 'hello' + suffix);
run(path.join(installed, 'kon' + suffix), ['build', 'hello.kon', '--release', '-o', hello], installed);
assert.equal(run(hello, [], installed).trim(), 'Hello from Kon V2!');
const digest = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
fs.writeFileSync(archive + '.sha256', digest + '  ' + path.basename(archive) + '\n');
console.log(archive);
