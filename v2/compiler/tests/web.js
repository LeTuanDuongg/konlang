'use strict';
// node v2/compiler/tests/web.js KON CLANG
// `kon build --target wasm32 --web` and `kon play --web`: a computing program prints in JavaScript what it prints on
// Windows, the two `kon new` games reach the same state as under `kon play --headless`, every import is there, the
// WebGL2 demo draws and answers in a real browser when one is installed, and the server gives away nothing else.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2).map(file => path.resolve(file));
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/web-test-'));
// No sysroot: the target must not need one.
const env = { ...process.env, KON_CC: clang };
for (const name of ['KON_WASI_SYSROOT', 'KON_WASI_BUILTINS']) delete env[name];
const at = (...parts) => path.join(work, ...parts);
const fixtures = path.join(__dirname, 'fixtures/web');
const children = [];

function run(program, args, expected = 0, options = {}) {
    const result = spawnSync(program, args, { cwd: work, env, encoding: 'utf8', timeout: 300000, maxBuffer: 64 << 20, windowsHide: true, ...options });
    assert.ifError(result.error);
    assert.equal(result.status, expected, `${path.basename(program)} ${args.join(' ')}: ${result.stdout}${result.stderr}`);
    return result.stdout + result.stderr;
}
const build = (entry, out, flags = [], expected = 0) => run(kon, ['build', '--target', 'wasm32', '--web', entry, '-o', out, ...flags], expected);
const sleep = millis => new Promise(resolve => setTimeout(resolve, millis));

/** Sends bytes as they are, which fetch would tidy up first. */
function raw(port, text, host = '127.0.0.1') {
    return new Promise((resolve, reject) => {
        const socket = net.connect(port, host, () => socket.write(text));
        const parts = [];
        socket.setTimeout(8000, () => socket.destroy(new Error('timeout')));
        socket.on('data', part => parts.push(part));
        socket.on('error', error => parts.length ? resolve(Buffer.concat(parts)) : reject(error));
        socket.on('close', () => resolve(Buffer.concat(parts)));
    });
}

async function serve(args) {
    const child = spawn(kon, ['play', '--web', ...args], { cwd: work, env, windowsHide: true });
    children.push(child);
    const server = { child, said: '' };
    child.stdout.on('data', part => { server.said += part; });
    child.stderr.on('data', part => { server.said += part; });
    for (let i = 0; i < 1200 && !/http:\/\/127\.0\.0\.1:\d+/.test(server.said); i++) await sleep(50);
    const found = /http:\/\/127\.0\.0\.1:(\d+)/.exec(server.said);
    assert(found, server.said);
    server.port = Number(found[1]);
    server.url = `http://127.0.0.1:${server.port}/`;
    server.build = async () => (await fetch(`${server.url}__kon/build`)).json();
    return server;
}

/** What a WebGL2 context is asked, in place of a graphics card. */
function fakeGl() {
    const calls = [];
    const gl = new Proxy({}, {
        get(_, name) {
            if (name === 'calls') return calls;
            if (typeof name === 'string' && /^[A-Z0-9_]+$/.test(name)) return name;
            return (...given) => {
                calls.push([name, ...given]);
                if (name === 'getAttribLocation') return given[1] === 'place' ? 0 : 1;
                if (name === 'getUniformLocation') return given[1];
                if (/^(create|get)/.test(name)) return { made: name };
            };
        },
    });
    return gl;
}

/** A WebGPU device in place of a graphics card: buffers are bytes, and the one shader of gpu_sum.kon, a sum of each
    256 numbers, is done here. It shows that numbers go from the program to the card and back. */
