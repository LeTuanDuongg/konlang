'use strict';
// [app] and [platform] in kon.toml (spec 26.63). One set of rules under four hosts: a native program, a bot, kon play
// without a window, and WebAssembly, each ending in the same state. App code that reaches files, the network, processes,
// the clock or foreign code is refused on every path there is, in every kind of build; and the project commands of a
// packed kon.exe pick the host.
//   node v2/dist/app_platform_test.js KON CLANG      (KON_WASM_CC: a clang that makes WebAssembly, for the web host)
// spec: 26.63/app-lists-files-and-folders-that-stay-free, 26.63/the-rule-belongs-to-the-source
// spec: 26.63/the-app-talks-to-its-host-in-values, 26.63/platform-names-the-host-programs
// spec: 26.64/kon-shell-alone-is-a-prompt
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const [kon, clang] = process.argv.slice(2, 4).map(p => path.resolve(p));
const { modules } = require('./library/closed.js');
const root = path.resolve(__dirname, '../..');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/app-platform-'));
const at = (...names) => path.join(work, ...names);
const env = { ...process.env, KON_CC: clang, PATH: path.dirname(clang) + path.delimiter + process.env.PATH, LOCALAPPDATA: at('local') };
function run(program, args, cwd = at('game'), more = {}) {
    const done = spawnSync(program, args, { cwd, env: { ...env, ...more }, encoding: 'utf8', timeout: 300000, maxBuffer: 1 << 26, windowsHide: true });
    assert.ifError(done.error);
    return { status: done.status, text: (done.stdout + done.stderr).replaceAll('\r', '') };
}
function good(program, args, cwd, more) {
    const done = run(program, args, cwd, more);
    assert.equal(done.status, 0, args.join(' ') + '\n' + done.text);
    return done.text;
}
const put = (name, text) => { fs.mkdirSync(path.dirname(at(name)), { recursive: true }); fs.writeFileSync(at(name), text); };
const fixture = name => fs.readFileSync(path.join(__dirname, 'app_platform', name), 'utf8');
const toml = `[package]
name = "game"

[app]
sources = ["src/rules", "src/game.kon"]

[platform]
native = "src/native.kon"
bot = "src/bot.kon"
web = "src/game.kon"
`;
const world = fixture('world.kon');
put('game/kon.toml', toml);
put('game/src/rules/world.kon', world);
for (const name of ['native.kon', 'bot.kon', 'game.kon']) put('game/src/' + name, fixture(name));

let refused = 0;
function refuse(what, args, ...wanted) {
    const done = run(kon, args);
    assert.notEqual(done.status, 0, what);
    for (const one of wanted) assert.match(done.text, one, what + '\n' + done.text);
    ++refused;
}
/** The app with a change, checked under a host that is there. */
function edited(what, change, wanted, files = {}) {
    put('game/src/rules/world.kon', change(world));
    for (const [name, text] of Object.entries(files)) put('game/src/' + name, text);
    refuse(what, ['check', 'src/bot.kon'], ...[].concat(wanted));
    for (const name of Object.keys(files)) fs.rmSync(at('game/src', name));
    put('game/src/rules/world.kon', world);
}
const inside = line => text => text.replace('    world.tick += 1\n', '    world.tick += 1\n' + line);
const using = (name, line) => text => `import "std/${name}.kon" as ${name}\n` + inside(line)(text);
const app = effect => new RegExp(`K2-APP-001: app code may not use ${effect} at .*world\\.kon:\\d+:\\d+`);

