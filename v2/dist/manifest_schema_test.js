// The schema of kon.toml (extra roadmap X2.13): every message names the line, the field and what was expected, every
// kon.toml in the repository fits, and the four build modes say the same.
// usage: node v2/dist/manifest_schema_test.js KON CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
assert.ok(kon && clang, 'usage: node v2/dist/manifest_schema_test.js KON CLANG');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/manifest-schema-'));

const P = '[package]\nname = "x"\n';           // two lines, so what a case adds starts on line 3
const fine = [
    P,
    P + 'version = "0.1.0"\n\n# a note\n[dependencies]\na = { path = "../a" }\nb = { git = "https://x/y z", tag = "v1" }\nc = { git = "x", rev = "' + '0a'.repeat(20) + '" }\n',
    P + '[native]\nsources = ["n/a.c", "b.c"]\ninclude = ["n"]\nlibs = ["m", "stdc++"]\n[native-deps]\nz = { header = "z.h", lib = "z" }\ny = { header = "y.h" }\n',
    P + '[capabilities]\nallowed_effects = []\napprove_ffi = ["a"]\napprove_unsafe = []\nsafe_only = true\n',
    '[workspace]\nmembers = ["a", "tools/b"]\n',
    P + '[app]\nsources = ["src/game.kon", "src/rules", "src/more/"]\n[platform]\nnative = "src/main.kon"\nbot-2 = "hosts/bot.kon"\n',
    '\n\n[package]\r\nname = "x"\r\n',
];
// [text, message]. The message is the whole line that is printed.
const NAME = 'expected a name of letters, digits, - and _ that starts with a letter, in double quotes, such as "game"';
const EFFECTS = 'expected a list of effects, such as ["fs", "net"]; allowed_effects lists fs, net, process, ffi and unsafe';
const SOURCES = 'expected a list of files such as ["native/zip.c"]; native paths are relative to src/ and stay inside it, and sources lists .c files';
const refused = [
    ['', '[package].name is missing: [package] needs a name of letters, digits, - and _, starting with a letter'],
    ['name = "x"\n', 'line 1: name stands before any section; expected [package] or another section above it'],
    ['[package]\nname = x\n', `line 2: [package].name is x, ${NAME}`],
    ['[package]\nname = "1bad"\n', `line 2: [package].name is "1bad", ${NAME}`],
    ['[package]\nname =\n', `line 2: [package].name has no value, ${NAME}`],
    [P + 'version = 1\n', 'line 3: [package].version is 1, expected text in double quotes, such as "0.1.0"'],
    [P + 'colour = "red"\n', 'line 3: [package].colour is not a field of [package], which has name and version'],
    [P + 'verison = "1"\n', 'line 3: [package].verison is not a field of [package], which has name and version; did you mean version?'],
    [P + 'nonsense\n', 'line 3: expected name = value'],
    [P + 'name = "y"\n', 'line 3: [package].name is set twice, expected it once; the first is on line 2'],
    [P + '[tools]\n', 'line 3: [tools] is not a section of kon.toml, which has [package], [dependencies], [native], [native-deps], [capabilities], [workspace], [app] and [platform]'],
    [P + '[dependancies]\n', 'line 3: [dependancies] is not a section of kon.toml, which has [package], [dependencies], [native], [native-deps], [capabilities], [workspace], [app] and [platform]; did you mean [dependencies]?'],
    [P + '[dependencies]\ny = "1.0"\n', 'line 4: [dependencies].y is "1.0", expected { path = "..." } or { git = "...", tag = "..." }'],
    [P + '[dependencies]\n1y = { path = "y" }\n', 'line 4: [dependencies].1y is not the name of a package, expected letters, digits, - and _, starting with a letter'],
    [P + '[dependencies]\ny = { paht = "y" }\n', 'line 4: [dependencies].y.paht is not known: a dependency takes path, or git with tag or rev; did you mean path?'],
    [P + '[dependencies]\ny = { path = "y", path = "z" }\n', 'line 4: [dependencies].y.path is set twice, expected it once'],
    [P + '[dependencies]\ny = { git = "x" }\n', 'line 4: [dependencies].y is { git = "x" }, expected path, or git with exactly one of tag or rev'],
    [P + '[dependencies]\ny = { git = "-x", tag = "v1" }\n', 'line 4: [dependencies].y.git is "-x", expected a repository that does not start with -; git needs a tag without spaces, or a full 40-digit commit'],
    [P + '[dependencies]\ny = { git = "x", tag = "v 1" }\n', 'line 4: [dependencies].y.tag is "v 1", expected a tag without spaces that does not start with -, or rev with a full 40-digit commit'],
    [P + '[dependencies]\ny = { git = "x", rev = "ABC" }\n', 'line 4: [dependencies].y.rev is "ABC", expected a full 40-digit commit in lowercase'],
    [P + '[native]\nsources = "a.c"\n', `line 4: [native].sources is "a.c", ${SOURCES}`],
    [P + '[native]\nsources = ["a.c", "../b.c"]\n', `line 4: [native].sources has "../b.c" as item 2, ${SOURCES}`],
    [P + '[native]\nsources = ["a.cpp"]\n', `line 4: [native].sources has "a.cpp" as item 1, ${SOURCES}`],
    [P + '[native]\ninclude = ["/usr"]\n', 'line 4: [native].include has "/usr" as item 1, expected a list of folders inside src/, such as ["native"]; native paths are relative to src/ and stay inside it'],
    [P + '[native]\nlibs = ["a b"]\n', 'line 4: [native].libs has "a b" as item 1, expected a list of library names, such as ["m"]; a library name uses letters, digits, _ - . and +'],
    [P + '[native]\nlib = ["m"]\n', 'line 4: [native].lib is not a field of [native], which has sources, include and libs; did you mean libs?'],
    [P + '[native-deps]\nz = { header = "z.hpp" }\n', 'line 4: [native-deps].z.header is "z.hpp", expected a .h file relative to src/ that stays inside it'],
    [P + '[native-deps]\nz = { lib = "z" }\n', 'line 4: [native-deps].z.header has no value, expected a .h file relative to src/ that stays inside it'],
    [P + '[capabilities]\nallowed_effects = ["fs", "disk"]\n', `line 4: [capabilities].allowed_effects has "disk" as item 2, ${EFFECTS}`],
    [P + '[capabilities]\nallowed_effect = []\n', 'line 4: [capabilities].allowed_effect is not a field of [capabilities], which has allowed_effects, approve_ffi, approve_unsafe and safe_only; did you mean allowed_effects?'],
    [P + '[capabilities]\nsafe_only = "true"\n', 'line 4: [capabilities].safe_only is "true", expected true or false'],
    [P + '[capabilities]\napprove_ffi = ["a b"]\n', 'line 4: [capabilities].approve_ffi has "a b" as item 1, expected a list of package names, such as ["zip"]'],
    [P + '[app]\nsources = "src"\n', 'line 4: [app].sources is "src", expected a list of .kon files and folders of the project, such as ["src/game.kon", "src/rules"]'],
    [P + '[app]\nsources = ["../x"]\n', 'line 4: [app].sources has "../x" as item 1, expected a list of .kon files and folders of the project, such as ["src/game.kon", "src/rules"]'],
    [P + '[app]\nsources = ["src/a.kon", "src/b.c"]\n', 'line 4: [app].sources has "src/b.c" as item 2, expected a list of .kon files and folders of the project, such as ["src/game.kon", "src/rules"]'],
    [P + '[app]\nsource = ["src"]\n', 'line 4: [app].source is not a field of [app], which has sources; did you mean sources?'],
    [P + '[platform]\n1st = "src/a.kon"\n', 'line 4: [platform].1st is not a name, expected letters, digits, - and _, starting with a letter'],
    [P + '[platform]\nweb = "src/a.js"\n', 'line 4: [platform].web is "src/a.js", expected the .kon file of a host program inside the project, such as "src/main.kon"'],
    [P + '[platform]\nweb = "../a.kon"\n', 'line 4: [platform].web is "../a.kon", expected the .kon file of a host program inside the project, such as "src/main.kon"'],
    [P + '[platform]\nweb = \n', 'line 4: [platform].web has no value, expected the .kon file of a host program inside the project, such as "src/main.kon"'],
    [P + '[platform]\nweb = "src/a.kon"\nweb = "src/b.kon"\n', 'line 5: [platform].web is set twice, expected it once; the first is on line 4'],
    ['[workspace]\nmembers = ["../x"]\n', 'line 2: [workspace].members has "../x" as item 1, expected a list of folders, such as ["tools"]; a workspace member is a folder inside the workspace'],
    ['[workspace]\nmembers = [""]\n', 'line 2: [workspace].members has "" as item 1, expected a list of folders, such as ["tools"]; a workspace member is a folder inside the workspace'],
    // A long value is cut between characters.
    [P + 'version = ' + 'ế'.repeat(40) + '\n', `line 3: [package].version is ${'ế'.repeat(19)}..., expected text in double quotes, such as "0.1.0"`],
];

