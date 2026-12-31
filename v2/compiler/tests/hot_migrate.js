'use strict';

// H3+: Language-level automatic live state migration (`hot.reloadLive()`, KHSM v1 schema)
// and optional lifecycle hooks (`onReload`, `save`/`load`, `hot.migrate()`).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const [kon, clang] = process.argv.slice(2).map(p => path.resolve(p));
const root = path.resolve(__dirname, '../../..');
const work = fs.mkdtempSync(path.join(root, 'target/h3-migrate-'));
const env = { ...process.env, KON_CC: clang, PATH: path.dirname(clang) + path.delimiter + process.env.PATH };
const exe = process.platform === 'win32' ? '.exe' : '';
const dll = process.platform === 'win32' ? '.dll' : '.so';
const at = name => path.join(work, name);
const slash = p => p.replaceAll('\\', '/');

function run(program, args, options = {}) {
    const result = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 180000, windowsHide: true, ...options });
    assert.ifError(result.error);
    return result;
}

// -------- Tier 1: Zero-boilerplate automatic schema migration (NO save/load code in game!) --------
const autoV1 = `
pub struct Item {
    id: u64
    label: String
}
pub struct Focus {
    val: i64
}
pub enum Mood {
    Calm
    Angry(i64)
}
pub struct Hero {
    x: f32
    hp: i32
    obsolete: u64
}
pub struct State {
    tick: u64
    hero: Hero
    name: String
    grid: [i32; 4]
    bag: List<Item>
    mood: Mood
    focus: Option<Focus>
    boxes: List<Box<i64>>
}
pub func init(): State {
    return State {
        tick: 0,
        hero: Hero { x: 1.0 as f32, hp: 100 as i32, obsolete: 999 },
        name: String("start"),
        grid: [10 as i32, 20 as i32, 30 as i32, 40 as i32],
        bag: list[Item { id: 1, label: String("sword") }],
        mood: Mood.Calm,
        focus: none,
        boxes: list[]
    }
}
pub func step(state: edit State, dt: f64) {
    state.tick += 1
    state.hero.x = state.hero.x + (dt as f32) * (2.5 as f32)
    state.hero.hp = state.hero.hp - (7 as i32)
    state.name = String("hero-live")
    state.grid[2] = 333 as i32
    state.bag.add(Item { id: 2, label: String("shield") })
    state.mood = Mood.Angry(42)
    state.focus = some(Focus { val: 88 })
    state.boxes.add(Box(777))
}
pub func render(state: view State) {
    var m: i64 = 0
    match state.mood {
        Mood.Calm => { m = 0 }
        Mood.Angry(v) => { m = v }
    }
    var f: i64 = -1
    match state.focus {
        none => { f = -1 }
        some(v) => { f = v.val }
    }
    print("v1 tick={state.tick} hp={state.hero.hp} x={state.hero.x} name={state.name} g2={state.grid[2]} bag={state.bag.length}:{state.bag[1].id}:{state.bag[1].label} mood={m} focus={f} box={state.boxes.length}")
}
`;

// Reordered fields, added fields with defaults, removed field, widened i32->i64 and f32->f64,
// expanded nested struct Item, grown array [i32; 4]->[i32; 6], reordered + added enum variants!
const autoV2 = `
pub struct Item {
    label: String
    power: i64
    id: u64
}
pub struct Focus {
    extra: i64
    val: i64
}
pub enum Mood {
    Turbo(f64)
    Angry(i64)
    Calm
}
pub struct Hero {
    stamina: i64
    hp: i64
    x: f64
}
pub struct State {
    tag: String
    mood: Mood
    bag: List<Item>
    focus: Option<Focus>
    boxes: List<Box<i64>>
    boxVal: i64
    grid: [i32; 6]
    name: String
    hero: Hero
    tick: u64
    extra: i64
}
pub func init(): State {
    return State {
        tag: String("v2-default"),
        mood: Mood.Calm,
        bag: list[Item { label: String("init"), power: 5, id: 0 }],
        focus: none,
        boxes: list[],
        boxVal: -1,
        grid: [1 as i32, 2 as i32, 3 as i32, 4 as i32, 50 as i32, 60 as i32],
        name: String("fresh"),
        hero: Hero { stamina: 250, hp: 999, x: 0.0 },
        tick: 0,
        extra: 77
    }
}
pub func onReload(state: edit State) {
    state.extra += 100
    if state.boxes.length > 0 {
        let popped = state.boxes.pop()
        if popped.isSome() {
            let b = (take popped).unwrap()
            let v = unbox(take b)
            state.boxVal = v
            state.boxes.add(Box(v))
        }
    }
}
pub func step(state: edit State, dt: f64) {
    state.tick += 10
    state.hero.x = state.hero.x + dt
}
pub func render(state: view State) {
    var m: i64 = 0
    match state.mood {
        Mood.Calm => { m = 0 }
        Mood.Angry(v) => { m = v }
        Mood.Turbo(_) => { m = 999 }
    }
    var f: i64 = -1
    match state.focus {
        none => { f = -1 }
        some(v) => { f = v.val }
    }
    print("v2 tick={state.tick} hp={state.hero.hp} stam={state.hero.stamina} x={state.hero.x} name={state.name} tag={state.tag} extra={state.extra} g2={state.grid[2]} g5={state.grid[5]} bag={state.bag.length}:{state.bag[0].power}:{state.bag[1].id}:{state.bag[1].label} mood={m} focus={f} box={state.boxVal}")
}
`;

