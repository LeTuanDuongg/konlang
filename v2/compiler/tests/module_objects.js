'use strict';
// Prod-2: a cached DLL must never turn a rejected dependency edit into a build.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const [kon,clang] = process.argv.slice(2).map(p=>path.resolve(p));
if(process.platform!=='win32' || !fs.existsSync(path.join(path.dirname(clang),'libLLVM-23.dll'))) {
    console.log('Module objects require LLVM-MinGW 23');
    process.exit(0);
}
const dir = fs.mkdtempSync(path.resolve(__dirname,'../../../target/module-objects-'));
const at = p=>path.join(dir,p);
const cache = at('cache');
const image = ()=>fs.readFileSync(at('game.dll'));
function build(folder, error) {
    const r = spawnSync(kon,['build','game.kon','--hot-reload','-o','game.dll'],{
        cwd:dir,windowsHide:true,timeout:60000,encoding:'utf8',
        env:{...process.env,KON_CC:clang,KON_OBJECT_CACHE:folder,KON_BUILD_TIMINGS:'1'}});
    assert.ifError(r.error);
    const text = r.stdout+r.stderr;
    if(error) {
        assert.ok(r.status===3 || r.status===4,text);
        assert.match(text,error);
        return text.split(/\r?\n/).filter(s=>!s.startsWith('K2-TIME:')).join('\n');
    }
    assert.equal(r.status,0,text);
    const count = /K2-OBJECTS: (\d+)\/3/.exec(text);
    assert.ok(count,text);
    return +count[1];
}
function parity(hits) {
    assert.equal(build(cache),hits);
    const first = image();
    assert.equal(build('0'),0);
    assert.ok(first.equals(image()));
    return first;
}
function dependency(text) { fs.writeFileSync(at('dep.kon'),text); }
function rejects(bad,pattern) {
    const valid = image();
    dependency(bad);
    const cached = build(cache,pattern);
    assert.ok(valid.equals(image()));
    assert.equal(build('0',pattern),cached);
    assert.ok(valid.equals(image()));
    dependency(source);
    assert.equal(build(cache),3);
}
const source = `pub struct Token implements Copy { value: i64 }
pub func make(): Token { return Token { value: 1 } }
pub func read(t: Token): i64 { return t.value }
pub func row(a: view List<i64>, b: view List<i64>): view List<i64> from b {
    return view b
}
func adjust(): i64 { return 7 }
pub func gain(): i64 { return adjust() }
`;
try {
    fs.mkdirSync(cache);
    fs.writeFileSync(at('game.kon'),`import "dep.kon" as dep
pub struct World { score: i64 }
pub func init(): World { return World { score: 0 } }
@pure
func observe(): i64 { return dep.gain() }
pub func step(w: edit World, dt: f64) {
    let t = dep.make()
    let first = dep.read(t)
    let second = dep.read(t)
    var a: List<i64> = list[1]
    let b: List<i64> = list[2]
    let row = dep.row(view a, view b)
    a.add(3)
    w.score += observe() + first + second + row[0]
}
pub func render(w: view World) { print("{w.score}") }
`);
    dependency(source);
    const initial = parity(0);
    assert.equal(build(cache),3);
    dependency(source.replace('return 7','return 8'));
    assert.ok(!initial.equals(parity(2)));
    dependency(source);
    assert.ok(initial.equals(parity(2)));
    rejects(source.replace('from b','from a').replace('return view b','return view a'),/K2-BORROW-001: .*game\.kon:13:5/);
    rejects(source.replace(' implements Copy',''),/K2-OWN-002: .*game\.kon:8:26/);
    rejects(source.replace('return 7','print("changed")\n    return 7'),/K2-EFFECT-001: @pure function observe/);

    const pack = path.join(cache,fs.readdirSync(cache).find(f=>f.endsWith('.pack')));
    const bytes = fs.readFileSync(pack);
    const damaged = Buffer.from(bytes);
    damaged[45] ^= 1;
    for(const invalid of [bytes.subarray(0,22),damaged]) {
        fs.writeFileSync(pack,invalid);
        assert.ok(initial.equals(parity(0)));
        assert.equal(build(cache),3);
    }
    // C functions that pass structs go through a generated C file, in both directions.
    fs.writeFileSync(at('pair.c'),`typedef struct { double value; int tag; } Pair;
Pair twice(Pair p) { p.value *= 2; p.tag += 1; return p; }
double kept(Pair);
double call_back(Pair p) { return kept(p) + 1; }
`);
    fs.writeFileSync(at('bridge.kon'),`pub struct Pair implements Copy {
    value: f64
    tag: i32
}
extern "C" func twice(p: Pair): Pair
extern "C" func call_back(p: Pair): f64
export func kept(p: Pair): f64 { return p.value }
pub func both(v: f64): f64 {
    unsafe {
        let p = twice(Pair { value: v, tag: 1 })
        return call_back(p)
    }
}
`);
    const bridged = fs.readFileSync(at('game.kon'),'utf8').replace('import "dep.kon" as dep','import "dep.kon" as dep\nimport "bridge.kon" as bridge')
        .replace('w.score += observe()','w.score += (bridge.both(dt) as i64) + observe()');
    fs.writeFileSync(at('game.kon'),bridged);
    for(const folder of [cache,'0']) {
        const r = spawnSync(kon,['build','game.kon','--hot-reload','-o','game.dll','--link','pair.c'],{cwd:dir,windowsHide:true,timeout:60000,
            encoding:'utf8',env:{...process.env,KON_CC:clang,KON_OBJECT_CACHE:folder,KON_BUILD_TIMINGS:'1'}});
        assert.equal(r.status,0,r.stdout+r.stderr);
        // All four sources still use module objects instead of falling back.
        if(folder===cache) assert.match(r.stdout,/K2-OBJECTS: \d+\/4/,r.stdout);
    }
    console.log('Module objects: struct bridges, private edit, borrow, move, effect, damaged packs and DLL parity passed');
} finally {
    fs.rmSync(dir,{recursive:true});
}
