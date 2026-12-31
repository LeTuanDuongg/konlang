'use strict';

// node v2/compiler/tests/j1_mcp.js KON CLANG
// Verifies J1 built-in `kon mcp` stdio JSON-RPC 2.0 server across all tools and error handling, and the AI-native
// studio tools on a game made by `kon new --game3d` (needs std/play_host.kon and std/templates beside KON).
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../../..');
const kon = path.resolve(process.argv[2]);
const clang = path.resolve(process.argv[3]);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-j1-mcp-'));
const env = { ...process.env, KON_CC: clang };

class McpClient {
    constructor() {
        this.proc = spawn(kon, ['mcp'], { cwd: root, env });
        this.buf = '';
        this.pending = new Map();
        this.nextId = 1;
        this.proc.stdout.on('data', chunk => {
            this.buf += chunk.toString('utf8');
            while (true) {
                const nl = this.buf.indexOf('\n');
                if (nl === -1) break;
                const line = this.buf.slice(0, nl).trim();
                this.buf = this.buf.slice(nl + 1);
                if (!line) continue;
                const msg = JSON.parse(line);
                if (msg.id !== undefined && this.pending.has(msg.id)) {
                    const { resolve } = this.pending.get(msg.id);
                    this.pending.delete(msg.id);
                    resolve(msg);
                }
            }
        });
    }
    request(method, params, timeout = 20000) {
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(new Error(`MCP timeout waiting for ${method}`)), timeout);
            this.pending.set(id, {
                resolve: msg => {
                    clearTimeout(t);
                    resolve(msg);
                },
            });
            this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
        });
    }
    async close() {
        this.proc.stdin.end();
        await new Promise(r => this.proc.once('exit', r));
    }
}

