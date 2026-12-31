'use strict';

// Prod-2 object cache: every cached build must equal a build with the cache off, byte for byte.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync, spawn } = require('node:child_process');

const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/object-cache-'));
// Spaces, '#', '$' and non-ASCII letters are all escaped differently in a dependency file.
const project = path.join(work, 'dự án #1 $x');
const cache = path.join(work, 'cache');
fs.mkdirSync(path.join(project, 'include dir'), { recursive: true });
fs.mkdirSync(cache);
const file = name => path.join(project, name);
const write = (name, text) => fs.writeFileSync(file(name), text);
const exeName = process.platform === 'win32' ? '.exe' : '';

function environment(folder) {
    const env = { ...process.env, KON_CC: clang, KON_OBJECT_CACHE: folder, KON_BUILD_TIMINGS: '0' };
    delete env.CPATH;
    delete env.C_INCLUDE_PATH;
    return env;
}
function build(folder, flags = [], extra = {}) {
    const out = file('out' + exeName);
    fs.rmSync(out, { force: true });
    const result = spawnSync(kon, ['build', file('main.kon'), '-o', out, ...flags, '--link', file('one.c'), file('two.c'), '-I' + file('include dir')],
        { cwd: project, env: { ...environment(folder), ...extra }, encoding: 'utf8', timeout: 120000, windowsHide: true });
    assert.ifError(result.error);
    assert.deepEqual(fs.readdirSync(project).filter(name => name.startsWith('.kon-build')), [], 'private files left behind');
    return { status: result.status, output: result.stdout + result.stderr, bytes: result.status === 0 ? fs.readFileSync(out) : null };
}
const run = flags => {
    const result = spawnSync(file('out' + exeName), [], { encoding: 'utf8', timeout: 30000, windowsHide: true });
    assert.equal(result.status, 0);
    return result.stdout.trim();
};
// Builds with the cache, then without it, and compares the executables.
function same(expected, flags = [], extra = {}) {
    const cached = build(cache, flags, extra);
    assert.equal(cached.status, 0, cached.output);
    assert.equal(run(), expected);
    const plain = build('0', flags, extra);
    assert.equal(plain.status, 0, plain.output);
    assert.ok(cached.bytes.equals(plain.bytes), 'cached and uncached executables differ');
}
const entries = end => fs.readdirSync(cache).filter(name => name.endsWith(end)).map(name => path.join(cache, name)).sort();
const stamps = () => entries('.o').map(name => fs.statSync(name).mtimeMs + ':' + fs.statSync(name).ino).join();

write('main.kon', 'extern "C" func one(): i32\nextern "C" func two(): i32\nfunc main(): i32 {\n    unsafe {\n        print(one() * 100 + two())\n    }\n    return 0\n}\n');
write('one.c', '#include <stdint.h>\n#include "outer.h"\nint32_t one(void) { return OUTER; }\n');
write('two.c', '#include <stdint.h>\nint32_t two(void) { return 7; }\n');
write('include dir/outer.h', '#include "inner.h"\n#define OUTER (INNER + 1)\n');
write('include dir/inner.h', '#define INNER 2\n');

same('307');
assert.equal(entries('.o').length, 2);
assert.equal(entries('.txt').length, 2);
const first = stamps();
same('307');
assert.equal(stamps(), first, 'an unchanged build must reuse both objects');

// Source, nested header, and a header restored to its old text.
write('two.c', '#include <stdint.h>\nint32_t two(void) { return 8; }\n');
same('308');
write('include dir/inner.h', '#define INNER 5\n');
same('608');
write('include dir/inner.h', '#define INNER 2\n');
same('308');
assert.equal(entries('.o').length, 2, 'content changes replace entries instead of adding them');

// Flags select their own entries.
same('308', ['--release']);
assert.equal(entries('.o').length, 4);
same('308', ['--sanitize=undefined']);
same('308');
same('308', ['--max-perf']);
// Kon's own linker takes the objects, never the include folder; with the cache off clang links the same line.
if (process.platform === 'win32') for (const folder of [cache, '0']) {
    const own = build(folder, ['--kon-opt']);
    assert.equal(own.status, 0, own.output);
    assert.equal(run(), '308');
}

// Damage of every kind is repaired, never linked.
const object = entries('.o');
for (const damage of [
    () => object.forEach(name => fs.writeFileSync(name, 'not an object')),
    () => object.forEach(name => fs.truncateSync(name, 100)),
    () => object.forEach(name => fs.rmSync(name)),
    () => entries('.txt').forEach(name => fs.writeFileSync(name, '')),
    () => entries('.txt').forEach(name => fs.truncateSync(name, fs.statSync(name).size - 1)),
    () => entries('.txt').forEach(name => fs.writeFileSync(name, 'kon-object 1\n99999999999999999999\nx\ny\nz\n')),
    () => entries('.txt').forEach(name => fs.writeFileSync(name, fs.readFileSync(name, 'utf8').replace('kon-object 1', 'kon-object 0'))),
    () => entries('.txt').forEach(name => fs.writeFileSync(name, Buffer.alloc(4096, 0xff))),
]) { damage(); same('308'); }
// An object from another entry has a valid shape but the wrong digest.
const [left, right] = entries('.o');
fs.copyFileSync(left, right);
same('308');