// Counting-allocator C host to prove ZERO memory leaks (blocks == 0) across migration + drop!
const cHost = `
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "${slash(path.join(root, 'v2/lib/tweak.c'))}"
#include "${slash(path.join(root, 'v2/lib/hot_reload.c'))}"

static int64_t blocks;
void *kon_v2_alloc(uint64_t n) { ++blocks; return malloc(n ? (size_t)n : 1); }
void *kon_v2_realloc(void *p, uint64_t n) { if (!p) ++blocks; return realloc(p, n ? (size_t)n : 1); }
void kon_v2_free(void *p) { if (p) --blocks; free(p); }

static int put(const char *from, unsigned pad) {
    char beside[4200];
    FILE *in = fopen(from, "rb");
    snprintf(beside, sizeof beside, "%s.new", path);
    FILE *out = fopen(beside, "wb");
    if (!in || !out) return 0;
    char buf[65536];
    size_t n;
    while ((n = fread(buf, 1, sizeof buf, in)) > 0) fwrite(buf, 1, n, out);
    for (unsigned i = 0; i < pad; ++i) fputc(0, out);
    fclose(in); fclose(out);
#ifdef _WIN32
    /* Tried again while another program has the old file open for a moment. */
    for (DWORD pause = 1; pause <= 256; pause *= 2) {
        if (MoveFileExA(beside, path, MOVEFILE_REPLACE_EXISTING)) return 1;
        Sleep(pause);
    }
    return 0;
#else
    return rename(beside, path) == 0;
#endif
}

int main(int argc, char **argv) {
    if (argc != 4) return 1;
    kon_hot_path_reset();
    for (const char *p = argv[1]; *p; ++p) kon_hot_path_byte((uint8_t)*p);
    if (!put(argv[2], 1) || kon_hot_load_live() != HOT_OK) return 2;
    kon_hot_step(2.0);
    kon_hot_render();
    if (!put(argv[3], 2) || !kon_hot_changed()) return 3;
    int rc = kon_hot_load_live();
    if (rc != HOT_MIGRATED) { fprintf(stderr, "expected HOT_MIGRATED, got %d\\n", rc); return 4; }
    kon_hot_step(1.0);
    kon_hot_render();
    /* Force migrate same layout again */
    if (kon_hot_migrate() != HOT_MIGRATED) return 5;
    kon_hot_render();
    kon_hot_close();
    if (blocks != 0) { fprintf(stderr, "LEAK: blocks=%lld\\n", (long long)blocks); return 6; }
    return 0;
}
`;

fs.writeFileSync(at('auto_v1.kon'), autoV1);
fs.writeFileSync(at('auto_v2.kon'), autoV2);
fs.writeFileSync(at('host_auto.c'), cHost);