function checkRule() {
    for (const name of ['native', 'bot', 'game']) good(kon, ['check', `src/${name}.kon`]);
    edited('a file', using('sys', '    if sys.exists("a") { world.coins += 1 }\n'), [app('fs'), /K2-RELATED: calls exists/, /hint: \[app\] in kon\.toml/]);
    edited('the network', using('net', '    let socket = net.connect("127.0.0.1", 9)\n'), app('net'));
    edited('a process', using('sys', '    sys.commandBegin()\n    var out: List<u8> = list[]\n    let ran = sys.runCommand(true, edit out)\n'), /K2-APP-001: app code may not use (process|fs)/);
    edited('the clock', using('sys', '    world.coins += sys.unixMillis()\n'), app('clock'));
    edited('foreign code', text => 'extern "C" func abs(x: i32): i32\n' + inside('    unsafe { world.coins += abs(3) as i64 }\n')(text), app('ffi'));
    edited('foreign code under a name of the game host', text => 'extern "C" func kon_gp_hosted(): i32\n' + inside('    unsafe { world.coins += kon_gp_hosted() as i64 }\n')(text), app('ffi'));
    edited('foreign code of a module that is no app code, under such a name', text => 'import "../near.kon" as near\n' + inside('    world.coins += near.near()\n')(text), [app('ffi'), /calls near/],
        { 'near.kon': 'extern "C" func kon_gp_near(): i64\npub func near(): i64 { unsafe { return kon_gp_near() } }\n' });
    edited('unsafe', inside('    unsafe { world.coins += 1 }\n'), /K2-APP-001: app code may not use unsafe at .*world\.kon:\d+:5/);
    edited('a native symbol', text => text + '\nexport func helper(): i64 { return 1 }\n', /K2-APP-001: app code may not export a native symbol at .*world\.kon:\d+:1/);
    const help = 'import "std/sys.kon" as sys\npub func note(n: i64): i64 {\n    if sys.exists("a") { return n }\n    return 0\n}\npub func which(): Func<i64, i64> { return note }\n';
    edited('a file through a module that is no app code', text => 'import "../help.kon" as help\n' + inside('    world.coins += help.note(1)\n')(text), [app('fs'), /calls note/, /calls exists/], { 'help.kon': help });
    edited('a file through a function value', text => 'import "../help.kon" as help\n' + inside('    world.coins += apply(help.which())\n')(text) + '\nfunc apply(f: Func<i64, i64>): i64 { return f(1) }\n', app('fs'), { 'help.kon': help });
    edited('a file through a method', text => 'import "../disk.kon" as disk\n' + inside('    let one = disk.disk()\n    world.coins += count(view one)\n')(text) + '\npub func count(from: view disk.Disk): i64 { return from.size() }\n', app('fs'),
        { 'disk.kon': 'import "std/sys.kon" as sys\npub struct Disk {\n    n: i64\n    pub func size(view self): i64 {\n        if sys.exists("a") { return self.n }\n        return 0\n    }\n}\npub func disk(): Disk { return Disk { n: 1 } }\n' });
    // What a host hands in behind an interface is still a call of the host: the app returns values instead.
    edited('a file through an interface', text => 'import "../store.kon" as store\n' + text + '\npub func keep(to: view dyn store.Store): i64 { return to.put(1) }\n', app('fs'),
        { 'store.kon': 'import "std/sys.kon" as sys\npub interface Store {\n    func put(view self, n: i64): i64\n}\npub struct Disk implements Store {\n    n: i64\n    pub func put(view self, n: i64): i64 {\n        if sys.exists("a") { return n }\n        return 0\n    }\n}\n' });
    // The host may do all of it, and app code may print.
    put('game/src/rules/world.kon', inside('    print("step")\n')(world));
    good(kon, ['check', 'src/native.kon']);
    put('game/src/rules/world.kon', world);

    // Every kind of build, not only kon check.
    put('game/src/rules/world.kon', using('sys', '    if sys.exists("a") { world.coins += 1 }\n')(world));
    const builds = [['build', 'src/bot.kon', '-o', 'x.exe'], ['build', 'src/bot.kon', '-o', 'x.exe', '--release'], ['build', 'src/bot.kon', '-o', 'x.exe', '--fast-dev'], ['build', 'src/bot.kon', '-o', 'x.exe', '--kon-opt'],
        ['build', 'src/game.kon', '--hot-reload', '-o', 'x.dll'], ['play', '.', '--ticks', '5']];
    if (process.env.KON_WASM_CC) builds.push(['build', '--target', 'wasm32', '--web', 'src/game.kon', '-o', 'web']);
    for (const args of builds) refuse(args.join(' '), args, app('fs'));
    for (const name of ['x.exe', 'x.dll', 'web/app.wasm']) assert.ok(!fs.existsSync(at('game', name)), name);
    // A large build in units would check only what changed, so units are off for a project with [app].
    if (process.platform === 'win32') {
        const large = run(kon, ['build', 'src/bot.kon', '-o', 'x.exe', '--large-program'], undefined, { KON_UNITS: '1' });
        assert.match(large.text, /K2-UNITS: off with --capabilities, --trust-report and \[app\]/);
        assert.match(large.text, app('fs'));
    }
    put('game/src/rules/world.kon', world);

    // The table itself.
    for (const [what, sources, why] of [['a file that is not there', '["src/rule"]', /K2-APP-002: .*kon\.toml: line 5: \[app\]\.sources lists "src\/rule", which is not there/],
        ['no list', '"src/rules"', /K2-APP-002: .*line 5: \[app\]\.sources is "src\/rules", expected a list/]]) {
        put('game/kon.toml', toml.replace('["src/rules", "src/game.kon"]', sources));
        refuse(what, ['check', 'src/bot.kon'], why);
    }
    // One file is one file: its neighbour stays free, and a folder whose name only starts alike is another one.
    put('game/kon.toml', toml.replace('["src/rules", "src/game.kon"]', '["src/rules/other.kon", "src/rul"]'));
    put('game/src/rules/other.kon', 'pub func one(): i64 { return 1 }\n');
    fs.mkdirSync(at('game/src/rul'));
    put('game/src/rules/world.kon', using('sys', '    if sys.exists("a") { world.coins += 1 }\n')(world));
    good(kon, ['check', 'src/bot.kon']);
    put('game/src/rules/world.kon', world);
    fs.rmSync(at('game/src/rules/other.kon'));
    fs.rmdirSync(at('game/src/rul'));
    put('game/kon.toml', toml);

    // A dependency keeps its own promise in the program that uses it.
    put('game/build/deps/dice/kon.toml', '[package]\nname = "dice"\n[app]\nsources = ["dice.kon"]\n');
    const dice = 'import "std/sys.kon" as sys\npub func roll(): i64 { return sys.unixMillis() % 6 }\n';
    put('game/build/deps/dice/dice.kon', dice);
    put('game/src/roll.kon', 'import "deps/dice" as dice\nfunc main() {\n    let n = dice.roll()\n    print("{n}")\n}\n');
    refuse('a dependency', ['check', 'src/roll.kon'], /K2-APP-001: app code may not use clock at .*dice\.kon:2:/);
    put('game/build/deps/dice/kon.toml', '[package]\nname = "dice"\n');
    good(kon, ['check', 'src/roll.kon']);
    fs.rmSync(at('game/build/deps'), { recursive: true });
    fs.rmSync(at('game/src/roll.kon'));
}

