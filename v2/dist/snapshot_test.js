'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const kon = path.resolve(process.argv[2]);
const root = path.resolve(__dirname, '../..');
const work = fs.mkdtempSync(path.join(root, 'target/i10-dist-snapshot-'));
const folder = path.join(work, 'tests with spaces');
fs.mkdirSync(folder);
fs.copyFileSync(path.join(root, 'v2/compiler/tests/fixtures/i10/rgba_test.kon'), path.join(folder, 'rgba_test.kon'));
const snapshots = path.join(folder, 'snapshots');
const golden = path.join(snapshots, 'rgba.rgba');
const checksum = golden + '.sha256';
const actual = path.join(snapshots, 'rgba.actual.rgba');
const difference = path.join(snapshots, 'rgba.diff.rgba');
const oldBytes = Buffer.from([0, 4, 8, 255, 11, 15, 19, 255]);
const newBytes = Buffer.from([0, 4, 8, 255, 11, 15, 24, 255]);
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function test(args, status, shift, target = folder) {
    const env = { ...process.env };
    delete env.KON_I10_SHIFT;
    if (shift !== undefined) env.KON_I10_SHIFT = String(shift);
    const result = spawnSync(kon, ['test', target, ...args], { cwd: work, env, encoding: 'utf8', timeout: 180000, windowsHide: true });
    assert.ifError(result.error);
    const output = result.stdout + result.stderr;
    assert.equal(result.status, status, output);
    return output;
}

test([], 0);
assert.ok(!fs.existsSync(snapshots), 'plain tests should not write snapshots');
assert.match(test(['--snapshot'], 1), /"status":"missing_golden"/);
assert.ok(!fs.existsSync(snapshots), 'checking a missing golden must not create it');
assert.match(test(['--update-snapshots'], 0), /"status":"updated"/);
assert.deepEqual(fs.readFileSync(golden), oldBytes);
assert.equal(fs.readFileSync(checksum, 'utf8'), `1 2 ${sha(oldBytes)}\n`);
test(['--snapshot'], 0);
test(['--snapshot'], 0, 1);
assert.ok(!fs.existsSync(actual));

function mismatch() {
    const output = test(['--snapshot'], 1, 5);
    return JSON.parse(output.split(/\r?\n/).find(line => line.startsWith('{')));
}
const expectedReport = { snapshot: 'rgba', status: 'mismatch', pixels: 1, max_delta: 5, x: 0, y: 1,
    expected_sha256: sha(oldBytes), actual_sha256: sha(newBytes) };
assert.deepEqual(mismatch(), expectedReport);
assert.deepEqual(mismatch(), expectedReport);
assert.deepEqual(fs.readFileSync(actual), newBytes);
assert.deepEqual(fs.readFileSync(difference), Buffer.from([0, 0, 0, 255, 255, 0, 0, 255]));
assert.deepEqual(fs.readFileSync(golden), oldBytes);

test(['--snapshot', '--update-snapshots'], 0, 5);
assert.deepEqual(fs.readFileSync(golden), newBytes);
assert.equal(fs.readFileSync(checksum, 'utf8'), `1 2 ${sha(newBytes)}\n`);
test(['--snapshot'], 0, 5);
fs.writeFileSync(checksum, `2 1 ${sha(newBytes)}\n`);
assert.match(test(['--snapshot'], 1, 5), /"status":"invalid_golden"/);
console.log(`I10 packaged RGBA snapshots: explicit updates, missing golden, tolerance, stable JSON/diff and checksum/shape validation passed (${work})`);

const audioTests = path.join(work, 'audio tests');
fs.mkdirSync(audioTests);
fs.copyFileSync(path.join(root, 'v2/compiler/tests/fixtures/i10/audio_test.kon'), path.join(audioTests, 'audio_test.kon'));
const audioFolder = path.join(audioTests, 'snapshots');
const wav = path.join(audioFolder, 'audio.wav');
const actualWav = path.join(audioFolder, 'audio.actual.wav');
const diffWav = path.join(audioFolder, 'audio.diff.wav');

function pcmWave(samples, rate = 48000) {
    const header = Buffer.alloc(44);
    header.write('RIFF', 0); header.writeUInt32LE(36 + samples.length * 2, 4);
    header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20); header.writeUInt16LE(2, 22);
    header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 4, 28);
    header.writeUInt16LE(4, 32); header.writeUInt16LE(16, 34);
    header.write('data', 36); header.writeUInt32LE(samples.length * 2, 40);
    const data = Buffer.alloc(samples.length * 2);
    samples.forEach((sample, i) => data.writeInt16LE(sample, 2 * i));
    return Buffer.concat([header, data]);
}

const originalWav = pcmWave([-32768, 10, 20, 32767]);
const changedWav = pcmWave([-32768, 10, 20, 32762]);
const audio = (args, status, shift) => test(args, status, shift, audioTests);
audio([], 0);
assert.ok(!fs.existsSync(audioFolder));
assert.match(audio(['--snapshot'], 1), /"snapshot":"wav","status":"missing_golden"/);
assert.ok(!fs.existsSync(audioFolder));
assert.match(audio(['--update-snapshots'], 0), /"snapshot":"wav","status":"updated"/);
assert.deepEqual(fs.readFileSync(wav), originalWav);
audio(['--snapshot'], 0);
audio(['--snapshot'], 0, 1);
assert.ok(!fs.existsSync(actualWav));

for (let i = 0; i < 2; ++i) {
    const report = JSON.parse(audio(['--snapshot'], 1, 5).split(/\r?\n/).find(line => line.startsWith('{')));
    assert.deepEqual(report, { snapshot: 'wav', status: 'mismatch', samples: 1, max_delta: 5, sample: 3,
        frame: 1, channel: 1, expected_sha256: sha(originalWav), actual_sha256: sha(changedWav) });
}
assert.deepEqual(fs.readFileSync(actualWav), changedWav);
assert.deepEqual(fs.readFileSync(diffWav), pcmWave([0, 0, 0, -5]));
assert.deepEqual(fs.readFileSync(wav), originalWav);

const padded = Buffer.concat([originalWav.subarray(0, 36), Buffer.from([74, 85, 78, 75, 1, 0, 0, 0, 99, 0]), originalWav.subarray(36)]);
padded.writeUInt32LE(padded.length - 8, 4);
fs.writeFileSync(wav, padded);
audio(['--snapshot'], 0);
const corrupt = Buffer.from(originalWav);
corrupt.writeUInt32LE(0xffffffff, 40);
fs.writeFileSync(wav, corrupt);
assert.match(audio(['--snapshot'], 1), /"status":"invalid_golden"/);
assert.deepEqual(fs.readFileSync(wav), corrupt);
fs.writeFileSync(wav, pcmWave([-32768, 10, 20, 32767], 44100));
assert.match(audio(['--snapshot'], 1), /"status":"audio_shape_mismatch"/);
audio(['--update-snapshots'], 0, 5);
assert.deepEqual(fs.readFileSync(wav), changedWav);
audio(['--snapshot'], 0, 5);
console.log('I10 packaged WAV snapshots: PCM bytes, padded chunks, malformed size, tolerance, diff and explicit update passed');
