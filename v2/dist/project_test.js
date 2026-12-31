// Checks the project commands with a real kon.exe: creating, depending, locking, and the ways they should refuse.
// usage: node v2/dist/project_test.js <kon.exe>
// <kon.exe> must be the packaged launcher: node v2/dist/build.js target/v2-selfhost <llvm-mingw> OUT/kon.exe
// The compiler's own kon.exe (target/v2-selfhost/kon.exe, kon-stage3.exe) is not one: its `kon new NAME` makes a game3d
// template and it has no `kon add`, so the test stops at once with a message instead of failing in check 1.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const kon = path.resolve(process.argv[2]);
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'kon dự án '));
const env = { SystemRoot: process.env.SystemRoot, PATH: path.join(process.env.SystemRoot, 'System32'), LOCALAPPDATA: path.join(top, 'data'), TEMP: top, TMP: top };
fs.mkdirSync(env.LOCALAPPDATA);

function run(where, ...args) {
  const done = spawnSync(kon, args, { cwd: path.join(top, where), env, encoding: 'utf8', timeout: 300000 });
  return { status: done.status, said: (done.stdout || '') + (done.stderr || '') };
}
function write(name, content) {
  fs.mkdirSync(path.dirname(path.join(top, name)), { recursive: true });
  fs.writeFileSync(path.join(top, name), content);
}
function read(name) { return fs.readFileSync(path.join(top, name), 'utf8'); }
function has(name) { return fs.existsSync(path.join(top, name)); }
// The launcher's `kon new NAME` makes a console project that prints "xin chào"; the compiler's makes a game3d one.
{
  fs.mkdirSync(path.join(top, 'probe'));
  const probe = run('probe', 'new', 'probe');
  const main = path.join(top, 'probe/probe/src/main.kon');
  const text = fs.existsSync(main) ? fs.readFileSync(main, 'utf8') : '';
  if (probe.status !== 0 || !text.includes('xin chào')) {
    console.error(`project_test.js needs the packaged launcher, but ${kon} does not look like one (kon new exit ${probe.status}).`);
    console.error('Make it with: node v2/dist/build.js target/v2-selfhost <llvm-mingw> OUT/kon.exe, then pass OUT/kon.exe.');
    console.error(probe.said.trim());
    process.exit(2);
  }
  fs.rmSync(path.join(top, 'probe'), { recursive: true, force: true });
}
let checks = 0;
function check(name, test) { test(); checks++; console.log('ok', name); }

check('new makes a project that runs and tests', () => {
  const made = run('.', 'new', 'trò-chơi');
  assert.strictEqual(made.status, 2, 'letters outside A to Z are refused');
  assert.strictEqual(run('.', 'new', 'game').status, 0);
  assert.strictEqual(run('.', 'new', 'game').status, 1, 'an existing folder is left alone');
  assert.ok(read('game/kon.toml').includes('name = "game"'));
  const ran = run('game', 'run');
  assert.strictEqual(ran.status, 0, ran.said);
  assert.ok(ran.said.includes('xin chào'), ran.said);
  const tested = run('game', 'test');
  assert.strictEqual(tested.status, 0, tested.said);
  assert.ok(tested.said.includes('1 tests, 0 failed'), tested.said);
  assert.strictEqual(fs.readFileSync(path.join(top, 'game/.gitignore'), 'utf8'), 'build/\n');
});

check('build makes the program in build/', () => {
  const built = run('game', 'build', '--release');
  assert.strictEqual(built.status, 0, built.said);
  assert.ok(has('game/build/game.exe'));
  const done = spawnSync(path.join(top, 'game/build/game.exe'), { encoding: 'utf8' });
  assert.strictEqual(done.status, 0);
  assert.strictEqual(done.stdout.trim(), 'xin chào');
});

// game -> world -> math, and game -> math directly, so math is shared.
for (const name of ['math', 'world']) assert.strictEqual(run('.', 'new', name).status, 0);
write('math/src/math.kon', 'pub func twice(x: i32): i32 {\n    return x * 2\n}\n');
write('world/src/world.kon', 'import "../math/math.kon" as math\npub func size(): i32 {\n    return math.twice(20) + 1\n}\n');
write('game/src/main.kon', 'import "../build/deps/world/world.kon" as world\nimport "../build/deps/math/math.kon" as math\nfunc main(): i32 {\n    print(world.size() + math.twice(1) - 2)\n    return 0\n}\n');

check('add resolves what a dependency needs, and it runs', () => {
  let added = run('world', 'add', '../math');
  assert.strictEqual(added.status, 0, added.said);
  added = run('game', 'add', '../world');
  assert.strictEqual(added.status, 0, added.said);
  added = run('game', 'add', '../math');
  assert.strictEqual(added.status, 0, added.said);
  assert.ok(read('game/kon.toml').includes('world = { path = "../world" }'), read('game/kon.toml'));
  assert.ok(has('game/build/deps/math/math.kon') && has('game/build/deps/world/world.kon'));
  const ran = run('game', 'run');
  assert.strictEqual(ran.status, 0, ran.said);
  assert.ok(ran.said.includes('41'), ran.said);
});

check('kon.lock is stable and sorted', () => {
  const lock = read('game/kon.lock');
  assert.ok(lock.indexOf('name = "math"') > 0 && lock.indexOf('name = "math"') < lock.indexOf('name = "world"'), lock);
  assert.ok(/hash = "[0-9a-f]{64}"/.test(lock));
  assert.strictEqual(run('game', 'sync').status, 0);
  assert.strictEqual(read('game/kon.lock'), lock);
  assert.strictEqual(run('game', 'sync', '--locked').status, 0);
});

check('deps shows the tree, marking what repeats', () => {
  const shown = run('game', 'deps');
  assert.strictEqual(shown.status, 0, shown.said);
  const lines = shown.said.trim().split(/\r?\n/);
  assert.deepStrictEqual(lines, ['game 0.1.0', '  math 0.1.0', '  world 0.1.0', '    math 0.1.0 (*)'], shown.said);
});