async function checkHosts() {
    const sums = {};
    for (const name of ['native', 'bot']) {
        good(kon, ['build', `src/${name}.kon`, '-o', `${name}.exe`, '--fast-dev']);
        sums[name] = [...good(at('game', name + '.exe'), []).matchAll(/^sum (\d+)$/gm)].map(found => found[1]);
    }
    assert.equal(sums.native.length, 1);
    assert.equal(fs.readFileSync(at('game/told.txt'), 'utf8').split('\n')[3], 'tick 200, 33 coins');
    const sum = sums.native[0];
    assert.deepEqual(sums.bot, [sum, sum, sum]);
    // The same inputs, as kon play takes them: buttons are on in every other 20 ticks.
    const inputs = Array.from({ length: 10 }, (_, i) => `20*moveX=1${i % 2 ? ',jump=1' : ''}`).join(';');
    // As text: a JavaScript number has no room for 64 bits.
    const played = /"stateHash":"?(\d+)/.exec(good(kon, ['play', '.', '--ticks', '200', '--inputs', inputs]));
    assert.equal(played[1], sum);
    if (!process.env.KON_WASM_CC) return 'native, bot and headless hosts end in one state; the web host was NOT tried (KON_WASM_CC is not set)';
    good(kon, ['build', '--target', 'wasm32', '--web', 'src/game.kon', '-o', 'web', '--release']);
    fs.copyFileSync(at('game/web/app.js'), at('app.mjs'));
    const { KonHost } = await import(pathToFileURL(at('app.mjs')).href);
    const host = await new KonHost().load(fs.readFileSync(at('game/web/app.wasm')));
    host.start();
    for (let i = 0; i < 200; i++) {
        host.input = { buttons: Math.floor(i / 20) % 2, moveX: 1, moveY: 0, lookDx: 0, lookDy: 0, mouse: 0 };
        host.step(false);
    }
    assert.equal(String(host.state), sum);
    return 'native, bot, headless and web hosts end in one state';
}

