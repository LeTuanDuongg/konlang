'use strict';
// X1.10 whole-program dead code and data removal for Konpiler builds (v2/compiler/dce_v2.kon).
//  1. kept.kon: a function reached only as a function value, methods reached only through a `dyn` table,
//     parallelFor's body and an `export func` nobody calls stay and work; a function nothing reaches and its text
//     are gone with DCE and there without it (KON_DCE=0), at --fast-dev and --kon-opt, with and without --debug-info.
//  2. trap.kon: a trap's report (function names and lines) is the same with and without DCE.
//  3. Image sizes before and after for sample programs; each program's output is the same.
//  4. With Z3: a build that proves keeps everything: `kon ai-prove` proves a contracted function nothing calls (it was
//     `not_found` while DCE ran there), while an ordinary --kon-opt image of the same file still leaves it out.
// usage: node v2/compiler/tests/dce.js KON CLANG [Z3]
// spec: 26.43/fast-dev-and-kon-opt-builds-leave
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const [kon, clang, z3] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: dce.js KON CLANG [Z3]');
const root = path.resolve(__dirname, '../../..');
const fixtures = 'v2/compiler/tests/fixtures/dce/';
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/dce-'));
function run(exe, args, extra, cwd) {
    const r = spawnSync(exe, args, { cwd: cwd || root, env: { ...process.env, KON_CC: clang, ...extra }, encoding: 'utf8', windowsHide: true, timeout: 600000, maxBuffer: 64 << 20 });
    assert.ifError(r.error);
    return r;
}
function build(file, flags, dce, name) {
    const output = path.join(work, name + '.exe');
    const r = run(kon, ['build', file, '-o', output, ...flags], { KON_DCE: dce });
    assert.equal(r.status, 0, file + ' ' + flags.join(' ') + '\n' + r.stdout + r.stderr);
    return output;
}
const has = (file, text) => fs.readFileSync(file).includes(Buffer.from(text));
let checks = 0;
for (const flags of [['--fast-dev'], ['--kon-opt'], ['--fast-dev', '--debug-info'], ['--kon-opt', '--debug-info']]) {
    const tag = flags.join('').replace(/-/g, '');
    const on = build(fixtures + 'kept.kon', flags, '1', 'kept-on-' + tag);
    const off = build(fixtures + 'kept.kon', flags, '0', 'kept-off-' + tag);
    for (const exe of [on, off]) {
        const r = run(exe, []);
        assert.equal(r.status, 0, exe + '\n' + r.stdout + r.stderr);
        assert.equal(r.stdout.replace(/\r\n/g, '\n'), 'dce-kept-pointer\ndce-kept-circle\ndce-kept-square\nkept ok\n', exe);
        for (const text of ['dce-kept-pointer', 'dce-kept-circle', 'dce-kept-square', 'dce_kept_export']) assert.ok(has(exe, text), exe + ' lost ' + text);
    }
    assert.ok(!has(on, 'dce-dead-zqxwvut'), 'dead text kept in ' + on);
    assert.ok(has(off, 'dce-dead-zqxwvut'), 'KON_DCE=0 dropped the dead text in ' + off);
    assert.ok(fs.statSync(on).size < fs.statSync(off).size, tag);
    checks++;
    const reports = ['1', '0'].map(dce => {
        const r = run(build(fixtures + 'trap.kon', flags, dce, `trap-${dce}-${tag}`), []);
        assert.notEqual(r.status, 0);
        return (r.stdout + r.stderr).replace(/\r\n/g, '\n');
    });
    assert.match(reports[0], /pick at .*trap\.kon:5\n  main at .*trap\.kon:9/);
    assert.equal(reports[0], reports[1], tag);
    checks++;
}
const rows = [];
for (const file of [fixtures + 'hello-json.kon', fixtures + 'kept.kon', 'v2/lib/json_test.kon', 'v2/lib/math3d_test.kon', 'v2/lib/gltf_test.kon',
    'v2/lib/navmesh_test.kon', 'v2/lib/save_bytes_test.kon']) {
    for (const mode of ['--fast-dev', '--kon-opt']) {
        const name = path.basename(file, '.kon') + mode.replace(/-/g, '_');
        const sizes = [];
        const said = [];
        for (const dce of ['0', '1']) {
            const exe = build(file, [mode], dce, `${name}-${dce}`);
            sizes.push(fs.statSync(exe).size);
            // Programs run in the work folder: some write files where they run.
            const r = run(exe, [], {}, work);
            said.push(r.status + '\n' + r.stdout + r.stderr);
        }
        assert.equal(said[1], said[0], file + ' ' + mode);
        assert.ok(sizes[1] <= sizes[0], file + ' ' + mode);
        rows.push(`${path.basename(file)} ${mode}: ${sizes[0]} -> ${sizes[1]} bytes (-${Math.round((sizes[0] - sizes[1]) * 100 / sizes[0])}%)`);
    }
}
assert.ok(rows.some(row => /\(-[5-9]\d%\)$/.test(row)), rows.join("\n"));
let proved = 'skipped (no Z3 given)';
{
    const image = build(fixtures + 'proved.kon', ['--kon-opt'], '1', 'proved-image');
    assert.ok(!has(image, 'dce-proved-uncalled'), 'the uncalled function reached the image');
    if (z3) {
        const copy = path.join(work, 'proved.kon');
        fs.copyFileSync(path.join(root, fixtures, 'proved.kon'), copy);
        const r = run(kon, ['ai-prove', copy, 'nextUp'], { KON_Z3: z3 }, work);
        const answer = JSON.parse(r.stdout.slice(r.stdout.indexOf('{"tool"')));
        assert.equal(answer.results.length, 1, JSON.stringify(answer));
        assert.equal(answer.results[0].status, 'proved', JSON.stringify(answer));
        proved = 'an uncalled function proved by kon ai-prove';
    }
    checks++;
}
fs.rmSync(work, { recursive: true, force: true });
console.log(`dce: ${proved}; ${checks} kept/dropped and trap checks passed (fast-dev, kon-opt, with and without debug info); sizes:\n  ` + rows.join('\n  '));
