'use strict';
// AI edits gated by proof (queued spec 21 phase 4; docs/guide/AI_NATIVE_STUDIO.md, "The edit gate").
// A kon play project (the game2d template, plus a struct with an @invariant, a region and two small functions the
// game uses) with a proof sidecar and two test replays. Each planted edit through kon mcp is refused with its reason
// and leaves the file as it was:
//  1. an edit that breaks an @invariant: the contract and its counterexample, with a sidecar and without one;
//  2. an edit that changes a replay outside the declared scope: the replay, the first differing tick and field;
//  3. an edit that leaks a region handle: the check's K2-REGION-001;
//  4. an edit that adds `unsafe` when kon.ai.json sets safeOnly: K2-CAP-002 with its line;
//  5. an edit that makes a @noalloc function print: kon check --strict-taint's K2-EFFECT-001, at the edited line.
// A correct edit lands (the proof is `current`, without z3); one that changes what a proof is bound to lands with the
// sidecar renewed; a declared behaviour change lands and its replay is written again and verifies. Each call is timed.
// usage: node v2/compiler/tests/mcp_proof_gate.js KON CLANG Z3
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const [konArg, clangArg, z3Arg] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/mcp_proof_gate.js KON CLANG Z3');
const kon = path.resolve(konArg);
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_Z3: path.resolve(z3Arg) };
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, 'target/mcp-gate-'));
const at = (...parts) => path.join(work, ...parts);

function run(args, expected = 0) {
    const r = spawnSync(kon, args, { cwd: work, env, encoding: 'utf8', timeout: 600000, maxBuffer: 64 << 20, windowsHide: true });
    assert.ifError(r.error);
    assert.equal(r.status, expected, `kon ${args.join(' ')}: ${r.stdout}${r.stderr}`);
    return r.stdout;
}
let calls = 0;
const timings = [];
/** One tool call in a server of its own, timed. */
function tool(name, given, label) {
    const file = at('request.ndjson');
    fs.writeFileSync(file, `${JSON.stringify({ jsonrpc: '2.0', id: ++calls, method: 'tools/call', params: { name, arguments: given } })}\n`);
    const started = Date.now();
    const reply = JSON.parse(run(['mcp', '--input', file]));
    const ms = Date.now() - started;
    if (label) timings.push(`${label} ${ms} ms`);
    const answer = JSON.parse(reply.result.content[0].text);
    answer.__ms = ms;
    return answer;
}

// ---- The project ----
run(['new', 'gate', '--game2d']);
const game = at('gate/src/game.kon');
let text = fs.readFileSync(game, 'utf8');
const region = 'import "std/region.kon" as region\n';
const rules = fs.readFileSync(path.join(__dirname, 'fixtures/mcp_gate/rules.kon'), 'utf8').replace(region, '');
const swap = (from, to) => {
    assert.ok(text.includes(from), from);
    text = text.replace(from, to);
};
swap('import "std/binary.kon" as bin\n', `import "std/binary.kon" as bin\n${region}`);
swap('    publish(edit game)\n    return game\n}', '    let warmed = warm()\n    if warmed == 0 { game.score = 0 }\n    publish(edit game)\n    return game\n}');
swap('game.x + input.moveX * run * dt', 'game.x + stride(input.moveX) * run * dt');
fs.writeFileSync(game, text + rules);
const manifest = JSON.parse(fs.readFileSync(at('gate/kon.ai.json'), 'utf8'));
manifest.safeOnly = true;
fs.writeFileSync(at('gate/kon.ai.json'), JSON.stringify(manifest, null, 2));
run(['check', game, '--strict-taint', '--safe-only']);
// Two test replays, with a check after every tick: walking right, and climbing (moveX stays 0).
fs.mkdirSync(at('gate/replays'));
const record = (name, inputs, ticks) => JSON.parse(run(['play', 'gate', '--ticks', String(ticks), '--inputs', inputs, '--record', `gate/replays/${name}`]).split('\n').find(line => line.startsWith('{'))).replay;
assert.equal(record('walk.kin', '60*moveX=1', 60).checks, 60);
assert.equal(record('climb.kin', '90*moveY=1', 90).checks, 90);
const walkBefore = fs.readFileSync(at('gate/replays/walk.kin'));
const climbBefore = fs.readFileSync(at('gate/replays/climb.kin'));
// The proof the gate keeps: widen's @ensures and the invariant, as a sidecar.
const kept = tool('kon_ai_prove', { file: game, function: 'widen', write: true }, 'kon_ai_prove widen --write');
assert.equal(kept.status, 'proved', JSON.stringify(kept));
const sidecar = at('gate/src/.kon/proofs/widen.json');
assert.ok(fs.existsSync(sidecar));

