'use strict';
// `alias.name(...)` names a free function of the imported module, never a method of one of its types (2026-12-22).
//  1. a function that shares its name with a method is found: generic or not, called from generic code or not, declared
//     before or after the method, overloaded, in a constant, and through a second module;
//  2. the program calls that function and not the method, in four build modes; the method stays reachable by its value or type;
//  3. a name that only methods have, or that the module keeps private, is refused, with or without a receiver.
// usage: node v2/compiler/tests/import_names.js KON CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
assert.ok(process.argv[3], 'usage: node v2/compiler/tests/import_names.js KON CLANG');
const [kon, clang] = process.argv.slice(2, 4).map(file => path.resolve(file));
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/import-names-'));

function run(program, args) {
    return new Promise((resolve, reject) => {
        const child = spawn(program, args, { cwd: root, env: { ...process.env, KON_CC: clang }, windowsHide: true, timeout: 300000 });
        let out = '';
        child.stdout.on('data', part => { out += part; });
        child.stderr.on('data', part => { out += part; });
        child.on('error', reject);
        child.on('close', status => resolve({ status, out: out.replaceAll('\r', '') }));
    });
}
const write = (name, text) => { const file = path.join(work, name + '.kon'); fs.writeFileSync(file, text); return file; };

// Each name is a method and a free function; what they return tells them apart (a method's result is 1000 or more).
write('lib', `pub struct Office<M> {
    items: List<M>
    pub func actors(view self): u64 { return self.items.length + 1000 }
    pub func shut(view self): u64 { return self.items.length + 1100 }
}
pub struct Plain {
    id: u64
    pub func label(view self): u64 { return self.id + 1200 }
    pub func pick(view self): u64 { return self.id + 1300 }
    pub func hidden(view self): u64 { return self.id + 1400 }
    pub func hiddenMake(id: u64): u64 { return id + 1450 }
    pub func only(view self): u64 { return self.id + 1500 }
    pub func onlyMake(id: u64): u64 { return id + 1600 }
}
struct Secret {
    id: u64
    pub func make(id: u64): u64 { return id + 1700 }
    pub const func size(id: u64): u64 { return id + 1800 }
    pub func secretMake(id: u64): u64 { return id + 1900 }
}
pub func actors<T, M>(var states: List<T>): List<T> { return take states }
pub func label(n: u64): u64 { return n + 10 }
pub func pick(n: u64): u64 { return n + 20 }
pub func pick(b: bool): u64 { return 30 }
pub func make(id: u64): u64 { return id + 40 }
pub const func size(id: u64): u64 { return id + 50 }
func hidden(p: view Plain): u64 { return 60 }
func hiddenMake(id: u64): u64 { return 65 }
pub func early(n: u64): u64 { return n + 70 }
pub func earlyMake(n: u64): u64 { return n + 80 }
pub func earlyOf<T>(var xs: List<T>): u64 { return xs.length + 90 }
pub struct Last {
    id: u64
    pub func early(view self): u64 { return self.id + 2000 }
    pub func earlyMake(n: u64): u64 { return n + 2100 }
    pub func earlyOf(view self): u64 { return self.id + 2200 }
}
pub func office<M>(): Office<M> { return Office<M> { items: list[] } }
pub func plain(id: u64): Plain { return Plain { id: id } }
pub func last(id: u64): Last { return Last { id: id } }
`);
write('relay', `import "lib.kon" as inner
pub struct Relay {
    id: u64
    pub func through(view self): u64 { return self.id + 3000 }
}
pub func through<T>(var xs: List<T>): u64 {
    let kept = inner.actors<T, bool>(take xs)
    return kept.length + inner.make(100)
}
`);

const inMain = lines => ['import "lib.kon" as a', 'func main() {', ...lines.map(l => '    ' + l), '}', ''].join('\n');
const inGeneric = lines => ['import "lib.kon" as a', 'func work<T>(var xs: List<T>): u64 {', ...lines.map(l => '    ' + l), '}',
    'func main() { print(work<u64>(list[1, 2])) }', ''].join('\n');