check('--locked refuses a changed dependency and changes nothing', () => {
  const before = read('game/kon.lock');
  write('math/src/math.kon', 'pub func twice(x: i32): i32 {\n    return x + x\n}\n');
  const refused = run('game', 'sync', '--locked');
  assert.strictEqual(refused.status, 1);
  assert.ok(refused.said.includes('kon.lock does not match'), refused.said);
  assert.strictEqual(read('game/kon.lock'), before);
  assert.strictEqual(run('game', 'sync').status, 0);
  assert.notStrictEqual(read('game/kon.lock'), before);
  assert.strictEqual(read('game/build/deps/math/math.kon'), read('math/src/math.kon'));
});

check('a file deleted from a dependency is gone from build/deps', () => {
  write('math/src/extra.kon', 'pub func one(): i32 {\n    return 1\n}\n');
  assert.strictEqual(run('game', 'sync').status, 0);
  assert.ok(has('game/build/deps/math/extra.kon'));
  fs.rmSync(path.join(top, 'math/src/extra.kon'));
  assert.strictEqual(run('game', 'sync').status, 0);
  assert.ok(!has('game/build/deps/math/extra.kon'));
});

const cache = path.join(env.LOCALAPPDATA, 'Kon', 'cache', 'sha256');
function lockedHashes(project) {
  return [...read(project + '/kon.lock').matchAll(/name = "([^"]+)"[\s\S]*?hash = "([0-9a-f]{64})"/g)].map(m => [m[1], m[2]]);
}
function hide(name) { fs.renameSync(path.join(top, name), path.join(top, name + '-away')); }
function bring(name) { fs.renameSync(path.join(top, name + '-away'), path.join(top, name)); }

check('sync keeps each dependency in the content cache under its hash', () => {
  assert.strictEqual(run('game', 'sync').status, 0);
  const hashes = lockedHashes('game');
  assert.deepStrictEqual(hashes.map(([name]) => name), ['math', 'world']);
  for (const [name, hash] of hashes) {
    const entry = path.join(cache, hash, 'src', name + '.kon');
    assert.ok(fs.existsSync(entry), entry);
    assert.strictEqual(fs.readFileSync(entry, 'utf8'), read(name + '/src/' + name + '.kon'));
  }
  assert.deepStrictEqual(fs.readdirSync(path.dirname(cache)).filter(name => name.startsWith('staging-')), []);
});

check('--offline builds from kon.lock and the cache without the dependency folders', () => {
  write('game/src/main.kon', 'import "../build/deps/world/world.kon" as world\nimport "../build/deps/math/math.kon" as math\nfunc main(): i32 {\n    print(world.size() + math.twice(1) - 2)\n    return 0\n}\n');
  const lock = read('game/kon.lock');
  hide('math');
  hide('world');
  try {
    const online = run('game', 'sync');
    assert.strictEqual(online.status, 1, online.said);
    assert.ok(online.said.includes('cannot read kon.toml'), online.said);
    const synced = run('game', 'sync', '--locked', '--offline');
    assert.strictEqual(synced.status, 0, synced.said);
    const ran = run('game', 'run', '--offline');
    assert.strictEqual(ran.status, 0, ran.said);
    assert.ok(ran.said.includes('41'), ran.said);
    assert.strictEqual(read('game/kon.lock'), lock, 'offline never rewrites kon.lock');
  } finally {
    bring('math');
    bring('world');
  }
});

check('--offline refuses a project without kon.lock or a dependency the lock lacks', () => {
  const lock = read('game/kon.lock');
  fs.rmSync(path.join(top, 'game/kon.lock'));
  let refused = run('game', 'sync', '--offline');
  assert.strictEqual(refused.status, 1);
  assert.ok(refused.said.includes('--offline needs kon.lock'), refused.said);
  write('game/kon.lock', lock.replace(/\n\[\[package\]\]\nname = "world"[\s\S]*$/, '\n'));
  refused = run('game', 'sync', '--offline');
  assert.strictEqual(refused.status, 1);
  assert.ok(refused.said.includes('kon.lock has no world'), refused.said);
  write('game/kon.lock', lock);
});

