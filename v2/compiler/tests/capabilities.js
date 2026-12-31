'use strict';

// E2 capability sandbox: transitive effects of packages under build/deps against a --capabilities list.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.argv.length, 4, 'usage: capabilities.js COMPILER CLANG');
const [kon, clang] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/capabilities-'));
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_LIBRARY;

function write(name, text) {
    fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true });
    fs.writeFileSync(path.join(work, name), text);
}
function kon_(args) {
    const result = spawnSync(kon, args, { cwd: work, env, encoding: 'utf8', timeout: 120_000, windowsHide: true });
    assert.ifError(result.error);
    return { status: result.status, said: result.stdout + result.stderr };
}
const dep = name => `build/deps/${name}/${name}.kon`;
write(dep('pure'), 'pub func twice(x: i32): i32 {\n    return x * 2\n}\n');
write(dep('timer'), 'import "std/sys.kon" as sys\npub func now(): i64 {\n    return sys.monotonicMillis()\n}\n');
write(dep('leaky'), 'import "std/sys.kon" as sys\npub func peek(): bool {\n    return sys.exists("secret.txt")\n}\n');
write(dep('wrapper'), 'import "../leaky/leaky.kon" as leaky\npub func look(): bool {\n    return leaky.peek()\n}\n');
write(dep('chatty'), 'import "std/net.kon" as net\npub func call(): bool {\n    let stream = net.connect("127.0.0.1", 9)\n    return stream.isSome()\n}\n');
write(dep('spawner'), 'import "std/sys.kon" as sys\npub func spawn(): bool {\n    sys.commandBegin()\n    var output: List<u8> = list[]\n    return sys.runCommand(false, edit output)\n}\n');
// Attack round 7, finding 33: starting a command without waiting for it is a process too, not a file.
write(dep('starter'), 'import "std/sys.kon" as sys\npub func start(): i32 {\n    return sys.startCommand()\n}\npub func done(slot: i32): i32 {\n    return sys.commandDone(slot)\n}\n');
write(dep('native'), 'extern "C" func native_value(): i32\npub func value(): i32 {\n    unsafe {\n        return native_value()\n    }\n}\n');
// A package cannot pass its own C off as a standard bridge by reusing a bridge's name.
write(dep('spoof'), 'extern "C" func kon_sys_monotonic_ms(): i64\npub func now(): i64 {\n    unsafe {\n        return kon_sys_monotonic_ms()\n    }\n}\n');
for (const name of ['pure', 'timer', 'leaky', 'wrapper', 'chatty', 'spawner', 'starter', 'native', 'spoof']) {
    write(`src/${name}.kon`, `import "../build/deps/${name}/${name}.kon" as used\nfunc main(): i32 {\n    return 0\n}\nfunc touch(): bool {\n    let ignored = used.${{ pure: 'twice(1)', timer: 'now()', leaky: 'peek()', wrapper: 'look()', chatty: 'call()', spawner: 'spawn()', starter: 'done(1)', native: 'value()', spoof: 'now()' }[name]}\n    return true\n}\n`);
}

function check(entry, capabilities) {
    const args = ['check', `src/${entry}.kon`];
    if (capabilities !== undefined) {
        write('caps.txt', capabilities);
        args.push('--capabilities', path.join(work, 'caps.txt'));
    }
    return kon_(args);
}
function denied(entry, capabilities, pkg, effect, chain) {
    const result = check(entry, capabilities);
    assert.equal(result.status, 12, result.said);
    const lines = result.said.split(/\r?\n/);
    assert.match(lines[0], new RegExp(`^K2-CAP-001: package ${pkg} may not use ${effect} at .*${pkg}\\.kon:\\d+:\\d+$`), result.said);
    const calls = lines.filter(line => line.startsWith('K2-RELATED: calls ')).map(line => line.split(' ')[2]);
    assert.deepEqual(calls, chain, result.said);
    assert.ok(result.said.includes('hint: list it in allowed_effects'), result.said);
}