// name, program, what it prints
const right = [
    ['generic-from-generic', inGeneric(['let o = a.actors<T, bool>(take xs)', 'return o.length']), '2'],
    ['generic-from-plain', inMain(['let o = a.actors<u64, bool>(list[1, 2, 3])', 'print(o.length)']), '3'],
    ['plain-from-generic', inGeneric(['return a.label(1)']), '11'],
    ['plain-from-plain', inMain(['print(a.label(1))']), '11'],
    ['same-signature', inMain(['print(a.make(5))']), '45'],
    ['same-signature-from-generic', inGeneric(['return a.make(5)']), '45'],
    ['constant', 'import "lib.kon" as a\nconst N: u64 = a.size(5)\nfunc main() {\n    print(N)\n    print(a.size(6))\n}\n', '55\n56'],
    ['overloads', inMain(['print(a.pick(1))', 'print(a.pick(true))']), '21\n30'],
    ['function-first', inMain(['print(a.early(1))', 'print(a.earlyMake(1))', 'print(a.earlyOf<u64>(list[1]))']), '71\n81\n91'],
    ['function-first-from-generic', inGeneric(['return a.early(1) + a.earlyMake(1) + a.earlyOf<T>(take xs)']), '244'],
    ['methods', inMain(['let o = a.office<u64>()', 'let p = a.plain(5)', 'let l = a.last(5)', 'print(o.actors())', 'print(p.label())',
        'print(p.pick())', 'print(l.early())']), '1000\n1205\n1305\n2005'],
    ['methods-from-generic', inGeneric(['let o = a.office<T>()', 'return o.actors() + o.shut()']), '2100'],
    ['imported-type', 'import "lib.kon" as a\nfunc held(p: view a.Plain): u64 { return a.label(p.label()) }\n' +
        'func open<T>(o: view a.Office<T>): u64 { return a.label(o.actors()) }\n' +
        'func main() {\n    let p = a.plain(5)\n    print(held(p))\n    let o = a.office<bool>()\n    print(open<bool>(o))\n}\n', '1215\n1010'],
    ['second-module', 'import "relay.kon" as r\nfunc work<T>(var xs: List<T>): u64 { return r.through<T>(take xs) }\n' +
        'func main() {\n    print(work<u64>(list[1, 2]))\n    print(r.through<bool>(list[true]))\n}\n', '142\n141'],
];
// name, program, how the message starts
const noName = 'K2-TYPE-002: name';
const wrong = [
    ['only-a-method', inMain(['let p = a.plain(5)', 'print(a.only(p))']), noName],
    ['only-a-method-from-generic', inGeneric(['let p = a.plain(5)', 'return a.only(p)']), noName],
    ['only-a-generic-method', inMain(['let o = a.office<u64>()', 'print(a.shut(o))']), noName],
    ['only-a-generic-method-from-generic', inGeneric(['let o = a.office<T>()', 'return a.shut(o)']), noName],
    ['no-receiver', inMain(['print(a.onlyMake(5))']), noName],
    ['no-receiver-from-generic', inGeneric(['return a.onlyMake(5)']), noName],
    ['no-receiver-private-type', inMain(['print(a.secretMake(5))']), noName],
    ['private-function', inMain(['let p = a.plain(5)', 'print(a.hidden(p))']), noName],
    ['private-function-no-receiver', inMain(['print(a.hiddenMake(5))']), noName],
    ['private-function-from-generic', inGeneric(['return a.hiddenMake(5)']), noName],
    // The function exists, and its own signature is what counts.
    ['method-argument', inMain(['let p = a.plain(5)', 'print(a.label(p))']), 'K2-TYPE-002: type'],
    ['method-argument-from-generic', inGeneric(['let o = a.office<T>()', 'let n = a.actors<T, bool>(o)', 'return 1']), 'K2-TYPE-002: type'],
];
const modes = [['O0', []], ['release', ['--release']], ['fast-dev', ['--fast-dev']], ['kon-opt', ['--kon-opt']]];

const jobs = [];
for (const [name, text] of right) {
    const file = write(name, text);
    jobs.push([`${name} accepted`, async () => {
        const r = await run(kon, ['check', file]);
        assert.equal(r.status, 0, r.out);
    }]);
}
for (const [name, text, starts] of wrong) {
    const file = write('wrong-' + name, text);
    jobs.push([`${name} refused`, async () => {
        const r = await run(kon, ['check', file]);
        assert.notEqual(r.status, 0, 'a wrong program was accepted');
        assert.ok(r.out.startsWith(starts), `expected ${starts}, got: ${r.out}`);
    }]);
}
for (const [name, , prints] of right) for (const [mode, flags] of modes) {
    jobs.push([`${name} ${mode}`, async () => {
        const program = path.join(work, `${name}-${mode}${process.platform === 'win32' ? '.exe' : ''}`);
        const built = await run(kon, ['build', path.join(work, name + '.kon'), '-o', program, ...flags]);
        assert.equal(built.status, 0, built.out);
        const r = await run(program, []);
        assert.equal(r.status, 0, r.out);
        assert.equal(r.out.trim(), prints);
    }]);
}

(async () => {
    let next = 0, failed = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
        while (next < jobs.length) {
            const [name, job] = jobs[next++];
            try { await job(); } catch (error) { failed++; console.log(`FAIL ${name}: ${error.message}`); }
        }
    }));
    console.log(`import names: ${jobs.length - failed} of ${jobs.length} passed`);
    if (failed) process.exitCode = 1;
    else fs.rmSync(work, { recursive: true, force: true });
})();
