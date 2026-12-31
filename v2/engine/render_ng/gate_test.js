'use strict';
// KonRender in the common gate (row `konrender`): what compiles, and what runs without a window. From 22 to 24 December 2026 no
// program of KonRender compiled, because two declarations of one Vulkan call differed, and nothing said so.
//  1. Every shader builds and passes Kon's own check of SPIR-V, and Khronos spirv-val when it is found.
//  2. Every program in this folder builds, and a new game from the starter_rtx template is checked.
//  3. On the CPU: environment maps, scene building, rays by plain computing, and that reading a watched file again takes no new memory (sys_test).
//  4. On a Vulkan device, into images: graph, meshlets, light probes, lake, post effects, characters and mirrors, each program
//     with its own checks, under the Khronos validation layer when it is found: no message.
// Not here: anything in a window (rtx_arena, aaa_showcase, walk_demo, m2_window, the lake and a running game are built, not run),
// golden pictures and times (test.js), the longer fidelity and path tracing checks (fidelity_test.js, aaa_test.js), allocations
// per frame and ASan. Without a device part 4 is reported as skipped, without ray queries most of it is.
//
// --plant is for the gate's control: the tree with one old mistake.
//   signature  a second declaration of a Vulkan call that differs: nothing compiles (found without a device)
//   buffer     the reflections keep a buffer that loading a character freed: only the validation layer sees it
// usage: node v2/engine/render_ng/gate_test.js KON CLANG [--plant nothing|signature|buffer]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, word, plant = 'nothing'] = process.argv.slice(2);
assert.ok(konArg && clangArg && (!word || word === '--plant'), 'usage: node v2/engine/render_ng/gate_test.js KON CLANG [--plant nothing|signature|buffer]');
const kon = path.resolve(konArg), clang = path.resolve(clangArg);
const out = path.join(root, 'target/render_ng');
const work = path.join(root, 'target/render_ng-gate');
fs.rmSync(work, { recursive: true, force: true });
for (const folder of [path.join(out, 'shots'), work]) fs.mkdirSync(folder, { recursive: true });
const env = { ...process.env, KON: kon, KON_CC: clang, KON_FORCE_RASTER: '0' };
const exe = name => path.join(work, name + (process.platform === 'win32' ? '.exe' : ''));

const PLANTS = {
    signature: ['v2/gpu/vk_compute.kon', /func vkCmdResetQueryPool\(command: u64, pool: u64, first: u32, count: u32\)/, 'func vkCmdResetQueryPool(command: u64, pool: u64, first: i32, count: i32)'],
    buffer: ['v2/engine/render_ng/renderer.kon', /var reflect_slots = slots\.clone\(\)\s+if r\.probe_steps\.length != 3 \{/, 'var reflect_slots = slots.clone()\n    if false {'],
};
if (plant !== 'nothing') {
    assert.ok(PLANTS[plant], `no plant named ${plant}`);
    const [file, from, to] = PLANTS[plant];
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    if (text.match(new RegExp(from, 'g'))?.length !== 1) {
        // Success, so that the gate says that this control catches nothing.
        console.log(`${file} no longer has what the plant changes: NOTHING PLANTED`);
        process.exit(0);
    }
    const other = path.join(work, 'planted.kon');
    fs.writeFileSync(other, text.replace(from, to));
    env.KON_SOURCE_OVERLAY = `${path.join(root, file)}|${other}`;
}

function start(bin, args, more = {}) {
    return new Promise((done, failed) => {
        const child = spawn(bin, args, { cwd: root, env: { ...env, ...more }, windowsHide: true, timeout: 280000 });
        let output = '';
        for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output += data; });
        child.on('error', failed);
        child.on('close', status => done({ status, output: output.replaceAll('\r', '') }));
    });
}
async function run(bin, args, more) {
    const r = await start(bin, args, more);
    assert.equal(r.status, 0, `${path.basename(bin)} ${args.join(' ')}: exit ${r.status}\n${r.output.slice(-6000)}`);
    return r.output;
}
// Three at a time (or KON_TEST_LANES): other work shares the machine.
async function each(items, task) {
    const queue = [...items];
    await Promise.all(Array.from({ length: Number(process.env.KON_TEST_LANES || 3) }, async () => { while (queue.length) await task(queue.shift()); }));
}
const began = Date.now();
const say = text => console.log(`${text} (${Math.round((Date.now() - began) / 1000)} s)`);

