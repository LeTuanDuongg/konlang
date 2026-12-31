'use strict';
// Real ELF execution on an explicitly selected adb device; ARM translation is reported separately.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const compiler = path.resolve(process.env.KON || path.join(root, 'target/v2-current/kon.exe'));
const adb = process.env.ADB || path.join(process.env.LOCALAPPDATA, 'Android/Sdk/platform-tools/adb.exe');
const serial = process.env.ANDROID_SERIAL;
assert.ok(serial, 'ANDROID_SERIAL must select the test device');
console.log(`compiler ${compiler}; SHA-256 ${require('node:crypto').createHash('sha256').update(fs.readFileSync(compiler)).digest('hex')}`);
function run(program, args, expected = 0) {
  const result = spawnSync(program, args, { cwd: root, env: process.env, encoding: 'utf8', timeout: 120000 });
  assert.ifError(result.error);
  assert.equal(result.status, expected, result.stdout + result.stderr);
  return result.stdout.trim();
}
const shell = args => run(adb, ['-s', serial, 'shell', ...args]);
console.log(`device ${serial}: API ${shell(['getprop', 'ro.build.version.sdk'])}; ABIs ${shell(['getprop', 'ro.product.cpu.abilist'])}`);
const cases = [
  ['hello', 'v2/android/hello.kon', 0, []],
  ['floats', 'v2/compiler/tests/fixtures/native-floats.kon', 0, []],
  ['drops', 'v2/compiler/tests/fixtures/native-drops.kon', 8, []],
  ['arrays', 'v2/compiler/tests/fixtures/native-fixed-array.kon', 0, []],
  ['aggregate-abi', 'v2/compiler/tests/fixtures/native-aggregate-abi.kon', 0, ['--link', 'v2/compiler/tests/aggregate_abi.c']]
];
for (const [abi, machine] of [['x86_64', 62], ['arm64-v8a', 183]]) {
  for (const [name, source, expected, extra] of cases) {
    const output = path.join(root, 'target/android', `${name}-${abi}`);
    run(process.execPath, [path.join(__dirname, 'build.js'), 'exe', source, output, '--abi', abi, ...extra]);
    assert.equal(fs.readFileSync(output).readUInt16LE(18), machine, 'wrong ELF architecture');
    const remote = `/data/local/tmp/kon-${name}-${abi}`;
    run(adb, ['-s', serial, 'push', output, remote]);
    shell(['chmod', '700', remote]);
    const printed = run(adb, ['-s', serial, 'shell', remote], expected);
    if (name === 'hello') assert.equal(printed, 'hello from Kon on Android');
    shell(['rm', remote]);
    console.log(`PASS ${abi} ${name} (exit ${expected})`);
  }
}
const rejected = spawnSync(process.execPath, [path.join(__dirname, 'build.js'), 'exe',
  'v2/compiler/tests/fixtures/reject-aggregate-abi-owned.kon', path.join(root, 'target/android/rejected'), '--abi', 'x86_64'],
  { cwd: root, encoding: 'utf8', timeout: 120000 });
assert.notEqual(rejected.status, 0);
assert.match(rejected.stderr, /K2-FFI-001/);
console.log('PASS owning aggregate rejected before Android linking');
