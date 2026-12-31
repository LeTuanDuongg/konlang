'use strict';
// KonRender engine regression check: glTF characters, the overlay, the pool, sparks, and the raster path without ray queries.
//  1. Every shader builds from Kon; Khronos spirv-val (when found) accepts every module.
//  2. engine_demo.kon (what it checks is listed at its top): with ray queries, and with KON_FORCE_RASTER=1.
//  3. The same two under the Khronos validation layer (when found): no message.
//  4. acct_run: zero live blocks and the same allocation count for 10 and 40 frames, both ways; asan_run, both ways.
//  5. A game made from starter_rtx: --rehearse 30, then running live while its rules.kon is edited: the new rules are swapped in
//     with the score and clock kept. Both ways.
// spirv-val and the validation layer are looked for as in fidelity_test.js; what was not found is reported as not run. The raster path
// is forced: a machine without ray queries has not been tried unless this runs on one.
// usage: node v2/engine/render_ng/engine_test.js KON OWN_EMIT CLANG
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, emitArg, clangArg] = process.argv.slice(2);
assert.ok(konArg && emitArg && clangArg, 'usage: node v2/engine/render_ng/engine_test.js KON OWN_EMIT CLANG');
const [kon, emitter, clang] = [konArg, emitArg, clangArg].map(p => path.resolve(p));
const env = { ...process.env, KON: kon, KON_CC: clang, KON_LIVE_COMPILER: kon, KON_FORCE_RASTER: '0' };
const out = path.join(root, 'target/render_ng');
fs.mkdirSync(path.join(out, 'shots'), { recursive: true });
const exe = name => path.join(out, name + (process.platform === 'win32' ? '.exe' : ''));
function run(bin, args, extra = {}) {
    const r = spawnSync(bin, args, { cwd: root, env: { ...env, ...extra }, encoding: 'utf8', timeout: 900000, windowsHide: true, maxBuffer: 64 << 20 });
    assert.ifError(r.error);
    return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
}
function ok(bin, args, extra) {
    const r = run(bin, args, extra);
    assert.equal(r.status, 0, `${path.basename(bin)} ${args.join(' ')}:\n${r.output}`);
    return r.output;
}
const indent = text => text.trim().split(/\r?\n/).map(l => '  ' + l).join('\n');
const ways = [['ray queries', {}], ['KON_FORCE_RASTER=1', { KON_FORCE_RASTER: '1' }]];

