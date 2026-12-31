'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const repo = path.resolve(__dirname, '../../..');
const [native, oracle] = process.argv.slice(2);
function files(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(item => {
        const file = path.join(dir, item.name);
        return item.isDirectory() ? files(file) : file.endsWith('.kon') ? [file] : [];
    });
}
const corpus = [...files(path.join(repo, 'v2/conformance')), ...files(path.join(__dirname, 'fixtures')),
    path.join(repo, 'v2/compiler/tokens.kon'), path.join(repo, 'v2/compiler/lexer.kon')];
let passed = 0;
for (const file of corpus) {
    const options = { cwd: repo, encoding: 'utf8', timeout: 20000, maxBuffer: 16 << 20,
        env: { ...process.env, KON_OWN_FILE: file, ASAN_OPTIONS: 'detect_leaks=0' } };
    const actual = spawnSync(native, [file], options);
    const expected = spawnSync(oracle, [], options);
    const normalize = text => text.replace(/\r/g, '').trim();
    if (actual.status !== 0 || expected.status !== 0 || normalize(actual.stdout) !== normalize(expected.stdout)) {
        console.error(`FAIL ${path.relative(repo, file)} native=${actual.status} oracle=${expected.status}`);
        console.error((actual.stderr || expected.stderr || '').slice(0, 2000));
        const a = normalize(actual.stdout).split('\n'), b = normalize(expected.stdout).split('\n');
        const i = a.findIndex((line, index) => line !== b[index]);
        console.error(`token ${i}: ${a[i]} expected ${b[i]}`);
        process.exit(1);
    }
    passed++;
}
console.log(`${passed} lexer corpus files match the bootstrap lexer`);
