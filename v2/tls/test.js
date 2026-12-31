// Execute an already built fixture or a build-and-run harness against isolated loopback servers.
const fs = require('fs');
const path = require('path');
const net = require('net');
const tls = require('tls');
const http = require('http');
const https = require('https');
const { X509Certificate } = require('crypto');
const { execFileSync, spawn } = require('child_process');

const httpMode = process.argv[2] === '--http';
const [command, ...args] = process.argv.slice(httpMode ? 3 : 2);
const files = ['root.der', 'server.pem', 'server-key.pem', 'server.pfx', 'server.port', 'plain.port', 'server.sha256',
  'server.thumbprint', 'identity-install'];
const sockets = new Set();

function listen(server) {
  server.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

async function main() {
  if (!command) throw new Error('usage: node v2/tls/test.js <runner> [args...]');
  const target = path.resolve(__dirname, '../../target');
  fs.mkdirSync(target, { recursive: true });
  const directory = fs.mkdtempSync(path.join(target, 'tls-loopback-'));
  let secure, silent, plain;
  let exchanged = false;
  let accepted = false;
  let plainExchanged = false;
  let plainAccepted = false;
  let poll;
  let plainPoll;
  let peer;
  let plainPeer;
  const identity = ['-NoProfile', '-NonInteractive', '-File', path.join(__dirname, 'test_identity.ps1'), directory];
  let cleanupIdentity = false;
  try {
    execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-File',
      path.join(__dirname, 'test_certificate.ps1'), directory], { stdio: 'inherit' });
    cleanupIdentity = true;
    execFileSync('pwsh', identity, { stdio: 'inherit' });
    const options = {
      cert: fs.readFileSync(path.join(directory, 'server.pem')),
      key: fs.readFileSync(path.join(directory, 'server-key.pem')),
      minVersion: 'TLSv1.2',
      maxVersion: 'TLSv1.2',
    };
    function serveHttp(mark) {
      return (request, response) => {
        let data = '';
        request.setEncoding('ascii');
        request.on('data', chunk => { data += chunk; });
        request.on('end', () => {
          if (request.method !== 'POST' || request.url !== '/fixture' || data !== 'Kon') {
            response.writeHead(400).end();
            return;
          }
          mark();
          response.write('po');
          response.end('ng');
        });
      };
    }
    secure = httpMode ? https.createServer(options, serveHttp(() => { exchanged = true; })) :
      tls.createServer(options, socket => {
      let input = '';
      socket.on('error', () => {});
      socket.on('data', data => {
        input += data.toString('ascii');
        if (input === 'Kon') {
          exchanged = true;
          socket.end('pong');
        } else if (input.length >= 3) {
          socket.destroy();
        }
      });
    });
    silent = net.createServer();
    const port = await listen(secure);
    const silentPort = await listen(silent);
    if (httpMode) plain = http.createServer(serveHttp(() => { plainExchanged = true; }));
    const httpPort = plain ? await listen(plain) : 0;
    const root = path.join(directory, 'root.der');
    const listenerPort = path.join(directory, 'server.port');
    const plainListenerPort = path.join(directory, 'plain.port');
    const env = {
      ...process.env, KON_TLS_TEST_PORT: String(port), KON_TLS_TEST_SILENT_PORT: String(silentPort),
      KON_TLS_TEST_ROOT: root, KON_TLS_TEST_IDENTITY: path.join(directory, 'server.sha256'),
      KON_TLS_TEST_LISTENER_PORT: listenerPort,
      KON_HTTP_TEST_PORT: String(httpPort),
      KON_HTTP_TEST_LISTENER_PORT: plainListenerPort,
    };
    const ca = new X509Certificate(fs.readFileSync(root)).toString();
    function httpClient(protocol, options, mark) {
      const request = protocol.request({
        ...options, host: '127.0.0.1', method: 'POST', path: '/fixture',
        headers: { 'Content-Length': 2, Connection: 'close' }, timeout: 3000,
      }, response => {
        let data = '';
        response.setEncoding('ascii');
        response.on('data', chunk => { data += chunk; });
        response.on('end', () => mark(response.statusCode === 200 && data === 'ok'));
      });
      request.on('timeout', () => request.destroy(new Error('HTTP fixture timed out')));
      request.on('error', error => console.error(`HTTP listener: ${error.message}`));
      request.end('hi');
      return request;
    }
    if (httpMode) {
      plainPoll = setInterval(() => {
        if (!fs.existsSync(plainListenerPort)) return;
        const bound = fs.readFileSync(plainListenerPort, 'ascii');
        if (!/^[0-9]{1,5}$/.test(bound)) return;
        clearInterval(plainPoll);
        plainPeer = httpClient(http, { port: Number(bound) }, result => { plainAccepted = result; });
      }, 25);
    }
    poll = setInterval(() => {
      if (!fs.existsSync(listenerPort)) return;
      const bound = fs.readFileSync(listenerPort, 'ascii');
      if (!/^[0-9]{1,5}$/.test(bound)) return;
      clearInterval(poll);
      if (httpMode) {
        peer = httpClient(https, { port: Number(bound), servername: 'localhost', ca,
          minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' }, result => { accepted = result; });
        return;
      }
      peer = tls.connect({
        host: '127.0.0.1', port: Number(bound), servername: 'localhost', ca,
        minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2',
      }, () => peer.write('hi'));
      let reply = '';
      peer.on('data', data => {
        reply += data.toString('ascii');
        if (reply === 'ok') accepted = true;
      });
      peer.on('error', error => console.error(`TLS listener: ${error.message}`));
    }, 25);
    const status = await new Promise((resolve, reject) => {
      const child = spawn(command, args, { env, stdio: 'inherit', timeout: 240000 });
      child.once('error', reject);
      child.once('exit', resolve);
    });
    if (status !== 0 || !exchanged || !accepted || (httpMode && (!plainExchanged || !plainAccepted)))
      throw new Error(`TLS runner exit=${status}, client=${exchanged}, listener=${accepted}`);
    console.log(httpMode ? 'HTTP/TCP and HTTPS client/server exchanges verified' :
      'TLS loopback client and server verified; rejected untrusted and wrong-name certificates; timed out');
  } finally {
    clearInterval(poll);
    clearInterval(plainPoll);
    peer?.destroy();
    plainPeer?.destroy();
    for (const socket of sockets) socket.destroy();
    secure?.close();
    silent?.close();
    plain?.close();
    if (cleanupIdentity)
      execFileSync('pwsh', [...identity, '-Cleanup'], { stdio: 'inherit' });
    for (const file of files) fs.rmSync(path.join(directory, file), { force: true });
    fs.rmdirSync(directory);
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
