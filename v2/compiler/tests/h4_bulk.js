'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const [emit, clang] = process.argv.slice(2).map(p => path.resolve(p));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/h4-bulk-'));
const source = path.join(work, 'state.kon');
const options = { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000 };
function lower(annotation, words) {
    fs.writeFileSync(source, `${annotation}
struct State implements Copy { words: [u64;${words}] }
func transfer(dst: edit State, src: view State) {
    dst=src
}
func main(): i32 { return 0 }
`);
    const env = { ...process.env, KON_OWN_FILE: source };
    delete env.KON_OWN_LIBRARY;
    const ir = execFileSync(emit, [], { ...options, env });
    const fn = ir.match(/^define internal void @f\d+\(ptr [^\n]*%a1, ptr [^\n]*%a2\)[^{]*\{[^}]*\}/gm);
    assert.equal(fn?.length, 1);
    return { ir, body: fn[0] };
}
assert.doesNotMatch(lower('', 131072).body, /llvm\.memcpy/);
assert.doesNotMatch(lower('@snapshot', 2).body, /llvm\.memcpy/);
const { ir, body } = lower('@snapshot', 131072);
assert.equal(body.match(/call void @llvm\.memcpy/g)?.length, 1);
assert.match(body, /i64 1048576, i1 false/);
assert.doesNotMatch(body, /(?:load|store|alloca) %t\d+/);
// Expose only the transfer to the timing harness. Preserve its body verbatim.
const modulePath = path.join(work, 'transfer.ll');
const exe = path.join(work, process.platform === 'win32' ? 'bulk.exe' : 'bulk');
fs.writeFileSync(modulePath, ir.replace(body, body.replace(/internal void @f\d+/, 'void @h4_transfer'))
    .replaceAll('@main(', '@kon_unused_main('));
execFileSync(clang, ['-O2', modulePath, path.join(__dirname, 'fixtures/h4/snapshot_bench.c'),
    '-o', exe], options);
const samples = execFileSync(exe, [], options).trim().split(/\s+/).map(Number);
assert.equal(samples.length, 9);
assert.ok(samples.every(x => Number.isFinite(x) && x > 0));
fs.writeFileSync(path.join(work, 'micros.json'), JSON.stringify(samples));
samples.sort((a, b) => a - b);
console.log(`H4 1 MiB typed copy, µs: median ${samples[4]}, min ${samples[0]}, max ${samples[8]}, IQR ${(samples[6]-samples[2]).toFixed(3)} (${work})`);