check('a damaged kon.lock is named by line, refused when locked, and rewritten by sync', () => {
  const lock = read('game/kon.lock');
  for (const [damage, words] of [
    [lock.replace(/hash = "[0-9a-f]{64}"/, 'hash = "1234"'), 'a 64-digit hash'],
    [lock.replace('[[package]]', '[[pakage]]'), 'expected [[package]]'],
    [lock.replace(/version = "[^"]*"/, 'colour = "red"'), 'only name, version, path, git, tag, rev, hash, proof, sources, include, libs, bindings and capabilities'],
    [lock.replace(/name = "math"/, 'name = math'), 'double quotes'],
  ]) {
    write('game/kon.lock', damage);
    for (const args of [['sync', '--locked'], ['sync', '--offline']]) {
      const refused = run('game', ...args);
      assert.strictEqual(refused.status, 1, args.join(' '));
      assert.ok(refused.said.includes('kon.lock is damaged: line '), refused.said);
      assert.ok(refused.said.includes(words), words + ' / ' + refused.said);
      assert.strictEqual(read('game/kon.lock'), damage, 'a refused sync leaves kon.lock alone');
    }
    const rewritten = run('game', 'sync');
    assert.strictEqual(rewritten.status, 0, rewritten.said);
    assert.ok(rewritten.said.includes('kon.lock was damaged'), rewritten.said);
    assert.strictEqual(read('game/kon.lock'), lock);
  }
});

check('a tampered cache entry is refused offline and replaced online', () => {
  const [, hash] = lockedHashes('game').find(([name]) => name === 'math');
  const cached = path.join(cache, hash, 'src', 'math.kon');
  const original = fs.readFileSync(cached, 'utf8');
  fs.writeFileSync(cached, original.replace('x + x', 'x * 3'));
  const refused = run('game', 'sync', '--offline');
  assert.strictEqual(refused.status, 1);
  assert.ok(refused.said.includes('does not match kon.lock'), refused.said);
  const repaired = run('game', 'sync');
  assert.strictEqual(repaired.status, 0, repaired.said);
  assert.ok(repaired.said.includes('was damaged; replacing it'), repaired.said);
  assert.strictEqual(fs.readFileSync(cached, 'utf8'), original);
  assert.strictEqual(read('game/build/deps/math/math.kon'), read('math/src/math.kon'));
  fs.rmSync(path.join(cache, hash), { recursive: true });
  const missing = run('game', 'sync', '--offline');
  assert.strictEqual(missing.status, 1);
  assert.ok(missing.said.includes('is not in the cache'), missing.said);
  assert.strictEqual(run('game', 'sync').status, 0);
  assert.strictEqual(run('game', 'sync', '--offline').status, 0);
});

check('[native] C sources, include folders and libraries travel with a dependency', () => {
  assert.strictEqual(run('.', 'new', 'cmath').status, 0);
  write('cmath/kon.toml', '[package]\nname = "cmath"\nversion = "0.1.0"\n\n[native]\nsources = ["native/twice.c"]\ninclude = ["native/include"]\nlibs = ["shell32"]\n');
  write('cmath/src/native/include/twice.h', '#define TWICE(x) ((x) * 2)\n');
  write('cmath/src/native/twice.c', '#include "twice.h"\nint cmath_twice(int x) { return TWICE(x); }\n');
  write('cmath/src/cmath.kon', 'extern "C" func cmath_twice(x: i32): i32\npub func twice(x: i32): i32 {\n    unsafe {\n        return cmath_twice(x)\n    }\n}\n');
  assert.strictEqual(run('.', 'new', 'cgame').status, 0);
  write('cgame/src/main.kon', 'import "../build/deps/cmath/cmath.kon" as cmath\nfunc main(): i32 {\n    print(cmath.twice(21))\n    return 0\n}\n');
  const added = run('cgame', 'add', '../cmath');
  assert.strictEqual(added.status, 0, added.said);
  const lock = read('cgame/kon.lock');
  assert.ok(lock.includes('sources = ["native/twice.c"]') && lock.includes('include = ["native/include"]') && lock.includes('libs = ["shell32"]'), lock);
  const ran = run('cgame', 'run');
  assert.strictEqual(ran.status, 0, ran.said);
  assert.ok(ran.said.includes('42'), ran.said);
  hide('cmath');
  try {
    const offline = run('cgame', 'run', '--offline');
    assert.strictEqual(offline.status, 0, offline.said);
    assert.ok(offline.said.includes('42'), offline.said);
  } finally {
    bring('cmath');
  }
});

check('[native] entries are checked before anything is built', () => {
  const manifest = read('cmath/kon.toml');
  for (const [section, words] of [
    ['[native]\nsources = ["../escape.c"]\n', 'stay inside it'],
    ['[native]\nsources = ["native/include/twice.h"]\n', 'sources lists .c files'],
    ['[native]\nlibs = ["bad name"]\n', 'a library name'],
    ['[native]\nflags = ["-O3"]\n', '[native].flags is not a field of [native], which has sources, include and libs'],
    ['[native]\nsources = "native/twice.c"\n', 'expected a list'],
  ]) {
    write('cmath/kon.toml', '[package]\nname = "cmath"\nversion = "0.1.0"\n\n' + section);
    const refused = run('cgame', 'sync');
    assert.strictEqual(refused.status, 1, section);
    assert.ok(refused.said.includes(words), words + ' / ' + refused.said);
  }
  write('cmath/kon.toml', '[package]\nname = "cmath"\nversion = "0.1.0"\n\n[native]\nsources = ["native/missing.c"]\n');
  let refused = run('cgame', 'sync');
  assert.strictEqual(refused.status, 1);
  assert.ok(refused.said.includes('src/ has no such file'), refused.said);
  write('cmath/kon.toml', '[package]\nname = "cmath"\nversion = "0.1.0"\n\n[native]\ninclude = ["nowhere"]\n');
  refused = run('cgame', 'sync');
  assert.ok(refused.said.includes('src/ has no such folder'), refused.said);
  write('cmath/kon.toml', manifest);
  assert.strictEqual(run('cgame', 'sync').status, 0);
});

// git comes from the machine's PATH; the other checks run without it.
const gitProgram = spawnSync('where', ['git'], { encoding: 'utf8' }).stdout.split(/\r?\n/)[0].trim();
const gitEnv = { ...env, PATH: env.PATH + ';' + path.dirname(gitProgram) };
function runGit(where, ...args) {
  const done = spawnSync(kon, args, { cwd: path.join(top, where), env: gitEnv, encoding: 'utf8', timeout: 300000 });
  return { status: done.status, said: (done.stdout || '') + (done.stderr || '') };
}
function git(where, ...args) {
  const done = spawnSync(gitProgram, ['-c', 'user.name=Kon Test', '-c', 'user.email=test@example.invalid', ...args], { cwd: path.join(top, where), encoding: 'utf8' });
  assert.strictEqual(done.status, 0, args.join(' ') + done.stdout + done.stderr);
  return done.stdout.trim();
}

check('git dependencies resolve tags and full commits, pinned by kon.lock', () => {
  assert.strictEqual(run('.', 'new', 'gmath').status, 0);
  write('gmath/src/gmath.kon', 'pub func twice(x: i32): i32 {\n    return x * 2\n}\n');
  git('gmath', 'init', '--quiet');
  git('gmath', 'add', '.');
  git('gmath', 'commit', '--quiet', '-m', 'one');
  git('gmath', 'tag', 'v1');
  const first = git('gmath', 'rev-parse', 'HEAD');
  write('gmath/src/gmath.kon', 'pub func twice(x: i32): i32 {\n    return x * 3\n}\n');
  git('gmath', 'commit', '--quiet', '-am', 'two');
  git('gmath', 'tag', 'v2');
  const second = git('gmath', 'rev-parse', 'HEAD');
  const url = path.join(top, 'gmath').replace(/\\/g, '/');
  assert.strictEqual(run('.', 'new', 'gapp').status, 0);
  write('gapp/src/main.kon', 'import "../build/deps/gmath/gmath.kon" as gmath\nfunc main(): i32 {\n    print(gmath.twice(21))\n    return 0\n}\n');
  const manifest = rest => write('gapp/kon.toml', `[package]\nname = "gapp"\nversion = "0.1.0"\n\n[dependencies]\ngmath = { git = "${url}", ${rest} }\n`);
  manifest('tag = "v1"');
  let ran = runGit('gapp', 'run');
  assert.strictEqual(ran.status, 0, ran.said);
  assert.ok(ran.said.includes('42'), ran.said);
  const lock = read('gapp/kon.lock');
  assert.ok(lock.includes(`git = "${url}"`) && lock.includes('tag = "v1"') && lock.includes(`rev = "${first}"`), lock);
  assert.ok(!/\npath = /.test(lock), 'a git package records no local path');
  // Moving the tag does not move the project: kon.lock pins the commit.
  git('gmath', 'tag', '-f', 'v1', second);
  ran = runGit('gapp', 'run');
  assert.ok(ran.said.includes('42'), ran.said);
  assert.strictEqual(runGit('gapp', 'sync', '--locked').status, 0);
  manifest(`rev = "${second}"`);
  ran = runGit('gapp', 'run');
  assert.strictEqual(ran.status, 0, ran.said);
  assert.ok(ran.said.includes('63'), ran.said);
  // Offline needs neither git nor the repository.
  hide('gmath');
  try {
    const offline = run('gapp', 'run', '--offline');
    assert.strictEqual(offline.status, 0, offline.said);
    assert.ok(offline.said.includes('63'), offline.said);
  } finally {
    bring('gmath');
  }
  manifest('tag = "v9"');
  let refused = runGit('gapp', 'sync');
  assert.strictEqual(refused.status, 1);
  assert.ok(refused.said.includes('has no tag v9'), refused.said);
  manifest(`rev = "${'0'.repeat(40)}"`);
  refused = runGit('gapp', 'sync');
  assert.ok(refused.said.includes('has no commit'), refused.said);
  manifest('tag = "v1"');
  fs.rmSync(path.join(top, 'gapp/kon.lock'));
  fs.rmSync(path.join(env.LOCALAPPDATA, 'Kon', 'cache', 'git'), { recursive: true });
  refused = run('gapp', 'sync');
  assert.strictEqual(refused.status, 1);
  assert.ok(refused.said.includes('git is needed'), refused.said);
  assert.strictEqual(runGit('gapp', 'sync').status, 0);
  assert.ok(read('gapp/kon.lock').includes(`rev = "${second}"`), 'a fresh lock follows the moved tag');
});

check('git dependency entries are checked', () => {
  for (const [entry, words] of [
    ['gmath = { git = "x", rev = "abc" }', 'full 40-digit commit'],
    ['gmath = { git = "x", tag = "v1", rev = "' + 'a'.repeat(40) + '" }', 'exactly one of tag or rev'],
    ['gmath = { git = "x" }', 'exactly one of tag or rev'],
    ['gmath = { path = "../gmath", tag = "v1" }', 'exactly one of tag or rev'],
    ['gmath = { git = "--upload-pack=x", tag = "v1" }', 'full 40-digit commit'],
    ['gmath = { git = "x", tag = "-v1" }', 'full 40-digit commit'],
    ['gmath = { git = "x", branch = "main" }', 'path, or git with tag or rev'],
  ]) {
    write('gapp/kon.toml', '[package]\nname = "gapp"\nversion = "0.1.0"\n\n[dependencies]\n' + entry + '\n');
    const refused = run('gapp', 'sync');
    assert.strictEqual(refused.status, 1, entry);
    assert.ok(refused.said.includes('line 6'), entry + ' / ' + refused.said);
    assert.ok(refused.said.includes(words), words + ' / ' + refused.said);
  }
});

check('kon check syncs first and checks src/main.kon by default', () => {
  assert.strictEqual(run('game', 'clean').status, 0);
  const checked = run('game', 'check');
  assert.strictEqual(checked.status, 0, checked.said);
  assert.ok(has('game/build/deps/world/world.kon'), 'check filled build/deps');
  write('game/src/broken.kon', 'func main(): i32 {\n    return nothing\n}\n');
  const broken = run('game', 'check', 'src/broken.kon');
  assert.notStrictEqual(broken.status, 0);
  assert.ok(broken.said.includes('K2-'), broken.said);
  fs.rmSync(path.join(top, 'game/src/broken.kon'));
});

check('kon pkg runs the package commands', () => {
  const lock = read('game/kon.lock');
  assert.strictEqual(run('game', 'pkg', 'deps').said, run('game', 'deps').said);
  assert.strictEqual(run('game', 'pkg', 'sync', '--locked').status, 0);
  assert.strictEqual(run('game', 'pkg', 'remove', 'math').status, 0);
  assert.ok(!read('game/kon.toml').includes('math ='));
  assert.strictEqual(run('game', 'pkg', 'add', '../math').status, 0);
  assert.strictEqual(read('game/kon.lock'), lock);
  assert.strictEqual(run('game', 'pkg').status, 2);
  assert.strictEqual(run('game', 'pkg', 'frobnicate').status, 2);
  assert.strictEqual(run('game', 'pkg', 'sync', '--sideways').status, 2);
});

check('kon lsp syncs quietly, so imports from build/deps resolve and stdout stays protocol', () => {
  assert.strictEqual(run('game', 'clean').status, 0);
  const file = path.join(top, 'game/src/main.kon');
  const uri = require('url').pathToFileURL(file).href;
  const requests = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { capabilities: {} } },
    { jsonrpc: '2.0', method: 'textDocument/didOpen', params: { textDocument: { uri, version: 1, text: fs.readFileSync(file, 'utf8') } } },
    { jsonrpc: '2.0', id: 2, method: 'shutdown' },
    { jsonrpc: '2.0', method: 'exit' },
  ];
  const input = Buffer.concat(requests.map(request => {
    const bytes = Buffer.from(JSON.stringify(request));
    return Buffer.concat([Buffer.from(`Content-Length: ${bytes.length}\r\n\r\n`), bytes]);
  }));
  const result = spawnSync(kon, ['lsp'], { cwd: path.join(top, 'game'), env, input, timeout: 60000, windowsHide: true });
  assert.ifError(result.error);
  assert.strictEqual(result.status, 0, result.stdout.toString() + result.stderr.toString());
  let bytes = result.stdout;
  const messages = [];
  while (bytes.length) {
    const end = bytes.indexOf('\r\n\r\n');
    assert.ok(end >= 0, bytes.toString());
    const header = /^Content-Length: (\d+)$/.exec(bytes.subarray(0, end).toString());
    assert.ok(header, 'only protocol messages on stdout: ' + bytes.toString());
    const length = Number(header[1]);
    messages.push(JSON.parse(bytes.subarray(end + 4, end + 4 + length).toString()));
    bytes = bytes.subarray(end + 4 + length);
  }
  const published = messages.find(message => message.method === 'textDocument/publishDiagnostics');
  assert.ok(published, JSON.stringify(messages));
  assert.deepStrictEqual(published.params.diagnostics, [], JSON.stringify(published));
  assert.ok(has('game/build/deps/world/world.kon'), 'lsp filled build/deps');
});