const files = [];
const expected = [];
function add(content, message) {
    const file = path.join(work, `case-${files.length}.toml`);
    fs.writeFileSync(file, content);
    files.push(file);
    expected.push(message);
}
for (const content of fine) add(content, 'fine');
for (const [content, message] of refused) add(content, message);
const listed = spawnSync('git', ['ls-files', '*kon.toml'], { cwd: root, encoding: 'utf8' });
assert.equal(listed.status, 0, listed.stderr);
const real = listed.stdout.split('\n').filter(Boolean);
assert.ok(real.length >= 20, `only ${real.length} kon.toml files in the repository`);
for (const file of real) { files.push(path.join(root, file)); expected.push('fine'); }

function run(program, args) {
    return new Promise(done => {
        const child = spawn(program, args, { cwd: root, env: { ...process.env, KON_CC: clang } });
        let out = '';
        child.stdout.on('data', d => out += d);
        child.stderr.on('data', d => out += d);
        child.on('close', status => done({ status, out }));
    });
}
async function mode(flags) {
    const exe = path.join(work, `test${flags.join('') || '-O0'}.exe`);
    const built = await run(kon, ['build', 'v2/dist/manifest_schema_test.kon', '-o', exe, ...flags, '--link', 'v2/dist/kon_dist.c', 'v2/lib/sys.c', '-lcabinet', '-lshell32']);
    assert.equal(built.status, 0, built.out);
    const ran = await run(exe, files);
    assert.equal(ran.status, 0, ran.out);
    const said = ran.out.trimEnd().split(/\r?\n/);
    for (let i = 0; i < expected.length; i++) assert.equal(said[i], expected[i], `${flags} ${fs.readFileSync(files[i], 'utf8')}`);
    assert.equal(said.length, expected.length);
}
(async () => {
    const modes = [[], ['--fast-dev'], ['--kon-opt'], ['--release']];
    for (let i = 0; i < modes.length; i += 2) await Promise.all(modes.slice(i, i + 2).map(mode));
    fs.rmSync(work, { recursive: true, force: true });
    console.log(`kon.toml schema: ${refused.length} messages pinned, ${fine.length} cases and ${real.length} real files fit, in ${modes.length} modes: PASS`);
})().catch(error => { console.error(error.message); process.exit(1); });