const sdk = process.env.ANDROID_HOME || (process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android/Sdk')) || '';
const first = paths => paths.find(p => p && fs.existsSync(p)) || null;
const ndks = fs.existsSync(path.join(sdk, 'ndk')) ? fs.readdirSync(path.join(sdk, 'ndk')).sort().reverse() : [];
const spirvVal = first([process.env.SPIRV_VAL, ...ndks.map(v => path.join(sdk, 'ndk', v, 'shader-tools/windows-x86_64/spirv-val.exe'))]);
const layers = first([process.env.VK_LAYER_PATH, path.join(sdk, 'emulator/lib64/vulkan/layers')].map(p => p && path.join(p, 'VkLayer_khronos_validation.json')));

const links = ['--link', 'v2/gpu/vulkan-1.def', 'v2/lib/sys.c', 'v2/runtime/scoped_thread.c', 'v2/runtime/scoped_channel.c', 'v2/runtime/task_scope.c',
    ...(process.platform === 'win32' ? ['-luser32'] : [])];
const build = (source, name) => run(kon, ['build', source, '-o', exe(name), '--kon-opt', ...links]);

// A shader of Kon has to give a colour, also in the pass of the shadows, which has none (shadow_clear_frag.kon): said once for its pipeline, no fault. The tenth time a line says between that it is the last.
const heard = output => output.replace(/Validation Warning: \[ Undefined-Value-ShaderOutputNotConsumed \][^\n]*\n(?:\(Warning - This VUID has now been reported 10 times[^\n]*\n)?[^\n]*there is no VkSubpassDescription::pColorAttachments\[0\][^\n]*/g, '');

// What runs on a device: the program, what it says when all is well, and what it says when the device cannot.
const DEVICE = [
    ['graph_test', /PASS/], ['meshlets_test', /meshlets PASS/], ['ddgi_test', /DDGI PASS/], ['rt_water_test', /rt_water PASS/], ['pro_test', /PRO PASS/], ['decals_test', /decals test passed/], ['lut_test', /lut test passed/], ['after_test', /after test passed/],
    ['grain_test', /grain test passed/], ['within_test', /within test passed/], ['stands_test', /stands test passed/], ['weather_test', /weather test passed/], ['warps_test', /warps test passed/], ['films_test', /films test passed/], ['look_test', /look test passed/], ['panel_test', /panel test passed/], ['stuffs_test', /stuffs test passed/], ['swarm_test', /swarm test passed/], ['cull_test', /cull test passed/], ['lamps_test', /lamps test passed/], ['tree_test', /tree test passed/], ['dense_test', /dense test passed/], ['gather_test', /gather test passed/], ['sharp_test', /sharp test passed/], ['raise_test', /raise test passed/], ['kept_test', /kept test passed/], ['early_test', /PASS: programs ahead of time/], ['open_test', /open test passed/], ['panes_test', /panes test passed/], ['gloss_test', /gloss test passed/], ['limbs_test', /limbs test passed/], ['vast_test', /vast test passed/],
    ['material_test', /material test passed/], ['land_test', /land test passed/], ['water_test', /water test passed/], ['spray_test', /spray test passed/], ['blaze_test', /blaze test passed/], ['clouds_test', /clouds test passed/], ['cloths_test', /cloths test passed/], ['loose_test', /loose test passed/], ['strands_test', /strands test passed/], ['ruins_test', /ruins test passed/], ['matters_test', /matters test passed/], ['yards_test', /yards test passed/], ['mist_test', /mist test passed/], ['vsm_test', /shadow test passed/], ['words_test', /words test passed/],
    ['m3_demo', /M3 CHECK: PASS/], ['engine_demo', /ENGINE CHECK: PASS/], ['engine_demo', /ENGINE CHECK: PASS/, { KON_FORCE_RASTER: '1' }],
];

async function main() {
    // 1.
    const shaders = [];
    for (const [folder, wanted] of [['shaders', /\.kon$/], ['m1', /^m1_(vert|frag|comp)\.kon$/], ['rt', /_(comp|vert|frag)\.kon$/]])
        for (const name of fs.readdirSync(path.join(__dirname, folder))) if (wanted.test(name)) shaders.push(path.join(__dirname, folder, name));
    assert.ok(shaders.length > 90, `only ${shaders.length} shaders found`);
    const module = source => path.join(out, path.basename(source, '.kon') + '.spv');
    await each(shaders, source => run(kon, ['build', source, '--target', 'spirv', '-o', module(source)]));
    await run(kon, ['build', 'v2/gpu/examples/check_spirv.kon', '-o', exe('check_spirv'), '--link', 'v2/lib/sys.c']);
    const checked = await run(exe('check_spirv'), shaders.map(module));
    assert.equal((checked.match(/: ok SPIR-V 1\.\d/g) || []).length, shaders.length, checked);
    if (spirvVal) await each(shaders, source => run(spirvVal, ['--target-env', 'vulkan1.2', module(source)]));
    say(`shaders: ${shaders.length} built and checked, spirv-val ${spirvVal ? 'accepts them all' : 'not found, NOT RUN'}: PASS`);

    // 2.
    const programs = fs.readdirSync(__dirname).filter(n => n.endsWith('.kon') && /^(pub )?func main\(/m.test(fs.readFileSync(path.join(__dirname, n), 'utf8'))).map(n => n.slice(0, -4));
    assert.ok(programs.length > 20, `only ${programs.length} programs found`);
    await each(programs, async name => {
        // An Android program: read, not built.
        if (name.startsWith('android_')) await run(kon, ['check', path.join(__dirname, name + '.kon')]);
        else await build(path.join(__dirname, name + '.kon'), name);
    });
    await run(kon, ['check', 'v2/engine/templates/starter_rtx/game.kon']);
    // The table and the level editor as a library that is changed while it runs: their state has to outlive the change.
    if (process.platform === 'win32') for (const name of ['material_table', 'level_editor'])
        await run(kon, ['build', `v2/games/${name}/game.kon`, '--hot-reload', '--kon-opt', '-o', path.join(out, `hot_${name}.dll`), '--link', 'v2/engine/live_channel.def', 'v2/gpu/vulkan-1.def', '-lwinmm', '-luser32', '-lgdi32']);
    say(`programs: ${programs.length} built, and the starter_rtx template checked: PASS`);

    // 3.
    await run(kon, ['build', 'v2/lib/sys_test.kon', '-o', exe('sys_test')]);
    await new Promise((done, failed) => {
        const child = spawn(exe('sys_test'), [], { cwd: work, windowsHide: true, timeout: 60000 });
        child.on('error', failed);
        child.on('close', status => status === 0 ? done() : failed(Error(`sys_test: check ${status} failed`)));
    });
    for (const [name, pass] of [['env_test', 'ENV CHECK: PASS'], ['extras_test', 'EXTRAS CHECK: PASS'], ['plain_test', 'PASS: plain rays'], ['fitting_test', 'PASS: the level']]) {
        const o = await run(exe(name), []);
        assert.ok(o.includes(pass), o);
    }
    await run(kon, ['build', 'v2/engine/konrender/pace_test.kon', '-o', exe('pace_test'), '--kon-opt']);
    assert.match(await run(exe('pace_test'), []), /pace test passed/);
    // Levels: their text, their shapes, the handles of the editor and walking in one.
    for (const [name, pass] of [['level_test', 'PASS: levels'], ['stand_test', 'PASS: stand'], ['handles_test', 'PASS: handles'], ['play_test', 'PASS: play'], ['pad_test', 'PASS: pad'], ['lives_test', 'PASS: scripts'], ['models_test', 'PASS: models and scenes']]) {
        await run(kon, ['build', `v2/engine/level/${name}.kon`, '-o', exe(name), '--kon-opt']);
        // (Scripts are made by the compiler that is judged.)
        const o = await run(exe(name), [kon]);
        assert.ok(o.includes(pass), o);
    }
    for (const one of ['level_game.kon', 'yard/run.kon']) await run(kon, ['check', `docs/guide/examples/${one}`]);
    say('on the CPU: levels, environment maps, scene building, files read again, the level that finds itself: PASS');

    // 4.
    const on = layers ? { VK_LAYER_PATH: path.dirname(layers), VK_INSTANCE_LAYERS: 'VK_LAYER_KHRONOS_validation' } : {};
    // Ten timed frames instead of 120, and no pictures.
    fs.writeFileSync(path.join(out, 'engine_frames.txt'), '10');
    let ran = 0;
    for (const [name, pass, more = {}] of DEVICE) {
        const title = name + (more.KON_FORCE_RASTER ? ' without ray queries' : '');
        const o = await run(exe(name), [], { ...on, ...more });
        if (/SKIPPED/.test(o)) {
            say(`${title}: SKIPPED, ${/SKIPPED *(.*)/.exec(o)[1] || 'no device'}`);
            continue;
        }
        assert.match(o, pass, o);
        assert.doesNotMatch(heard(o), /VUID-|Validation (Error|Warning)|VK_ERROR_LAYER_NOT_PRESENT/, `${title}: the validation layer speaks\n${o.slice(0, 4000)}`);
        ran++;
        say(`${title}: PASS`);
    }
    // The scenes that Kon Hub opens, each in a hidden window (its steps are the live host's).
    const live = (name, more = []) => run(kon, ['build', `v2/${name}.kon`, '-o', path.join(work, path.basename(name)) + (more.length ? '.dll' : '.exe'), '--kon-opt', ...more, ...(more.length ? [] :
        ['--link', 'v2/engine/live_channel.def', 'v2/gpu/vulkan-1.def', '-lwinmm', '-luser32', '-lgdi32'])]);
    if (process.platform === 'win32') {
        await live('engine/live_channel', ['--shared']);
        await live('engine/konrender/auto_test');
        const auto = await start(exe('auto_test'), [], on);
        assert.match(auto.output, /auto test passed|SKIPPED/, auto.output);
        say('the level of an app of konrender.kon that finds itself: PASS');
        for (const [game, args] of [['forest_pond', ['--quick']], ['material_table', []], ['level_editor', []]]) {
            await live(`games/${game}/window_test`);
            const r = await start(exe('window_test'), args, on);
            if (r.status === 2) { say(`${game}: SKIPPED, ${r.output.trim()}`); continue; }
            assert.equal(r.status, 0, r.output);
            assert.match(r.output, /^PASS: /m, r.output);
            assert.doesNotMatch(heard(r.output), /VUID-|Validation (Error|Warning)/, `${game}: the validation layer speaks\n${r.output.slice(0, 4000)}`);
            say(`${game}: PASS`);
        }
    }
    say(`on the device: ${ran} of ${DEVICE.length} programs ran${layers ? ' and the validation layer said nothing' : '; validation layer not found, NOT RUN'}`);
}
main().then(() => fs.rmSync(work, { recursive: true, force: true })).finally(() => fs.rmSync(path.join(out, 'engine_frames.txt'), { force: true })).catch(error => {
    console.error(error.message || error);
    process.exit(1);
});
