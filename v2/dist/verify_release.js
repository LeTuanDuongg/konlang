'use strict';

// Build a local compiler and editor pair twice with the same pinned inputs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');

assert.equal(process.platform, 'win32', 'The packaged launcher targets Windows');
assert.equal(process.argv.length, 4, 'usage: node v2/dist/verify_release.js COMPILER_DIR LLVM_MINGW');
const [compiler, llvm] = process.argv.slice(2).map(p => path.resolve(p));
const root = path.resolve(__dirname, '../..');
const target = path.join(root, 'target');
fs.mkdirSync(target, { recursive: true });
const work = fs.mkdtempSync(path.join(target, 'release-check-'));
const extensionVersion = require('../../editors/vscode/package.json').version;
const artifacts = ['kon.exe', `konlang-${extensionVersion}.vsix`];
const temp = path.join(work, 'tmp');
fs.mkdirSync(temp);

function run(name, program, args) {
    const log = path.join(work, name + '.log');
    const fd = fs.openSync(log, 'wx');
    let result;
    try {
        result = spawnSync(program, args, {
            cwd: root, windowsHide: true, stdio: ['ignore', fd, fd],
            env: { ...process.env, TEMP: temp, TMP: temp },
        });
    } finally {
        fs.closeSync(fd);
    }
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${name} failed. See ${log}`);
    return fs.readFileSync(log, 'utf8').trim();
}

async function inspect(directory, name) {
    const file = path.join(directory, name);
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
    return { name, bytes: fs.statSync(file).size, sha256: hash.digest('hex') };
}

async function main() {
    console.log(`Release evidence in ${work}`);
    const revision = run('revision', 'git', ['rev-parse', 'HEAD']);
    const versions = run('toolchain', path.join(llvm, 'bin/clang.exe'), ['--version']);
    const inputs = await Promise.all(['kon.exe', 'kon-runtime.a', 'kon-crt.a', 'kon-race.a', 'kon-linux.a', 'runtime/host.o', 'runtime/hot_reload.o', 'runtime/tweak.o', 'runtime/play_host.o', 'runtime/hot_alloc.o', 'runtime/trace_failure.o', 'runtime/counts.o', 'runtime/asan.o', 'kon-anything.exe', 'kon-web.exe', 'kon-sandbox.exe', 'kon-debug.exe',
        'libclang_rt.asan_dynamic-x86_64.dll'].map(name => inspect(compiler, name)));
    const builds = [];
    for (const pass of ['first', 'second']) {
        const output = path.join(work, pass);
        fs.mkdirSync(output);
        run(pass + '-compiler', process.execPath, ['v2/dist/build.js', compiler, llvm, path.join(output, 'kon.exe')]);
        run(pass + '-vsix', process.execPath, ['editors/vscode/package_vsix.js', output]);
        builds.push(await Promise.all(artifacts.map(name => inspect(output, name))));
    }
    const reportPath = path.join(work, 'release.json');
    const report = { revision, extensionVersion, clang: versions, inputs, builds, closedTest: false, distTest: false };
    const save = () => fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
    save();
    assert.deepEqual(builds[0], builds[1], `Package bytes differ. Compare the checksums in ${reportPath}`);
    console.log(run('closed-test', process.execPath, ['v2/dist/closed_test.js', path.join(work, 'first/kon.exe'), compiler]).split('\n').at(-1));
    report.closedTest = true;
    save();
    console.log(run('dist-test', process.execPath, ['v2/dist/test.js', path.join(work, 'first/kon.exe')]).split('\n').at(-1));
    report.distTest = true;
    save();
    for (const { name, sha256 } of builds[0]) console.log(`${sha256}  ${name}`);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
