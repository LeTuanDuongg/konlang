// Source-to-native: tests/native/*.kon (canonical v2) through own_emit, clang at
// -O0 and -O2, then executed. First line of each file:
//   // exit: N             the program returns N
//   // trap                the program traps (nonzero, not a clean exit)
//   // uncertified         own_emit refuses it: certified_for is false
//
//   node v2/ownership/tools/native_cases.js <own_emit.exe> <clang.exe> <scratch-dir> [--source-argument]
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const repo = path.resolve(__dirname, '..', '..', '..');
const [emit, clang, scratch, sourceArgument] = process.argv.slice(2);
if (sourceArgument && sourceArgument !== '--source-argument') throw new Error('unknown emitter input mode');
fs.mkdirSync(scratch, { recursive: true });
const runtime = path.join(path.dirname(path.resolve(emit)), 'kon-runtime.a');
const dir = path.join(repo, 'v2/ownership/tests/native');
let passed = 0;
let failed = 0;
function fail(name, why) { failed++; console.log(`FAIL ${name}: ${why}`); }
const compilerFixtures = path.join(repo, 'v2/compiler/tests/fixtures');
const conformance = require('../../conformance/inventory.json').cases;
const inventory = conformance.filter(c => c.phase === 'native' && c.accept);
const expectations = new Map(inventory.map(c => [path.join(repo, 'v2/conformance', c.file), c]));
const cases = fs.readdirSync(dir).filter(f => f.endsWith('.kon')).map(f => path.join(dir, f))
    .concat(fs.readdirSync(compilerFixtures).filter(f => /^native-.*\.kon$/.test(f)).map(f => path.join(compilerFixtures, f)))
    .concat([...expectations.keys()]);
for (const c of conformance.filter(c => c.phase === 'native-C')) {
    const base = path.join(repo, 'v2/conformance');
    if (!c.accept || !Number.isInteger(c.expected_exit)) { fail(c.id, 'missing native-C expectation'); continue; }
    const binary = path.join(scratch, c.id + '.exe');
    let ok = true;
    for (const level of ['-O0', '-O2']) {
        const build = spawnSync(clang, [level, path.join(base, c.file),
            ...(c.sources || []).map(file => path.join(base, file)), '-o', binary], {
            cwd: repo, encoding: 'utf8', timeout: 60000 });
        if (build.status !== 0) { fail(c.id, `clang ${level}: ${build.error || build.stderr}`); ok = false; break; }
        const run = spawnSync(binary, [], { cwd: repo, encoding: 'utf8', timeout: 20000 });
        if (run.status !== c.expected_exit) { fail(c.id, `${level}: exit ${run.status}, expected ${c.expected_exit}: ${run.error || run.stderr}`); ok = false; break; }
    }
    if (ok) passed++;
}
for (const file of cases.sort()) {
    const name = path.basename(file);
    const source = fs.readFileSync(file, 'utf8');
    const first = source.split(/\r?\n/)[0];
    const links = [...source.matchAll(/^\/\/ link: (.+)$/gm)].map(match => path.join(repo, match[1].trim()));
    if (process.platform === 'win32') links.push(...[...source.matchAll(/^\/\/ link-windows: (.+)$/gm)].map(match => match[1].trim()));
    const expected = expectations.get(file);
    const exit = /^\/\/ exit: (\d+)/.exec(first) ||
        (Number.isInteger(expected?.expected_exit) ? [null, String(expected.expected_exit)] : null);
    const expectTrap = first.startsWith('// trap') || expected?.expected_trap === true;
    const trapCode = /^\/\/ trap: (\S+)/.exec(first);
    const stem = path.join(scratch, name.replace(/\.kon$/, ''));
    const adapter = stem + '.abi.c';
    fs.rmSync(adapter, { force: true });
    const run = spawnSync(emit, sourceArgument ? [file] : [], { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 60000,
        env: Object.assign({}, process.env, { KON_OWN_FILE: file, KON_OWN_ADAPTER: adapter }) });
    if (first.startsWith('// uncertified')) {
        if (run.status === 4) passed++; else fail(name, `expected refusal (4), got ${run.status}`);
        continue;
    }
    if (!exit && !expectTrap) { fail(name, 'missing native exit/trap expectation'); continue; }
    if (run.status !== 0) { fail(name, `own_emit exit ${run.status}`); continue; }
    if (fs.existsSync(adapter)) links.push(adapter);
    fs.writeFileSync(stem + '.ll', run.stdout);
    let ok = true;
    for (const level of ['-O0', '-O2']) {
        const build = spawnSync(clang, [level, stem + '.ll', ...links, ...(fs.existsSync(runtime) ? [runtime] : []), '-Wno-override-module', '-o', stem + '.exe'], { encoding: 'utf8' });
        if (build.status !== 0) { fail(name, `clang ${level}: ${(build.stderr || '').split('\n').slice(0, 3).join(' | ')}`); ok = false; break; }
        const exec = spawnSync(stem + '.exe', [], { encoding: 'utf8', timeout: 20000 });
        if (expectTrap) {
            if (exec.status === 0) { fail(name, `${level}: expected a trap, exited 0`); ok = false; break; }
            if (trapCode && !(exec.stdout + exec.stderr).includes(trapCode[1])) { fail(name, `${level}: missing ${trapCode[1]} trap diagnostic`); ok = false; break; }
        } else if (exec.status !== Number(exit[1])) { fail(name, `${level}: exit ${exec.status}, expected ${exit[1]}`); ok = false; break; }
    }
    if (ok) passed++;
}
console.log(`${passed} passed; ${failed} failed`);
process.exit(failed ? 1 : 0);
