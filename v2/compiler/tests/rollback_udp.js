'use strict';

// node v2/compiler/tests/rollback_udp.js KON CLANG
// std/rollback.kon between two processes over loopback UDP with loss, reordering and jitter.
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const dgram = require('node:dgram');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

assert.ok(process.argv.length === 4, 'usage: rollback_udp.js KON CLANG');
const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-rollback-'));
const windows = process.platform === 'win32';
const binary = path.join(work, 'peer' + (windows ? '.exe' : ''));
const env = { ...process.env, KON_CC: clang, PATH: process.env.PATH + path.delimiter + path.dirname(clang) };
const built = spawnSync(kon, ['build', 'v2/compiler/tests/rollback_udp_peer.kon', '-o', binary, '--release',
    ...(windows ? ['--link', 'v2/lib/net.c', '-lws2_32'] : ['--link', 'v2/lib/net.c'])], { cwd: root, env, encoding: 'utf8' });
assert.equal(built.status, 0, built.stdout + built.stderr);

const freePort = () => new Promise(resolve => {
    const socket = dgram.createSocket('udp4');
    socket.bind(0, '127.0.0.1', () => { const { port } = socket.address(); socket.close(() => resolve(port)); });
});
const run = args => new Promise(resolve => {
    const child = spawn(binary, args, { env, windowsHide: true });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    const timer = setTimeout(() => child.kill(), 120000);
    child.on('close', code => { clearTimeout(timer); resolve({ code, out: out.trim() }); });
});

(async () => {
    // Loss and reordering, then the same with up to 40 ms of jitter on every packet (a frame is 16 ms).
    for (const jitter of [0, 40]) {
        const one = await freePort();
        const two = await freePort();
        const [a, b] = await Promise.all([run(['0', String(one), String(two), '600', String(jitter)]),
            run(['1', String(two), String(one), '600', String(jitter)])]);
        assert.equal(a.code, 0, a.out);
        assert.equal(b.code, 0, b.out);
        const [hashA, backA, delayA, jitterA, endA] = a.out.split(' ');
        const [hashB, backB, delayB, jitterB, endB] = b.out.split(' ');
        assert.equal(hashA, hashB, `the two machines differ (jitter ${jitter} ms)`);
        assert.ok(Number(backA) + Number(backB) > 0, 'nothing was guessed wrong, so rollback was not exercised');
        if (jitter > 0) assert.ok(Math.max(Number(delayA), Number(delayB)) > 2, 'the input delay did not follow the jitter');
        console.log(`rollback over UDP, jitter up to ${jitter} ms: 600 frames equal on both processes, rollbacks ${backA} and ${backB}, ` +
            `highest delay ${delayA} and ${delayB} (last ${endA} and ${endB}), measured jitter ${jitterA} and ${jitterB} frames`);
    }
    fs.rmSync(work, { recursive: true, force: true });
})().catch(error => { console.error(error.message); process.exit(1); });