function fakeGpu() {
    const calls = [];
    const buffer = size => ({ size, bytes: new Uint8Array(size), destroy() {}, mapAsync: async () => {}, getMappedRange() { return this.bytes.buffer; } });
    const pass = {
        setPipeline() {}, setVertexBuffer() {}, setIndexBuffer() {}, end() {},
        setBindGroup(index, group) { this.group = group; },
        draw: (...given) => calls.push(['draw', ...given]),
        dispatchWorkgroups(count) {
            calls.push(['dispatch', count]);
            const [numbers, partial] = this.group.entries.map(entry => new Uint32Array(entry.resource.buffer.bytes.buffer));
            for (let group = 0; group < count; group++) for (let i = 0; i < 256; i++) partial[group] += numbers[group * 256 + i];
        },
    };
    const pipeline = kind => descriptor => { calls.push([kind, descriptor]); return { getBindGroupLayout: group => ({ group }) }; };
    const device = {
        calls, limits: { maxBufferSize: 1 << 28 }, addEventListener() {},
        createBuffer: descriptor => { calls.push(['createBuffer', descriptor.size, descriptor.usage]); return buffer(descriptor.size); },
        createShaderModule: descriptor => ({ code: descriptor.code }),
        createComputePipeline: pipeline('compute'), createRenderPipeline: pipeline('render'),
        createBindGroup: descriptor => descriptor,
        createTexture: descriptor => ({ width: descriptor.size[0], height: descriptor.size[1], createView: () => ({}), destroy() {} }),
        createCommandEncoder: () => ({
            beginComputePass: () => pass, finish: () => ({}),
            beginRenderPass: descriptor => { calls.push(['frame', descriptor.colorAttachments[0].clearValue]); return pass; },
            copyBufferToBuffer: (from, at, to, toAt, size) => to.bytes.set(from.bytes.subarray(at, at + size), toAt),
        }),
        queue: { writeBuffer: (to, at, data, from, size) => to.bytes.set(new Uint8Array(data, from, size), at), submit() {} },
    };
    return { device, requestAdapter: async () => ({ requestDevice: async () => device }) };
}

/** Evaluates an expression in a page of a headless browser, through its debugging port. */
async function browse(browser, url, steps) {
    const profile = fs.mkdtempSync(at('browser-'));
    const child = spawn(browser, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
        '--disable-background-networking', '--enable-unsafe-swiftshader', '--window-size=900,700', url], { stdio: 'ignore', windowsHide: true });
    children.push(child);
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 200 && !fs.existsSync(portFile); i++) await sleep(50);
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    let target;
    for (let i = 0; i < 100 && !target; i++) {
        target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(item => item.type === 'page' && item.url.startsWith(url));
        if (!target) await sleep(50);
    }
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    const waiting = new Map();
    let next = 1;
    socket.onmessage = event => { const message = JSON.parse(event.data); if (waiting.has(message.id)) waiting.get(message.id)(message); };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
        const id = next++, timer = setTimeout(() => reject(new Error(`${method} timed out`)), 20000);
        waiting.set(id, message => { clearTimeout(timer); if (message.error) reject(new Error(message.error.message)); else resolve(message.result); });
        socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async expression => {
        const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
        return result.result.value;
    };
    try {
        for (let i = 0; i < 200 && !(await evaluate('document.body && document.body.dataset.kon')); i++) await sleep(50);
        return await steps(evaluate, send);
    } finally {
        // Let the browser close its own processes, so its profile can be removed.
        const ended = new Promise(resolve => child.once('close', resolve));
        await Promise.race([send('Browser.close').catch(() => {}), sleep(2000)]);
        await Promise.race([ended, sleep(5000)]);
        child.kill();
    }
}