for (const [mode, flags, hostFlags] of [['debug', [], []], ['release', ['--release'], ['-O2']], ['asan', ['--sanitize=address'], ['-fsanitize=address']]]) {
    const v1Dll = at(`auto_v1_${mode}${dll}`);
    const v2Dll = at(`auto_v2_${mode}${dll}`);
    const b1 = run(kon, ['build', at('auto_v1.kon'), '--hot-reload', '-o', v1Dll, ...flags]);
    assert.equal(b1.status, 0, mode + ' v1: ' + b1.stdout + b1.stderr);
    const b2 = run(kon, ['build', at('auto_v2.kon'), '--hot-reload', '-o', v2Dll, ...flags]);
    assert.equal(b2.status, 0, mode + ' v2: ' + b2.stdout + b2.stderr);
    const hostExe = at(`host_auto_${mode}${exe}`);
    const bh = run(clang, [...hostFlags, '-std=c11', '-Wall', '-Wextra', '-Werror', at('host_auto.c'), '-o', hostExe, ...(process.platform === 'win32' ? [] : ['-ldl'])]);
    assert.equal(bh.status, 0, mode + ' host: ' + bh.stderr);
    const res = run(hostExe, [at(`live_auto_${mode}${dll}`), v1Dll, v2Dll]);
    assert.equal(res.status, 0, mode + ' run: ' + res.stdout + res.stderr);
    const lines = res.stdout.trim().split(/\r?\n/);
    assert.equal(lines.length, 3, res.stdout);
    assert.equal(lines[0], 'v1 tick=1 hp=93 x=6 name=hero-live g2=333 bag=2:2:shield mood=42 focus=88 box=1', mode + ' line0');
    assert.equal(lines[1], 'v2 tick=11 hp=93 stam=250 x=7 name=hero-live tag=v2-default extra=177 g2=333 g5=60 bag=2:5:2:shield mood=42 focus=88 box=777', mode + ' line1');
    // After forced migrate: onReload adds another +100 -> extra=277, all state still preserved!
    assert.equal(lines[2], 'v2 tick=11 hp=93 stam=250 x=7 name=hero-live tag=v2-default extra=277 g2=333 g5=60 bag=2:5:2:shield mood=42 focus=88 box=777', mode + ' line2');
}

// -------- Tier 2: Optional custom `save` / `load` / `onReload` hooks + Kon `hot.reloadLive()` --------
const hookV1 = `
pub struct State {
    value: u64
    reloads: u64
}
pub func init(): State { return State { value: 10, reloads: 0 } }
pub func onReload(state: edit State) { state.reloads += 1 }
pub func save(state: view State): List<u8> {
    var out: List<u8> = list[]
    out.add((state.value & 255) as u8)
    out.add((state.reloads & 255) as u8)
    return take out
}
pub func load(state: edit State, data: view List<u8>) {
    if data.length >= 2 {
        state.value = data[0] as u64
        state.reloads = data[1] as u64
    }
}
pub func step(state: edit State, dt: f64) { state.value += 5 }
pub func render(state: view State) { print("hook1 val={state.value} reloads={state.reloads}") }
`;
const hookV2 = `
pub struct State {
    value: u64
    reloads: u64
    bonus: u64
}
pub func init(): State { return State { value: 0, reloads: 0, bonus: 1000 } }
pub func onReload(state: edit State) { state.reloads += 1 }
pub func save(state: view State): List<u8> {
    var out: List<u8> = list[]
    out.add((state.value & 255) as u8)
    out.add((state.reloads & 255) as u8)
    return take out
}
pub func load(state: edit State, data: view List<u8>) {
    if data.length >= 2 {
        state.value = data[0] as u64
        state.reloads = data[1] as u64
    }
}
pub func step(state: edit State, dt: f64) { state.value += 1 }
pub func render(state: view State) { print("hook2 val={state.value} reloads={state.reloads} bonus={state.bonus}") }
`;
fs.writeFileSync(at('hook_v1.kon'), hookV1);
fs.writeFileSync(at('hook_v2.kon'), hookV2);
const hv1 = at('hook_v1' + dll), hv2 = at('hook_v2' + dll);
assert.equal(run(kon, ['build', at('hook_v1.kon'), '--hot-reload', '-o', hv1]).status, 0);
assert.equal(run(kon, ['build', at('hook_v2.kon'), '--hot-reload', '-o', hv2]).status, 0);

