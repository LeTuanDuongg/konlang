'use strict';
// Track B programs as real ELF executables on an explicitly selected adb device.
// x86_64 runs natively on an x86_64 device or emulator; arm64-v8a on such a device runs under ARM translation
// (reported as "translated"), and only a physical ARM64 device is a hardware result.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const adb = process.env.ADB || path.join(process.env.LOCALAPPDATA, 'Android/Sdk/platform-tools/adb.exe');
const serial = process.env.ANDROID_SERIAL;
assert.ok(serial, 'ANDROID_SERIAL must select the test device');
function run(program, args, expected = 0) {
  const result = spawnSync(program, args, { cwd: root, env: process.env, encoding: 'utf8', timeout: 180000 });
  assert.ifError(result.error);
  if (expected !== null) assert.equal(result.status, expected, result.stdout + result.stderr);
  return result;
}
const shell = args => run(adb, ['-s', serial, 'shell', ...args]).stdout.trim();
const abis = shell(['getprop', 'ro.product.cpu.abilist']);
const physical = shell(['getprop', 'ro.kernel.qemu']) !== '1';
console.log(`device ${serial}: API ${shell(['getprop', 'ro.build.version.sdk'])}; ABIs ${abis}; ${physical ? 'physical device' : 'emulator'}`);
const x = 'v2/compiler/tests/fixtures/';
// [name, source, expected stdout (null: not compared), expected exit (null: any non-zero trap)]
const cases = [
  ['xmod-concrete', x + 'iterator-xmod/run-concrete.kon', '1', 0],
  ['xmod-generic', x + 'iterator-xmod/run-generic.kon', '2', 0],
  ['xmod-for-loop', x + 'iterator-xmod/run-for-loop.kon', '1\n2', 0],
  ['xmod-bound', x + 'iterator-xmod/run-bound-ok.kon', '2', 0],
  ['xmod-pair', x + 'iterator-xmod/run-pair-first.kon', '3', 0],
  ['copy-instance', x + 'copy-semantics/run-instance-copy.kon', '', 0],
  ['bounds-copy-iter', x + 'track-b-core/run-bounds-copy-iterator.kon', '4', 0],
  ['field-call', x + 'track-b-core/run-field-call.kon', '5', 0],
  ['trap-reserve-huge', x + 'track-b-core/trap-reserve-huge.kon', '', null],
  ['trap-reserve-overflow', x + 'track-b-core/trap-reserve-overflow.kon', '', null],
  ['iter_test', 'v2/lib/iter_test.kon', '', 0],
  ['result_test', 'v2/lib/result_test.kon', '', 0],
  ['derive-struct-key', x + 'derive-a7/struct-key.kon', '', 0],
  ['derive-enum-payload', x + 'derive-a7/enum-payload.kon', '', 0],
  ['derive-generic-use', x + 'derive-a7/generic-use.kon', '', 0],
];
let passed = 0;
for (const [abi, machine] of [['x86_64', 62], ['arm64-v8a', 183]]) {
  const mode = abi === 'x86_64' ? (physical ? 'native' : 'native on emulator') : (physical ? 'hardware' : 'translated');
  for (const [name, source, stdout, exit] of cases) {
    const output = path.join(root, 'target/android', `tb-${name}-${abi}`);
    run(process.execPath, [path.join(__dirname, 'build.js'), 'exe', source, output, '--abi', abi]);
    assert.equal(fs.readFileSync(output).readUInt16LE(18), machine, 'wrong ELF architecture');
    const remote = `/data/local/tmp/kon-tb-${name}-${abi}`;
    run(adb, ['-s', serial, 'push', output, remote]);
    shell(['chmod', '700', remote]);
    const result = run(adb, ['-s', serial, 'shell', remote], null);
    if (exit === null) assert.notEqual(result.status, 0, `${name} must trap`);
    else assert.equal(result.status, exit, `${name}: ${result.stdout}${result.stderr}`);
    if (exit === 0) assert.equal(result.stdout.replace(/\r\n/g, '\n').trim(), stdout, name);
    shell(['rm', remote]);
    console.log(`PASS ${abi} (${mode}) ${name}`);
    passed++;
  }
}
console.log(`Track B Android: ${passed}/${cases.length * 2} programs passed (${physical ? 'physical' : 'emulator only'})`);
