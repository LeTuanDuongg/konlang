'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
assert.equal(process.argv.length, 4, 'usage: node docs/guide/test.js KON CLANG');
const [kon, clang] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../..');
const target = path.join(root, 'target');
fs.mkdirSync(target, { recursive: true });
const work = fs.mkdtempSync(path.join(target, 'guide-'));
const cases = [
    ['ownership', 'docs/guide/examples/ownership.kon', '7\n7\n7\n42\nrollback\n7'],
    ['frame', 'docs/guide/examples/frame.kon', '55\n1'],
    ['array', 'docs/guide/examples/array.kon', 'Ada 90\nCy 85\nBo 70\nteam 0: 160\nteam 1: 85\nclimbs: 2'],
    ['peg', 'docs/guide/examples/peg.kon', "volume is 80\ntitle is 'Kon'\nline 2, column 9: expected a space, number or text"],
    ['index', 'docs/guide/examples/index.kon', 'home has 4\ngoal 11 is 2\nthere is no team 9'],
    ['message_chart', 'docs/guide/examples/message_chart.kon', ['till            book            outside', ' | Note.Pay(5)   |               |',
        ' |<------------------------------|', ' | Note.Paid(5)  |               |', ' |-------------->|               |'].join('\n')],
    ['zone', 'docs/guide/examples/zone.kon', 'zones of 2025b\nParis: 2027-07-14T09:00:00 CEST\nHanoi: 2027-07-14T14:00:00 +07\nno 2:30 on 28 March\n2:30 twice on 31 October, 3600 seconds apart'],
    ['ffi', 'docs/guide/examples/ffi.kon', '42', 'docs/guide/examples/ffi.c'],
    ['async', 'v2/compiler/tests/fixtures/async-frame/driver.kon', '', 'v2/async/identity.c'],
];
function run(command, args) {
    const result = spawnSync(command, args, {
        cwd: root, encoding: 'utf8', timeout: 120000, windowsHide: true,
        env: { ...process.env, KON_CC: clang },
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout.replaceAll('\r\n', '\n').trim();
}
try {
    for (const [name, input, expected, link] of cases) {
        const output = path.join(work, name + (process.platform === 'win32' ? '.exe' : ''));
        for (const flags of [[], ['--release']]) {
            run(kon, ['build', input, '-o', output, ...flags, ...(link ? ['--link', link] : [])]);
            assert.equal(run(output, []), expected, name);
        }
        console.log(name + ': O0 and release passed');
    }
} finally {
    fs.rmSync(work, { recursive: true });
}
