'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.argv.length, 4, 'usage: scoped_send.js COMPILER CLANG');
const [compiler, clang] = process.argv.slice(2).map(file => path.resolve(file));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/scoped-send-'));
const suffix = process.platform === 'win32' ? '.exe' : '';
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_LIBRARY;
const relay = 'func relay<T>(value: T): T where T: Send { return take value }';

function run(program, args, status) {
    const result = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 600_000 });
    assert.ifError(result.error);
    const output = result.stdout + result.stderr;
    assert.equal(result.status, status, output);
    return output.trim().split(/\r?\n/);
}

function fixture(name, lines) {
    const file = path.join(work, name + '.kon');
    fs.writeFileSync(file, lines.join('\n') + '\n');
    return file;
}

const positives = [
    fixture('instantiated-owners', [
        'enum Variants<T> {',
        '    Ready(T)',
        '    Empty',
        '}',
        'struct Holder<T> { value: T }',
        relay,
        'func store<T>(value: T): Holder<T> where T: Send {',
        '    let holder = Holder<T> {value: take value}',
        '    return relay<Holder<T>>(take holder)',
        '}',
        'func main(): i32 {',
        '    let payload = Variants<Box<String>>.Ready(Box(String("ready")))',
        '    let entry = store(take payload)',
        '    if Variants.Ready(value) = take entry.value {',
        '        let content = unbox(take value)',
        '        return content.byteLength as i32 - 5',
        '    }',
        '    return 2',
        '}',
    ]),
    fixture('owning-list', [
        relay,
        'func main(): i32 {',
        '    var values: List<Box<u64>> = list[]',
        '    values.add(Box(41 as u64))',
        '    var received = relay(take values)',
        '    if some(value) = received.pop() { return unbox(take value) as i32 - 41 }',
        '    return 2',
        '}',
    ]),
];

const negatives = [
    ['raw-copy', '3:46', [
        'struct Holder implements Copy { pointer: *u8 }',
        relay,
        'func invalid(value: Holder): Holder { return relay(value) }',
    ]],
    ['borrowed-field', '3:36', [
        'struct Holder<T> { value: view T }',
        relay,
        'func invalid(value: Holder<i32>) { relay(take value) }',
    ]],
    ['opaque-function', '2:39', [
        relay,
        'func invalid(value: Func<i32, i32>) { relay(value) }',
    ]],
    ['unselected-variant', '8:5', [
        'enum Variants<T> {',
        '    Empty',
        '    Value(T)',
        '}',
        relay,
        'func invalid() {',
        '    let value = Variants<*u8>.Empty',
        '    relay(take value)',
        '}',
    ]],
    ['option-bound', '1:25', [
        'enum Packet<T> where T: Send {',
        '    Payload(T)',
        '    Empty',
        '}',
        'func invalid() { let bad = Packet<Option<*u8>>.Empty }',
    ]],
    ['unchecked-claim', '1:27', [
        'struct Claimed implements Send { pointer: *u8 }',
    ]],
    ['unproven-generic', '3:12', [
        relay,
        'func invalid<T>(value: T): T where T: Copy {',
        '    return relay(value)',
        '}',
        'func main(): i32 { return invalid(1 as i32) }',
    ]],
].map(([name, location, lines]) => ({ name, location, source: fixture(name, lines) }));

const runtime = path.join(__dirname, 'fixtures/scoped-runtime/native-workers.kon');
const runtimeLinks = [...fs.readFileSync(runtime, 'utf8').matchAll(/^\/\/ link: (.+)$/gm)]
    .map(match => match[1].trim());
if (process.platform !== 'win32') runtimeLinks.push('-lpthread');
const pair = path.join(__dirname, 'fixtures/scoped-runtime/scoped-pair.kon');
const channelFixtures = path.dirname(pair);
const channels = [
    ['typed-channel', ['42']],
    ['typed-channel-close', ['']],
    ['typed-channel-aggregate', ['40']],
    ['typed-channel-unit', ['2']],
    ['owned-scope', ['7']],
    ['nested-join', ['1499500']],
    ['scope-channels', ['42']],
];
const channelNegatives = [
    ['channel-reject-forge', 3, 'K2-TYPE-002', '2:17'],
    ['nested-join-reject-io', 3, 'K2-IFACE-001', '5:29'],
    ['channel-reject-escape', 4, 'K2-BORROW-003', '2:5'],
    ['channel-reject-mismatch', 3, 'K2-IFACE-001', '9:36'],
    ['channel-reject-borrow-message', 3, 'K2-IFACE-001', '9:25'],
    ['channel-reject-role', 3, 'K2-FRONTEND-001', '2:16'],
    ['task-return', 4, 'K2-BORROW-003', '4:5'],
    ['task-double-join', 4, 'K2-OWN-001', '7:27'],
    ['task-loan-capture', 3, 'K2-IFACE-001', '6:35'],
    ['task-escape', 3, 'K2-IFACE-001', '3:16'],
    ['scope-channel-escape', 3, 'K2-IFACE-001', '3:16'],
    ['scope-channel-nonsend', 3, 'K2-IFACE-001', '4:19'],
    ['scope-channel-borrow-capture', 3, 'K2-IFACE-001', '7:37'],
    ['scope-channel-close-recv', 3, 'K2-FRONTEND-001', '6:13'],
];
const pairNegatives = [
    ['overlap', 4, 'K2-BORROW-001', '4:26', [
        'func main(): i32 {',
        '    var value: u64 = 0',
        '    var first = capture(edit value) func() { value += 1 }',
        '    var second = capture(edit value) func() { value += 2 }',
        '    if scopedJoin(edit first, edit second) { return 0 }',
        '    return 1',
        '}',
    ]],
    ['foreign-worker', 3, 'K2-IFACE-001', '9:19', [
        'extern "C" func mutate()',
        'func wrapper() {',
        '    unsafe { mutate() }',
        '}',
        'func main(): i32 {',
        '    let value: u64 = 1',
        '    let first = capture(value) func() { wrapper() }',
        '    let second = capture(value) func() { let copy = value }',
        '    if scopedJoin(view first, view second) { return 0 }',
        '    return 1',
        '}',
    ]],
    ['raw-capture', 3, 'K2-IFACE-001', '5:23', [
        'func check(pointer: *u8): bool {',
        '    let input: u64 = 1',
        '    let first = capture(pointer) func() { let copy = pointer }',
        '    let second = capture(input) func() { let copy = input }',
        '    return scopedJoin(view first, view second)',
        '}',
    ]],
    ['worker-result', 3, 'K2-IFACE-001', '5:19', [
        'func main(): i32 {',
        '    let value: u64 = 1',
        '    let first = capture(value) func(): u64 => value',
        '    let second = capture(value) func() { let copy = value }',
        '    if scopedJoin(view first, view second) { return 0 }',
        '    return 1',
        '}',
    ]],
].map(([name, status, code, location, lines]) => ({ name, status, code, location, source: fixture(name, lines) }));

