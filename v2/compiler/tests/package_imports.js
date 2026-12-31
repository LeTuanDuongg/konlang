'use strict';
// `import "deps/NAME"` and `import "deps/NAME/file.kon"` resolve a package of kon.toml from a project and from its
// dependencies alike (spec 1 phase 1).
// usage: node v2/compiler/tests/package_imports.js KON CLANG
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!kon || !clang) throw Error('usage: package_imports.js KON CLANG');
const env = { ...process.env, KON_CC: clang };
const work = fs.mkdtempSync(path.join(root, 'target/package-imports-'));
function write(rel, text) {
    const file = path.join(work, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
}
function run(exe, args) {
    const result = spawnSync(exe, args, { cwd: work, env, encoding: 'utf8', timeout: 120000, windowsHide: true });
    assert.ifError(result.error);
    return { status: result.status, text: (result.stdout + result.stderr).replace(/\r\n/g, '\n') };
}
let checks = 0;
write('app/kon.toml', '[package]\nname = "app"\nversion = "0.1.0"\n');
// NAME/NAME.kon, NAME/lib.kon, and a file inside a package.
write('app/deps/alpha/alpha.kon', 'import "deps/delta" as delta\npub func a(): i32 { return 1 + delta.d() }\n');
write('app/deps/alpha/util.kon', 'pub func u(): i32 { return 10 }\n');
write('app/deps/beta/lib.kon', 'pub func b(): i32 { return 100 }\n');
// A dependency's own dependency, kept beside it: only alpha sees it.
write('app/deps/alpha/deps/delta/delta.kon', 'pub func d(): i32 { return 1000 }\n');
// build/deps is asked before deps.
write('app/deps/gamma/gamma.kon', 'pub func g(): i32 { return 5 }\n');
write('app/build/deps/gamma/gamma.kon', 'pub func g(): i32 { return 20000 }\n');
const main = write('app/src/main.kon', [
    'import "deps/alpha" as alpha',
    'import "deps/alpha/util.kon" as util',
    'import "deps/beta" as beta',
    'import "deps/gamma" as gamma',
    'func main(): i32 {',
    '    print(alpha.a() + util.u() + beta.b() + gamma.g())',
    '    return 0',
    '}', ''].join('\n'));
const exe = path.join(work, 'app.exe');
let result = run(kon, ['build', main, '-o', exe]);
assert.equal(result.status, 0, result.text);
result = run(exe, []);
assert.equal(result.text, '21111\n', result.text);
checks += 2;
// spec: 3.3/import-units-hero-kon-as-hero-begins
// `@/` begins at the nearest kon.toml: the same source as the relative path, from any depth, and a dependency's own folder.
write('app/src/world/rules.kon', 'pub struct Rule { power: i32 }\npub func power(): Rule { return Rule { power: 42 } }\n');
write('app/src/units/deep/hero.kon', 'import "@/src/world/rules.kon" as rules\npub func hero(r: rules.Rule): i32 { return r.power + 1 }\n');
write('app/deps/eps/kon.toml', '[package]\nname = "eps"\nversion = "0.1.0"\n');
write('app/deps/eps/src/world/rules.kon', 'pub func e(): i32 { return 7 }\n');
write('app/deps/eps/eps.kon', 'import "@/src/world/rules.kon" as own\npub func e(): i32 { return own.e() }\n');
const rooted = write('app/src/rooted.kon', 'import "units/deep/hero.kon" as hero\nimport "world/rules.kon" as rules\nimport "deps/eps" as eps\nfunc main() { print(hero.hero(rules.power()) + eps.e()) }\n');
result = run(kon, ['build', rooted, '-o', exe]);
assert.equal(result.status, 0, result.text);
result = run(exe, []);
assert.equal(result.text, '50\n', result.text);
checks += 2;
for (const [file, text] of [['app/src/rootless.kon', 'import "@/src/gone/none.kon" as none_\nfunc main() {}\n'], ['app/src/above.kon', 'import "@/" as all\nfunc main() {}\n']]) {
    result = run(kon, ['check', write(file, text)]);
    assert.equal(result.status, 3, result.text);
    assert.match(result.text, /\.kon:1:8\b/, result.text);
    checks++;
}
// The project cannot see its dependency's own dependency.
const hidden = write('app/src/hidden.kon', 'import "deps/delta" as delta\nfunc main(): i32 { return delta.d() }\n');
result = run(kon, ['check', hidden]);
assert.notEqual(result.status, 0, result.text);
assert.match(result.text, /hidden\.kon:1:8\b/, result.text);
checks++;
// A missing file is refused at its own import, not at 1:1, among imports that resolve: a plain file, a package
// that is not there, and a file a present package does not have.
const missing = write('app/src/missing.kon', 'import "deps/beta" as beta\nimport "nothere.kon" as nothere\nfunc main(): i32 { return beta.b() }\n');
result = run(kon, ['check', missing]);
assert.notEqual(result.status, 0, result.text);
assert.match(result.text, /K2-FRONTEND-001: cannot find this file to import.* at .*missing\.kon:2:8\b/, result.text);
checks++;
write('app/src/helper.kon', 'pub func h(): i32 { return 1 }\n');
const several = (name, line) => {
    const lines = ['import "helper.kon" as helper', 'import "deps/alpha" as alpha', 'import "deps/beta" as beta',
        'import "deps/alpha/util.kon" as util'];
    lines.splice(line - 1, 0, name);
    lines.push('func main(): i32 { return helper.h() + alpha.a() + beta.b() + util.u() }', '');
    return lines.join('\n');
};
for (const [file, line, text] of [['absent-package.kon', 3, 'import "deps/absent" as absent'],
    ['absent-file.kon', 5, 'import "deps/alpha/nothere.kon" as nothere'],
    ['absent-plain.kon', 1, 'import "gone.kon" as gone']]) {
    const source = write('app/src/' + file, several(text, line));
    result = run(kon, ['check', source]);
    assert.notEqual(result.status, 0, result.text);
    const at = new RegExp(file.replace(/[.-]/g, '\\$&') + ':' + line + ':8\\b');
    assert.match(result.text, at, result.text);
    assert.doesNotMatch(result.text, /:1:1\b/, result.text);
    checks++;
}
// Above the folder with kon.toml nothing is asked.
write('deps/outside/outside.kon', 'pub func o(): i32 { return 1 }\n');
const above = write('app/src/above.kon', 'import "deps/outside" as outside\nfunc main(): i32 { return outside.o() }\n');
result = run(kon, ['check', above]);
assert.notEqual(result.status, 0, result.text);
assert.match(result.text, /above\.kon:1:8\b/, result.text);
checks++;
fs.rmSync(work, { recursive: true, force: true });
console.log(`package imports: ${checks} checks passed`);