const konHost = `
import "../../v2/lib/hot_reload.kon" as hot
import "../../v2/lib/sys.kon" as sys

func publish(src: str, dst: str, pad: u64): bool {
    var bytes: List<u8> = list[]
    if !sys.readFile(src, edit bytes) { return false }
    for i in 0..pad { bytes.add(0 as u8) }
    return sys.writeFile(dst, view bytes)
}

func main(): i32 {
    let live = "${slash(at('hook_live' + dll))}"
    if !publish("${slash(hv1)}", live, 1) || hot.start(live).isErr() { return 1 }
    hot.step(1.0)
    hot.render()
    // Same layout reload -> InPlace + onReload fires once!
    if !publish("${slash(hv1)}", live, 2) { return 2 }
    if some(r1) = hot.reloadLive() {
        if r1.isErr() || (take r1).unwrap() != hot.ReloadOutcome.InPlace { return 3 }
    } else { return 4 }
    hot.render()
    // Layout changed reload -> Migrated via save/load + onReload fires again!
    if !publish("${slash(hv2)}", live, 3) { return 5 }
    if some(r2) = hot.reloadLive() {
        if r2.isErr() || (take r2).unwrap() != hot.ReloadOutcome.Migrated { return 6 }
    } else { return 7 }
    hot.step(1.0)
    hot.render()
    hot.close()
    return 0
}
`;
fs.writeFileSync(at('kon_host.kon'), konHost);
const konHostExe = at('kon_host' + exe);
const khBuild = run(kon, ['build', at('kon_host.kon'), '-o', konHostExe, '--link', 'v2/lib/hot_reload.c', 'v2/lib/tweak.c', 'v2/lib/sys.c']);
assert.equal(khBuild.status, 0, khBuild.stdout + khBuild.stderr);
const khRun = run(konHostExe, []);
assert.equal(khRun.status, 0, khRun.stdout + khRun.stderr);
assert.deepEqual(khRun.stdout.trim().split(/\r?\n/), [
    'hook1 val=15 reloads=0',
    'hook1 val=15 reloads=1',
    'hook2 val=16 reloads=2 bonus=1000',
]);
// On Windows the same host with the Kon versions of hot_reload.c and tweak.c (v2/runtime/kon), built by --kon-opt.
if (process.platform === 'win32') {
    const objects = ['hot_reload', 'tweak'].map(name => {
        const installed = path.join(path.dirname(kon), 'runtime', name + '.o');
        if (fs.existsSync(installed)) return installed;
        const made = at(name + '.o');
        const built = run(kon, ['build', `v2/runtime/kon/${name}.kon`, '-o', made, '--kon-opt', '--no-check-overflow', '--shared']);
        assert.equal(built.status, 0, built.stdout + built.stderr);
        return made;
    });
    const konOnly = at('kon_host_kon' + exe);
    const built = run(kon, ['build', at('kon_host.kon'), '-o', konOnly, '--kon-opt', '--link', ...objects]);
    assert.equal(built.status, 0, built.stdout + built.stderr);
    const ran = run(konOnly, []);
    assert.equal(ran.status, 0, ran.stdout + ran.stderr);
    assert.deepEqual(ran.stdout.trim().split(/\r?\n/), khRun.stdout.trim().split(/\r?\n/), 'the Kon host differs from the C one');
}

// -------- Negative compiler checks (K2-HOT-001) for malformed lifecycle hooks --------
const badCases = [
    ['lone-save', 'pub struct S { a: i64 }\npub func init(): S { return S { a: 0 } }\npub func step(s: edit S, dt: f64) {}\npub func render(s: view S) {}\npub func save(s: view S): List<u8> { return list[] }\n', /paired `save` and `load`/],
    ['bad-onreload', 'pub struct S { a: i64 }\npub func init(): S { return S { a: 0 } }\npub func step(s: edit S, dt: f64) {}\npub func render(s: view S) {}\npub func onReload(s: view S) {}\n', /pub func onReload\(state: edit State\)/],
    ['bad-save-ret', 'pub struct S { a: i64 }\npub func init(): S { return S { a: 0 } }\npub func step(s: edit S, dt: f64) {}\npub func render(s: view S) {}\npub func save(s: view S): i64 { return 0 }\npub func load(s: edit S, d: view List<u8>) {}\n', /pub func save\(state: view State\): List<u8>/],
];
for (const [name, src, rx] of badCases) {
    const f = at(name + '.kon');
    fs.writeFileSync(f, src);
    const r = run(kon, ['build', f, '--hot-reload', '-o', at(name + dll)]);
    assert.equal(r.status, 3, name + ': ' + r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /^K2-HOT-001:/, name);
    assert.match(r.stdout + r.stderr, rx, name);
}

fs.rmSync(work, { recursive: true, force: true });
console.log('H3+ hot migrate: zero-boilerplate KHSM schema migration (O0/O2/ASan, 0 leaks), save/load/onReload hooks, hot.reloadLive(), and K2-HOT-001 hook checks ALL PASS');