for (const mode of ['O0', 'O2']) {
    const flags = mode === 'O2' ? ['--release'] : [];
    for (const source of positives) {
        const binary = path.join(work, path.basename(source, '.kon') + '-' + mode + suffix);
        run(compiler, ['build', source, '-o', binary, ...flags], 0);
        run(binary, [], 0);
    }
    const workers = path.join(work, 'native-workers-' + mode + suffix);
    run(compiler, ['build', runtime, '-o', workers, ...flags, '--link', ...runtimeLinks], 0);
    run(workers, [], 0);
    const joined = path.join(work, 'scoped-pair-' + mode + suffix);
    run(compiler, ['build', pair, '-o', joined, ...flags], 0);
    assert.deepEqual(run(joined, [], 0), ['55']);
    for (const [name, output] of channels) {
        const binary = path.join(work, name + '-' + mode + suffix);
        run(compiler, ['build', path.join(channelFixtures, name + '.kon'), '-o', binary, ...flags], 0);
        assert.deepEqual(run(binary, [], 0), output);
    }
    const rejected = path.join(work, 'rejected-' + mode + suffix);
    for (const { name, location, source } of negatives) {
        const output = run(compiler, ['build', source, '-o', rejected, ...flags], 3);
        assert.ok(output.some(line => line.startsWith('K2-IFACE-001:') && line.endsWith(`${name}.kon:${location}`)), output.join('\n'));
        assert.equal(fs.existsSync(rejected), false);
    }
    for (const { name, status, code, location, source } of pairNegatives) {
        const output = run(compiler, ['build', source, '-o', rejected, ...flags], status);
        assert.ok(output.some(line => line.startsWith(`${code}:`) && line.endsWith(`${name}.kon:${location}`)), output.join('\n'));
        assert.equal(fs.existsSync(rejected), false);
    }
    for (const [name, status, code, location] of channelNegatives) {
        const source = path.join(channelFixtures, name + '.kon');
        const output = run(compiler, ['build', source, '-o', rejected, ...flags], status);
        assert.ok(output.some(line => line.startsWith(`${code}:`) && line.endsWith(`${name}.kon:${location}`)), output.join('\n'));
        assert.equal(fs.existsSync(rejected), false);
    }
}
console.log(`Scoped Send: ${positives.length} native programs and ${negatives.length} pinned diagnostics passed at O0/O2`);
console.log('Scoped worker C bridge: registered workers, channel pair and FIFO checksums passed at O0/O2');
console.log(`scopedJoin: shared views, disjoint edits and ${pairNegatives.length} pinned diagnostics passed at O0/O2`);
console.log(`Scoped channels and tasks: ${channels.length} native programs and ${channelNegatives.length} pinned diagnostics passed at O0/O2`);

const proofSource = path.join(__dirname, 'fixtures/scoped-runtime/verify-worker.kon');
const proofInput = path.join(__dirname, 'fixtures/scoped-runtime/verify-worker-input.kon');
const proofBinary = path.join(work, 'verify-worker' + suffix);
const hostLibrary = process.platform === 'win32' ? '-lshell32' : '-lm';
run(compiler, ['build', proofSource, '-o', proofBinary, '--release', '--link',
    'v2/compiler/cli_host.c', 'v2/lib/sys.c', 'v2/runtime/path_bridge.c', 'v2/runtime/host_files.c',
    hostLibrary], 0);
run(proofBinary, [proofInput, path.join(channelFixtures, 'typed-channel.kon'), path.join(channelFixtures, 'owned-scope.kon'), path.join(channelFixtures, 'scope-channels.kon')], 0);
console.log('Scoped verifier rejected a substituted FFI callee, a forged channel receive result and a task without a scope origin');