check('[capabilities] limits what dependencies may do, and ffi needs the root approval', () => {
  for (const name of ['pmath', 'pfile', 'pffi', 'capapp']) assert.strictEqual(run('.', 'new', name).status, 0);
  write('pmath/kon.toml', '[package]\nname = "pmath"\nversion = "0.1.0"\n\n[capabilities]\nallowed_effects = []\n');
  write('pmath/src/pmath.kon', 'pub func square(x: i32): i32 {\n    return x * x\n}\n');
  const pfile = effects => write('pfile/kon.toml', `[package]\nname = "pfile"\nversion = "0.1.0"\n\n[capabilities]\nallowed_effects = [${effects}]\n`);
  pfile('');
  write('pfile/src/pfile.kon', 'import "std/sys.kon" as sys\npub func present(): bool {\n    return sys.exists("kon.toml")\n}\n');
  const pffi = '[package]\nname = "pffi"\nversion = "0.1.0"\n\n[native]\nsources = ["c/value.c"]\n\n[capabilities]\nallowed_effects = ["ffi"]\n';
  write('pffi/kon.toml', pffi);
  write('pffi/src/c/value.c', 'int pffi_value(void) { return 5; }\n');
  write('pffi/src/pffi.kon', 'extern "C" func pffi_value(): i32\npub func value(): i32 {\n    unsafe {\n        return pffi_value()\n    }\n}\n');
  const root = approve => write('capapp/kon.toml', `[package]\nname = "capapp"\nversion = "0.1.0"\n\n[dependencies]\npmath = { path = "../pmath" }\npfile = { path = "../pfile" }\npffi = { path = "../pffi" }\n${approve}`);
  root('');
  write('capapp/src/main.kon', 'import "../build/deps/pmath/pmath.kon" as pmath\nimport "../build/deps/pfile/pfile.kon" as pfile\nimport "../build/deps/pffi/pffi.kon" as pffi\nfunc main(): i32 {\n    if pfile.present() { print(pmath.square(6) + pffi.value()) }\n    return 0\n}\n');
  let ran = run('capapp', 'run');
  assert.strictEqual(ran.status, 12, ran.said);
  assert.ok(/K2-CAP-001: package pfile may not use fs at .*pfile\.kon:\d+:\d+/.test(ran.said), ran.said);
  assert.ok(ran.said.includes('K2-RELATED: calls exists'), ran.said);
  const checked = run('capapp', 'check');
  assert.strictEqual(checked.status, 12, checked.said);
  let lock = read('capapp/kon.lock');
  assert.ok(/name = "pmath"[\s\S]*?capabilities = \[\]/.test(lock), lock);
  assert.ok(/name = "pffi"[\s\S]*?hash = "[0-9a-f]{64}"\nsources = \["c\/value.c"\]\ncapabilities = \[\]/.test(lock), 'unapproved ffi is dropped: ' + lock);
  pfile('"fs"');
  ran = run('capapp', 'run');
  assert.strictEqual(ran.status, 12, ran.said);
  assert.ok(ran.said.includes('K2-CAP-001: package pffi may not use ffi'), ran.said);
  root('\n[capabilities]\napprove_ffi = ["pffi"]\n');
  ran = run('capapp', 'run');
  assert.strictEqual(ran.status, 0, ran.said);
  assert.ok(ran.said.includes('41'), ran.said);
  lock = read('capapp/kon.lock');
  assert.ok(/name = "pfile"[\s\S]*?capabilities = \["fs"\]/.test(lock) && /name = "pffi"[\s\S]*?capabilities = \["ffi"\]/.test(lock), lock);
  assert.strictEqual(run('capapp', 'sync', '--locked').status, 0);
  assert.strictEqual(read('capapp/build/capabilities.txt').trim().split(/\r?\n/).sort().join(' '), 'pffi=ffi pfile=fs pmath=');
  write('pmath/kon.toml', '[package]\nname = "pmath"\nversion = "0.1.0"\n\n[capabilities]\nallowed_effects = ["disk"]\n');
  const refused = run('capapp', 'sync');
  assert.strictEqual(refused.status, 1);
  assert.ok(refused.said.includes('allowed_effects lists fs, net, process, ffi and unsafe'), refused.said);
  write('pmath/kon.toml', '[package]\nname = "pmath"\nversion = "0.1.0"\n\n[capabilities]\nallowed_effects = []\n');
  assert.strictEqual(run('capapp', 'sync').status, 0);

  // safe_only: a dependency's unsafe blocks need both its own declaration and the root's approval.
  root('\n[capabilities]\napprove_ffi = ["pffi"]\nsafe_only = true\n');
  ran = run('capapp', 'run');
  assert.strictEqual(ran.status, 12, ran.said);
  assert.ok(ran.said.includes('K2-CAP-002: package pffi may not use unsafe'), ran.said);
  write('pffi/kon.toml', pffi.replace('["ffi"]', '["ffi", "unsafe"]'));
  ran = run('capapp', 'run');
  assert.strictEqual(ran.status, 12, 'declared but not approved: ' + ran.said);
  root('\n[capabilities]\napprove_ffi = ["pffi"]\napprove_unsafe = ["pffi"]\nsafe_only = true\n');
  ran = run('capapp', 'run');
  assert.strictEqual(ran.status, 0, ran.said);
  assert.strictEqual(run('capapp', 'check').status, 0);
  root('\n[capabilities]\nsafe_only = yes\n');
  ran = run('capapp', 'sync');
  assert.strictEqual(ran.status, 1, ran.said);
  assert.ok(ran.said.includes('line 11: [capabilities].safe_only is yes, expected true or false'), ran.said);
});

