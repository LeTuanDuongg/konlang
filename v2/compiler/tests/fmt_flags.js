'use strict';
// node v2/compiler/tests/fmt_flags.js KON
// `kon fmt` writes the whole folder when no name is given, so nothing else than no name may have that effect: a flag it
// does not know is refused, --help only answers, and every file stays as it was.
// spec: 12/kon-fmt-files-or-directory-kon-fmt, 0/one-formatter
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const kon = path.resolve(process.argv[2]);
// Outside the repository: a formatter that goes wrong here finds only these files.
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-fmt-flags-'));
const messy = 'func main():i32{return 0}\n', tidy = 'func main(): i32 { return 0 }\n';
const names = ['a.kon', 'inner/b.kon', '-dash.kon'];
const reset = () => { for (const name of names) { fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true }); fs.writeFileSync(path.join(work, name), messy); } };
const tidied = () => names.filter(name => {
    const now = fs.readFileSync(path.join(work, name), 'utf8');
    assert(now === messy || now === tidy, `${name}: ${now}`);
    return now === tidy;
});
/** Runs `kon fmt` on fresh files: its exit code, and exactly the files it wrote. */
function fmt(args, status, wrote, says) {
    reset();
    const result = spawnSync(kon, ['fmt', ...args], { cwd: work, encoding: 'utf8', timeout: 60000, windowsHide: true });
    assert.ifError(result.error);
    const said = `kon fmt ${args.join(' ')}: ${result.status}\n${result.stdout}${result.stderr}`;
    assert.equal(result.status, status, said);
    assert.deepEqual(tidied(), wrote, said);
    if (says) assert.match(result.stdout, says, said);
}

try {
    let refused = 0;
    for (const help of [['--help'], ['-h'], ['--help', 'a.kon'], ['a.kon', '-h'], ['--check', '--help']]) fmt(help, 0, [], /^(usage: )?kon fmt /);
    for (const flag of ['--chek', '--Check', '--check=true', '--stdout=x', '--write', '-w', '-check', '---', '--version', '-?', '--é']) {
        for (const args of [[flag], [flag, 'a.kon'], ['a.kon', flag], ['--check', flag]]) {
            fmt(args, 2, [], /^kon fmt: unknown flag .*; nothing was changed\r?\nusage: /);
            refused++;
        }
    }
    // What is not a name of anything is an error and no reason to take the folder.
    for (const name of ['', '-', '/?', 'missing.kon']) fmt([name], 2, []);
    // The documented forms.
    fmt([], 0, names);
    fmt(['.'], 0, names);
    fmt(['inner'], 0, ['inner/b.kon']);
    fmt(['a.kon', 'inner'], 0, ['a.kon', 'inner/b.kon']);
    fmt(['--', '-dash.kon'], 0, ['-dash.kon']);
    fmt(['--', '--help'], 2, []);
    fmt(['--check'], 1, []);
    fmt(['--check', 'a.kon'], 1, []);
    fmt(['a.kon', '--check'], 1, []);
    fmt(['--stdout', 'a.kon'], 0, [], /^func main\(\): i32 \{ return 0 \}\r?\n/);
    console.log(`kon fmt: ${refused} calls with an unknown flag refused, help answers, no file changed by either; the documented forms work`);
} finally {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
