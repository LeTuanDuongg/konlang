'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.platform, 'win32', 'This test checks the Windows allocation trap exit code.');
assert.equal(process.argv.length, 4, 'usage: windows_compiler_alloc_faults.js INSTRUMENTED_COMPILER CLANG');
const [compiler, clang] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/v2-compiler-alloc-faults-'));
const source = path.join(work, 'sample.kon');
const output = path.join(work, 'sample.exe');
const previousOutput = Buffer.from('previous complete output');
const env = { ...process.env, KON_CC: clang, KON_BUILD_TIMINGS: '0' };
delete env.KON_OWN_LIBRARY;
fs.writeFileSync(source, 'func main(): i32 {\n    return 7\n}\n');

function run(program, args, failAt, expected) {
    const result = spawnSync(program, args, { cwd: root, env: { ...env, KON_TEST_COMPILER_FAIL_AT: String(failAt) },
        encoding: 'utf8', windowsHide: true, timeout: 30_000 });
    assert.ifError(result.error);
    assert.equal(result.status, expected, `${program} fault ${failAt}\n${result.stdout}${result.stderr}`);
    return result.stderr;
}

const args = ['build', source, '-o', output];
const baseline = run(compiler, args, 0, 0);
const count = Number(/allocation attempts=(\d+)/.exec(baseline)?.[1]);
assert.ok(count > 16, baseline);
const complete = fs.readFileSync(output);
run(output, [], 0, 7);

// The final allocations include preparation for publication. A late trap must also preserve the old file.
const checkpoints = [1, Math.floor(count / 2)];
for (let index = count - 15; index <= count; index++) checkpoints.push(index);
// Windows can keep a just-exited executable locked briefly (for example while
// a scanner reads it), so rewriting it may fail with EBUSY. Retry for up to 5 s.
function replaceOutput(bytes) {
    for (let attempt = 0; ; attempt++) {
        try { return fs.writeFileSync(output, bytes); } catch (error) {
            if (error.code !== 'EBUSY' && error.code !== 'EPERM' || attempt >= 50) throw error;
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
        }
    }
}
for (const index of checkpoints) {
    replaceOutput(previousOutput);
    const fault = run(compiler, args, index, 0xc000001d);
    assert.ok(fault.split(/\r?\n/).includes(`injected compiler allocation failure at ${index}`), fault);
    assert.ok(fs.readFileSync(output).equals(previousOutput), `allocation fault ${index} replaced the output`);
}
run(compiler, args, 0, 0);
assert.ok(fs.readFileSync(output).equals(complete), 'successful retry did not publish the expected executable');
console.log(`Windows compiler: ${checkpoints.length} injected faults preserved output; successful retry reproduced it`);
