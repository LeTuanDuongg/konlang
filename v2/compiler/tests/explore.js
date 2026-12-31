'use strict';
// X3.9, `kon test --explore N` (docs/v3/language/EXPLORE.md), on the programs in fixtures/explore/. In O0, --fast-dev,
// --kon-opt and --release: a planted race is found, saved, and fails again from the saved order; one that traps too; the
// same program without the race holds in every order. The saved order is the same text in each mode. A saved order also
// drives a --trace-failure build, whose trace `kon replay` steps through.
// usage: node v2/compiler/tests/explore.js KON CLANG
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: explore.js KON CLANG');
const env = { ...process.env, KON_CC: clang };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/explore-'));
const fixtures = path.join(root, 'v2/compiler/tests/fixtures/explore');
const modes = ['', '--fast-dev', '--kon-opt', '--release'];

function run(exe, args, cwd = root) {
    return new Promise((resolve, reject) => execFile(exe, args, { cwd, env, encoding: 'utf8', timeout: 180000, windowsHide: true },
        (error, stdout, stderr) => {
            if (error && error.code === undefined) { reject(error); return; }
            resolve({ status: error ? error.code : 0, text: (stdout + stderr).replace(/\r\n/g, '\n') });
        }));
}

// Each mode works on its own copy, since the program is built beside its source.
function copy(name, mode) {
    const folder = path.join(work, `${name}${mode}`);
    fs.mkdirSync(folder, { recursive: true });
    const text = fs.readFileSync(path.join(fixtures, `${name}.kon`), 'utf8');
    const lib = path.join(root, 'v2/lib').replace(/\\/g, '/');
    const source = path.join(folder, `${name}.kon`);
    fs.writeFileSync(source, text.replace(/"(?:\.\.\/)+lib\//g, `"${path.relative(folder, lib).replace(/\\/g, '/')}/`));
    return source;
}

const saved = {};
const checks = [];
const flag = mode => mode === '' ? [] : [mode];

for (const mode of modes) {
    const label = mode || 'default';
    checks.push([`race ${label}`, async () => {
        const source = copy('race', mode);
        const order = source.replace(/\.kon$/, '.order');
        let result = await run(kon, ['test', '--explore', '1000', ...flag(mode), source]);
        assert.equal(result.status, 1, result.text);
        assert.match(result.text, /order \d+ fails; saved in/);
        (saved.race ??= []).push(fs.readFileSync(order, 'utf8'));
        for (let i = 0; i < 2; i++) {
            result = await run(kon, ['test', '--order', order, ...flag(mode), source]);
            assert.equal(result.status, 1, result.text);
            assert.match(result.text, /the order fails again/);
        }
        assert.deepEqual(fs.readdirSync(path.dirname(source)).sort(), ['race.kon', 'race.order'], 'something was left behind');
    }]);
    checks.push([`stops ${label}`, async () => {
        const source = copy('stops', mode);
        const order = source.replace(/\.kon$/, '.order');
        let result = await run(kon, ['test', '--explore', '1000', ...flag(mode), source]);
        assert.equal(result.status, 1, result.text);
        assert.match(result.text, /it stops in the order saved in/);
        (saved.stops ??= []).push(fs.readFileSync(order, 'utf8'));
        result = await run(kon, ['test', '--order', order, ...flag(mode), source]);
        assert.equal(result.status, 1, result.text);
        assert.match(result.text, /the program stops in this order/);
    }]);
    checks.push([`fixed ${label}`, async () => {
        const source = copy('fixed', mode);
        const order = source.replace(/\.kon$/, '.order');
        fs.writeFileSync(order, 'kon-order 1\nactors 3\neverything 0\npicks 1\nasleep\nseed 0\n');
        const result = await run(kon, ['test', '--explore', '1000', ...flag(mode), source]);
        assert.equal(result.status, 0, result.text);
        assert.match(result.text, /every order holds \(2 that differ\)/);
        assert.ok(!fs.existsSync(order), 'the order of an earlier failure is still there');
    }]);
}
// std/cown.kon (docs/v3/language/COWNS.md): asked for together, the forks of three philosophers never lead to a deadlock;
// asked for one by one, under two names, they do, and the order is found.
checks.push(['forks together', async () => {
    const result = await run(kon, ['test', '--explore', '1000', '--fast-dev', copy('forks', '')]);
    assert.equal(result.status, 0, result.text);
    assert.match(result.text, /every order holds \(30 that differ\)/);
}]);
checks.push(['forks one by one', async () => {
    const source = copy('forks-one-by-one', '');
    let result = await run(kon, ['test', '--explore', '20000', '--fast-dev', source]);
    assert.equal(result.status, 1, result.text);
    assert.match(result.text, /order \d+ fails; saved in/);
    result = await run(kon, ['test', '--order', source.replace(/\.kon$/, '.order'), '--fast-dev', source]);
    assert.equal(result.status, 1, result.text);
    assert.match(result.text, /the order fails again/);
}]);
// std/crew.kon (docs/v3/language/CREW.md): two tasks that take two forks in opposite order can both wait for ever.
checks.push(['tasks that take forks in one order', async () => {
    const result = await run(kon, ['test', '--explore', '1000', '--fast-dev', copy('tasks-in-order', '')]);
    assert.equal(result.status, 0, result.text);
    assert.match(result.text, /every order holds \(4 that differ\)/);
}]);
checks.push(['tasks that take forks one by one', async () => {
    const source = copy('tasks-one-by-one', '');
    let result = await run(kon, ['test', '--explore', '1000', '--fast-dev', source]);
    assert.equal(result.status, 1, result.text);
    assert.match(result.text, /order \d+ fails; saved in/);
    result = await run(kon, ['test', '--order', source.replace(/\.kon$/, '.order'), '--release', source]);
    assert.equal(result.status, 1, result.text);
    assert.match(result.text, /4\. task [01] goes on at line [01]\nexplore: the order fails again/);
}]);
checks.push(['names without a folder', async () => {
    const folder = path.dirname(copy('stops', '-here'));
    let result = await run(kon, ['test', '--explore', '1000', 'stops.kon'], folder);
    assert.equal(result.status, 1, result.text);
    assert.match(result.text, /it stops in the order saved in stops\.order/);
    assert.deepEqual(fs.readdirSync(folder).sort(), ['stops.kon', 'stops.order']);
    result = await run(kon, ['test', '--order', 'none.order', 'stops.kon'], folder);
    assert.equal(result.status, 2, result.text);
}]);
checks.push(['a file that is not an order', async () => {
    const source = copy('race', '-keep');
    const folder = path.dirname(source);
    const text = fs.readFileSync(source, 'utf8');
    fs.writeFileSync(path.join(folder, 'race.order'), 'notes');
    fs.writeFileSync(path.join(folder, 'empty.txt'), '');
    for (const save of [[], ['--save', source], ['--save', path.join(folder, 'empty.txt')]]) {
        const result = await run(kon, ['test', '--explore', '10', ...save, source]);
        assert.equal(result.status, 2, result.text);
        assert.match(result.text, /exists and is not a saved order/);
    }
    assert.equal(fs.readFileSync(source, 'utf8'), text);
    assert.equal(fs.readFileSync(path.join(folder, 'race.order'), 'utf8'), 'notes');
    assert.ok(fs.existsSync(path.join(folder, 'empty.txt')));
}]);
checks.push(['unsteady', async () => {
    const result = await run(kon, ['test', '--explore', '1000', copy('unsteady', '')]);
    assert.equal(result.status, 2, result.text);
    assert.match(result.text, /does not repeat itself/);
}]);
checks.push(['an order of another program', async () => {
    const source = copy('fixed', '-other');
    const order = path.join(path.dirname(source), 'wrong.order');
    for (const [text, message] of [
        ['kon-order 1\nactors 7\neverything 0\npicks 1\nasleep\nseed 0\n', /not an order of this program/],
        ['kon-order 1\nactors 3\neverything 0\npicks 0\nasleep\nseed 0\n', /not an order of this program/],
        ['kon-order 1\nactors 3\neverything 0\npicks 1 x\nasleep\nseed 0\n', /not a saved order/],
        ['kon-order 2\nactors 3\neverything 0\npicks 1\nasleep\nseed 0\n', /not a saved order/],
        ['kon-order 1\nactors 3\neverything 0\npicks 99999999999999999999\nasleep\nseed 0\n', /not a saved order/],
        ['', /not a saved order/]]) {
        fs.writeFileSync(order, text);
        const result = await run(kon, ['test', '--order', order, source]);
        assert.equal(result.status, 2, `${JSON.stringify(text)}: ${result.text}`);
        assert.match(result.text, message);
    }
}]);
checks.push(['wrong calls', async () => {
    const source = copy('fixed', '-calls');
    for (const args of [['--explore'], ['--explore', 'many', source], ['--explore', '5'], ['--explore', '5', '--order', 'x', source],
        ['--explore', '5', source, source], ['--explore', '5', '--what', source], ['--explore', '0', source]]) {
        const result = await run(kon, ['test', ...args]);
        assert.equal(result.status, 2, `${args.join(' ')}: ${result.text}`);
    }
}]);
checks.push(['kon replay', async () => {
    const source = copy('stops', '-replay');
    const folder = path.dirname(source);
    let result = await run(kon, ['test', '--explore', '1000', source]);
    assert.equal(result.status, 1, result.text);
    const exe = path.join(folder, 'traced.exe');
    result = await run(kon, ['build', source, '-o', exe, '--trace-failure']);
    assert.equal(result.status, 0, result.text);
    result = await run(exe, ['--order', 'stops.order'], folder);
    assert.notEqual(result.status, 0, 'the traced program did not stop');
    result = await run(kon, ['replay', 'kon-failure.ktr', '--inspect'], folder);
    assert.equal(result.status, 0, result.text);
    assert.match(result.text, /stopped at the failure/);
    assert.match(result.text, /receive at/);
    assert.match(result.text, /number: 9/);
}]);

const failed = [];
const queue = checks.slice();
async function worker() {
    for (let check = queue.shift(); check; check = queue.shift()) {
        try { await check[1](); } catch (error) { failed.push(`${check[0]}: ${String(error.message).split('\n').slice(0, 8).join(' | ')}`); }
    }
}
Promise.all([worker(), worker(), worker()]).then(() => {
    for (const [name, orders] of Object.entries(saved)) {
        if (new Set(orders).size !== 1) failed.push(`${name}: the saved orders differ between modes`);
    }
    fs.rmSync(work, { recursive: true, force: true });
    if (failed.length > 0) {
        for (const line of failed.sort()) console.error(`FAIL ${line}`);
        console.error(`explore: ${failed.length} of ${checks.length} checks failed`);
        process.exit(1);
    }
    console.log(`explore: a race and a trap found, saved and repeated in ${modes.length} modes; ${checks.length} checks`);
});
