'use strict';

// Bounds of single methods on their struct's parameters (spec 26.53): a method's `where` holds for that method only.
//  1. fixtures/method-where/main.kon (with shapes.kon) and attributes.kon exit 0 at O0, in release and with --kon-opt.
//  2. Each reject-*.kon fails with its pinned code, words and location: a call on a type or a type parameter that lacks
//     the bound, at the call; a body that uses a bound, or a Copy, of another method; an interface met by a method that
//     asks for more; the same bound or the same parameter twice in one `where`.
// usage: node v2/compiler/tests/method_where.js KON CLANG
// spec: 26.53/a-method-of-a-generic-struct-or, 26.53/in-the-body, 26.53/at-a-call
// spec: 26.53/a-type-that-does-not-meet-a-bound, 26.53/an-interface, 26.53/naming-one-parameter-in-two-clauses-of
// spec: 26.53/until-this-change-a-method-s-bound
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/compiler/tests/method_where.js KON CLANG');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg) };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/method-where-'));
const fixtures = 'v2/compiler/tests/fixtures/method-where';
const suffix = process.platform === 'win32' ? '.exe' : '';

async function run(bin, args) {
    try {
        const r = await execFile(bin, args, { cwd: root, env, timeout: 240000, windowsHide: true });
        return { status: 0, output: r.stdout + r.stderr };
    } catch (e) {
        assert.equal(typeof e.code, 'number', String(e));
        return { status: e.code, output: e.stdout + e.stderr };
    }
}

const rejected = {
    call: ['K2-IFACE-001', '12:8', '`Bare` does not implement `Named`'],
    static: ['K2-IFACE-001', '10:8', '`Bare` does not implement `Show`'],
    'generic-concrete': ['K2-IFACE-001', '11:12', '`Bare` does not implement `Named`'],
    generic: ['K2-IFACE-001', '9:45', 'this method needs `T: Named`'],
    'other-bound': ['K2-IFACE-001', '9:70', 'this method needs `T: Named`'],
    self: ['K2-IFACE-001', '5:55', 'this method needs `M: Named`'],
    leak: ['K2-FRONTEND-001', '5:42', 'no method `name` on `M`'],
    'leak-before': ['K2-FRONTEND-001', '4:56', 'no method `name` on `M`'],
    copy: ['K2-OWN-002', '15:19', 'is given away here, which has to be written'],
    interface: ['K2-IFACE-001', '2:28', 'has a `where` of its own'],
    iterator: ['K2-IFACE-001', '1:28', 'has a `where` of its own'],
    'bound-twice': ['K2-ALIAS-002', '4:49', '`Show` is already declared'],
    'clause-twice': ['K2-ALIAS-002', '4:48', 'already has its bounds in this `where`'],
};

async function main() {
    const jobs = [];
    for (const name of ['main', 'attributes']) for (const mode of ['', '--release', '--kon-opt']) {
        if (mode === '--kon-opt' && process.platform !== 'win32') continue;
        jobs.push((async () => {
            const exe = path.join(work, name + mode + suffix);
            const built = await run(kon, ['build', `${fixtures}/${name}.kon`, '-o', exe, ...(mode ? [mode] : [])]);
            assert.equal(built.status, 0, built.output);
            assert.equal((await run(exe, [])).status, 0, `${name} ${mode || 'O0'}`);
        })());
    }
    await Promise.all(jobs);
    const files = fs.readdirSync(path.join(root, fixtures)).filter(f => f.startsWith('reject-')).sort();
    assert.deepEqual(files, Object.keys(rejected).map(n => `reject-${n}.kon`).sort());
    await Promise.all(Object.entries(rejected).map(async ([name, [code, at, words]]) => {
        const checked = await run(kon, ['check', `${fixtures}/reject-${name}.kon`]);
        assert.notEqual(checked.status, 0, `${name} was accepted`);
        const first = checked.output.split(/\r?\n/)[0];
        assert.ok(first.startsWith(code + ':') && first.includes(words) && first.endsWith(`reject-${name}.kon:${at}`), `${name}: ${checked.output}`);
    }));
    fs.rmSync(work, { recursive: true, force: true });
    console.log(`method where: ${jobs.length} builds ran; ${files.length} refusals pinned: PASS`);
}
main().catch(e => { console.error(e); process.exit(1); });
