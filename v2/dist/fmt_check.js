// Checks kon fmt on all the code in v2/: V1 files are refused untouched, formatting twice changes nothing, the programs
// compile to the same behavior, and the library's own tests still pass after being formatted.
// usage: node v2/dist/fmt_check.js <kon.exe>
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const kon = path.resolve(process.argv[2]);
const source = path.resolve(__dirname, '..');
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-fmt-'));
const before = path.join(top, 'before/v2'), after = path.join(top, 'after/v2');
for (const copy of [before, after]) {
    fs.cpSync(source, copy, { recursive: true, filter: from => !/[\\/](target|node_modules)$/.test(from) && !/\.(exe|ll|o)$/.test(from) });
}
function allKon(root) {
    return fs.readdirSync(root, { recursive: true }).filter(name => name.endsWith('.kon') && !name.split(path.sep).some(part => part === 'target' || part.startsWith('.'))).sort();
}
const env = { ...process.env, LOCALAPPDATA: path.join(top, 'data') };
delete env.KON_CC;
fs.mkdirSync(env.LOCALAPPDATA);
function run(args, cwd) {
    return spawnSync(kon, args, { cwd, env, encoding: 'utf8', timeout: 300000 });
}

const files = allKon(after);
const original = new Map(files.map(name => [name, fs.readFileSync(path.join(after, name))]));
const first = run(['fmt', '.'], after);
const refused = first.stdout.split(/\r?\n/).filter(line => line.includes(': left as it is, line '));
const bugs = first.stdout.split(/\r?\n/).filter(line => line.includes('this is a bug'));
assert.deepStrictEqual(bugs, [], 'the formatter refused its own output');
const refusedNames = new Set(refused.map(line => path.normalize(line.slice(0, line.indexOf(': left')).replace(/^\.[\\/]/, ''))));
let changed = 0, same = 0;
for (const name of files) {
    const now = fs.readFileSync(path.join(after, name));
    if (refusedNames.has(path.normalize(name))) {
        assert.ok(now.equals(original.get(name)), `refused but changed: ${name}`);
    } else if (now.equals(original.get(name))) same++;
    else changed++;
}
console.log(`${files.length} files: ${changed} tidied, ${same} already tidy, ${refused.length} refused as not V2`);

const again = run(['fmt', '--check', '.'], after);
const untidy = again.stdout.split(/\r?\n/).filter(line => line && !line.includes(': left as it is'));
assert.deepStrictEqual(untidy, [], 'formatting twice changed something');
console.log('formatting again changes nothing');

function nothingButSpace(text) { return text.replace(/\s+/g, ''); }
for (const name of files) {
    if (refusedNames.has(path.normalize(name))) continue;
    assert.strictEqual(nothingButSpace(fs.readFileSync(path.join(after, name), 'utf8')), nothingButSpace(original.get(name).toString('utf8')), `more than space changed in ${name}`);
}
console.log('nothing but space changed in any file');

// Every program with a stated exit code, compiled from both trees.
function hash(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function compiled(root, name) {
    const out = path.join(root, '..', 'p.exe');
    const made = run(['build', name, '-o', out, '--kon-opt'], root);
    if (made.status !== 0) return { build: made.status };
    const ran = spawnSync(out, [], { cwd: path.join(root, '..'), encoding: 'latin1', timeout: 60000 });
    return { build: 0, exit: ran.status, output: ran.stdout, hash: hash(out) };
}
const fixtures = 'compiler/tests/fixtures';
const programs = fs.readdirSync(path.join(after, fixtures)).filter(name => name.startsWith('native-') && name.endsWith('.kon')).map(name => fixtures + '/' + name);
let identical = 0, compiledCount = 0;
for (const name of programs) {
    const a = compiled(before, name), b = compiled(after, name);
    assert.strictEqual(b.build, a.build, `build changed for ${name}`);
    if (a.build !== 0) continue;
    compiledCount++;
    assert.strictEqual(b.exit, a.exit, `exit changed for ${name}`);
    assert.strictEqual(b.output, a.output, `output changed for ${name}`);
    if (a.hash === b.hash) identical++;
}
assert.ok(compiledCount > programs.length / 2, `only ${compiledCount} of ${programs.length} native fixtures compile`);
console.log(`${compiledCount} of ${programs.length} native fixtures compile; same exit and output after formatting; ${identical} byte-identical executables`);

const tests = run(['test', '.', '--link', 'sys.c'], path.join(after, 'lib'));
const summary = tests.stderr.split(/\r?\n/).filter(line => /FAIL|tests, /.test(line));
console.log(summary.join('\n'));
// sys_test needs arguments, so it alone is expected to fail in this run.
assert.deepStrictEqual(summary.filter(line => line.startsWith('FAIL') && !line.includes('sys_test')), [], 'a library test failed after formatting');

try { fs.rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { console.log('left behind:', top); }
console.log('passed');