// A new header that hides an old one, beside the source and in the include folder.
write('outer.h', '#define OUTER 4\n');
same('408');
fs.rmSync(file('outer.h'));
same('308');
write('include dir/stdint.h', '#include_next <stdint.h>\n#undef INNER\n#define EXTRA 1\n');
write('one.c', '#include <stdint.h>\n#include "outer.h"\n#ifdef EXTRA\nint32_t one(void) { return 6; }\n#else\nint32_t one(void) { return OUTER; }\n#endif\n');
same('608');
fs.rmSync(file('include dir/stdint.h'));
same('308');
write('include dir/stdint.h', '#include_next <stdint.h>\n#define EXTRA 1\n');
same('608');
fs.rmSync(file('include dir/stdint.h'));
same('308');
// Other new files do not cost a rebuild.
const settled = stamps();
write('notes.txt', 'x');
same('308');
assert.equal(stamps(), settled);

// CPATH changes where headers come from.
// Clang does not read non-ASCII folders from this variable, so keep the name plain.
const other = path.join(work, 'other');
fs.mkdirSync(other);
fs.writeFileSync(path.join(other, 'late.h'), '#define LATE 9\n');
write('two.c', '#if __has_include("late.h")\n#include "late.h"\n#else\n#define LATE 1\n#endif\nint two(void) { return LATE; }\n');
same('301');
same('309', [], { CPATH: other });
same('301');

// A source that reads the clock is compiled every time.
fs.rmSync(cache, { recursive: true });
fs.mkdirSync(cache);
write('two.c', 'const char *when = __TIME__;\nint two(void) { return 8; }\n');
assert.equal(build(cache).status, 0);
assert.equal(entries('.o').length, 1);

// Errors are reported once, leave no entry, and do not poison the next build.
write('two.c', 'int two(void) { return nothing_here; }\n');
const broken = build(cache);
assert.equal(broken.status, 7, broken.output);
assert.equal(broken.output.match(/undeclared identifier 'nothing_here'/g).length, 1, broken.output);
assert.match(broken.output, /K2-LINK: linking failed/);
write('two.c', 'int two(void) { return 8; }\n');
same('308');

// A cache that cannot be used only costs time.
const blocked = path.join(work, 'blocked');
fs.writeFileSync(blocked, '');
assert.equal(build(blocked).status, 0);
assert.equal(run(), '308');
assert.equal(build(path.join(work, 'missing', 'deep')).status, 0);

// Builds racing on the same entries with different contents each link their own code.
(async () => {
    const jobs = [];
    for (let i = 0; i < 8; ++i) {
        const folder = path.join(work, 'race' + i % 2);
        const out = path.join(work, 'race-' + i + exeName);
        if (i < 2) {
            fs.mkdirSync(folder);
            fs.copyFileSync(file('main.kon'), path.join(folder, 'main.kon'));
            fs.writeFileSync(path.join(folder, 'one.c'), 'int one(void) { return ' + (i + 1) + '; }\n');
            fs.writeFileSync(path.join(folder, 'two.c'), 'int two(void) { return ' + (i + 1) + '; }\n');
        }
        // The relative names match in both folders, so both share one entry per source.
        jobs.push(new Promise((resolve, reject) => {
            const child = spawn(kon, ['build', 'main.kon', '-o', out, '--link', 'one.c', 'two.c'], { cwd: folder, env: environment(cache), windowsHide: true });
            let text = '';
            child.stdout.on('data', data => text += data);
            child.stderr.on('data', data => text += data);
            child.on('error', reject);
            child.on('close', code => {
                try {
                    assert.equal(code, 0, text);
                    const result = spawnSync(out, [], { encoding: 'utf8', windowsHide: true });
                    assert.equal(result.stdout.trim(), i % 2 ? '202' : '101');
                    resolve();
                } catch (error) { reject(error); }
            });
        }));
    }
    await Promise.all(jobs);
    // C++ is compiled by Clang while it links, with the include folder, which stays on the line only for that.
    fs.mkdirSync(file('plus/lib'), { recursive: true });
    write('plus/lib/deep.h', '#pragma once\n#include "lib/inner.h"\n');
    write('plus/lib/inner.h', '#define DEEP 41\n');
    write('plus.cpp', '#include <lib/deep.h>\nextern "C" int plus(void) { return DEEP; }\n');
    write('three.c', '#include <lib/deep.h>\nint three(void) { return DEEP + 1; }\n');
    write('plus.kon', 'extern "C" func plus(): i32\nextern "C" func three(): i32\nfunc main() {\n    unsafe { print(plus() * 100 + three()) }\n}\n');
    for (const mode of [[], ['--release']]) for (const folder of [cache, '0']) {
        const made = spawnSync(kon, ['build', 'plus.kon', '-o', file('out' + exeName), ...mode, '--link', 'plus.cpp', 'three.c', '-I' + file('plus')],
            { cwd: project, env: environment(folder), encoding: 'utf8', timeout: 120000, windowsHide: true });
        assert.equal(made.status, 0, made.stdout + made.stderr);
        assert.equal(run(), '4142');
    }
    assert.deepEqual(fs.readdirSync(cache).filter(name => !/\.(o|txt)$/.test(name)), [], 'staging files left behind');
    fs.rmSync(work, { recursive: true });
    console.log('object cache: cached builds equal uncached ones through edits, new headers, flags, CPATH, C++ beside C, 9 kinds of damage, errors and 8 racing builds');
})().catch(error => { console.error(error); process.exit(1); });