const patch = (symbol, code, more = {}, label) => tool('kon_patch_fn', { path: game, symbol, code, ...more }, label || `patch ${symbol}`);
const unchanged = () => fs.readFileSync(game, 'utf8');
const refused = (answer, stage) => {
    assert.deepEqual([answer.ok, answer.written], [false, false], JSON.stringify(answer).slice(0, 3000));
    assert.ok(answer.refused, JSON.stringify(answer).slice(0, 3000));
    assert.equal(answer.refused.stage, stage, JSON.stringify(answer.refused).slice(0, 3000));
    return answer.refused;
};
const landed = answer => {
    assert.deepEqual([answer.ok, answer.written, answer.refused], [true, true, null], JSON.stringify(answer).slice(0, 3000));
    return answer;
};

// ---- 1. An edit that breaks the @invariant ----
let before = unchanged();
const broken = 'func widen(edit self, by: i64) {\n        self.high = self.high + by\n        self.low = self.high + 1\n    }';
let why = refused(patch('Span.widen', broken, {}, 'refused: breaks @invariant (sidecar)'), 'contract');
assert.equal(why.result.function, 'widen');
assert.equal(why.result.status, 'counterexample');
assert.equal(why.result.sidecar_state, 1, 'the proof kept in the sidecar');
assert.ok(why.result.counterexample && why.result.counterexample.inputs, JSON.stringify(why.result));
assert.equal(unchanged(), before, 'a refused edit leaves the file');

// ---- 2. An edit that changes a replay outside the declared scope ----
const faster = 'func stride(dx: f64): f64 { return dx * 1.5 }';
why = refused(patch('stride', faster, {}, 'refused: changes walk.kin, none declared'), 'replay');
assert.ok(why.test.endsWith('walk.kin'), why.test);
assert.equal(why.declared, false);
assert.equal(why.result.tick, 1, 'the first tick that differs');
assert.ok(why.result.differs.includes('state') || why.result.differs.includes('checkpoint'), JSON.stringify(why.result));
assert.ok(why.result.wanted && why.result.given);
// Declared, but from a later tick than where it differs.
why = refused(patch('stride', faster, { expect: [{ replay: 'walk.kin', fromTick: 30 }] }, 'refused: walk.kin differs before tick 30'), 'replay');
assert.equal(why.declared, true);
assert.equal(why.result.tick, 1);
// A replay that is not declared, beside one that is.
const both = 'func stride(dx: f64): f64 { return dx * 1.5 + 0.25 }';
why = refused(patch('stride', both, { expect: ['walk.kin'] }, 'refused: changes climb.kin too'), 'replay');
assert.ok(why.test.endsWith('climb.kin'), why.test);
assert.equal(unchanged(), before);
assert.ok(fs.readFileSync(at('gate/replays/walk.kin')).equals(walkBefore), 'a refused edit leaves the replays');

// ---- 3. An edit that leaks a region handle ----
const leak = 'func chain(n: u64): u64 {\n    var kept: Option<region.Handle<Node>> = none\n    region r: Node {\n        kept = some(r.add(Node { value: n, next: none }))\n    }\n    return n\n}';
const leaked = patch('chain', leak, {}, 'refused: leaks a region handle');
assert.equal(refused(leaked, 'check').check, 'kon_check_overlay');
assert.equal(leaked.check.diagnostics[0].code, 'K2-REGION-001', JSON.stringify(leaked.check));
assert.equal(unchanged(), before);

// ---- 4. An edit that adds unsafe under safeOnly ----
const risky = 'func label(n: u64): u64 {\n    var x = n\n    unsafe { x = x * 2 + 1 }\n    return x\n}';
why = refused(patch('label', risky, {}, 'refused: adds unsafe under safeOnly'), 'check');
assert.equal(why.check, 'safe-only');
assert.equal(why.code, 'K2-CAP-002');
assert.ok(why.line > 1 && why.column > 1, JSON.stringify(why));
const edited = before.replace('func label(n: u64): u64 { return n * 2 + 1 }', risky).split('\n')[why.line - 1];
assert.equal(edited.indexOf('unsafe') + 1, why.column, `the line and column it names are the unsafe's: ${edited}`);
assert.equal(unchanged(), before);

// ---- An edit that breaks an effect contract, which only kon check --strict-taint sees ----
const noisy = 'func tally(n: u64): u64 {\n    print(n)\n    return n + 1\n}';
const loud = patch('tally', noisy, {}, 'refused: @noalloc function prints');
why = refused(loud, 'check');
assert.equal(loud.check.ok, true, 'kon_check_overlay passes it');
assert.match(why.check, /^kon check --strict-taint --safe-only$/);
assert.equal(why.failedBefore, false);
const effect = why.output.match(/K2-EFFECT-001: [^\n]*game\.kon:(\d+):(\d+)/);
assert.ok(effect, why.output);
const printed = before.replace('func tally(n: u64): u64 { return n + 1 }', noisy).split('\n')[Number(effect[1]) - 1];
assert.ok(printed.includes('print(n)'), `the line kon check names is in the edited text: ${printed}`);
assert.equal(unchanged(), before);