check('a cycle is refused and adding it changes nothing', () => {
  const before = read('math/kon.toml');
  const refused = run('math', 'add', '../world');
  assert.strictEqual(refused.status, 1);
  assert.ok(refused.said.includes('dependency cycle'), refused.said);
  assert.strictEqual(read('math/kon.toml'), before);
});

check('add refuses itself, repeats, and things that are not projects', () => {
  assert.strictEqual(run('game', 'add', '.').status, 1);
  assert.ok(run('game', 'add', '../math').said.includes('already a dependency'));
  assert.ok(run('game', 'add', '../nowhere').said.includes('cannot read kon.toml'));
  assert.strictEqual(run('game', 'add').status, 2);
});

check('two folders with one name are refused', () => {
  assert.strictEqual(run('.', 'new', 'other').status, 0);
  fs.mkdirSync(path.join(top, 'copy'));
  write('copy/math/kon.toml', '[package]\nname = "math"\nversion = "9.0.0"\n');
  write('copy/math/src/math.kon', 'pub func twice(x: i32): i32 {\n    return x\n}\n');
  write('other/kon.toml', '[package]\nname = "other"\nversion = "1"\n\n[dependencies]\nmath = { path = "../copy/math" }\nworld = { path = "../world" }\n');
  const refused = run('other', 'sync');
  assert.strictEqual(refused.status, 1);
  assert.ok(refused.said.includes('two different folders'), refused.said);
});