// The project commands, in a kon.exe packed with what they need here.
function bundle() {
    const files = [['release.json', path.join(root, 'editors/vscode/package.json')]], bin = path.dirname(kon);
    const take = (as, from) => { if (fs.existsSync(from)) files.push([as, from]); };
    for (const name of ['kon.exe', 'kon-web.exe', 'kon-runtime.a', 'kon-crt.a']) take('bin/' + name, path.join(bin, name));
    for (const name of fs.readdirSync(path.join(bin, 'runtime'))) if (!fs.statSync(path.join(bin, 'runtime', name)).isDirectory()) take('bin/runtime/' + name, path.join(bin, 'runtime', name));
    for (const name of fs.readdirSync(path.join(root, 'v2/runtime/web'))) take('bin/runtime/web/' + name, path.join(root, 'v2/runtime/web', name));
    take('bin/unicode/generated/unicode_tables.h', path.join(root, 'v2/unicode/generated/unicode_tables.h'));
    // Of std, the modules a real package has: one that is forgotten there is missing here too.
    for (const name of modules(at('standard'))) take(`std/${name}.kon`, at('standard', name + '.kon'));
    for (const name of ['play.c', 'play_host.c', 'hot_reload.c', 'tweak.c', 'sys.c']) take('std/' + name, path.join(root, 'v2/lib', name));
    for (const name of fs.readdirSync(path.join(root, 'v2/lib/templates/web'))) take('std/templates/web/' + name, path.join(root, 'v2/lib/templates/web', name));
    files.sort(([a], [b]) => a < b ? -1 : 1);
    const parts = [];
    for (const [name, from] of files) {
        const data = fs.readFileSync(from), title = Buffer.from(name), head = Buffer.alloc(12 + title.length);
        head.writeUInt32LE(title.length, 0);
        title.copy(head, 4);
        head.writeBigUInt64LE(BigInt(data.length), 4 + title.length);
        parts.push(head, data);
    }
    fs.writeFileSync(at('toolchain.bin'), Buffer.concat(parts));
    good(kon, ['build', path.join(__dirname, 'kon.kon'), '-o', at('launcher.exe'), '--release', '--link', path.join(__dirname, 'kon_dist.c'), path.join(root, 'v2/lib/sys.c'), '-lcabinet', '-lshell32'], root);
    good(clang, ['-O2', path.join(__dirname, 'pack.c'), '-o', at('pack.exe'), '-lcabinet'], root);
    good(at('pack.exe'), [at('launcher.exe'), at('toolchain.bin'), at('kon.exe')], root);
    return at('kon.exe');
}
// `kon shell` (spec 26.64) is a command of the packed program too.
function checkShell(packed) {
    put('game/tidy.kon', `import "std/shell.kon" as sh
func work(): Result<unit, sh.Failure> {
    let all = sh.given()
    for one in all { print("[{one}]") }
    if all.length > 2 { return err(sh.Failure.File("too many")) }
    return ok(())
}
func main(): i32 { return sh.finish(work()) }
`);
    assert.equal(good(packed, ['shell', 'tidy.kon', '--release', 'a b;"c"']), '[--release]\n[a b;"c"]\n');
    const many = run(packed, ['shell', 'tidy.kon', '1', '2', '3']);
    assert.equal(many.status, 1);
    assert.match(many.text, /kon shell: too many/);
    put('game/bad.kon', fs.readFileSync(at('game/tidy.kon'), 'utf8').replace('    return ok(())\n', '    try sh.command("bash").run()\n    return ok(())\n'));
    const bad = run(packed, ['shell', 'bad.kon']);
    assert.notEqual(bad.status, 0);
    assert.match(bad.text, /K2-SHELL-002: `bash` runs text as commands/);
    assert.ok(!bad.text.includes('['), 'it did not start');
    // The prompt: a value, a program, a statement over two lines, declarations that stay, a folder, and what is refused.
    const typed = lines => {
        const done = spawnSync(packed, ['shell'], { cwd: at('game'), env, encoding: 'utf8', timeout: 300000, windowsHide: true, input: lines.join('\n') + '\n' });
        return { status: done.status, text: (done.stdout + done.stderr).replaceAll('\r', '') };
    };
    const told = typed(['', '1 + 2', 'sh.command("node").word("-e").value("console.log(\'it ran\')")', 'import "std/text.kon" as text', 'func twice(s: String): String { return "{s}{s}" }',
        'twice(text.toUpperAscii("ab"))', 'for i in 5..7 {', '    print("at {i}")', '}', 'sh.read("none.txt")', 'cd src', 'sh.exists("rules/world.kon")', 'cd nowhere', 'exit', 'print("after")']);
    assert.equal(told.status, 1, told.text);
    for (const one of ['3\n', 'it ran\n', 'ABAB\n', 'at 5\nat 6\n', 'true\n', 'no folder `nowhere` here']) assert.ok(told.text.includes(one), `${one}\n${told.text}`);
    assert.ok(!told.text.includes('after'), 'nothing runs after exit');
    const wrong = typed(['func f(): i64 { return "a" }', 'f()', 'sh.command("bash").run()', 'print("still here")']);
    assert.match(wrong.text, /K2-TYPE-002: type: expected `i64`[^]*K2-TYPE-002: name: `f` is not defined here[^]*K2-SHELL-002: `bash` runs text as commands[^]*still here/);
    assert.equal(wrong.status, 0);
    assert.equal(typed([]).status, 0);
    assert.equal(run(packed, ['shell', '--help-me']).status, 2);
    refused += 2;
    // What is typed reaches the program that `kon shell` and `kon run` start (spec 26.119).
    put('game/ask.kon', 'import "std/input.kon" as input\nfunc main() {\n    let name = input.ask("Name? ") ?: String("nobody")\n    print("<{name}>")\n    print(input.readLine().isSome())\n}\n');
    for (const command of ['shell', 'run']) {
        const asked = spawnSync(packed, [command, 'ask.kon'], { cwd: at('game'), env, encoding: 'utf8', timeout: 300000, windowsHide: true, input: 'Đặng\n' });
        assert.deepEqual([asked.status, asked.stdout.replaceAll('\r', '')], [0, 'Name? <Đặng>\nfalse\n'], command + asked.stderr);
    }
}
function checkCommands() {
    if (process.platform !== 'win32') return 'the project commands were not tried here';
    const packed = bundle();
    const sum = text => [...text.matchAll(/^sum (\d+)$/gm)].length;
    assert.equal(sum(good(packed, ['run'])), 1, 'native is the host when none is named');
    assert.equal(sum(good(packed, ['run', '--platform', 'bot'])), 3);
    good(packed, ['build', '--platform', 'bot', '--fast-dev']);
    good(packed, ['build', '--fast-dev']);
    assert.equal(sum(good(at('game/build/game-bot.exe'), [])), 3);
    assert.equal(sum(good(at('game/build/game.exe'), [])), 1);
    good(packed, ['check', '--platform', 'bot']);
    good(packed, ['play', '--ticks', '5']);
    if (process.env.KON_WASM_CC) {
        good(packed, ['build', '--platform', 'web']);
        assert.ok(fs.existsSync(at('game/build/web/app.wasm')));
    }
    const refusePacked = (what, args, wanted) => {
        const done = run(packed, args);
        assert.notEqual(done.status, 0, what);
        assert.match(done.text, wanted, what);
        ++refused;
    };
    checkShell(packed);
    refusePacked('no such host', ['build', '--platform', 'phone'], /--platform phone: \[platform\] in kon\.toml has native, bot, web/);
    refusePacked('no name', ['run', '--platform'], /--platform needs a name/);
    refusePacked('a page cannot be run', ['run', '--platform', 'web'], /the web host runs in a browser: kon play --web src\/game\.kon/);
    put('game/src/rules/world.kon', using('sys', '    if sys.exists("a") { world.coins += 1 }\n')(world));
    for (const name of ['native', 'bot']) refusePacked('app code under ' + name, ['build', '--platform', name], app('fs'));
    put('game/src/rules/world.kon', world);
    put('game/kon.toml', toml.replace('src/bot.kon', 'src/robot.kon'));
    refusePacked('a host that is not there', ['run', '--platform', 'bot'], /\[platform\]\.bot is "src\/robot\.kon", which is not there/);
    put('game/kon.toml', '[package]\nname = "game"\n');
    refusePacked('no table', ['build', '--platform', 'bot'], /kon\.toml has no \[platform\] table/);
    put('game/src/main.kon', fixture('bot.kon'));
    assert.equal(sum(good(packed, ['run'])), 3, 'without the table a project is as before');
    return 'kon build, run, check and play pick the host, kon shell runs a script';
}