// ---- A correct edit lands; the proof stays current without z3 ----
const dry = patch('label', 'func label(n: u64): u64 { return 2 * n + 1 }', { write: false }, 'dry run: correct edit');
assert.deepEqual([dry.ok, dry.written], [true, false]);
assert.equal(unchanged(), before);
let done = landed(patch('label', 'func label(n: u64): u64 { return 2 * n + 1 }', {}, 'lands: correct edit'));
assert.deepEqual(done.stages.proofs.current, ['widen'], JSON.stringify(done.stages.proofs));
assert.deepEqual(done.stages.replays.matched.map(p => path.basename(p)).sort(), ['climb.kin', 'walk.kin']);
assert.ok(unchanged().includes('return 2 * n + 1'));
const correctMs = done.__ms;

// ---- An edit to the proved function that keeps the proof: proved again, the sidecar renewed ----
const sideBefore = fs.readFileSync(sidecar, 'utf8');
done = landed(patch('Span.widen', 'func widen(edit self, by: i64) {\n        let was = self.high\n        self.high = was + by\n    }', {}, 'lands: widen proved again'));
assert.deepEqual(done.stages.proofs.reproved, ['widen'], JSON.stringify(done.stages.proofs));
assert.ok(done.updated.sidecars.some(p => p.endsWith('widen.json')), JSON.stringify(done.updated));
assert.notEqual(fs.readFileSync(sidecar, 'utf8'), sideBefore, 'the sidecar is bound to the new source');
const again = tool('kon_ai_prove', { file: game, function: 'widen' }, 'kon_ai_prove widen');
assert.equal(again.status, 'proved', 'the renewed sidecar is current, not stale or tampered');

// ---- A touched contract without a sidecar: refused only because it proved before ----
fs.rmSync(sidecar);
before = unchanged();
why = refused(patch('Span.widen', broken, {}, 'refused: breaks @invariant (no sidecar)'), 'contract');
assert.equal(why.result.sidecar_state, 0);
assert.equal(why.result.status, 'counterexample');
assert.equal(unchanged(), before);

// ---- A declared behaviour change lands and its replay is written again ----
done = landed(patch('stride', faster, { expect: ['walk.kin'] }, 'lands: declared change of walk.kin'));
assert.equal(done.stages.replays.changed.length, 1);
assert.equal(done.stages.replays.changed[0].tick, 1);
assert.ok(done.updated.replays.some(p => p.endsWith('walk.kin')));
assert.ok(!fs.readFileSync(at('gate/replays/walk.kin')).equals(walkBefore), 'walk.kin holds the new run');
assert.ok(fs.readFileSync(at('gate/replays/climb.kin')).equals(climbBefore), 'climb.kin is as it was');
const verified = JSON.parse(run(['play', 'gate', '--verify', 'gate/replays/walk.kin']).split('\n').find(line => line.startsWith('{')));
assert.equal(verified.ok, true, 'the updated replay verifies against the edited game');

// ---- The whole file through kon_write_source ----
const whole = unchanged().replace('func label(n: u64): u64 { return 2 * n + 1 }', 'func label(n: u64): u64 { return n + n + 1 }');
done = landed(tool('kon_write_source', { path: game, source: whole }, 'lands: kon_write_source'));
assert.deepEqual(done.touched, ['label']);
assert.equal(unchanged(), whole);
const wholeBad = unchanged().replace('func label(n: u64): u64 { return n + n + 1 }', 'func label(n: u64): u64 {\n    var x = n\n    unsafe { x = x + 1 }\n    return x\n}');
refused(tool('kon_write_source', { path: game, source: wholeBad }, 'refused: kon_write_source adds unsafe'), 'check');
assert.equal(unchanged(), whole);

// The tools are listed with the gate's arguments.
fs.writeFileSync(at('list.ndjson'), '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n');
const listed = JSON.parse(run(['mcp', '--input', at('list.ndjson')])).result.tools;
const patchTool = listed.find(t => t.name === 'kon_patch_fn');
assert.ok(patchTool && patchTool.inputSchema.properties.expect, 'kon_patch_fn takes expect');
assert.ok(listed.some(t => t.name === 'kon_write_source'));

fs.rmSync(work, { recursive: true, force: true });
console.log(`mcp proof gate: PASS (5 planted edits refused with their reasons, a correct edit landed in ${correctMs} ms, a declared replay change landed and verifies)`);
for (const line of timings) console.log(`  ${line}`);