check('a listed name must match the folder it points at', () => {
  write('other/kon.toml', '[package]\nname = "other"\nversion = "1"\n\n[dependencies]\nwrong = { path = "../math" }\n');
  assert.ok(run('other', 'sync').said.includes('names its package math'));
});

check('kon.toml errors name the line', () => {
  for (const [content, words] of [
    ['[package]\nname = "x"\n[tools]\n', 'line 3'],
    ['[package]\nname = x\n', 'line 2'],
    ['name = "x"\n', 'line 1'],
    ['[package]\nname = "x"\ncolor = "red"\n', 'line 3'],
    ['[package]\nname = "x"\n[dependencies]\ny = "1.0"\n', 'line 4'],
    ['[package]\nname = "x"\nnonsense\n', 'line 3'],
    ['[package]\nversion = "1"\n', 'needs a name'],
    ['[package]\nname = "1bad"\n', 'line 2: [package].name is "1bad", expected a name'],
  ]) {
    write('other/kon.toml', content);
    const refused = run('other', 'sync');
    assert.strictEqual(refused.status, 1, content);
    assert.ok(refused.said.includes(words), content + ' said ' + refused.said);
  }
});

check('remove takes it out, and comments stay', () => {
  const edited = read('game/kon.toml').replace('[dependencies]', '# my dependencies\n[dependencies]');
  write('game/kon.toml', edited);
  write('game/src/main.kon', 'func main(): i32 {\n    return 0\n}\n');
  assert.strictEqual(run('game', 'remove', 'world').status, 0);
  assert.ok(!read('game/kon.toml').includes('world'));
  assert.ok(read('game/kon.toml').includes('# my dependencies'));
  assert.ok(!has('game/build/deps/world'));
  assert.ok(has('game/build/deps/math'), 'math is still a direct dependency');
  assert.strictEqual(run('game', 'remove', 'world').status, 1);
});

check('clean removes build and nothing else', () => {
  assert.strictEqual(run('game', 'clean').status, 0);
  assert.ok(!has('game/build'));
  assert.ok(has('game/kon.toml') && has('game/src/main.kon') && has('game/kon.lock'));
  fs.mkdirSync(path.join(top, 'plain'));
  assert.strictEqual(run('plain', 'clean').status, 1);
});

check('a folder that is not a project asks for a file', () => {
  assert.strictEqual(run('plain', 'run').status, 2);
  assert.strictEqual(run('plain', 'build').status, 2);
  assert.strictEqual(run('plain', 'sync').status, 1);
});

check('a named file still works inside a project', () => {
  write('game/other.kon', 'func main(): i32 {\n    return 9\n}\n');
  assert.strictEqual(run('game', 'run', 'other.kon').status, 9);
});

check('new --lib makes a library whose tests and documented examples pass', () => {
  assert.strictEqual(run('.', 'new', 'shapes', '--lib').status, 0);
  assert.ok(!has('shapes/src/main.kon'));
  const tested = run('shapes', 'test');
  assert.strictEqual(tested.status, 0, tested.said);
  const documented = run('shapes', 'test', '--doc', 'src');
  assert.strictEqual(documented.status, 0, documented.said);
  assert.ok(documented.said.includes('1 tests, 0 failed'), documented.said);
});

check('watch outside a project asks for one', () => {
  assert.strictEqual(run('plain', 'watch').status, 2);
});

// Starts kon in the background and resolves with its output once a pattern appears (or rejects after a while).
function background(where, ...args) {
  const child = spawn(kon, args, { cwd: path.join(top, where), env });
  let said = '';
  const waiting = [];
  const settle = () => {
    for (const w of waiting.slice()) {
      if (w.pattern.test(said)) { waiting.splice(waiting.indexOf(w), 1); clearTimeout(w.timer); w.resolve(said); }
    }
  };
  child.stdout.on('data', d => { said += d; settle(); });
  child.stderr.on('data', d => { said += d; settle(); });
  const exited = new Promise(resolve => child.on('exit', code => resolve({ code, said })));
  return {
    child, exited,
    until(pattern, ms = 120000) {
      return new Promise((resolve, reject) => {
        // A failed wait stops kon, so the test ends instead of hanging on it.
        const w = { pattern, resolve, timer: setTimeout(() => { child.kill(); reject(new Error('waited for ' + pattern + ' in:\n' + said)); }, ms) };
        waiting.push(w);
        settle();
      });
    },
  };
}

