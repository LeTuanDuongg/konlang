'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const exe = path.resolve(process.argv[2]);
const root = fs.mkdtempSync(path.resolve(__dirname, '../../target/i7-doc-'));
console.log(root);
const folder = 'example dir';
const file = path.join(folder, 'sample.kon');
fs.mkdirSync(path.join(root, folder));
const write = source => fs.writeFileSync(path.join(root, file), source.replaceAll('~~~', '\x60\x60\x60'));
function run(args, status) {
    const r = spawnSync(exe, args, { cwd: root, encoding: 'utf8', timeout: 90000, windowsHide: true });
    if (r.error) throw r.error;
    assert.equal(r.status, status, JSON.stringify({ args, stdout: r.stdout, stderr: r.stderr }));
    assert.deepEqual(fs.readdirSync(path.join(root, folder)).sort(), ['helper.kon', 'sample.kon']);
    return r.stdout + r.stderr;
}
fs.writeFileSync(path.join(root, folder, 'helper.kon'), 'pub func value(): i32 { return 7 }\n');
const sample = [
    '/// Ví dụ <script>alert(1)</script> & “docs”',
    '/// ~~~kon',
    '/// import "helper.kon" as helper',
    '/// func main(): i32 {',
    '///     print("doctest ran")',
    '///     return helper.value() - 7',
    '/// }',
    '/// ~~~',
    'pub func value(): i32 { return 7 }',
    '/// ~~~kon compile_fail(K2-BORROW-001)',
    '/// func combine(dst: edit u32, src: view u32) { dst = dst + src }',
    '/// func update(table: edit [u32; 8], lane: u64) {',
    '///     if lane < 4 { combine(edit table[lane], view table[lane+4]) }',
    '/// }',
    '/// func main(): i32 { return 0 }',
    '/// ~~~',
    'pub func borrow(): i32 { return 0 }',
].join('\r\n');
write(sample);
run(['doc', folder, '-o', 'docs/api'], 0);
const html = fs.readFileSync(path.join(root, 'docs/api/index.html'), 'utf8');
assert.match(html, /Ví dụ &lt;script&gt;alert\(1\)&lt;\/script&gt; &amp;/);
assert.match(html, /pub func value/);
assert.match(html, /type=search/);
assert.match(html, /body\{max-width:/);
assert.equal(html.match(/<article>/g).length, 2);
assert.doesNotMatch(html, /<script>alert/);
assert.match(run(['test', '--doc', folder], 0), /doctest ran/);
for (const skipped of ['target', '.cache', 'build']) {
    fs.mkdirSync(path.join(root, skipped));
    fs.writeFileSync(path.join(root, skipped, 'broken.kon'), '/// ```kon\n');
}
assert.match(run(['test', '--doc'], 0), /doctest ran/);
write(['/// ~~~kon compile_fail(K2-BORROW-003)', '/// func wrong(): view i64 {',
    '///     let rows: List<List<i64>> = list[list[3]]', '///     let row = rows[0]',
    '///     return view row[0]', '/// }', '/// func main(): i32 { return 0 }', '/// ~~~'].join('\n'));
run(['test', '--doc', file], 0);
write(sample.replace('K2-BORROW-001', 'K2-BORROW-00'));
assert.match(run(['test', '--doc', file], 1), /sample\.kon:10: doctest failed/);
write(sample.replace('K2-BORROW-001', 'K2-RELATED'));
run(['test', '--doc', file], 1);
write('/// ~~~kon compile_fail(K2-BORROW-001)\n/// func main(): i32 { return 0 }\n/// ~~~');
run(['test', '--doc', file], 1);
write('/// ~~~kon\n/// func main(): i32 { return 7 }\n/// ~~~');
run(['test', '--doc', file], 1);
write('/// ~~~kon\n/// func main(): i32 { return 0 }');
assert.match(run(['test', '--doc', file], 1), /unterminated/);
write('/// ~~~kon compile_fail()\n/// ~~~');
assert.match(run(['test', '--doc', file], 1), /invalid Kon/);
run(['doc', 'missing.kon', '-o', 'docs/api'], 1);
assert.equal(fs.readFileSync(path.join(root, 'docs/api/index.html'), 'utf8'), html);
console.log('I7 offline HTML, relative import, exact diagnostic, negative cases and cleanup passed');
