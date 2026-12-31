'use strict';

// Track N — Kon Play end-to-end verification (N1 Play Host, N2 Live Inspector, N3 Recording & Rewind).
// Builds kon_play_shared.dll (engine_win32.c + play_channel.c), kon_play.exe, and three hot-reloadable
// game libraries (v1, v2 modified behavior, bad_layout incompatible ArenaState), then runs the full
// scripted N1+N2+N3 session in O0, --release, and real OpenGL 3.3 context (KON_ENGINE_GL=1).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const [compilerArg, clangArg] = process.argv.slice(2);
assert.ok(compilerArg && clangArg, 'usage: node v2/engine/kon_play_test.js <kon.exe> <clang.exe>');

const compiler = path.resolve(compilerArg);
const clang = path.resolve(clangArg);
const work = fs.mkdtempSync(path.join(root, 'target/kon-play-test-'));
const env = { ...process.env, KON_CC: clang };
delete env.KON_OWN_FILE;
delete env.KON_OWN_LIBRARY;

function run(bin, args, extraEnv) {
    const res = spawnSync(bin, args, {
        cwd: root,
        env: extraEnv ? { ...env, ...extraEnv } : env,
        encoding: 'utf8',
        timeout: 180000,
        windowsHide: true,
        maxBuffer: 32 << 20
    });
    if (res.status !== 0) {
        throw new Error(`${path.basename(bin)} ${args.join(' ')} failed (${res.status}):\n${res.stdout || ''}${res.stderr || ''}`);
    }
    return res.stdout || '';
}

// 1. Compile shared host/game DLL (kon_play_shared.dll + import lib) with strict warnings.
const sharedDll = path.join(work, 'kon_play_shared.dll');
const sharedImp = path.join(work, 'libkon_play_shared.dll.a');
run(clang, [
    '-std=c11', '-O2', '-Wall', '-Wextra', '-Werror',
    '-DKON_ENGINE_SHARED_BUILD', '-shared',
    path.join(root, 'v2/engine/engine_win32.c'),
    path.join(root, 'v2/engine/play_channel.c'),
    '-lopengl32', '-lgdi32', '-luser32',
    `-Wl,--out-implib,${sharedImp}`,
    '-o', sharedDll
]);
console.log('kon_play_shared.dll strict compile: PASS');

// Copy sample game variants into a subdirectory of v2/engine/ or temporary paths?
// Keep relative imports working by placing generated variant sources inside a temp folder at same depth
// or rewriting relative imports to absolute/root-relative paths.
const sampleSrc = fs.readFileSync(path.join(root, 'v2/engine/play_sample_game.kon'), 'utf8');
const engineDirRel = path.relative(work, path.join(root, 'v2/engine')).replace(/\\/g, '/');
const libDirRel = path.relative(work, path.join(root, 'v2/lib')).replace(/\\/g, '/');
function rebaseImports(src) {
    return src
        .replace(/import "renderer\.kon"/g, `import "${engineDirRel}/renderer.kon"`)
        .replace(/import "play_channel\.kon"/g, `import "${engineDirRel}/play_channel.kon"`)
        .replace(/import "\.\.\/lib\//g, `import "${libDirRel}/`);
}

const v1Text = rebaseImports(sampleSrc);
const v2Text = v1Text
    .replace(/func versionTag\(\): u32 \{\s*return 1 as u32\s*\}/, 'func versionTag(): u32 {\n    return 2 as u32\n}')
    .replace(/func strikeBonus\(\): i64 \{\s*return 1\s*\}/, 'func strikeBonus(): i64 {\n    return 7\n}');
const badText = v1Text
    .replace(/pub score: i64/, 'pub score: i64\n    pub extraLayoutBreaker: u64')
    .replace(/score: 0,/, 'score: 0,\n        extraLayoutBreaker: 42,');
assert.notEqual(v2Text, v1Text, 'v2 transform did not match formatted play_sample_game.kon');
assert.notEqual(badText, v1Text, 'bad_layout transform did not match formatted play_sample_game.kon');

const v1Src = path.join(work, 'game_v1.kon');
const v2Src = path.join(work, 'game_v2.kon');
const badSrc = path.join(work, 'game_bad_layout.kon');
fs.writeFileSync(v1Src, v1Text);
fs.writeFileSync(v2Src, v2Text);
fs.writeFileSync(badSrc, badText);

for (const [mode, flags] of [['O0', []], ['O2', ['--release']]]) {
    const modeDir = path.join(work, mode);
    fs.mkdirSync(modeDir, { recursive: true });
    fs.copyFileSync(sharedDll, path.join(modeDir, 'kon_play_shared.dll'));

    const hostExe = path.join(modeDir, 'kon_play.exe');
    const v1Dll = path.join(modeDir, 'game_v1.dll');
    const v2Dll = path.join(modeDir, 'game_v2.dll');
    const badDll = path.join(modeDir, 'game_bad.dll');
    const activeDll = path.join(modeDir, 'active_game.dll');

    run(compiler, [
        'build', 'v2/engine/kon_play.kon', '-o', hostExe, ...flags,
        '--link', 'v2/lib/hot_reload.c',
        '--link', 'v2/lib/tweak.c',
        '--link', 'v2/lib/sys.c',
        '--link', sharedImp
    ]);

    const gameLinks = ['--link', 'v2/lib/tweak.c', '--link', sharedImp];
    run(compiler, ['build', v1Src, '--hot-reload', '-o', v1Dll, ...flags, ...gameLinks]);
    run(compiler, ['build', v2Src, '--hot-reload', '-o', v2Dll, ...flags, ...gameLinks]);
    run(compiler, ['build', badSrc, '--hot-reload', '-o', badDll, ...flags, ...gameLinks]);

    const out = run(hostExe, [activeDll, '--verify', v1Dll, v2Dll, badDll]);
    assert.match(out, /N1\+N2 PASS:/, out);
    assert.match(out, /inspector\[after-n1-n2\]: tweaks=3 ecs_entities=3/, out);
    assert.match(out, /N3 PASS: rewind\(tick=2\) v1_replay=exact_match v2_first_divergence_tick=2/, out);
    console.log(`kon_play N1+N2+N3 (${mode}): PASS`);

    if (mode === 'O2') {
        const glOut = run(hostExe, [activeDll, '--verify', v1Dll, v2Dll, badDll], { KON_ENGINE_GL: '1' });
        assert.match(glOut, /N1\+N2 PASS:/);
        assert.match(glOut, /N3 PASS: rewind\(tick=2\) v1_replay=exact_match v2_first_divergence_tick=2/);
        console.log('kon_play N1+N2+N3 (O2 + Win32 OpenGL 3.3 context): PASS');
    }
}

fs.rmSync(work, { recursive: true, force: true });
console.log('Track N Kon Play verification: ALL CHECKS PASSED');