check('init makes the current folder a project; add GIT-URL and install fetch it; deps/NAME imports it', () => {
  fs.mkdirSync(path.join(top, 'ginit'), { recursive: true });
  write('ginit/notes.txt', 'kept\n');
  let made = run('ginit', 'init');
  assert.strictEqual(made.status, 2, 'without PWD the name must be given: ' + made.said);
  made = run('ginit', 'init', 'ginit');
  assert.strictEqual(made.status, 0, made.said);
  assert.ok(read('ginit/kon.toml').includes('name = "ginit"'));
  assert.strictEqual(read('ginit/notes.txt'), 'kept\n');
  assert.ok(has('ginit/src/main.kon') && has('ginit/.gitignore'));
  assert.strictEqual(run('ginit', 'init', 'ginit').status, 1, 'a second init is refused');
  const url = 'file:///' + path.join(top, 'gmath').replace(/\\/g, '/');
  let added = runGit('ginit', 'add', url);
  assert.strictEqual(added.status, 2, 'a tag or a commit is required: ' + added.said);
  added = runGit('ginit', 'add', url, '--tag', 'v1', '--rev', '0'.repeat(40));
  assert.strictEqual(added.status, 2, added.said);
  added = runGit('ginit', 'add', url, '--tag', 'v1');
  assert.strictEqual(added.status, 0, added.said);
  assert.ok(read('ginit/kon.toml').includes(`gmath = { git = "${url}", tag = "v1" }`), read('ginit/kon.toml'));
  assert.ok(added.said.includes('import it as "deps/gmath"'), added.said);
  assert.strictEqual(runGit('ginit', 'add', url, '--tag', 'v1').status, 1, 'already a dependency');
  write('ginit/src/main.kon', 'import "deps/gmath/gmath.kon" as gmath\nfunc main(): i32 {\n    print(gmath.twice(7))\n    return 0\n}\n');
  fs.rmSync(path.join(top, 'ginit/build'), { recursive: true, force: true });
  const installed = runGit('ginit', 'install');
  assert.strictEqual(installed.status, 0, installed.said);
  const ran = runGit('ginit', 'run');
  assert.strictEqual(ran.status, 0, ran.said);
  assert.ok(/\b(14|21)\b/.test(ran.said), ran.said);
});

check('a workspace keeps one kon.lock at its root for all members', () => {
  write('ws/kon.toml', '[workspace]\nmembers = ["app", "tool"]\n');
  write('ws/shared/kon.toml', '[package]\nname = "shared"\nversion = "1.0.0"\n');
  write('ws/shared/src/shared.kon', 'pub func base(): i32 { return 40 }\n');
  write('ws/app/kon.toml', '[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\nshared = { path = "../shared" }\n');
  write('ws/app/src/main.kon', 'import "deps/shared" as shared\nfunc main(): i32 {\n    print(shared.base() + 2)\n    return 0\n}\n');
  write('ws/tool/kon.toml', '[package]\nname = "tool"\nversion = "0.1.0"\n\n[dependencies]\nshared = { path = "../shared" }\n');
  write('ws/tool/src/main.kon', 'import "deps/shared" as shared\nfunc main(): i32 {\n    print(shared.base() + 3)\n    return 0\n}\n');
  let synced = run('ws', 'sync');
  assert.strictEqual(synced.status, 0, synced.said);
  assert.ok(has('ws/kon.lock'), 'the lock is at the root');
  assert.ok(read('ws/kon.lock').includes('name = "shared"'), read('ws/kon.lock'));
  assert.ok(has('ws/app/build/deps/shared') && has('ws/tool/build/deps/shared'));
  // A member syncs and runs through the root's lock and makes none of its own.
  let ran = run('ws/tool', 'run');
  assert.strictEqual(ran.status, 0, ran.said);
  assert.ok(ran.said.includes('43'), ran.said);
  ran = run('ws/app', 'run');
  assert.ok(ran.said.includes('42'), ran.said);
  assert.ok(!has('ws/app/kon.lock') && !has('ws/tool/kon.lock'), 'members keep no lock');
  assert.strictEqual(run('ws/app', 'sync', '--locked').status, 0);
  // Two different contents under one name are refused.
  write('ws/other/kon.toml', '[package]\nname = "shared"\nversion = "2.0.0"\n');
  write('ws/other/src/shared.kon', 'pub func base(): i32 { return 7 }\n');
  write('ws/tool/kon.toml', '[package]\nname = "tool"\nversion = "0.1.0"\n\n[dependencies]\nshared = { path = "../other" }\n');
  const refused = run('ws', 'sync');
  assert.strictEqual(refused.status, 1, refused.said);
  assert.ok(refused.said.includes('different contents of shared'), refused.said);
  write('ws/kon.toml', '[workspace]\nmembers = ["../outside"]\n');
  const bad = run('ws', 'sync');
  assert.ok(bad.said.includes('a workspace member is a folder inside the workspace'), bad.said);
});