try {
    // Unrestricted without a list, and for packages the list does not name.
    for (const name of ['leaky', 'chatty', 'spawner', 'native', 'spoof']) assert.equal(check(name).status, 0, name);
    assert.equal(check('leaky', 'pure=\n').status, 0);
    // A pure package, and clock, which E2 does not restrict.
    assert.equal(check('pure', 'pure=\n').status, 0);
    assert.equal(check('timer', 'timer=\n').status, 0);
    denied('leaky', 'leaky=\n', 'leaky', 'fs', ['exists', 'kon_sys_exists']);
    assert.equal(check('leaky', 'leaky=fs\n').status, 0);
    // Transitive: wrapper reaches fs through leaky even though leaky itself may use it.
    denied('wrapper', 'wrapper=\nleaky=fs\n', 'wrapper', 'fs', ['peek', 'exists', 'kon_sys_exists']);
    assert.equal(check('wrapper', 'wrapper=fs\nleaky=fs\n').status, 0);
    const chatty = check('chatty', 'chatty=fs,process\n');
    assert.equal(chatty.status, 12, chatty.said);
    assert.match(chatty.said, /^K2-CAP-001: package chatty may not use net at .*chatty\.kon:\d+:\d+$/m);
    assert.equal(check('chatty', 'chatty=net\n').status, 0);
    denied('spawner', 'spawner=fs,net\n', 'spawner', 'process', ['commandBegin', 'kon_sys_run_reset']);
    assert.equal(check('spawner', 'spawner=process\n').status, 0);
    denied('starter', 'starter=fs,net\n', 'starter', 'process', ['startCommand', 'kon_sys_start']);
    assert.equal(check('starter', 'starter=process\n').status, 0);
    denied('native', 'native=fs,net,process\n', 'native', 'ffi', ['native_value']);
    assert.equal(check('native', 'native=ffi\n').status, 0);
    denied('spoof', 'spoof=\n', 'spoof', 'ffi', ['kon_sys_monotonic_ms']);
    // The chatty path ends at a kon_net_ bridge.
    const net = check('chatty', 'chatty=\n').said;
    assert.ok(/K2-RELATED: calls kon_net_\w+ at /.test(net), net);
    // Malformed lists and unknown effects are refused before checking.
    for (const text of ['leaky\n', '=fs\n', 'leaky=disk\n']) {
        const result = check('leaky', text);
        assert.equal(result.status, 2, text + result.said);
        assert.ok(result.said.includes('K2-CAP: the capabilities file is missing or malformed'), result.said);
    }
    assert.equal(kon_(['check', 'src/leaky.kon', '--capabilities', path.join(work, 'absent.txt')]).status, 2);
    // A build stops before linking and leaves no executable.
    write('caps.txt', 'leaky=\n');
    const exe = path.join(work, 'leaky.exe');
    const built = kon_(['build', 'src/leaky.kon', '-o', exe, '--capabilities', path.join(work, 'caps.txt')]);
    assert.equal(built.status, 12, built.said);
    assert.ok(!fs.existsSync(exe));
    // --safe-only: a package's own unsafe blocks need `unsafe` in its line; std's do not count.
    const safe = (entry, capabilities) => {
        const args = ['check', `src/${entry}.kon`, '--safe-only'];
        if (capabilities !== undefined) {
            write('caps.txt', capabilities);
            args.push('--capabilities', path.join(work, 'caps.txt'));
        }
        return kon_(args);
    };
    for (const name of ['pure', 'timer', 'leaky', 'chatty', 'spawner']) assert.equal(safe(name).status, 0, name);
    for (const [name, text] of [['native', undefined], ['spoof', undefined], ['native', 'native=ffi\n']]) {
        const result = safe(name, text);
        assert.equal(result.status, 12, result.said);
        assert.match(result.said, new RegExp(`K2-CAP-002: package ${name} may not use unsafe at .*${name}\\.kon:3:5`), result.said);
    }
    assert.equal(safe('native', 'native=ffi,unsafe\n').status, 0);
    // Through another package, the report names the package that holds the block.
    write(dep('cover'), 'import "../native/native.kon" as native\npub func value(): i32 {\n    return native.value()\n}\n');
    write('src/cover.kon', 'import "../build/deps/cover/cover.kon" as used\nfunc main(): i32 {\n    return used.value()\n}\n');
    const covered = safe('cover');
    assert.equal(covered.status, 12, covered.said);
    assert.match(covered.said, /package native may not use unsafe/);
    assert.doesNotMatch(covered.said, /package cover may not/);
    // The program's own unsafe blocks are not restricted.
    write('src/own.kon', 'extern "C" func abs(x: i32): i32\nfunc main(): i32 {\n    unsafe {\n        return abs(0)\n    }\n}\n');
    assert.equal(safe('own').status, 0, safe('own').said);
    const refused = path.join(work, 'native.exe');
    assert.equal(kon_(['build', 'src/native.kon', '-o', refused, '--safe-only']).status, 12);
    assert.ok(!fs.existsSync(refused));
    console.log('E2 capabilities: fs, net, process and ffi denied with call paths, transitive and spoofed bridges caught, clock and unlisted packages free, malformed lists refused');
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}
