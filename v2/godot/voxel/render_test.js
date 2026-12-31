'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

assert.equal(process.platform, 'win32');
assert.ok([3, 4].includes(process.argv.length),
    'usage: render_test.js REPORT_JSON [OWN_EMIT] (set KON, KON_CLANG and GODOT)');
const root = path.resolve(__dirname, '../../..');
const output = path.resolve(process.argv[2]);
const godot = process.env.GODOT || 'godot';
const project = fs.mkdtempSync(path.join(root, 'target/voxel-render-'));

function execute(program, args, overrides = {}) {
    const result = spawnSync(program, args, { cwd: root, encoding: 'utf8', timeout: 120_000,
        windowsHide: true, env: { ...process.env, TMP: project, TEMP: project, ...overrides } });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result;
}

function summary(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const percentile = value => sorted[Math.ceil(sorted.length * value) - 1];
    return { count: sorted.length, min: sorted[0], median: percentile(0.5), p95: percentile(0.95),
        max: sorted.at(-1) };
}

for (const name of ['project.godot', 'voxel.tscn', 'render_probe.gd']) {
    fs.copyFileSync(path.join(__dirname, name), path.join(project, name));
}
fs.appendFileSync(path.join(project, 'project.godot'), '\n[autoload]\nRenderProbe="*res://render_probe.gd"\n');
function render(program, overrides) {
    const result = execute(program, ['--path', project, '--resolution', '640x360', '--position', '0,0',
        '--disable-vsync', '--quit-after', '500'], overrides);
    assert.doesNotMatch(result.stderr, /ERROR:|AddressSanitizer/);
    assert.match(result.stdout, /voxel: 96 frames uploaded\s+24522\b/);
    const line = result.stdout.split(/\r?\n/).find(text => text.startsWith('VOXEL_RENDER '));
    assert.ok(line, result.stdout);
    const data = JSON.parse(line.slice('VOXEL_RENDER '.length));
    assert.ok(data.frame_usec.length >= 80 && data.max_draw_calls > 0, line);
    return { result, data };
}

function verifyMemory(emitter) {
    const clang = path.resolve(process.env.KON_CLANG);
    const bin = path.join(project, 'bin');
    const dll = path.join(bin, 'stream.dll');
    const host = path.join(project, 'host');
    fs.mkdirSync(host);
    const consoleName = path.basename(godot);
    assert.ok(consoleName.endsWith('_console.exe'), 'GODOT must be the Windows console executable');
    for (const name of [consoleName, consoleName.replace('_console.exe', '.exe')]) {
        fs.copyFileSync(path.join(path.dirname(godot), name), path.join(host, name));
    }
    for (const name of ['libclang_rt.asan_dynamic-x86_64.dll', 'libc++.dll', 'libunwind.dll']) {
        const from = path.join(path.dirname(clang), name);
        fs.copyFileSync(from, path.join(host, name));
        fs.copyFileSync(from, path.join(bin, name));
    }
    const adapter = path.join(project, 'adapter.c');
    const source = execute(emitter, [], { KON_OWN_FILE: path.join(__dirname, 'stream.kon'),
        KON_OWN_ADAPTER: adapter, KON_OWN_LIBRARY: undefined }).stdout;
    const ir = path.join(project, 'stream.ll');
    const native = ['v2/lib/sys.c', 'v2/runtime/io.c', 'v2/runtime/text.c',
        'v2/runtime/memory.c', 'v2/runtime/scoped_thread.c'];
    const bridge = path.join(project, 'bridge.o');
    const rows = [];
    for (const mode of ['-O0', '-O2']) {
        for (const instrument of ['accounting', 'asan']) {
            const asan = instrument === 'asan';
            fs.writeFileSync(ir, asan ? source.replace(/^(define [^\r\n]+) \{$/gm, '$1 sanitize_address {') : source);
            execute(clang, [mode, '-Itarget/godot', ...(asan ? ['-fsanitize=address'] :
                ['-Dmalloc=kon_v2_alloc', '-Drealloc=kon_v2_realloc', '-Dfree=kon_v2_free',
                    '-Dcalloc=kon_test_bridge_calloc']), '-c', 'v2/godot/kon_godot.c', '-o', bridge]);
            execute(clang, [mode, '-shared', '-Wno-override-module', '-Itarget/godot',
                ...(asan ? ['-fsanitize=address'] : []), ir, bridge,
                ...(fs.existsSync(adapter) ? [adapter] : []), ...native,
                ...(asan ? ['v2/runtime/alloc.c'] : ['benchmarks/v3/core/tools/acct.c',
                    'v2/godot/voxel/bridge_accounting.c']), '-lshell32', '-o', dll]);
            const { result, data } = render(path.join(host, consoleName),
                { ASAN_OPTIONS: 'detect_leaks=0:detect_stack_use_after_return=0:halt_on_error=1' });
            let counters;
            if (!asan) {
                const tally = /ACCT allocs=(\d+) frees=(\d+) live_blocks=0 live_bytes=0 peak_bytes=(\d+) heap_calls=(\d+)/
                    .exec(result.stderr + result.stdout);
                assert.ok(tally && tally[1] === tally[2], result.stderr + result.stdout);
                counters = { allocs: Number(tally[1]), frees: Number(tally[2]), liveBlocks: 0,
                    liveBytes: 0, peakBytes: Number(tally[3]), heapCalls: Number(tally[4]) };
            }
            rows.push({ mode, instrument, counters, maxDrawCalls: data.max_draw_calls });
        }
    }
    return rows;
}

execute(process.execPath, ['v2/godot/build.js', 'v2/godot/voxel/stream.kon', project]);
execute(godot, ['--headless', '--path', project, '--import']);
const runs = [];
for (let i = 0; i < 3; i++) {
    const { data } = render(godot);
    runs.push({ ...data, steady: summary(data.frame_usec.slice(10)) });
}
const memory = process.argv[3] ? verifyMemory(path.resolve(process.argv[3])) : [];
fs.writeFileSync(output, JSON.stringify({ resolution: [640, 360], warmupIntervals: 10, runs, memory }, null, 2) + '\n');
console.log(runs.map(({ adapter, driver, steady }) => ({ adapter, driver, steady })));
console.log(memory);
console.log(`Render artifacts: ${project}`);
