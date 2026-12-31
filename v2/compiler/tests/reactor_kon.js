'use strict';
// The async reactor in Kon (v2/async/reactor_win.kon: reactor_win.c and identity.c, PURE_KON_RUNTIME.md) against the C
// one: the async programs that link the C files are built again with --kon-opt and the Kon object alone (std/net's
// side comes from kon-runtime.a), with no clang and no ld.lld, and must print the same and end the same.
// usage: node v2/compiler/tests/reactor_kon.js KON CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [konArg, clangArg] = process.argv.slice(2);
const root = path.resolve(__dirname, '../../..');
const kon = path.resolve(konArg), clang = path.resolve(clangArg);
const work = fs.mkdtempSync(path.join(root, 'target/reactor-kon-'));
const env = { ...process.env, KON_CC: clang, KON_BUILD_TIMINGS: '1', KON_OBJECT_CACHE: '0' };
const run = (program, args) => spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 300000, windowsHide: true });
const tools = text => text.split(/\r?\n/).filter(l => /^K2-TOOL: .*(clang|lld)/i.test(l));

const object = path.join(work, 'reactor_win.o');
const made = run(kon, ['build', 'v2/async/reactor_win.kon', '-o', object, '--kon-opt', '--shared']);
assert.equal(made.status, 0, made.stdout + made.stderr);
assert.deepEqual(tools(made.stdout), []);

const programs = [
    ['ready_test', ['v2/async/identity.c']],
    ['reactor_test', ['v2/async/identity.c', 'v2/async/reactor_win.c', '-lws2_32']],
    ['await_reactor_test', ['v2/async/identity.c', 'v2/async/reactor_win.c', '-lws2_32']],
    ['http_reactor_test', ['v2/async/identity.c', 'v2/async/reactor_win.c', 'v2/lib/net.c', '-lws2_32']],
];
for (const [name, cLinks] of programs) {
    const results = [];
    for (const [who, flags] of [['C', ['--release', '--link', ...cLinks]], ['Kon', ['--kon-opt', '--link', object, '-lws2_32']]]) {
        const exe = path.join(work, `${name}-${who}.exe`);
        const built = run(kon, ['build', `v2/async/${name}.kon`, '-o', exe, ...flags]);
        assert.equal(built.status, 0, `${name} ${who}\n${built.stdout}${built.stderr}`);
        if (who === 'Kon') assert.deepEqual(tools(built.stdout), [], `${name}: the Kon build started clang or ld.lld`);
        const ran = spawnSync(exe, [], { cwd: root, encoding: 'utf8', timeout: 120000, windowsHide: true });
        results.push({ status: ran.status, out: ran.stdout });
    }
    assert.equal(results[0].status, 0, `${name} C`);
    assert.deepEqual(results[1], results[0], `${name}: the Kon reactor differs from the C one`);
}
fs.rmSync(work, { recursive: true, force: true });
console.log(`reactor in Kon: ${programs.length} async programs (timers, loopback sockets, cancellation, HTTP) the same with reactor_win.kon under --kon-opt as with the C files, no clang: PASS`);