(async () => {
    const mcp = new McpClient();
    try {
        // 1. initialize + tools/list
        const init = await mcp.request('initialize', {});
        assert.equal(init.result.serverInfo.name, 'kon-mcp');
        const list = await mcp.request('tools/list', {});
        const names = list.result.tools.map(t => t.name);
        for (const reqTool of [
            'kon_check_overlay',
            'kon_borrow_trace',
            'kon_symbol_info',
            'kon_hot_reload_build',
            'kon_profile_hotspots',
            'kon_tweak_list',
            'kon_tweak_set',
            'kon_trace_failure',
            'kon_snapshot_diff',
        ]) {
            assert.ok(names.includes(reqTool), `missing tool ${reqTool}`);
        }

        // 2. kon_check_overlay (failing move + passing clean overlay)
        const fakePath = path.join(work, 'overlay.kon');
        const badSrc = 'func eat(s: String) {}\nfunc main(): i32 {\n    let s = String("x")\n    eat(take s)\n    eat(take s)\n    return 0\n}\n';
        const chkBad = await mcp.request('tools/call', {
            name: 'kon_check_overlay',
            arguments: { path: fakePath, source: badSrc },
        });
        const badReport = JSON.parse(chkBad.result.content[0].text);
        assert.equal(badReport.ok, false);
        assert.equal(badReport.diagnostics[0].code, 'K2-OWN-001');
        assert.ok(badReport.diagnostics[0].hint.length > 0);

        const goodSrc = '/// Greets the caller.\nfunc greet(n: i64): i64 {\n    return n + 1\n}\nfunc main(): i32 {\n    let x = greet(41)\n    return 0\n}\n';
        const chkGood = await mcp.request('tools/call', {
            name: 'kon_check_overlay',
            arguments: { path: fakePath, source: goodSrc },
        });
        assert.equal(JSON.parse(chkGood.result.content[0].text).ok, true);

        // kon_patch_fn: a function and a method are replaced; a change that does not check is not written.
        const patchPath = path.join(work, 'patch.kon');
        const original = 'struct S {\n    n: i64\n    pub func get(view self): i64 { return self.n }\n}\n\n// keeps this comment\npub func get(): i64 { return 1 }\n\nfunc main(): i32 {\n    let s = S { n: get() }\n    print(s.get())\n    return 0\n}\n';
        fs.writeFileSync(patchPath, original);
        const patch = async (symbol, code, write) => JSON.parse((await mcp.request('tools/call', {
            name: 'kon_patch_fn', arguments: { path: patchPath, symbol, code, ...(write === undefined ? {} : { write }) },
        })).result.content[0].text);
        const wrong = await patch('get', 'pub func get(): i64 { return true }\n');
        assert.deepEqual([wrong.ok, wrong.written], [false, false]);
        assert.equal(wrong.check.diagnostics[0].code, 'K2-TYPE-002');
        const dry = await patch('get', 'pub func get(): i64 { return 2 }', false);
        assert.deepEqual([dry.ok, dry.written], [true, false]);
        assert.equal(fs.readFileSync(patchPath, 'utf8'), original);
        assert.equal((await patch('get', 'pub func get(): i64 {\n    return 3\n}\n')).written, true);
        assert.equal((await patch('S.get', 'pub func get(view self): i64 { return self.n * 2 }')).written, true);
        assert.equal(fs.readFileSync(patchPath, 'utf8'), original.replace('pub func get(): i64 { return 1 }', 'pub func get(): i64 {\n    return 3\n}').replace('return self.n }', 'return self.n * 2 }'));
        assert.match((await patch('absent', 'func absent() {}')).error, /no function/);

        // 3. kon_symbol_info (with /// doc comment!) + kon_borrow_trace
        const symRes = await mcp.request('tools/call', {
            name: 'kon_symbol_info',
            arguments: { path: fakePath, source: goodSrc, line: 6, column: 14 },
        });
        const sym = JSON.parse(symRes.result.content[0].text);
        assert.equal(sym.found, true);
        assert.equal(sym.name, 'greet');
        assert.match(sym.doc, /Greets the caller/);
        assert.equal(sym.definitionFile, undefined);
        // What another file declares is described from that file, and the file is named.
        fs.writeFileSync(path.join(work, 'greeter.kon'), '// One line more.\n\n/// Greets from afar.\npub func greet(n: i64): i64 {\n    return n + 1\n}\n');
        const usesOther = 'import "greeter.kon" as greeter\nfunc main(): i32 {\n    let x = greeter.greet(41)\n    return 0\n}\n';
        const far = JSON.parse((await mcp.request('tools/call', {
            name: 'kon_symbol_info',
            arguments: { path: fakePath, source: usesOther, line: 3, column: 22 },
        })).result.content[0].text);
        assert.equal(far.name, 'greet');
        assert.equal(far.definitionLine, 4);
        assert.match(far.definitionFile, /greeter\.kon$/);
        assert.match(far.doc, /Greets from afar/);

        const traceRes = await mcp.request('tools/call', {
            name: 'kon_borrow_trace',
            arguments: { path: fakePath, source: badSrc, line: 5, column: 14 },
        });
        const tr = JSON.parse(traceRes.result.content[0].text);
        assert.equal(tr.clean, false);

        // 4. kon_profile_hotspots
        const traceFile = path.join(work, 'trace.json');
        fs.writeFileSync(
            traceFile,
            JSON.stringify({
                traceEvents: [
                    { ph: 'B', name: 'fast', tid: 1, ts: 10 },
                    { ph: 'E', name: 'fast', tid: 1, ts: 25, args: { allocs: 1, bytes: 64 } },
                    { ph: 'B', name: 'hot_kernel', tid: 1, ts: 30 },
                    { ph: 'E', name: 'hot_kernel', tid: 1, ts: 530, args: { allocs: 0, bytes: 0 } },
                ],
            })
        );
        const profRes = await mcp.request('tools/call', {
            name: 'kon_profile_hotspots',
            arguments: { tracePath: traceFile, limit: 2 },
        });
        const prof = JSON.parse(profRes.result.content[0].text);
        assert.equal(prof.hotspots[0].name, 'hot_kernel');
        assert.equal(prof.hotspots[0].micros, 500);

        // 5. kon_tweak_list + kon_tweak_set (valid + out-of-range refusal + unknown refusal)
        const tweakSrc = '@tweak(0.5, 2.0)\nconst SPEED: f64 = 1.0\n';
        const twList = await mcp.request('tools/call', {
            name: 'kon_tweak_list',
            arguments: { path: fakePath, source: tweakSrc },
        });
        const tw = JSON.parse(twList.result.content[0].text);
        assert.equal(tw.tweaks.length, 1);
        assert.equal(tw.tweaks[0].name, 'SPEED');
        const twOk = await mcp.request('tools/call', {
            name: 'kon_tweak_set',
            arguments: { name: 'SPEED', value: 1.5 },
        });
        assert.equal(twOk.result.isError, false);
        const twOob = await mcp.request('tools/call', {
            name: 'kon_tweak_set',
            arguments: { name: 'SPEED', value: 9.9 },
        });
        assert.equal(twOob.result.isError, true);

        // 6. kon_trace_failure + kon_snapshot_diff + unknown method error
        const failRep = path.join(work, 'fail.json');
        fs.writeFileSync(failRep, JSON.stringify({ events: 64, lastTrap: 'bounds' }));
        const failRes = await mcp.request('tools/call', {
            name: 'kon_trace_failure',
            arguments: { reportPath: failRep },
        });
        assert.equal(JSON.parse(failRes.result.content[0].text).lastTrap, 'bounds');

        const snapRep = path.join(work, 'snap.json');
        fs.writeFileSync(snapRep, JSON.stringify({ differingPixels: 3, maxDelta: 12 }));
        const snapRes = await mcp.request('tools/call', {
            name: 'kon_snapshot_diff',
            arguments: { reportPath: snapRep },
        });
        assert.equal(JSON.parse(snapRes.result.content[0].text).differingPixels, 3);

        const unk = await mcp.request('nonexistent/method', {});
        assert.equal(unk.error.code, -32601);

        // 7. AI-native studio: every tool lists an input schema; a game made by `kon new --game3d` is overviewed,
        //    started headless, stepped with input, inspected, photographed, tweaked live, reloaded with a code change
        //    (state kept, pixels changed), refused a broken build while it kept running, verified and stopped.
        const studioTools = ['kon_project_overview', 'kon_game_start', 'kon_game_step', 'kon_game_screenshot',
            'kon_game_inspect', 'kon_sense', 'kon_game_tweak_live', 'kon_game_reload', 'kon_game_stop', 'kon_contract_verify'];
        for (const t of studioTools) assert.ok(names.includes(t), `missing tool ${t}`);
        for (const t of list.result.tools) assert.equal(t.inputSchema.type, 'object', `${t.name} schema`);
        assert.ok(list.result.tools.find(t => t.name === 'kon_game_step').inputSchema.properties.inputs.items.properties.moveX);
        const prompts = await mcp.request('prompts/list', {});
        assert.equal(prompts.result.prompts[0].name, 'kon_game_loop');
        const guide = await mcp.request('resources/read', { uri: 'kon://studio/guide' });
        assert.match(guide.result.contents[0].text, /kon_game_reload/);

        const gameDir = path.join(work, 'studio');
        const made = spawnSync(kon, ['new', gameDir, '--game3d'], { cwd: root, env, encoding: 'utf8' });
        assert.equal(made.status, 0, made.stdout + made.stderr);
        for (const f of ['kon.toml', 'kon.ai.json', 'src/game.kon', 'src/main.kon', 'src/game_test.kon']) {
            assert.ok(fs.existsSync(path.join(gameDir, f)), `kon new made no ${f}`);
        }
        const tool = async (name, args) => {
            const begun = Date.now();
            const res = await mcp.request('tools/call', { name, arguments: args }, 180000);
            const body = JSON.parse(res.result.content[0].text);
            body.__ms = Date.now() - begun;
            body.__isError = res.result.isError;
            body.__content = res.result.content;
            return body;
        };
        const overview = await tool('kon_project_overview', { project: gameDir });
        assert.equal(overview.ok, true);
        assert.deepEqual(Object.values(overview.gameContract), [true, true, true, true, true, true]);
        const gameModule = overview.modules.find(m => m.path.endsWith('game.kon'));
        assert.deepEqual(gameModule.tweaks.map(t => t.name), ['speed', 'sky']);
        assert.equal(overview.manifest.template, 'game3d');
        assert.ok(Array.isArray(overview.capabilities.reached));

        const started = await tool('kon_game_start', { project: gameDir, mode: 'headless' });
        assert.equal(started.ok, true, JSON.stringify(started));
        assert.ok(started.pid > 0);
        const session = started.session;
        const before = await tool('kon_game_inspect', { session });
        const runner0 = before.entities.find(e => e.kind === 1);
        const stepped = await tool('kon_game_step', { session, inputs: [{ repeat: 30, moveX: 1 }, { repeat: 10, jump: true }] });
        assert.equal(stepped.tick, 40);
        assert.equal(stepped.allocsPerFrame, 0);
        assert.ok(stepped.checkpointChecksum > 0);
        const after = await tool('kon_game_inspect', { session });
        const runner1 = after.entities.find(e => e.kind === 1);
        assert.ok(runner1.x > runner0.x + 1, `runner did not move: ${runner0.x} -> ${runner1.x}`);
        assert.ok(after.tweaks.find(t => t.name === 'speed' && t.min === 1 && t.max === 12));

        const shot1 = await tool('kon_game_screenshot', { session });
        assert.equal(shot1.width, 320);
        assert.equal(shot1.height, 180);
        assert.ok(shot1.nonBlackPct > 50);
        assert.equal(shot1.histogram.length, 8);
        const image = shot1.__content.find(c => c.type === 'image');
        assert.ok(image && Buffer.from(image.data, 'base64').subarray(1, 4).toString() === 'PNG');
        assert.ok(fs.existsSync(path.resolve(root, shot1.path)) || fs.existsSync(shot1.path));

        const tw1 = await tool('kon_game_tweak_live', { session, name: 'sky', value: 1 });
        assert.equal(tw1.ok, true);
        const tw2 = await tool('kon_game_tweak_live', { session, name: 'sky', value: 7 });
        assert.equal(tw2.ok, false);
        assert.equal(tw2.__isError, true);
        const tw3 = await tool('kon_game_tweak_live', { session, name: 'nope', value: 1 });
        assert.equal(tw3.ok, false);

        const source = fs.readFileSync(path.join(gameDir, 'src/game.kon'), 'utf8');
        const reloaded = await tool('kon_game_reload', { session, source: source.replace('solid(240, 140, 40)', 'solid(40, 90, 250)') });
        assert.equal(reloaded.reloaded, true, JSON.stringify(reloaded));
        assert.equal(reloaded.preservedState, true);
        assert.equal(reloaded.tickAfter, 40);
        assert.equal(reloaded.checksumBefore, reloaded.checksumAfter);
        const shot2 = await tool('kon_game_screenshot', { session, image: false });
        assert.notEqual(shot2.pixelHash, shot1.pixelHash, 'pixels did not change after the reload and tweak');
        assert.ok(!shot2.__content.find(c => c.type === 'image'));

        const broken = await tool('kon_game_reload', { session, source: source.replace('game.tick += 1', 'game.tick += "one"') });
        assert.equal(broken.reloaded, false);
        assert.equal(broken.gameRunning, true);
        assert.equal(broken.tick, 40);
        assert.match(broken.compileErrors.diagnostics[0].code, /^K2-/);
        assert.ok(broken.compileErrors.diagnostics[0].line > 0);
        const still = await tool('kon_game_step', { session, ticks: 5 });
        assert.equal(still.tick, 45);
        fs.writeFileSync(path.join(gameDir, 'src/game.kon'), source);

        // Same inputs from a fresh session give the same checksum.
        const second = await tool('kon_game_start', { project: gameDir, mode: 'headless' });
        const replay = await tool('kon_game_step', { session: second.session, inputs: [{ repeat: 30, moveX: 1 }, { repeat: 10, jump: true }] });
        assert.equal(replay.checkpointChecksum, stepped.checkpointChecksum);
        await tool('kon_game_stop', { session: second.session });

        const verified = await tool('kon_contract_verify', { project: gameDir });
        assert.equal(verified.ok, true, JSON.stringify(verified));
        assert.equal(verified.leak.allocsPerFrame, 0);
        assert.equal(verified.leak.liveBlocksAfterClose, 0);
        const stopped = await tool('kon_game_stop', { session });
        assert.equal(stopped.ok, true);
        assert.equal(stopped.tick, 45);
        const missing = await tool('kon_game_inspect', {});
        assert.equal(missing.ok, false);
        assert.equal(missing.__isError, true);
        console.log(`J1 studio: PASS (18 tools with schemas; start ${started.__ms} ms, step ${stepped.__ms} ms, ` +
            `screenshot ${shot1.__ms} ms, reload ${reloaded.__ms} ms (compile ${reloaded.compileMs} ms, swap ` +
            `${Math.round(reloaded.swapMs)} ms), broken reload kept the game, deterministic replay, contract verify)`);

        // 8. The same loop driven by a pure-Kon agent (v2/compiler/tests/ai_loop_driver.kon) through kon mcp --input.
        const driverExe = path.join(work, 'ai_loop_driver.exe');
        const builtDriver = spawnSync(kon, ['build', 'v2/compiler/tests/ai_loop_driver.kon', '-o', driverExe, '--link', 'v2/lib/sys.c'],
            { cwd: root, env, encoding: 'utf8' });
        assert.equal(builtDriver.status, 0, builtDriver.stdout + builtDriver.stderr);
        const loop = spawnSync(driverExe, [kon, path.join(work, 'loop')], { cwd: root, env, encoding: 'utf8', timeout: 300000 });
        const loopReport = JSON.parse(loop.stdout.slice(loop.stdout.indexOf('{"aiLoop"')));
        assert.equal(loop.status, 0, loop.stdout + loop.stderr);
        assert.equal(loopReport.aiLoop, 'PASS');
        console.log(`J1 ai loop driver: PASS (${loopReport.checks.length} checks, ${loopReport.timings.mcpCalls} kon mcp runs, ` +
            `${loopReport.timings.totalMs} ms; reload compile ${loopReport.timings.reloadCompileMs} ms + swap ${loopReport.timings.reloadSwapMs} ms)`);

        // 9. A KonEngine GL game (v2/engine/templates/starter3d) through the same tools: KonLive in a hidden, paced window
        //    with scripted input, its own device.dll in target/konengine/mcp. KON_J1_SKIP_ENGINE=1 skips it (no GPU).
        if (!process.env.KON_J1_SKIP_ENGINE) {
            const engineWork = fs.mkdtempSync(path.join(root, 'target/j1-engine-'));
            const engineGame = path.join(engineWork, 'eng');
            fs.mkdirSync(engineGame);
            const templateDir = path.join(root, 'v2/engine/templates/starter3d');
            const posix = p => p.split(path.sep).join('/');
            const toEngine = posix(path.relative(engineGame, path.join(root, 'v2/engine'))) + '/';
            const toLib = posix(path.relative(engineGame, path.join(root, 'v2/lib'))) + '/';
            for (const file of fs.readdirSync(templateDir)) {
                let body = fs.readFileSync(path.join(templateDir, file), 'utf8');
                if (file.endsWith('.kon')) {
                    body = body.replace(/"(\.\.\/\.\.\/\.\.\/lib\/|\.\.\/\.\.\/)/g, (whole, prefix) => '"' + (prefix.includes('lib/') ? toLib : toEngine));
                    body = body.replaceAll('target/konengine/starter3d.save', 'target/konengine/j1-eng.save');
                }
                fs.writeFileSync(path.join(engineGame, file), body.replaceAll('GAME_NAME', 'eng'));
            }
            const gameRel = posix(path.relative(root, engineGame));
            const engOverview = await tool('kon_project_overview', { project: gameRel });
            assert.deepEqual(Object.values(engOverview.gameContract), [true, true, true, true, true, true]);
            const engStart = await tool('kon_game_start', { project: gameRel });
            assert.equal(engStart.ok, true, JSON.stringify(engStart));
            assert.equal(engStart.mode, 'konengine');
            const engSession = engStart.session;
            try {
            const engBefore = await tool('kon_game_inspect', { session: engSession });
            const engStep = await tool('kon_game_step', { session: engSession, inputs: [{ repeat: 30, moveY: 1 }] });
            assert.equal(engStep.tick, 30);
            assert.ok(engStep.numbers.draws > 0 && engStep.numbers.meshPages >= 1, JSON.stringify(engStep.numbers));
            const engAfter = await tool('kon_game_inspect', { session: engSession });
            const engRunner0 = engBefore.entities.length ? engBefore.entities.find(e => e.kind === 1) : { x: 0, z: 0 };
            const engRunner1 = engAfter.entities.find(e => e.kind === 1);
            const moved = Math.hypot(engRunner1.x - engRunner0.x, engRunner1.z - engRunner0.z);
            assert.ok(moved > 2.5 && moved < 3.5, `the runner should run 6 units a second for 0.5 s: ${moved}`);
            assert.ok(engAfter.tweaks.find(t => t.name === 'RUN_SPEED' && t.min === 1 && t.max === 14));
            const engShot1 = await tool('kon_game_screenshot', { session: engSession });
            assert.ok(engShot1.width >= 320 && engShot1.nonBlackPct > 50, JSON.stringify(engShot1));
            const engImage = engShot1.__content.find(c => c.type === 'image');
            assert.ok(engImage && Buffer.from(engImage.data, 'base64').subarray(1, 4).toString() === 'PNG');
            assert.equal((await tool('kon_game_tweak_live', { session: engSession, name: 'RUN_SPEED', value: 12 })).ok, true);
            assert.equal((await tool('kon_game_tweak_live', { session: engSession, name: 'RUN_SPEED', value: 99 })).ok, false);
            const rulesFile = path.join(engineGame, 'rules.kon');
            const rules = fs.readFileSync(rulesFile, 'utf8');
            assert.ok(rules.includes('app.drawModel(edit a, w.hero, lit, w.x, w.y, w.z, w.facing, 1.0)'));
            fs.writeFileSync(rulesFile, rules.replace('app.drawModel(edit a, w.hero, lit, w.x, w.y, w.z, w.facing, 1.0)',
                'app.drawModel(edit a, w.hero, lit, w.x, w.y, w.z, w.facing, 2.5)'));
            const engReload = await tool('kon_game_reload', { session: engSession });
            assert.equal(engReload.reloaded, true, JSON.stringify(engReload));
            assert.equal(engReload.preservedState, true);
            assert.equal(engReload.tickAfter, 30);
            const engShot2 = await tool('kon_game_screenshot', { session: engSession, image: false });
            assert.notEqual(engShot2.pixelHash, engShot1.pixelHash, 'the bigger runner did not change the picture');
            fs.writeFileSync(rulesFile, rules.replace('w.score += 1', 'w.score += "one"'));
            const engBroken = await tool('kon_game_reload', { session: engSession });
            assert.equal(engBroken.reloaded, false);
            assert.equal(engBroken.gameRunning, true);
            assert.match(engBroken.compileErrors.diagnostics[0].path, /rules\.kon$/);
            const engStill = await tool('kon_game_step', { session: engSession, ticks: 5 });
            assert.equal(engStill.tick, 35);
            fs.writeFileSync(rulesFile, rules);
            console.log(`J1 KonEngine: PASS (starter3d in KonLive: start ${engStart.__ms} ms (host build ${engStart.hostBuildMs} ms), ` +
                `30 ticks ${engStep.__ms} ms, moved ${moved.toFixed(2)}, ${engStep.numbers.draws} draws, screenshot ` +
                `${engShot1.width}x${engShot1.height} ${engShot1.__ms} ms, reload ${engReload.__ms} ms (compile ${engReload.compileMs}, ` +
                `swap ${Math.round(engReload.swapMs)}), broken reload named rules.kon and kept the game)`);
            } finally {
                await tool('kon_game_stop', { session: engSession });
            }
            fs.rmSync(engineWork, { recursive: true, force: true });
        }

        console.log('J1 kon mcp: PASS (initialize, 9 tools, overlay check, borrow trace, symbol doc, profile hotspots, tweak bounds, failure/snapshot reports, error handling)');
    } finally {
        try { await mcp.close(); } catch {}
        fs.rmSync(work, { recursive: true, force: true });
    }
})().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