check('end to end: a workspace, a git dependency with a C library behind [native-deps], and a member of its own', () => {
  // cpkg: a package in git whose C code is compiled from [native] and bound from its header by [native-deps].
  write('cpkg/kon.toml', '[package]\nname = "cpkg"\nversion = "1.0.0"\n\n[native]\nsources = ["ctriple.c"]\n\n[native-deps]\nctriple = { header = "ctriple.h" }\n');
  write('cpkg/src/ctriple.h', '#include <stdint.h>\n#define CTRIPLE_FACTOR 3\nint32_t c_triple(int32_t x);\n');
  write('cpkg/src/ctriple.c', '#include "ctriple.h"\nint32_t c_triple(int32_t x) { return x * CTRIPLE_FACTOR; }\n');
  write('cpkg/src/cpkg.kon', 'import "deps/ctriple" as c\npub func triple(x: i32): i32 {\n    unsafe { return c.c_triple(x) }\n}\npub func factor(): i32 { return c.CTRIPLE_FACTOR }\n');
  git('cpkg', 'init', '--quiet');
  git('cpkg', 'add', '.');
  git('cpkg', 'commit', '--quiet', '-m', 'one');
  git('cpkg', 'tag', 'v1');
  const url = 'file:///' + path.join(top, 'cpkg').replace(/\\/g, '/');
  write('e2e/kon.toml', '[workspace]\nmembers = ["game", "tool"]\n');
  write('e2e/game/kon.toml', `[package]\nname = "game"\nversion = "0.1.0"\n\n[dependencies]\ncpkg = { git = "${url}", tag = "v1" }\n`);
  write('e2e/game/src/main.kon', 'import "deps/cpkg" as cpkg\nfunc main(): i32 {\n    print(cpkg.triple(14) + cpkg.factor())\n    return 0\n}\n');
  // tool binds a C header of its own.
  write('e2e/tool/kon.toml', '[package]\nname = "tool"\nversion = "0.1.0"\n\n[native]\nsources = ["half.c"]\n\n[native-deps]\nhalf = { header = "half.h" }\n');
  write('e2e/tool/src/half.h', 'typedef struct { int x; int y; } Pt;\nint half_sum(Pt p);\n');
  write('e2e/tool/src/half.c', '#include "half.h"\nint half_sum(Pt p) { return (p.x + p.y) / 2; }\n');
  write('e2e/tool/src/main.kon', 'import "deps/half" as half\nfunc main(): i32 {\n    unsafe { print(half.half_sum(half.Pt { x: 30, y: 54 })) }\n    return 0\n}\n');
  const installed = runGit('e2e', 'install');
  assert.strictEqual(installed.status, 0, installed.said);
  assert.ok(has('e2e/kon.lock') && read('e2e/kon.lock').includes('bindings = ["ctriple:ctriple.h:"]'), read('e2e/kon.lock'));
  assert.ok(has('e2e/game/build/deps/cpkg/deps/ctriple/ctriple.kon'), 'a dependency\'s bindings sit below its own copy');
  assert.ok(has('e2e/tool/build/deps/half/half.kon'));
  let ran = runGit('e2e/game', 'run');
  assert.strictEqual(ran.status, 0, ran.said);
  assert.ok(ran.said.includes('45'), ran.said);
  ran = runGit('e2e/tool', 'run');
  assert.strictEqual(ran.status, 0, ran.said);
  assert.ok(ran.said.includes('42'), ran.said);
  write('e2e/tool/kon.toml', '[package]\nname = "tool"\nversion = "0.1.0"\n\n[native-deps]\nhalf = { header = "missing.h" }\n');
  const refused = runGit('e2e/tool', 'sync');
  assert.strictEqual(refused.status, 1, refused.said);
  assert.ok(refused.said.includes('under [native-deps], but src/ has no such file'), refused.said);
});

async function later() {
  // kon watch: a save rebuilds and retests; a syntax error is shown and watching goes on.
  assert.strictEqual(run('.', 'new', 'watched').status, 0);
  const watch = background('watched', 'watch', '--max-builds', '3');
  await watch.until(/rebuilt and tested in \d+ ms/);
  await new Promise(r => setTimeout(r, 300));
  write('watched/tests/main_test.kon', read('watched/tests/main_test.kon') + '\n// saved again\n');
  await watch.until(/rebuilt and tested in \d+ ms[\s\S]*rebuilt and tested in \d+ ms/);
  await new Promise(r => setTimeout(r, 300));
  const source = read('watched/src/main.kon');
  write('watched/src/main.kon', source + '\nfunc broken( {\n');
  const watched = await watch.exited;
  write('watched/src/main.kon', source);
  assert.strictEqual(watched.code, 0, watched.said);
  assert.match(watched.said, /1 tests, 0 failed/);
  assert.match(watched.said, /build failed after \d+ ms \(exit \d+\); still watching/);
  assert.match(watched.said, /K2-SYN-003/);
  assert.ok(has('watched/build/watched.exe') && has('watched/build/watch.log'));
  checks++;
  console.log('ok watch rebuilds and retests on save, and reports a syntax error without stopping');

  // What watch is told of overflow, its builds and tests are too, and so are the build and the run of a project.
  assert.strictEqual(run('.', 'new', 'sums').status, 0);
  const sum = 'func add(a: u8, b: u8): u8 {\n    return a + b\n}\nfunc main(): i32 {\n    let x = add(250, 10)\n    print(x)\n    return 0\n}\n';
  for (const name of ['sums/src/main.kon', 'sums/tests/main_test.kon']) write(name, sum);
  for (const [word, failed] of [['--check-overflow', 1], ['--no-check-overflow', 0]]) {
    const told = await background('sums', 'watch', '--max-builds', '1', word).exited;
    assert.match(told.said, new RegExp(`1 tests, ${failed} failed`), word);
    assert.strictEqual(run('sums', 'run', word).status !== 0, failed === 1, word);
    assert.strictEqual(run('sums', 'build', word).status, 0, word);
    assert.strictEqual(spawnSync(path.join(top, 'sums/build/sums.exe')).status !== 0, failed === 1, word);
  }
  checks++;
  console.log('ok watch, run and build of a project do as they are told of overflow');

  // A library has no src/main.kon: watch runs its tests only.
  const lib = background('shapes', 'watch', '--max-builds', '1');
  const once = await lib.exited;
  assert.strictEqual(once.code, 0, once.said);
  assert.match(once.said, /rebuilt and tested in \d+ ms/);
  checks++;
  console.log('ok watch in a library runs the tests');
}

later().then(() => {
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  console.log(`passed ${checks} checks`);
}, error => {
  console.error(error);
  process.exitCode = 1;
});
