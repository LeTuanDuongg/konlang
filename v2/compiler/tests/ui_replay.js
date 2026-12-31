'use strict';
// node v2/compiler/tests/ui_replay.js KON CLANG
// An agent's way through a game's menus with kon mcp: it reads the widget tree, clicks, types, drags and presses keys,
// finds faults put into the layout, and keeps the run as a replay whose state and widgets must come out the same, in a
// new process and in WebAssembly.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '../../..');
const [kon, clang] = process.argv.slice(2).map(file => path.resolve(file));
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/ui-test-'));
const at = (...parts) => path.join(work, ...parts);
const env = { ...process.env, KON_CC: clang };
const demo = path.join(__dirname, 'fixtures/ui_demo');
fs.cpSync(demo, at('demo'), { recursive: true });

function run(args, expected = 0) {
    const result = spawnSync(kon, args, { cwd: work, env, encoding: 'utf8', timeout: 180000, maxBuffer: 64 << 20, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, expected, `kon ${args.join(' ')}: ${result.stdout}${result.stderr}`);
    return result.stdout;
}
/** The report of a headless `kon play`: the line after "game built". */
const rehearse = (args, expected) => JSON.parse(run(['play', ...args], expected).split('\n').find(line => line.startsWith('{')));
let calls = 0;
/** One tool call in a server of its own: the session is a folder, so calls chain. */
function tool(name, given, failing = false) {
    const file = at('request.ndjson');
    fs.writeFileSync(file, `${JSON.stringify({ jsonrpc: '2.0', id: ++calls, method: 'tools/call', params: { name, arguments: given } })}\n`);
    const reply = JSON.parse(run(['mcp', '--input', file]));
    assert.equal(reply.result?.isError, failing, JSON.stringify(reply).slice(0, 1500));
    return JSON.parse(reply.result.content[0].text);
}

class Session {
    constructor(project) { this.session = tool('kon_game_start', { project }).session; }
    call(name, given = {}, failing = false) { return tool(name, { session: this.session, ...given }, failing); }
    tree() { return this.call('kon_ui_tree').widgets; }
    act(given, failing = false) { return this.call('kon_ui_act', given, failing); }
    step(ticks, input = {}) { return this.call('kon_game_step', { inputs: [{ repeat: ticks, ...input }] }); }
    stop() { this.call('kon_game_stop'); }
}
const find = (widgets, label, kind) => {
    const found = widgets.filter(item => item.label === label && (!kind || item.kind === kind));
    assert.equal(found.length, 1, `${label}: ${JSON.stringify(widgets.map(item => [item.kind, item.label]))}`);
    return found[0];
};
const labels = widgets => widgets.map(item => item.label);

async function main() {
    run(['build', path.join(root, 'v2/lib/ui_widgets_test.kon'), '-o', at('widgets.exe')]);
    assert.equal(spawnSync(at('widgets.exe')).status, 0);
    run(['build', path.join(root, 'v2/lib/ui_tree_test.kon'), '-o', at('tree.exe')]);
    const unit = spawnSync(at('tree.exe'), { encoding: 'utf8' });
    assert.equal(unit.status, 0, unit.stdout + unit.stderr);

    const list = JSON.parse(run(['mcp', '--input', (fs.writeFileSync(at('list.ndjson'), '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n'), at('list.ndjson'))])).result.tools;
    for (const name of ['kon_ui_tree', 'kon_ui_act', 'kon_ui_assert_layout', 'kon_replay_save', 'kon_replay_verify']) assert(list.some(item => item.name === name), name);

    const game = new Session(at('demo'));
    assert.match(game.call('kon_ui_tree', {}, true).error, /shows no widgets/, 'before the first step there is no frame');
    game.step(1);

    // ---- The tree ----
    const menu = game.tree();
    assert.deepEqual(menu.map(item => [item.kind, item.label]), [['window', 'Main menu'], ['label', 'A small demo'], ['button', 'Play'], ['button', 'Settings']]);
    const [window_, , play] = menu;
    assert.deepEqual([window_.x, window_.y, window_.w, window_.h], [80, 50, 160, 140]);
    assert.equal(play.parent, window_.id);
    assert.deepEqual([play.visible, play.enabled, play.focused, play.clipped, play.overlapped, play.clickable], [true, true, false, false, false, true]);
    assert.equal(game.call('kon_ui_assert_layout').clean, true);

    // ---- Through the settings ----
    let after = game.act({ label: 'Settings' });
    assert(labels(after.widgets).includes('Music'), 'a click opens the settings');
    assert.equal(find(after.widgets, 'Volume').value, 0.5);
    after = game.act({ label: 'Music' });
    assert.equal(find(after.widgets, 'Music').checked, false);
    assert.equal(find(after.widgets, 'Music').focused, true);
    after = game.act({ action: 'drag', label: 'Volume', value: 0.9 });
    assert(Math.abs(find(after.widgets, 'Volume').value - 0.9) < 0.01, JSON.stringify(find(after.widgets, 'Volume')));
    after = game.act({ action: 'type', label: 'Name', text: 'Zoë 雪', replace: true });
    assert.equal(find(after.widgets, 'Name').text, 'Zoë 雪');
    after = game.act({ action: 'type', label: 'Name', text: '!' });
    assert.equal(find(after.widgets, 'Name').text, 'Zoë 雪!');
    after = game.act({ action: 'key', key: 'backspace' });
    assert.equal(find(after.widgets, 'Name').text, 'Zoë 雪');
    // An open dropdown is in front: its options answer, the rest does not.
    after = game.act({ label: 'Quality' });
    assert.deepEqual(after.widgets.filter(item => item.kind === 'option').map(item => [item.label, item.enabled]), [['Low', true], ['Medium', true], ['High', true]]);
    assert.equal(find(after.widgets, 'Back').enabled, false);
    assert.match(game.act({ id: find(after.widgets, 'Back').id }, true).error, /does not answer now/);
    assert.equal(game.call('kon_ui_assert_layout').clean, true, 'an open list over other widgets is no fault');
    after = game.act({ label: 'High' });
    assert.equal(find(after.widgets, 'Quality').text, 'High');
    const again = game.tree();
    assert.equal(find(again, 'Music').id, find(after.widgets, 'Music').id, 'ids stay');
    assert.match(game.act({ label: 'Nothing' }, true).error, /no such widget/);
    assert.match(game.act({ action: 'fly', label: 'Back' }, true).error, /an action is/);
    assert.match(game.act({ action: 'type', label: 'Back', text: 'x' }, true).error, /typed into a textInput/);
    game.act({ label: 'Back' });

    // ---- The game, and a dialog in front of it ----
    after = game.act({ label: 'Play' });
    assert(labels(after.widgets).some(label => label.startsWith('Score ')));
    const walked = game.step(90, { moveX: 1 });
    assert(walked.numbers[0] >= 90);
    after = game.act({ label: 'Pause' });
    assert.equal(find(after.widgets, 'Pause').enabled, false);
    assert.equal(find(after.widgets, 'Resume').layer, 1);
    const held = game.step(30).numbers[0];
    assert.equal(game.step(30).numbers[0], held, 'a paused game stands still');
    assert.equal(game.call('kon_ui_assert_layout').clean, true);
    after = game.act({ action: 'key', key: 'escape' });
    assert(!labels(after.widgets).includes('Resume'), 'Escape closes the dialog');
    // Without widgets a game is clicked by its pixels, with the same inputs.
    const pause = find(after.widgets, 'Pause'), pointer = { pointerX: pause.x + 5, pointerY: pause.y + 5 };
    game.step(1, { ...pointer, mouseBtn: 1 });
    game.step(2);
    assert(labels(game.tree()).includes('Resume'), 'a click by its pixels');
    game.act({ label: 'Resume' });
    const running = game.step(30);
    assert(running.numbers[0] > held);

    // ---- The run as a file ----
    const file = at('run.kin');
    const saved = game.call('kon_replay_save', { path: file });
    assert.equal(saved.note, undefined);
    assert(saved.checks > 12 && saved.ticks === running.tick);
    const bytes = fs.readFileSync(file);
    assert.equal(bytes.subarray(0, 4).toString(), 'KIN1');
    const same = tool('kon_replay_verify', { project: at('demo'), path: file });
    assert.deepEqual([same.ok, same.ticks, same.checks], [true, saved.ticks, saved.checks]);
    for (const name of ['stateHash', 'checkpointChecksum', 'widgetsHash']) assert.equal(same[name], saved[name], name);
    run(['play', 'demo', '--verify', file]);
    // A tweak in the code shows at the first tick it matters, and says in what.
    const source = fs.readFileSync(at('demo/src/game.kon'), 'utf8');
    const change = (from, to) => { assert(source.includes(from), from); fs.writeFileSync(at('demo/src/game.kon'), source.replace(from, to)); };
    change('g.x += input.moveX * 2.0', 'g.x += input.moveX * 2.0000000001');
    const moved = tool('kon_replay_verify', { project: at('demo'), path: file }, true);
    assert.deepEqual(moved.differs, ['state', 'checkpoint'], JSON.stringify(moved));
    assert(moved.tick > 30 && moved.tick < saved.ticks);
    change('"A small demo"', '"A small game"');
    assert.deepEqual(tool('kon_replay_verify', { project: at('demo'), path: file }, true).differs, ['widgets']);
    fs.writeFileSync(at('demo/src/game.kon'), source);
    const broken = Buffer.from(bytes);
    broken[40] ^= 1;
    fs.writeFileSync(at('broken.kin'), broken);
    assert.match(tool('kon_replay_verify', { project: at('demo'), path: at('broken.kin') }, true).error, /not a replay file, or a changed one/);
    for (const size of [0, 3, 21, bytes.length - 1]) {
        fs.writeFileSync(at('broken.kin'), bytes.subarray(0, size));
        assert.match(tool('kon_replay_verify', { project: at('demo'), path: at('broken.kin') }, true).error, /not a replay file/);
    }
    // After a reload the inputs alone are not the whole story, and the answer says so.
    assert.equal(game.call('kon_game_reload', { source: source.replace('"A small demo"', '"A new demo"') }).reloaded, true);
    game.step(1);
    assert.match(game.call('kon_replay_save', { path: at('reloaded.kin') }).note, /a reload or a tweak changed the game/);
    fs.writeFileSync(at('demo/src/game.kon'), source);
    game.stop();

    // ---- Faults put into the layout ----
    const faults = {};
    const faulty = (name, from, to, wanted, clicks = []) => {
        const folder = at(name);
        fs.cpSync(demo, folder, { recursive: true });
        assert(source.includes(from), from);
        fs.writeFileSync(path.join(folder, 'src/game.kon'), source.replace(from, to));
        const session = new Session(folder);
        session.step(1);
        for (const label of clicks) session.act({ label });
        const given = session.call('kon_ui_assert_layout');
        assert.equal(given.clean, false, name);
        for (const [fault, label, other] of wanted) {
            const found = given.problems.find(item => item.fault === fault && item.label === label && (!other || item.with?.label === other));
            assert(found, `${name}: no ${fault} of ${label}: ${JSON.stringify(given.problems)}`);
            faults[fault] = (faults[fault] || 0) + 1;
        }
        if (wanted[0][0] === 'overlap') assert.equal(find(session.tree(), wanted[0][1]).overlapped, true);
        session.stop();
        return given;
    };
    faulty('overlap', 'func menu(g: edit Game) {\n', `func menu(g: edit Game) {
    w.beginWindow(edit g.ui, "Second", area(90, 60, 120, 80))
    let extra = w.button(edit g.ui, "Extra")
    w.endWindow(edit g.ui)
`, [['overlap', 'Extra', 'Play']]);
    faulty('narrow', 'area(80, 50, 160, 140)', 'area(80, 50, 60, 140)', [['clippedText', 'A small demo'], ['clippedText', 'Settings']]);
    faulty('low', 'area(80, 50, 160, 140)', 'area(80, 50, 160, 60)', [['cut', 'Settings']]);
    faulty('outside', 'area(80, 50, 160, 140)', 'area(400, 50, 160, 140)', [['offScreen', 'Main menu'], ['offScreen', 'Play']]);
    faulty('twins', 'if w.button(edit g.ui, "Settings")', 'if w.button(edit g.ui, "Play")', [['sameId', 'Play', 'Play']]);
    faulty('thin', 'w.beginHBox(edit g.ui, 90)', 'w.beginGrid(edit g.ui, 60, 1)', [['zeroSize', 'Back']], ['Settings']);
    // The same without a server: what a script or a build would run.
    const checked = rehearse(['demo', '--ui-check', '--ticks', '2']);
    assert.equal(checked.ui.clean, true);
    assert.equal(rehearse(['overlap', '--ui-check', '--ticks', '2'], 1).ui.problems[0].fault, 'overlap');
    run(['new', 'plain', '--game2d']);
    assert.match(run(['play', 'plain', '--ui-check', '--ticks', '2'], 1), /shows no widgets/);
    const kept = rehearse(['plain', '--ticks', '60', '--inputs', '60*moveX=1', '--record', 'plain.kin']);
    assert.equal(kept.replay.ticks, 60);
    run(['play', 'plain', '--verify', 'plain.kin']);

    // ---- The same inputs in WebAssembly ----
    run(['build', '--target', 'wasm32', '--web', 'demo/src/game.kon', '-o', 'web', '--release']);
    fs.copyFileSync(at('web/app.js'), at('app.mjs'));
    const { KonHost } = await import(pathToFileURL(at('app.mjs')).href);
    const host = await new KonHost().load(fs.readFileSync(at('web/app.wasm')));
    host.start();
    const log = readLog(bytes);
    let checks = 0;
    for (const frame of log.frames) for (let n = 0; n < frame.repeat; n++) {
        host.input = { buttons: Number(frame.buttons), moveX: frame.moveX, moveY: frame.moveY, lookDx: 0, lookDy: 0, mouse: frame.mouse };
        Object.assign(host.mouse, { x: frame.pointerX, y: frame.pointerY, lines: -frame.wheel });
        host.menuKeys = frame.keys;
        host.typed = [...frame.typed];
        host.step(false);
        const check = log.checks.find(item => item.tick === host.tick);
        if (!check) continue;
        checks++;
        assert.equal(host.state, check.state, `the state after ${host.tick} steps`);
        assert.equal(fnv(host.widgets), check.widgets, `the widgets after ${host.tick} steps`);
    }
    assert.equal(checks, saved.checks);
    // What an input method sends in one burst, erasing and writing again, arrives in its order.
    const page = await new KonHost().load(fs.readFileSync(at('web/app.wasm')));
    page.start();
    page.step(false);
    for (const widget of [find(menu, 'Settings'), find(again, 'Name')]) for (const buttons of [0, 1, 0]) {
        Object.assign(page.mouse, { x: widget.x + widget.w / 2, y: widget.y + widget.h / 2, buttons });
        page.step(false);
    }
    const [end, backspace] = [32, 64];
    page.typing.push(end, Buffer.from('a'), Buffer.from('a'), Buffer.from('s'), backspace, backspace, backspace, Buffer.from('ấ'), Buffer.from('n'));
    for (let i = 0; i < 6; i++) page.step(false);
    assert(Buffer.from(page.widgets).includes('Annấn'), Buffer.from(page.widgets).toString());
    console.log(`kon ui and replay: ${calls} tool calls through menu, settings, game and dialog; faults found: ${Object.keys(faults).sort().join(', ')}; a run of ${saved.ticks} ticks is ${bytes.length} bytes ` +
        `and gives the same state and widgets at ${saved.checks} checks in a new process and in WebAssembly`);
}

const fnv = data => { let h = 14695981039346656037n; for (const byte of data) h = BigInt.asUintN(64, (h ^ BigInt(byte)) * 1099511628211n); return h; };
/** Reads KIN1 without the library that wrote it. */
function readLog(data) {
    let place = 4;
    const whole = () => { let value = 0n, shift = 0n; for (;;) { const byte = data[place++]; value |= BigInt(byte & 127) << shift; if (byte < 128) return value; shift += 7n; } };
    const signed = () => { const value = Number(whole()); return value % 2 ? -(value + 1) / 2 : value / 2; };
    const eight = () => { place += 8; return data.readBigUInt64LE(place - 8); };
    const real = () => { place += 8; return data.readDoubleLE(place - 8); };
    assert.equal(real(), 0.016666666666666666);
    const frames = Array.from({ length: Number(whole()) }, () => {
        const frame = { repeat: Number(whole()), buttons: 0n, moveX: 0, moveY: 0, mouse: 0, wheel: 0, pointerX: -1, pointerY: -1, keys: 0, typed: Buffer.alloc(0) }, parts = Number(whole());
        if (parts & 1) frame.buttons = whole();
        if (parts & 2) [frame.moveX, frame.moveY] = [real(), real()];
        if (parts & 4) [real(), real()];
        if (parts & 8) [frame.mouse, frame.wheel] = [Number(whole()), signed()];
        if (parts & 16) [frame.pointerX, frame.pointerY] = [signed(), signed()];
        if (parts & 32) { frame.keys = Number(whole()); const count = Number(whole()); frame.typed = data.subarray(place, place += count); }
        return frame;
    });
    const checks = Array.from({ length: Number(whole()) }, () => ({ tick: Number(whole()), state: eight(), checkpoint: eight(), widgets: eight() }));
    assert.equal(place, data.length - 8);
    return { frames, checks };
}

main().then(() => 0, error => { console.error(error); return 1; }).then(code => {
    try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.error(`left behind: ${error.message}`); }
    // Left to end by itself: process.exit while Node still compiles the WebAssembly on its threads stops in libuv.
    process.exitCode = code;
    setTimeout(() => process.exit(code), 20000).unref();
});