async function main() {
    const sizes = {};
    let gpuFound = '';
    // ---- One program, the same bytes on both sides ----
    // spec: 26.155/it-is-the-same-everywhere
    run(kon, ['build', path.join(fixtures, 'compute.kon'), '-o', at('compute.exe'), '--release']);
    const native = spawnSync(at('compute.exe'), [], { encoding: 'utf8', maxBuffer: 16 << 20 });
    assert.equal(native.status, 37);
    const wanted = native.stdout.replaceAll('\r\n', '\n').trimEnd().split('\n');
    let runtime;
    for (const [mode, flags] of [['O0', []], ['release', ['--release']]]) {
        build(path.join(fixtures, 'compute.kon'), `compute-${mode}`, flags);
        assert.deepEqual(fs.readdirSync(at(`compute-${mode}`)).sort(), ['app.js', 'app.wasm', 'index.html'], 'a bundle is three files');
        fs.copyFileSync(at(`compute-${mode}/app.js`), at('app.mjs'));
        runtime ||= await import(pathToFileURL(at('app.mjs')).href);
        const lines = [];
        const host = await new runtime.KonHost({ print: text => lines.push(...text.split('\n')) }).load(fs.readFileSync(at(`compute-${mode}/app.wasm`)));
        assert.equal(host.start(), 37);
        assert.equal(lines.length, wanted.length);
        for (let i = 0; i < lines.length; i++) assert.equal(lines[i], wanted[i], `${mode}, line ${i + 1}`);
        assert.equal(host.exports.kon_web_live_blocks(), 0, 'everything is freed');
        sizes[`compute ${mode}`] = fs.statSync(at(`compute-${mode}/app.wasm`)).size;
    }

    // ---- What may be imported is what the runtime has ----
    const listed = fs.readFileSync(path.join(root, 'v2/runtime/web/imports.txt'), 'utf8').trim().split('\n');
    // WebGPU's functions are in a part of app.js that only a program that imports them gets.
    const plain = listed.filter(name => !name.startsWith('kon_wgpu_'));
    assert(plain.length < listed.length);
    assert.deepEqual(Object.keys(new runtime.KonHost().imports().env).sort(), [...plain].sort());
    const declared = [...fs.readFileSync(path.join(root, 'v2/lib/web.kon'), 'utf8').matchAll(/extern "C" func (\w+)/g)].map(match => match[1]);
    for (const name of declared) assert(listed.includes(name), `${name} of std/web.kon`);
    fs.writeFileSync(at('missing.kon'), 'extern "C" func not_in_a_browser(): i32\nfunc main(): i32 { unsafe { return not_in_a_browser() } }\n');
    assert.match(build('missing.kon', 'missing', [], 1), /undefined symbol: not_in_a_browser/);
    assert(!fs.existsSync(at('missing/app.wasm')));
    fs.writeFileSync(at('neither.kon'), 'pub func other(): i32 { return 1 }\n');
    assert.match(build('neither.kon', 'neither', [], 1), /needs `func main\(\): i32`, or `pub func init/);
    assert.match(run(kon, ['build', 'missing.kon', '--target', 'wasm32', '-o', 'x.wasm'], 2), /wasm32 needs --web/);

    // ---- A stack that overflows and a list index out of range stop the program, and memory has a limit ----
    fs.writeFileSync(at('stops.kon'), `
func deep(n: u64): u64 {
    var room: [u64; 64] = [0; 64]
    room[n % 64] = n
    return deep(n + 1) + room[(n + 1) % 64]
}
export func overflow(): u64 { return deep(0) }
export func outside(at: u32): u32 { let items: List<u32> = list[1, 2, 3]
    return items[at as u64] }
export func huge(): u32 { var all: List<List<u8>> = list[]
    for i in 0..(5000 as u64) { all.add(List<u8>.filled(1000000, 1)) }
    return all.length as u32 }
func main(): i32 { return 0 }
`);
    build('stops.kon', 'stops', ['--release']);

    // ---- The games of `kon new`, against the native host ----
    for (const kind of ['game2d', 'game3d']) {
        run(kon, ['new', kind, `--${kind}`]);
        build(`${kind}/src/game.kon`, `${kind}-web`, ['--release']);
        const module = new WebAssembly.Module(fs.readFileSync(at(`${kind}-web/app.wasm`)));
        for (const item of WebAssembly.Module.imports(module)) assert(item.module === 'env' && listed.includes(item.name), item.name);
        for (const name of ['kon_web_start', 'kon_web_step', 'kon_web_render', 'kon_web_stop', 'memory']) assert(WebAssembly.Module.exports(module).some(item => item.name === name));
        const host = await new runtime.KonHost().load(module);
        host.start();
        for (let i = 0; i < 240; i++) {
            host.input = i < 60 ? { moveX: 1 } : i < 90 ? { buttons: 1, moveX: 0.5 } : i < 170 ? { moveX: -1, moveY: 1 } : { moveY: -1 };
            host.step(i === 239);
        }
        host.render();
        assert(host.frame && host.frame.pixels.length === host.frame.width * host.frame.height * 4);
        run(kon, ['play', kind, '--headless', '--ticks', '240', '--shot-dir', 'shots', '--inputs', '60*moveX=1;30*buttons=1,moveX=0.5;80*moveX=-1,moveY=1;70*moveY=-1']);
        const told = JSON.parse(fs.readFileSync(at('shots/telemetry.json'), 'utf8'));
        const hash = BigInt.asUintN(64, host.state);
        assert.equal(hash, BigInt(/"stateHash":\s*"?(\d+|0x[0-9a-f]+)/.exec(fs.readFileSync(at('shots/telemetry.json'), 'utf8'))[1]), `${kind}: the same state after 240 steps`);
        assert.deepEqual([...host.numbers].slice(0, told.numbers.length), told.numbers);
        host.stop();
        assert.equal(host.exports.kon_web_live_blocks(), 0, `${kind} leaks`);
        sizes[kind] = fs.statSync(at(`${kind}-web/app.wasm`)).size;
    }

    // ---- The WebGL2 demo, with a recorded context ----
    build(path.join(fixtures, 'orbit.kon'), 'orbit', ['--release']);
    sizes.orbit = fs.statSync(at('orbit/app.wasm')).size;
    const gl = fakeGl();
    const host = await new runtime.KonHost({ gl }).load(fs.readFileSync(at('orbit/app.wasm')));
    host.start();
    assert.deepEqual(host.size, [640, 360]);
    assert.equal(gl.calls.filter(call => call[0] === 'shaderSource').length, 2);
    for (const call of gl.calls.filter(call => call[0] === 'shaderSource')) assert(call[2].startsWith('#version 300 es\n'));
    assert.equal(gl.calls.find(call => call[0] === 'bufferData')[2].length, 36 * 6);
    const show = () => { host.step(); host.calls.length = 0; gl.calls.length = 0; host.render(); };
    show();
    assert.deepEqual(gl.calls.filter(call => call[0] === 'drawArrays'), [['drawArrays', 4, 0, 36]]);
    const tint = () => [...gl.calls.find(call => call[0] === 'uniform3fv')[2]].map(value => Math.round(value * 100));
    const pose = () => [...gl.calls.find(call => call[0] === 'uniform4fv')[2]];
    assert.deepEqual(tint(), [95, 15, 15]);
    Object.assign(host.mouse, { x: 60, y: 40, buttons: 1 });
    show();
    assert.deepEqual(tint(), [15, 95, 15], 'a click on the button changes the colour');
    assert(host.calls.some(call => call[0] === 'text' && call[1] === 'clicks 1'));
    assert.equal(host.sounds, 1);
    show();
    assert.deepEqual(tint(), [15, 95, 15], 'a held button is one click');
    const before = pose();
    host.keys[39] = 1;
    host.mouse.wheel = 4;
    for (let i = 0; i < 30; i++) show();
    assert(pose()[0] - before[0] > 0.3 && Math.abs(pose()[1] - 1) < 1e-6);
    host.stop();
    assert.equal(host.exports.kon_web_live_blocks(), 0);

    // ---- WebGPU, with a stand-in device: the bridge between the program and the card ----
    const template = name => fs.readFileSync(path.join(root, 'v2/lib/templates/web', name));
    assert.deepEqual(fs.readFileSync(at('orbit/app.js')), template('kon_web_runtime.js'), 'a bundle without WebGPU has none of it');
    for (const name of ['gpu_sum', 'gpu_triangle']) {
        build(path.join(fixtures, `${name}.kon`), name, ['--release']);
        assert.deepEqual(fs.readFileSync(at(name, 'app.js')), Buffer.concat([template('kon_web_runtime.js'), template('kon_webgpu.js')]));
        sizes[name] = fs.statSync(at(name, 'app.wasm')).size;
    }
    fs.copyFileSync(at('gpu_sum/app.js'), at('gpu.mjs'));
    const gpuRuntime = await import(pathToFileURL(at('gpu.mjs')).href);
    assert.deepEqual(Object.keys(new gpuRuntime.KonHost().imports().env).sort(), [...listed].sort());
    const said = [], gpu = fakeGpu();
    const summing = await new gpuRuntime.KonHost({ print: text => said.push(text) }).load(fs.readFileSync(at('gpu_sum/app.wasm')), gpu);
    summing.start();
    assert.deepEqual(gpu.device.calls.filter(call => call[0] === 'createBuffer').map(call => call.slice(1)), [[262144, 0x8c], [1024, 0x8c], [1024, 9]]);
    assert.deepEqual(gpu.device.calls.filter(call => call[0] === 'dispatch'), [['dispatch', 256]]);
    summing.step();
    assert.deepEqual(said, [], 'the answer comes in a later step');
    await sleep(0);
    summing.step();
    assert.deepEqual(said, ['gpu sum: equal', '32722768', '32722768']);
    summing.stop();
    assert.equal(summing.exports.kon_web_live_blocks(), 0);
    const without = [];
    const bare = await new gpuRuntime.KonHost({ print: text => without.push(text) }).load(fs.readFileSync(at('gpu_sum/app.wasm')));
    bare.start();
    assert.deepEqual(without, ['kon: this browser gave no WebGPU device', 'gpu sum: no WebGPU']);
    const drawer = fakeGpu();
    const spinning = await new gpuRuntime.KonHost().load(fs.readFileSync(at('gpu_triangle/app.wasm')), drawer);
    spinning.start();
    spinning.step();
    spinning.render();
    const pipelineMade = drawer.device.calls.find(call => call[0] === 'render')[1];
    assert.deepEqual(pipelineMade.vertex.buffers, [{ arrayStride: 20, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }, { shaderLocation: 1, offset: 8, format: 'float32x3' }] }]);
    assert.equal(pipelineMade.fragment.targets[0].format, 'rgba8unorm');
    assert.deepEqual(drawer.device.calls.filter(call => call[0] === 'draw' || call[0] === 'frame').map(call => call.slice(0, 3)),
        [['frame', { r: 0.05000000074505806, g: 0.10000000149011612, b: 0.4000000059604645, a: 1 }], ['draw', 3, 1]]);
    spinning.stop();

    // ---- The server ----
    fs.copyFileSync(path.join(fixtures, 'orbit.kon'), at('live.kon'));
    fs.writeFileSync(at('secret.txt'), 'secret');
    const server = await serve(['live.kon', '--port', '0', '-o', 'live']);
    const get = (target, host_ = `127.0.0.1:${server.port}`, more = '') => raw(server.port, `GET ${target} HTTP/1.1\r\nHost: ${host_}\r\n${more}\r\n`);
    const status = reply => Number(/^HTTP\/1\.1 (\d+)/.exec(reply.toString('latin1'))?.[1]);
    const page = await fetch(server.url);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    assert.match(await page.text(), /<title>live<\/title>/);
    const wasm = await fetch(`${server.url}app.wasm`);
    assert.equal(wasm.headers.get('content-type'), 'application/wasm');
    assert.deepEqual(Buffer.from(await wasm.arrayBuffer()), fs.readFileSync(at('live/app.wasm')));
    for (const target of ['/../secret.txt', '/..%2fsecret.txt', '/%2e%2e/secret.txt', '/..\\secret.txt', '//etc/passwd', '/app.js/../../secret.txt', 'C:/Windows/win.ini', '/live.kon', '/app.wasm/', '/.kon-web-1/app.kon', '', '/app.js%00.txt',
        'http://127.0.0.1/secret.txt']) {
        const reply = await get(target);
        assert.equal(status(reply), 404, `${target}: ${reply.toString('latin1').slice(0, 80)}`);
        assert(!reply.includes('secret'), target);
    }
    // Another site's name for this address, which a page there could use to read the answers.
    for (const name of ['evil.example', `evil.example:${server.port}`, '127.0.0.1', `127.0.0.1.evil.example:${server.port}`, '']) assert.equal(status(await get('/', name)), 403, name);
    assert.equal(status(await get('/', `localhost:${server.port}`)), 200);
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS', 'get']) assert.equal(status(await raw(server.port, `${method} / HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\n\r\n`)), 405, method);
    const head = await raw(server.port, `HEAD /app.wasm HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\n\r\n`);
    assert(head.toString('latin1').endsWith('\r\n\r\n') && status(head) === 200);
    assert.equal((await get('/', undefined, `X: ${'y'.repeat(40000)}\r\n`).catch(() => Buffer.alloc(0))).length, 0, 'a request without end is dropped');
    // Only this computer: the same port on its other addresses is closed.
    const others = Object.values(os.networkInterfaces()).flat().filter(item => item.family === 'IPv4' && !item.internal).map(item => item.address);
    for (const address of others) await assert.rejects(raw(server.port, 'GET / HTTP/1.1\r\n\r\n', address), `${address} answers`);
    // A caller that says nothing delays the next one by seconds at most.
    const silent = net.connect(server.port, '127.0.0.1');
    silent.on('error', () => {});
    await sleep(100);
    const waited = Date.now();
    assert.equal((await fetch(server.url)).status, 200);
    assert(Date.now() - waited < 5000);
    silent.destroy();

    // ---- In a real browser ----
    const browsers = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'];
    const browser = browsers.find(file => fs.existsSync(file));
    if (browser) {
        await browse(browser, server.url, async (evaluate, send) => {
            assert.equal(await evaluate('document.body.dataset.kon'), 'running', await evaluate('document.getElementById("kon-log").textContent'));
            // Read the picture in the task that drew it, before the browser takes it.
            const middle = () => evaluate(`(() => { kon.step(); kon.render(); const p = new Uint8Array(4); kon.gl.readPixels(320, 180, 1, 1, kon.gl.RGBA, kon.gl.UNSIGNED_BYTE, p); return [...p]; })()`);
            const red = await middle();
            assert(red[0] > 60 && red[0] > 3 * red[1], `the cube is red: ${red}`);
            const place = await evaluate(`(() => { const b = document.getElementById('kon-2d').getBoundingClientRect(), s = Math.min(b.width / 640, b.height / 360); return [b.left + (b.width - 640 * s) / 2 + 60 * s, b.top + (b.height - 360 * s) / 2 + 40 * s]; })()`);
            const point = { x: place[0], y: place[1], button: 'left', clickCount: 1 };
            const ticks = async () => { const from = await evaluate('kon.tick'); for (let i = 0; i < 100 && await evaluate('kon.tick') < from + 4; i++) await sleep(30); };
            await send('Input.dispatchMouseEvent', { ...point, type: 'mousePressed', buttons: 1 });
            await ticks();
            await send('Input.dispatchMouseEvent', { ...point, type: 'mouseReleased', buttons: 0 });
            const mouse = await evaluate('[kon.mouse.x, kon.mouse.y]');
            assert(Math.abs(mouse[0] - 60) < 1 && Math.abs(mouse[1] - 40) < 1, `the mouse is in canvas pixels: ${mouse}`);
            const green = await middle();
            assert(green[1] > 60 && green[1] > 3 * green[0], `a click makes it green: ${green}`);
            const text = await evaluate(`(() => { const d = document.getElementById('kon-2d').getContext('2d').getImageData(20, 20, 140, 40).data; let white = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 200) white++; return white; })()`);
            assert(text > 100, 'the button has its text');
            // A click that begins and ends between two steps is seen by the next one, and by that one only.
            assert.deepEqual(await evaluate(`(() => {
                const canvas = document.getElementById('kon-2d'), tell = (type, buttons) => canvas.dispatchEvent(new PointerEvent(type, { clientX: 1, clientY: 1, buttons }));
                tell('pointermove', 1); tell('pointerup', 0);
                const seen = kon.current().mouse;
                kon.step();
                return [seen, kon.current().mouse];
            })()`), [1, 0]);
            assert.equal(await evaluate('kon.failed === undefined && kon.gl.getError() === 0'), true);

            // A save builds again and loads the page again; a failed build keeps the page and says why.
            const first = (await server.build()).number;
            const source = fs.readFileSync(at('live.kon'), 'utf8');
            fs.writeFileSync(at('live.kon'), source.replace('pub func render', 'pub func render('));
            for (let i = 0; i < 200 && !(await server.build()).error; i++) await sleep(50);
            assert.match((await server.build()).error, /K2-SYN/);
            for (let i = 0; i < 60 && !(await evaluate('document.getElementById("kon-log").textContent')).includes('K2-SYN'); i++) await sleep(50);
            assert.match(await evaluate('document.getElementById("kon-log").textContent'), /K2-SYN/);
            await evaluate('window.sameOld = true');
            assert.match(source, /\bcolor: 0,/);
            fs.writeFileSync(at('live.kon'), source.replace(/\bcolor: 0,/, 'color: 2,'));
            for (let i = 0; i < 400 && (await server.build()).number === first; i++) await sleep(50);
            for (let i = 0; i < 200 && (await evaluate('window.sameOld === true || document.body.dataset.kon !== "running"')); i++) await sleep(50);
            const blue = await middle();
            assert(blue[2] > 60 && blue[2] > 3 * blue[0], `the new program is blue: ${blue}`);
        });
        // Real WebGPU, when the browser has it: the sum is checked by the program, the triangle by its pixels.
        for (const name of ['gpu_sum', 'gpu_triangle']) {
            const site = await serve([path.join(fixtures, `${name}.kon`), '--port', '0', '-o', `${name}-live`]);
            await browse(browser, site.url, async evaluate => {
                const log = () => evaluate('document.getElementById("kon-log").textContent');
                gpuFound = await evaluate('kon.device ? (navigator.gpu.requestAdapter().then(a => `${a.info.vendor || "?"} ${a.info.architecture || ""}`.trim())) : ""');
                if (!gpuFound) return;
                if (name === 'gpu_sum') {
                    for (let i = 0; i < 200 && !(await log()).includes('gpu sum:'); i++) await sleep(50);
                    assert.equal(await log(), 'gpu sum: equal\n32722768\n32722768\n');
                    return;
                }
                const pixels = await evaluate(`(() => {
                    kon.step(); kon.render();
                    const copy = document.createElement('canvas'), paint = copy.getContext('2d');
                    [copy.width, copy.height] = [320, 240];
                    paint.drawImage(document.getElementById('kon-gl'), 0, 0);
                    return [...paint.getImageData(160, 130, 1, 1).data, ...paint.getImageData(5, 5, 1, 1).data];
                })()`);
                assert(pixels[0] > 200 && pixels[1] < 60 && pixels[2] < 60, `the triangle is red: ${pixels}`);
                assert.deepEqual(pixels.slice(4).map(value => Math.round(value / 8)), [2, 3, 13, 32], `the rest is the clear colour: ${pixels}`);
                assert.equal(await log(), '');
            });
            site.child.kill();
        }
    }
    server.child.kill();

    // ---- The programs that stop ----
    for (const [name, argument] of [['outside', 9], ['overflow'], ['huge']]) {
        const stops = await new runtime.KonHost().load(fs.readFileSync(at('stops/app.wasm')));
        assert.equal(stops.start(), 0);
        if (argument) assert.equal(stops.exports.outside(2), 3);
        assert.throws(() => stops.exports[name](argument), WebAssembly.RuntimeError, name);
    }
    run(kon, ['play', '--web', 'missing.kon', '--port', '99999'], 2);

    const total = kind => fs.readdirSync(at(kind)).reduce((sum, name) => sum + fs.statSync(at(kind, name)).size, 0);
    console.log(`kon --web: ${wanted.length} printed lines equal to Windows at O0 and release; both games equal to kon play after 240 steps; ` +
        `app.wasm ${Object.entries(sizes).map(([name, size]) => `${name} ${size}`).join(', ')} bytes, whole bundle of orbit ${total('orbit')}; ` +
        `${browser ? `WebGL2, input and reload checked in ${path.basename(browser, '.exe')}` : 'NO BROWSER FOUND: not checked in one'}; ` +
        `WebGPU bridge checked with a stand-in device, ${gpuFound ? `and the sum and the triangle on real WebGPU (${gpuFound})` : 'REAL WEBGPU NOT RUN'}; ` +
        `app.js ${fs.statSync(at('orbit/app.js')).size} bytes without WebGPU, ${fs.statSync(at('gpu_sum/app.js')).size} with; server and imports passed`);
}

main().then(() => 0, error => { console.error(error); return 1; }).then(async code => {
    for (const child of children) child.kill();
    await sleep(300);
    try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.error(`left behind: ${error.message}`); }
    process.exit(code);
});
