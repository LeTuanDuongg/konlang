'use strict';
// Sections 0, 1.1, 11 and 12: what the compiler says of a wrong program, `kon fmt` on what it cannot read, and how std names things.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
module.exports = ({ refuse, job, finding }) => {
    const wrong = { 'K2-TYPE-002': 'func main() {\n    let a: i32 = "x"\n}\n', 'K2-OWN-002': 'func main() {\n    let s = String("a")\n    let t = s\n}\n', 'K2-SYN-003': 'func main() {\n    let a = 1 +\n}\n' };

    // spec: 11/all-errors-must-carry-stable-diagnostic-code
    job('every error says what, where, and what to do when there is something', async ({ kon, write }) => {
        for (const [code, source] of Object.entries(wrong)) {
            const { main } = write(source);
            const said = await kon(['check', main]);
            assert.match(said.text, new RegExp(`^${code}: \\S.* at .*main\\.kon:\\d+:\\d+$`, 'm'));
            const one = JSON.parse((await kon(['check', main, '--json'])).text).diagnostics[0];
            assert.equal(one.code, code);
            assert.ok(one.message.length > 0 && one.path.endsWith('main.kon') && one.line >= 2 && one.line <= 3 && one.column > 0, JSON.stringify(one));
            // The span is a piece of the source, on that line.
            assert.ok(one.start < one.end && one.end <= source.length && source.slice(0, one.start).split('\n').length === one.line, JSON.stringify(one));
        }
        assert.match((await kon(['check', write(wrong['K2-OWN-002']).main])).text, /^hint: `take \w+` gives it away/m);
    });
    // spec: 11.1/the-compiler-s-normal-errors-display-code
    finding('11.1: a normal error ends with `Run kon explain <CODE>`; none says it', () =>
        job('no pointer to kon explain', async ({ kon, write }) => {
            const said = await kon(['check', write(wrong['K2-OWN-002']).main]);
            assert.ok(said.text.includes('K2-OWN-002') && !said.text.includes('kon explain'), said.text);
        }));
    // spec: 11.2/compiler-errors-are-data-as-well-as
    job('--json is data', async ({ kon, write }) => {
        const said = await kon(['check', write(wrong['K2-TYPE-002']).main, '--json']);
        assert.equal(said.status, 3);
        assert.ok(!said.text.includes('\x1b'));
        const good = await kon(['check', write('func main() { }\n').main, '--json']);
        assert.deepEqual([good.status, JSON.parse(good.text)], [0, { ok: true, diagnostics: [] }]);
    });
    finding('11.2: the object has {code, severity, message, uri, range, related, notes, suggestions} and a version; it has code, message, path, line, column, start, end, snippet, hint and related', () =>
        job('the fields of --json', async ({ kon, write }) => {
            const one = JSON.parse((await kon(['check', write(wrong['K2-TYPE-002']).main, '--json'])).text);
            assert.deepEqual(Object.keys(one), ['ok', 'diagnostics']);
            assert.deepEqual(Object.keys(one.diagnostics[0]).sort(), ['code', 'column', 'end', 'hint', 'line', 'message', 'path', 'related', 'snippet', 'start']);
        }));

    // spec: 11/diagnostics-themselves-are-part-of-conformance-exact
    job('a program cut anywhere is refused with a code', async ({ kon, write }) => {
        const whole = 'import "std/map.kon" as map\nstruct P implements Copy { a: i64 }\nenum E {\n    A(i64)\n    B\n}\nfunc f<T>(xs: view List<T>, at: u64): view T from xs { return view xs[at] }\nfunc main() {\n    let p = P { a: 1 }\n    match E.A(p.a) {\n        E.A(x) => { print("{x}") }\n        E.B => { }\n    }\n    for i in 0..3 { print(i * 2 + 1) }\n}\n';
        assert.equal((await kon(['check', write(whole).main])).status, 0);
        for (let end = 9; end < whole.lastIndexOf('}'); end += 11) {
            const said = await kon(['check', write(whole.slice(0, end)).main]);
            assert.ok(said.status === 0 || ([3, 4].includes(said.status) && /^K2-[A-Z]+-\d+: /m.test(said.text)), `cut at ${end}: ${said.status}\n${said.text}`);
        }
    });

    // spec: 12/format-only-successfully-parsed-input-by-default, 12/no-mandatory-semicolons-kon-fmt-must-never
    // spec: 12/for-long-expressions-break-after-an-operator
    job('kon fmt', async ({ kon, write }) => {
        const bad = 'func main() {\n  let a = 1\n    let b = (\n}\n';
        const broken = write(bad).main;
        const said = await kon(['fmt', broken]);
        assert.ok(said.status !== 0 && said.text.includes('left as it is'), said.text);
        assert.equal(fs.readFileSync(broken, 'utf8'), bad);
        // A break after an operator, or inside parentheses, is kept, and the program stays the same.
        const wide = write('func f(a: bool, b: bool): bool {\n  let all = a &&\n    b\n    let more = (a\n    || b)\n    return all && more\n}\nfunc main() { }\n').main;
        assert.equal((await kon(['fmt', wide])).status, 0);
        const text = fs.readFileSync(wide, 'utf8').replaceAll('\r', '');
        assert.ok(/let all = a &&\n +b\n/.test(text) && !text.includes(';'), text);
        assert.equal((await kon(['check', wide])).status, 0);
    });
    finding('12: `kon fmt` breaks a long expression after an operator; it leaves a line of 226 characters as it is', () => job('a long expression', async ({ kon, write }) => {
        const names = Array.from({ length: 9 }, (_, i) => `someRatherLongName${i}`);
        const long = write(`func f(): bool {\n${names.map(n => `    let ${n} = true\n`).join('')}    let all = ${names.join(' && ')}\n    return all\n}\nfunc main() {\n}\n`).main;
        assert.equal((await kon(['fmt', long])).status, 0);
        assert.ok(fs.readFileSync(long, 'utf8').includes(names.join(' && ')));
    }));

    // spec: 1.1/names-are-written-one-way-types-interfaces
    // An underscore at the end keeps a name apart from a word of the language (`cbor.bool_`).
    const odd = root => {
        const lib = path.join(root, 'v2/lib'), found = [];
        for (const name of fs.readdirSync(lib).filter(n => n !== '.kon' && n.endsWith('.kon') && !n.endsWith('_test.kon'))) {
            for (const [, kind, id] of fs.readFileSync(path.join(lib, name), 'utf8').matchAll(/^\s*pub (?:const |opaque |distinct )?(func|struct|enum|interface|type) (\w+)/gm)) {
                if (!(kind === 'func' ? /^_*[a-z][A-Za-z0-9]*_?$/ : /^[A-Z][A-Za-z0-9]*$/).test(id)) found.push(`${name} ${id}`);
            }
        }
        return found;
    };
    job('the names of std', async ({ root }) => assert.deepEqual(odd(root).filter(n => !n.startsWith('saved.kon ')), []));
    finding('1.1: a function of std is written in camelCase; five that the compiler calls for `@saved` are not', () =>
        job('snake_case in saved.kon', async ({ root }) => assert.equal(odd(root).length, 5)));

    // spec: 0/one-canonical-v2-source-grammar, 0/block-braces-stay
    for (const [old, now] of [['fn f() { }', 'func f() { }'], ['func f() { let mut a = 1 }', 'func f() { var a = 1 }'], ['func f() -> i64 { return 1 }', 'func f(): i64 { return 1 }'], ['func f(xs: Vec<i64>) { }', 'func f(xs: List<i64>) { }'],
        ['func f(a: String) { let b = a.borrow() }', 'func f(a: String) { let b = view a }'], ['func f(a: bool) {\n    if a: print(1)\n}', 'func f(a: bool) {\n    if a { print(1) }\n}'], ['func f(): Option<i64> {\n    let a: Option<i64> = none\n    let b = a?\n    return some(b)\n}', 'func f(): Option<i64> {\n    let a: Option<i64> = none\n    let b = try a\n    return some(b)\n}'],
        ['struct P { a: i64 }\nimpl P { }', 'struct P { a: i64 }'], ['func f() { print(1); }', 'func f() { print(1) }']])
        refuse('K2', `${old}\nfunc main() { }\n`, [old, now]);
};