const sdk = process.env.ANDROID_HOME || (process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android/Sdk')) || '';
const first = paths => paths.find(p => p && fs.existsSync(p)) || null;
const ndks = fs.existsSync(path.join(sdk, 'ndk')) ? fs.readdirSync(path.join(sdk, 'ndk')).sort().reverse() : [];
const spirvVal = first([process.env.SPIRV_VAL, ...ndks.map(v => path.join(sdk, 'ndk', v, 'shader-tools/windows-x86_64/spirv-val.exe'))]);
const layers = first([process.env.VK_LAYER_PATH, path.join(sdk, 'emulator/lib64/vulkan/layers')].map(p => p && path.join(p, 'VkLayer_khronos_validation.json')));

// 1. Shaders.
console.log(ok(process.execPath, [path.join(__dirname, 'build_shaders.js'), kon]).trim());
const modules = fs.readdirSync(path.join(__dirname, 'shaders')).concat(fs.readdirSync(path.join(__dirname, 'rt'))).filter(n => /_(comp|vert|frag)\.kon$/.test(n))
    .map(n => path.join(out, n.replace(/\.kon$/, '.spv')));
if (spirvVal) {
    for (const m of modules) ok(spirvVal, ['--target-env', 'vulkan1.2', m]);
    console.log(`spirv-val: ${modules.length} modules valid: PASS`);
} else console.log('spirv-val: not found, not run');

// 2. The check program, both ways.
const demo = 'v2/engine/render_ng/engine_demo.kon';
const tasks = ['scoped_thread.c', 'scoped_channel.c', 'task_scope.c'].map(f => path.join(root, 'v2/runtime', f));
ok(kon, ['build', path.join(root, demo), '-o', exe('engine_demo'), '--release', '--link', path.join(root, 'v2/gpu/vulkan-1.def'), path.join(root, 'v2/lib/sys.c'), ...tasks]);
const frames = path.join(out, 'engine_frames.txt');
fs.rmSync(frames, { force: true });
for (const [name, extra] of ways) {
    const o = ok(exe('engine_demo'), [], extra);
    if (o.includes('ENGINE_SKIPPED')) {
        console.log('device checks: skipped (no Vulkan device)');
        process.exit(0);
    }
    assert.match(o, /ENGINE CHECK: PASS/, o);
    assert.ok(!extra.KON_FORCE_RASTER || o.includes('raster alone'), o);
    console.log(`engine_demo, ${name}:\n` + indent(o));
}

// 3. The validation layer.
if (layers) {
    const on = { VK_LAYER_PATH: path.dirname(layers), VK_INSTANCE_LAYERS: 'VK_LAYER_KHRONOS_validation' };
    for (const [name, extra] of ways) {
        const o = ok(exe('engine_demo'), [], { ...extra, ...on });
        assert.match(o, /ENGINE CHECK: PASS/, o);
        assert.doesNotMatch(o, /VUID-|Validation (Error|Warning)/, o);
        console.log(`Khronos validation layer: engine_demo, ${name}, ran without a message: PASS`);
    }
} else console.log('Khronos validation layer: not found, not run');

// 4. Accounting and ASan.
const tools = path.join(root, 'benchmarks/v3/core/tools');
for (const [name, extra] of ways) {
    const allocs = [10, 40].map(n => {
        fs.writeFileSync(frames, String(n));
        const a = ok(process.execPath, [path.join(tools, 'acct_run.js'), emitter, clang, demo], extra);
        const m = /exit 0 .*allocs=(\d+) frees=(\d+) live_blocks=(\d+)/.exec(a);
        assert.ok(m, a);
        assert.equal(m[3], '0', a);
        return Number(m[1]);
    });
    assert.equal(allocs[0], allocs[1], `${name}: allocations differ between 10 and 40 frames: ${allocs}`);
    console.log(`acct_run engine_demo, ${name}: live_blocks=0; ${allocs[0]} allocations for 10 and for 40 frames (none per frame): PASS`);
}
fs.writeFileSync(frames, '4');
for (const [name, extra] of ways) {
    assert.match(ok(process.execPath, [path.join(tools, 'asan_run.js'), emitter, clang, demo], extra), /1 passed, 0 failed/);
    console.log(`asan_run engine_demo, ${name}: PASS`);
}
fs.rmSync(frames, { force: true });

// 5. The starter game.
const game = 'target/render_ng/starter_check';
const host = path.join(root, 'target/konengine/KonLive.exe');
ok(process.execPath, [path.join(root, 'v2/engine/build_live.js'), kon, clang]);
const rules = path.join(root, game, 'rules.kon');
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
    for (const [name, extra] of ways) {
        fs.rmSync(path.join(root, game), { recursive: true, force: true });
        ok(process.execPath, ['v2/engine/new_game.js', 'starter_check', '--template', 'starter_rtx', '--into', game, '--test']);
        const kind = extra.KON_FORCE_RASTER ? 'Vulkan raster live session' : 'Vulkan RTX live session';
        const rehearsed = ok(host, [game, '--rehearse', '30'], extra);
        assert.ok(rehearsed.includes(kind) && /rehearsal: state saved and loaded again/.test(rehearsed) && /rehearsal: 30 frames/.test(rehearsed), rehearsed);
        // Live: edited while it runs.
        let said = '';
        let ended = null;
        const stop = path.join(root, 'target/konengine/games/starter_check/stop');
        fs.rmSync(stop, { force: true });
        fs.rmSync(path.join(root, 'target/konengine/starter_rtx.save'), { force: true });
        const live = spawn(host, [game, '--hidden'], { cwd: root, env: { ...env, ...extra }, windowsHide: true });
        for (const stream of [live.stdout, live.stderr]) stream.on('data', d => { said += d; });
        live.on('exit', code => { ended = code; });
        const until = async (wanted, what) => {
            for (let i = 0; i < 3600; ++i) {
                const found = wanted.exec(said);
                if (found) return found;
                if (ended !== null) break;
                await wait(50);
            }
            live.kill();
            assert.fail(`${name}, ${what}: ${wanted} not seen\n${said}`);
        };
        await until(new RegExp(kind), 'start');
        await wait(2500);
        const text = fs.readFileSync(rules, 'utf8');
        assert.ok(text.includes('pub const RULES: u64 = 1'));
        fs.writeFileSync(rules, text.replace('pub const RULES: u64 = 1', 'pub const RULES: u64 = 2'));
        await until(/hot-reloaded in place on live Vulkan \w+ window! score=\d+, rules=2/, 'hot reload');
        await wait(1500);
        fs.writeFileSync(stop, '');
        for (let i = 0; i < 400 && ended === null; ++i) await wait(50);
        assert.equal(ended, 0, said);
        assert.doesNotMatch(said, /not built|RT_SKIPPED/, said);
        console.log(`starter_rtx, ${name}: 30 frames rehearsed; edited while running and swapped in place: PASS`);
    }
    fs.rmSync(path.join(root, game), { recursive: true, force: true });
    console.log('KonRender engine: ALL CHECKS PASSED');
})().catch(e => {
    console.error(e.message || e);
    process.exit(1);
});
