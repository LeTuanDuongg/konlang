const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { createHash, randomBytes, X509Certificate } = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');

function acceptValue(key) {
  return createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
}

function clientFrame(opcode, bytes) {
  const mask = randomBytes(4);
  return Buffer.concat([Buffer.from([128 | opcode, 128 | bytes.length]), mask,
    Buffer.from(bytes.map((byte, at) => byte ^ mask[at & 3]))]);
}

async function main() {
  const secure = process.argv[2] === '--tls';
  const [command, ...args] = process.argv.slice(secure ? 3 : 2);
  if (!command) throw new Error('usage: node v2/websocket/test.js <runner> [args...]');
  const target = path.resolve(__dirname, '../../target');
  fs.mkdirSync(target, { recursive: true });
  const directory = fs.mkdtempSync(path.join(target, 'ws-loopback-'));
  const listenerPort = path.join(directory, 'listener.port');
  let server;
  const sockets = new Set();
  let poll, peer, upgraded;
  let clientPassed = false;
  let listenerPassed = false;
  function track(socket) {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
  }
  function serve(request, socket) {
    const key = request.headers['sec-websocket-key'];
    if (request.method !== 'GET' || request.url !== '/fixture' || typeof key !== 'string') {
      socket.destroy();
      return;
    }
    const accept = acceptValue(key);
    const head = Buffer.from('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\n' +
      'Upgrade: websocket\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n', 'ascii');
    socket.write(Buffer.concat([head, Buffer.from([0x01, 1, 104, 0x89, 1, 7, 0x80, 1, 105])]));
    let masked = Buffer.alloc(0);
    socket.on('data', chunk => {
      masked = Buffer.concat([masked, chunk]);
      if (masked.length < 15) return;
      clientPassed = masked.length === 15 && masked[0] === 0x8a && masked[1] === 0x81 &&
        (masked[6] ^ masked[2]) === 7 && masked[7] === 0x81 && masked[8] === 0x82 &&
        (masked[13] ^ masked[9]) === 111 && (masked[14] ^ masked[10]) === 107;
      socket.end();
    });
  }
  const identity = ['-NoProfile', '-NonInteractive', '-File', path.join(__dirname, '../tls/test_identity.ps1'), directory];
  const certificates = ['root.der', 'server.pem', 'server-key.pem', 'server.pfx', 'server.sha256',
    'server.thumbprint', 'identity-install'];
  let cleanupIdentity = false;
  const root = path.join(directory, 'root.der');
  try {
    let ca;
    if (secure) {
      execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-File',
        path.join(__dirname, '../tls/test_certificate.ps1'), directory], { stdio: 'inherit' });
      cleanupIdentity = true;
      execFileSync('pwsh', identity, { stdio: 'inherit' });
      ca = new X509Certificate(fs.readFileSync(root)).toString();
      server = https.createServer({ cert: fs.readFileSync(path.join(directory, 'server.pem')),
        key: fs.readFileSync(path.join(directory, 'server-key.pem')), minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' });
    } else {
      server = http.createServer();
    }
    server.on('connection', track);
    server.on('upgrade', serve);
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const env = { ...process.env, KON_WS_TEST_PORT: String(server.address().port),
      KON_WS_TEST_LISTENER_PORT: listenerPort };
    if (secure) {
      env.KON_WS_TEST_ROOT = root;
      env.KON_WS_TEST_IDENTITY = path.join(directory, 'server.sha256');
    }
    poll = setInterval(() => {
      if (!fs.existsSync(listenerPort)) return;
      const port = fs.readFileSync(listenerPort, 'ascii');
      if (!/^[0-9]{1,5}$/.test(port)) return;
      clearInterval(poll);
      if (secure) {
        const key = randomBytes(16).toString('base64');
        peer = https.request({ host: '127.0.0.1', port: Number(port), servername: 'localhost', ca,
          minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2', path: '/fixture', timeout: 3000,
          headers: { Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Version': '13',
            'Sec-WebSocket-Key': key } });
        peer.on('error', error => console.error(error.message));
        peer.on('timeout', () => peer.destroy());
        peer.on('upgrade', (response, socket, head) => {
          upgraded = socket;
          track(socket);
          if (response.statusCode !== 101 || response.headers['sec-websocket-accept'] !== acceptValue(key)) {
            socket.destroy();
            return;
          }
          let received = Buffer.from(head);
          let hasReply = false;
          function read(chunk) {
            received = Buffer.concat([received, chunk]);
            if (!hasReply && received.length >= 4) {
              if (!received.subarray(0, 4).equals(Buffer.from([0x81, 2, 111, 107]))) {
                socket.destroy();
                return;
              }
              hasReply = true;
              received = received.subarray(4);
              socket.write(clientFrame(8, [3, 232]));
            }
            if (hasReply && received.length >= 4) {
              listenerPassed = received.subarray(0, 4).equals(Buffer.from([0x88, 2, 3, 232]));
            }
          }
          socket.on('data', read);
          socket.write(clientFrame(1, [104, 105]));
          read(Buffer.alloc(0));
        });
        peer.end();
        return;
      }
      peer = new WebSocket(`ws://127.0.0.1:${port}/fixture`);
      peer.addEventListener('open', () => peer.send('hi'));
      peer.addEventListener('message', event => {
        listenerPassed = event.data === 'ok';
        peer.close(1000);
      });
    }, 25);
    const status = await new Promise((resolve, reject) => {
      const child = spawn(command, args, { env, stdio: 'inherit', timeout: 120000 });
      child.once('error', reject);
      child.once('exit', resolve);
    });
    if (status !== 0 || !clientPassed || !listenerPassed) {
      throw new Error(`WebSocket status=${status}, client=${clientPassed}, server=${listenerPassed}`);
    }
    console.log(`WebSocket client and server exchanged frames over a loopback ${secure ? 'HTTPS' : 'HTTP'} upgrade`);
  } finally {
    clearInterval(poll);
    if (secure) peer?.destroy();
    else peer?.close();
    upgraded?.destroy();
    for (const socket of sockets) socket.destroy();
    server?.close();
    if (cleanupIdentity) execFileSync('pwsh', [...identity, '-Cleanup'], { stdio: 'inherit' });
    for (const file of certificates) fs.rmSync(path.join(directory, file), { force: true });
    fs.rmSync(listenerPort, { force: true });
    fs.rmdirSync(directory);
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