// The editor says it too, at the text that is not saved yet, and takes it back.
async function checkEditor() {
    const file = at('game/src/rules/world.kon'), uri = pathToFileURL(file).href, start = Buffer.from(world);
    put('game/src/rules/world.kon', world);
    const server = spawn(kon, ['lsp'], { cwd: at('game'), env, windowsHide: true });
    let data = Buffer.alloc(0), version = 0, heard;
    server.stdout.on('data', chunk => {
        data = Buffer.concat([data, chunk]);
        for (;;) {
            const head = data.indexOf('\r\n\r\n');
            if (head < 0) return;
            const length = +/Content-Length: (\d+)/i.exec(data.subarray(0, head))[1];
            if (data.length < head + 4 + length) return;
            const message = JSON.parse(data.subarray(head + 4, head + 4 + length));
            data = data.subarray(head + 4 + length);
            if (message.method === 'textDocument/publishDiagnostics' && message.params.uri === uri && message.params.version === version) heard?.(message.params.diagnostics);
        }
    });
    const send = message => { const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message })); server.stdin.write(`Content-Length: ${body.length}\r\n\r\n`); server.stdin.write(body); };
    const says = text => new Promise((done, no) => {
        const late = setTimeout(() => no(Error('the editor hears nothing')), 60000);
        heard = all => { clearTimeout(late); done(all); };
        ++version;
        if (version === 1) send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'kon', version, text } } });
        else send({ method: 'textDocument/didChange', params: { textDocument: { uri, version }, contentChanges: [{ text }] } });
    });
    try {
        send({ id: 1, method: 'initialize', params: { processId: null, rootUri: pathToFileURL(at('game')).href, capabilities: {} } });
        send({ method: 'initialized', params: {} });
        assert.deepEqual(await says(start.toString()), []);
        const lines = world.split('\n').length;
        for (const [more, words, row] of [['func raw(): i32 {\n    unsafe { return 1 }\n}\n', 'app code may not use unsafe', 1],
            ['import "std/sys.kon" as sys\nfunc raw(): bool { return sys.exists("a") }\n', 'app code may not use fs', 1]]) {
            const text = more.startsWith('import') ? more + world : world + more;
            const found = await says(text);
            assert.equal(found.length, 1, JSON.stringify(found));
            assert.equal(found[0].code, 'K2-APP-001');
            assert.ok(found[0].message.startsWith(words), found[0].message);
            assert.equal(found[0].range.start.line, (more.startsWith('import') ? 0 : lines - 1) + row);
        }
        assert.deepEqual(await says(world), []);
    } finally { server.kill(); }
}

(async () => {
    checkRule();
    await checkEditor();
    const hosts = await checkHosts();
    const commands = checkCommands();
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    console.log(`app and platform: ${hosts}; ${commands}; ${refused} wrong programs, tables and commands refused: PASS`);
})().catch(problem => { console.error(problem); process.exit(1); });
