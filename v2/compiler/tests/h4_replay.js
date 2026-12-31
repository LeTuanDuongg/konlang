'use strict';
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [kon, emit, clang] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/h4-replay-'));
const fixture = 'v2/compiler/tests/fixtures/h4/combat-replay.kon';
const env = { ...process.env, KON_CC: clang };

function run(executable, args) {
    const result = spawnSync(executable, args, { cwd: root, env, encoding: 'utf8', timeout: 120000, windowsHide: true });
    assert.ifError(result.error);
    const output = result.stdout + result.stderr;
    assert.equal(result.status, 0, output);
    return output;
}

// Independent raw LZ4 block reader. A match may overlap its own output.
function expand(payload) {
    assert.equal(payload.readUInt32LE(0), 256);
    const out = Buffer.alloc(256);
    let at = 4, used = 0;
    function length(n) {
        if (n === 15) {
            let extra;
            do {
                assert.ok(at < payload.length);
                extra = payload[at++];
                n += extra;
            } while (extra === 255);
        }
        return n;
    }
    while (at < payload.length) {
        const token = payload[at++];
        const literals = length(token >>> 4);
        assert.ok(at + literals <= payload.length && used + literals <= out.length);
        payload.copy(out, used, at, at + literals);
        at += literals;
        used += literals;
        if (at === payload.length) {
            assert.ok(literals >= 5);
            assert.equal(used, out.length);
            return out;
        }
        const distance = payload.readUInt16LE(at);
        at += 2;
        assert.ok(distance > 0 && distance <= used && used <= out.length - 12);
        const matched = length(token & 15) + 4;
        assert.ok(used + matched <= out.length - 5);
        for (let i = 0; i < matched; i++, used++) out[used] = out[used - distance];
    }
    assert.fail('missing final literal sequence');
}

// Compute the reference from the saved input and validate every keyframe,
// rather than accepting equality between two runs of the same Kon code.
function verify(bytes) {
    assert.equal(bytes.subarray(0, 4).toString('ascii'), 'KRP1');
    assert.equal(bytes.readUInt32LE(4), 1000);
    assert.equal(bytes.readUInt32LE(8), 11);
    assert.ok(bytes.length < 12 + 1000 * 16 + 11 * (12 + 256));
    const entities = Array.from({ length: 8 }, () => [500, 0, 0, 0]);
    let frame = 12 + 1000 * 16;
    let state;
    for (let tick = 0; tick <= 1000; ++tick) {
        if (tick % 100 === 0) {
            assert.equal(bytes.readUInt32LE(frame), tick);
            const size = bytes.readUInt32LE(frame + 4);
            assert.ok(size < 256);
            assert.equal(bytes.readUInt32LE(frame + 8), 1);
            state = Buffer.alloc(256);
            entities.flat().forEach((field, i) => state.writeBigInt64LE(BigInt(field), 8 * i));
            assert.deepEqual(expand(bytes.subarray(frame + 12, frame + 12 + size)), state);
            frame += 12 + size;
        }
        if (tick === 1000) break;
        const offset = 12 + tick * 16;
        assert.equal(bytes.readUInt32LE(offset), tick);
        const buttons = bytes.readBigUInt64LE(offset + 4);
        const x = bytes.readInt16LE(offset + 12);
        const y = bytes.readInt16LE(offset + 14);
        assert.equal(buttons, tick % 3 === 0 ? 1n : 0n);
        assert.equal(x, (tick % 13) - 6);
        assert.equal(y, (tick % 17) - 8);
        const attacker = entities[tick % 8];
        const victim = entities[(tick + 3) % 8];
        attacker[2] += x;
        attacker[3] += y;
        if (buttons & 1n) victim[0] = victim[0] > 3 ? victim[0] - 3 : 500;
        attacker[1] = (attacker[1] + tick + 5) % 101;
    }
    assert.equal(frame, bytes.length);
    return createHash('sha256').update(state).digest('hex');
}

let previous;
let digest;
for (const mode of ['O0', 'O2']) {
    const exe = path.join(work, `combat-${mode}.exe`);
    const recording = path.join(work, `combat-${mode}.krp`);
    run(kon, ['build', fixture, '--deterministic', '-o', exe, ...(mode === 'O2' ? ['--release'] : []), '--link', 'v2/lib/sys.c']);
    const output = run(exe, [recording]).trim();
    const bytes = fs.readFileSync(recording);
    digest = verify(bytes);
    assert.equal(digest, '93e19c40092dbc1db56724aef17f0d1f7c41f24e29da3f0b9740874b6b05f9fa');
    assert.equal(output, digest);
    if (previous) assert.deepEqual(bytes, previous);
    previous = bytes;
    const asan = run(process.execPath, ['benchmarks/v3/core/tools/asan_run.js', emit, clang,
        ...(mode === 'O2' ? ['--release'] : []), fixture]);
    assert.match(asan, /ASan programs: 1 passed, 0 failed/);
    const accounting = run(process.execPath, ['benchmarks/v3/core/tools/acct_run.js', emit, clang,
        ...(mode === 'O0' ? ['--debug'] : []), fixture]);
    assert.match(accounting, /exit 0 .*live_blocks=0 live_bytes=0/);
}
console.log(`H4 replay: 1000 combat ticks, disk round trip, seek 500, matching O0/O2 recordings, ASan and accounting. SHA-256 ${digest}. Evidence: ${work}`);
