'use strict';
// A folder with a compiler and the runtime beside it, either of them built with other flags than usual: what a switch
// does to Kon itself is seen with a compiler whose own code has it (overflow_everywhere.js, benchmarks/v3/overflow).
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
// Which source makes which member of which archive, as the bootstrap has it.
const lists = Object.fromEntries([...fs.readFileSync(path.join(root, 'v2/compiler/self_host.js'), 'utf8')
    .matchAll(/^const (KON_(?:MEMBERS|PARTS|CRT|RACE)) = (\[[^;]*\]);/gm)].map(([, name, text]) => [name, JSON.parse(text.replaceAll("'", '"'))]));
const { KON_MEMBERS, KON_PARTS, KON_CRT, KON_RACE } = lists;
if (!KON_MEMBERS || !KON_PARTS || !KON_CRT || !KON_RACE) throw Error('self_host.js no longer lists the runtime as this reads it');

function run(program, args, env) {
    return new Promise((done, failed) => execFile(program, args, { cwd: root, env, encoding: 'utf8', timeout: 900000, windowsHide: true, maxBuffer: 1 << 27 },
        (error, out, err) => error ? failed(Error(`${path.basename(program)} ${args.join(' ')}: ${error.killed ? 'no end' : `exit ${error.code}`}\n${out}${err}`)) : done(out + err)));
}
// At most `wide` at a time.
async function each(all, wide, work) {
    let next = 0;
    await Promise.all(Array.from({ length: wide }, async () => { while (next < all.length) await work(all[next++]); }));
}
// The runtime, built by `kon` with `flags` into `out`: kon-runtime.a, kon-crt.a, kon-race.a and runtime/*.o. Beside them goes what a
// compiler needs and nobody builds here.
async function runtime(kon, clang, out, flags = [], more = {}) {
    const from = path.dirname(path.resolve(kon)), env = { ...process.env, KON_CC: path.resolve(clang), ...more }, made = path.join(out, 'made');
    fs.mkdirSync(made, { recursive: true });
    for (const name of ['std', 'unicode', 'runtime', 'kon-ar.exe', 'kon-web.exe', 'kon-graph.exe', 'kon-sandbox.exe', 'kon-debug.exe', 'kon-anything.exe']) if (fs.existsSync(path.join(from, name))) fs.cpSync(path.join(from, name), path.join(out, name), { recursive: true });
    const of = (source, name, extra = []) => ({ name, at: path.join(made, `${name}.o`), args: ['build', `v2/runtime/kon/${source}.kon`, '-o', path.join(made, `${name}.o`), '--kon-opt', '--shared', ...extra, ...flags] });
    const members = KON_MEMBERS.map(([source, member]) => of(source, member)), crt = KON_CRT.map(name => of(name, name)), parts = KON_PARTS.map(name => of(name, name));
    const race = [of('race', 'race'), ...KON_RACE.map(name => of(name, `race_${name}`, ['--race']))];
    await each([...members, ...crt, ...parts, ...race], 6, item => run(path.resolve(kon), item.args, env));
    for (const [archive, items] of [['kon-runtime.a', members], ['kon-crt.a', crt], ['kon-race.a', race]]) await run(path.join(from, 'kon-ar.exe'), [path.join(out, archive), ...items.map(item => item.at)], env);
    for (const item of parts) fs.copyFileSync(item.at, path.join(out, 'runtime', path.basename(item.at)));
    return Object.fromEntries([...members, ...crt, ...parts, ...race].map(item => [item.name, item.at]));
}
// The compiler of this tree, built by `kon` into `out` and linked with the host object there.
async function compiler(kon, clang, out, flags = [], more = {}) {
    const exe = path.join(out, 'kon.exe');
    await run(path.resolve(kon), ['build', 'v2/compiler/cli_v2.kon', '-o', exe, '--kon-opt', ...flags, '--link', path.join(out, 'runtime/host.o')], { ...process.env, KON_CC: path.resolve(clang), ...more });
    return exe;
}
module.exports = { root, run, each, runtime, compiler };
