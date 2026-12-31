'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const [kon, emit, clang] = process.argv.slice(2).map(p => path.resolve(p));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/h4-regions-'));
const fixture = 'v2/compiler/tests/fixtures/h4/region-replay.kon';
const env = { ...process.env, KON_CC: clang };
function run(program, args, status = 0) {
    const result = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 120000, windowsHide: true });
    assert.ifError(result.error);
    const message = result.stdout + result.stderr;
    assert.equal(result.status, status, message);
    return message;
}

const invalid = path.join(work, 'unsafe-region.kon');
for (const type of ['AllocList<String,Arena>', 'AllocList<Handle,Arena>',
    'packed.AoSoA<Handle,4>', 'Arena']) {
    fs.writeFileSync(invalid, `import "../../v2/lib/aosoa.kon" as packed
struct Handle implements Copy { p: *u8 }
@snapshot
struct State {
    field: ${type}
}
func main(): i32 { return 0 }
`);
    assert.match(run(kon, ['check', invalid], 3), /K2-ATTR-003: .*unsafe-region\.kon:5:5/, type);
}
for (const type of ['String', 'Handle', '*u8', 'u64']) {
    const alias = type === 'u64';
    fs.writeFileSync(invalid, `struct Handle implements Copy { address: *u8 }
func transfer(dst: edit AllocList<${type},Arena>, src: view AllocList<${type},Arena>): bool {
    return dst.copyFrom(view ${alias ? 'dst' : 'src'})
}
func main(): i32 { return 0 }
`);
    const message = run(kon, ['check', invalid], alias ? 4 : 3);
    assert.match(message, alias ? /K2-BORROW-001: .*unsafe-region\.kon:3:12/ : /K2-ATTR-003: .*unsafe-region\.kon:3:12/);
}
fs.writeFileSync(invalid, `struct Handle implements Copy { address: *u8 }
func transfer<T>(dst: edit AllocList<T,Arena>, src: view AllocList<T,Arena>): bool where T: Copy {
    return dst.copyFrom(view src)
}
func main(): i32 {
    var a=AllocList<Handle,Arena>.withAllocator(Arena.__cacheAligned(4096))
    let b=AllocList<Handle,Arena>.withAllocator(Arena.__cacheAligned(4096))
    if !transfer<Handle>(edit a,view b) { return 1 }
    return 0
}
`);
assert.match(run(kon, ['check', invalid], 3), /K2-ATTR-003: .*unsafe-region\.kon:3:12/);
const ir = execFileSync(emit, [], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 16 * 1024 * 1024,
    env: { ...env, KON_OWN_FILE: path.join(root, fixture) }
});
const helper = ir.match(/^define internal i1 @kon_copy_lanes\([^]*?^\}/m);
assert.ok(helper);
assert.equal(helper[0].match(/call void @llvm\.memcpy/g)?.length, 1);
assert.match(helper[0], /icmp eq i64[^]*br i1[^]*call void @llvm\.memcpy/);
const functions = ir.match(/^define internal i1 @f\d+\([^]*?^\}/gm);
assert.ok(functions.some(body => (body.match(/call i1 @kon_copy_lanes/g) || []).length === 3));
for (const release of [false, true]) {
    const exe = path.join(work, process.platform === 'win32' ? 'world.exe' : 'world');
    const flags = release ? ['--release'] : [];
    run(kon, ['build', fixture, ...flags, '-o', exe]);
    run(exe, []);
    assert.match(run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emit, clang, ...flags, fixture]),
        /ASan programs: 1 passed, 0 failed/);
    // Arena storage is outside the Kon heap counters.
    assert.match(run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emit, clang,
        ...(release ? [] : ['--debug']), fixture]), /exit 0 (?:\(no allocator activity\)|.*live_blocks=0 live_bytes=0)/);
}
console.log('H4 regions: 3 guarded bulk copies, independent Arena/AoSoA/AoSoAK storage, padding and shape checks O0/O2, ASan, accounting, 9 pinned negatives');
