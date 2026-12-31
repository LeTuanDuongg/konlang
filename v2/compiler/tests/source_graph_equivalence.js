'use strict';
// Compare complete graph metadata, content digests and loader failures on the existing import corpus.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const [bridge, native] = process.argv.slice(2).map(p => path.resolve(p));
const fixtures = path.join(__dirname, 'fixtures');
const files = fs.readdirSync(fixtures).filter(name => name.endsWith('.kon'))
    .map(name => path.join(fixtures, name)).filter(file => /^import /m.test(fs.readFileSync(file, 'utf8')));
const projects = path.join(root, 'v2/conformance/projects');
for (const name of fs.readdirSync(projects)) {
    const file = path.join(projects, name, 'main.kon');
    if (fs.existsSync(file)) files.push(file);
}
let longPath;
if (process.platform === 'win32') {
    longPath = fs.mkdtempSync(path.join(root, 'target/graph-long-path-'));
    let directory = longPath;
    while (directory.length < 4300) {
        directory = path.join(directory, 'path-' + 'x'.repeat(190));
        fs.mkdirSync(directory);
    }
    const source = path.join(directory, 'main.kon');
    fs.writeFileSync(source, 'func main(): i32 { return 0 }\n');
    files.push(path.toNamespacedPath(source));
}
try { for (const file of files.sort()) {
    const run = executable => {
        const result = spawnSync(executable, [file], { cwd: root, encoding: 'utf8', timeout: 30000, maxBuffer: 8 << 20 });
        assert.ifError(result.error);
        assert.equal(result.status, 0, file + '\n' + result.stdout + result.stderr);
        return result.stdout.replace(/\r\n/g, '\n');
    };
    const actual = run(native), expected = run(bridge);
    if (longPath && file.length > 4096) assert.ok(actual.startsWith('ok\n'), 'long source path was not loaded');
    assert.equal(actual, expected, 'source graph mismatch: ' + path.relative(root, file));
} } finally {
    if (longPath) {
        const resolved = path.resolve(longPath);
        assert.ok(resolved.startsWith(path.resolve(root, 'target') + path.sep));
        fs.rmSync(resolved, { recursive: true });
    }
}
console.log(files.length + ' source graphs and loader outcomes match the bridge');
