'use strict';
// The GPU UI's checks (docs/guide/GPU_UI.md): node v2/gpu/ui_app/test.js KON CLANG [OWN_EMIT]
//
//   1. the embedded SPIR-V matches what the compiler makes of the Kon shaders now;
//   2. at -O0 and --release: check.kon (layout, the replay, a change of scale, steady frames), check_gpu.kon (GPU against the CPU at
//      100% and 150%, saving the pictures in target/gui_app) and the app in a hidden window scrolling for 600 frames;
//   3. the release binary's size against the 2-5 MB goal;
//   4. with OWN_EMIT (target/v2-selfhost/own_emit.exe): no allocation in a steady frame and no live block at exit
//      (the counting allocator at two frame counts), and ASan at -O0 and -O2.
// Without a Vulkan device the GPU parts say so and the rest still runs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, emitArg] = process.argv.slice(2);
assert.ok(konArg && clangArg, 'usage: node v2/gpu/ui_app/test.js KON CLANG [OWN_EMIT]');
const kon = path.resolve(konArg);
const clang = path.resolve(clangArg);
const env = { ...process.env, KON_CC: clang };
env.PATH = path.dirname(clang) + path.delimiter + env.PATH;
const work = path.join(root, 'target/gui_app');
fs.mkdirSync(work, { recursive: true });

function run(bin, args, options = {}) {
    const r = spawnSync(bin, args, { cwd: root, env: { ...env, ...(options.env || {}) }, encoding: 'utf8', timeout: options.timeout || 600000,
        windowsHide: true, maxBuffer: 64 << 20 });
    assert.ifError(r.error);
    const output = (r.stdout || '') + (r.stderr || '');
    assert.equal(r.status, 0, `${path.basename(bin)} ${args.join(' ')}:\n${output}`);
    return output;
}

function line(output, tag) {
    return output.split(/\r?\n/).filter((l) => l.startsWith(tag)).join('\n');
}

console.log(run(process.execPath, [path.join(__dirname, 'build_shaders.js'), kon, '--check']).trim());

const link = ['--link', 'v2/lib/sys.c', 'v2/gpu/vulkan-1.def', '-luser32'];
const results = {};
for (const mode of ['O0', 'release']) {
    const flags = mode === 'release' ? ['--release'] : [];
    const exe = (name) => path.join(work, `${name}-${mode}.exe`);
    for (const name of ['check', 'check_gpu', 'main']) {
        run(kon, ['build', `v2/gpu/ui_app/${name}.kon`, ...flags, '-o', exe(name), ...link]);
    }
    const headless = run(exe('check'), []);
    for (const tag of ['LAYOUT', 'SMOOTH', 'SCRIPT', 'REPLAY', 'RESCALE', 'STEADY']) {
        const found = line(headless, tag);
        assert.ok(found, `${mode}: check.kon printed no ${tag} line:\n${headless}`);
        console.log(`${mode} ${found}`);
    }
    const gpu = run(exe('check_gpu'), []);
    if (gpu.includes('VK_SKIPPED')) {
        console.log(`${mode} GPU checks skipped: no Vulkan device`);
    } else {
        console.log(`${mode} ${line(gpu, 'SHOT')}\n${mode} ${line(gpu, 'SCROLL')}`);
        const bench = run(exe('main'), ['--bench', '600', '--hidden'], { timeout: 240000 });
        if (bench.includes('VK_SKIPPED')) {
            console.log(`${mode} window skipped: ${bench.trim()}`);
        } else {
            const b = line(bench, 'BENCH');
            assert.ok(b, bench);
            assert.match(b, /status 0$/);
            console.log(`${mode} ${b}`);
        }
    }
    results[mode] = fs.statSync(exe('main')).size;
}

const megabytes = results.release / (1024 * 1024);
console.log(`release binary: ${results.release} bytes (${megabytes.toFixed(2)} MB; -O0 ${results.O0} bytes); goal 2-5 MB at most`);
assert.ok(megabytes <= 5, 'the release binary is over 5 MB');

if (emitArg) {
    const emit = path.resolve(emitArg);
    const counts = [100, 400].map((frames) => {
        const out = run(process.execPath, [path.join(root, 'benchmarks/v3/core/tools/acct_run.js'), emit, clang, 'v2/gpu/ui_app/check.kon'],
            { env: { KON_UI_STEADY: String(frames) } });
        const m = /exit 0 allocs=(\d+) frees=(\d+) live_blocks=(\d+)/.exec(out);
        assert.ok(m, out);
        return { frames, allocs: Number(m[1]), live: Number(m[3]) };
    });
    const perFrame = (counts[1].allocs - counts[0].allocs) / (counts[1].frames - counts[0].frames);
    console.log(`allocations: ${counts[0].allocs} with ${counts[0].frames} steady frames, ${counts[1].allocs} with ${counts[1].frames}: ` +
        `${perFrame} a frame; live blocks at exit ${counts[0].live} and ${counts[1].live}`);
    assert.equal(perFrame, 0, 'a steady frame allocates');
    assert.equal(counts[0].live + counts[1].live, 0, 'blocks are still live at exit');
    for (const flag of [[], ['--release']]) {
        const out = run(process.execPath, [path.join(root, 'benchmarks/v3/core/tools/asan_run.js'), emit, clang, ...flag,
            'v2/gpu/ui_app/check.kon', 'v2/gpu/ui_app/check_gpu.kon', 'v2/lib/ui_widgets_test.kon']);
        const summary = line(out, 'ASan programs');
        assert.match(summary, / 0 failed/, out);
        console.log(`ASan ${flag.length ? '-O2' : '-O0'}: ${summary}`);
    }
}
console.log('gpu ui: PASS');
