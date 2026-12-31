'use strict';
// H3: module float literals must never become integer layout facts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
assert.equal(process.argv.length, 4, 'usage: float_constants.js KON CLANG');
const [kon, cc] = process.argv.slice(2).map(p => path.resolve(p));
const work = fs.mkdtempSync(path.join(root, 'target/float-constants-'));
const file = name => path.join(work, name);
function run(program, args, expected = 0) {
    const result = spawnSync(program,args,{cwd:root,env:{...process.env,KON_CC:cc},
        encoding:'utf8',windowsHide:true,timeout:120000});
    assert.ifError(result.error);
    const output = result.stdout + result.stderr;
    assert.equal(result.status,expected,args.join(' ')+'\n'+output);
    return output;
}

fs.writeFileSync(file('settings.kon'),`pub const SPEED: f64 = -1.25
pub const RATE: f32 = 0.125
const HIDDEN: f64 = 2.5
`);
const main = file('main.kon');
fs.writeFileSync(main,`import "settings.kon" as cfg
const GAIN: f64 = 1.5
const OFFSET: f32 = -0.25
const ROUNDED: f32 = 16777217.0
const PRECISE: f64 = 16777217.0
const SIZE: u64 = BASE + 1
const BASE: u64 = 1
func main(): i32 {
    let values: [f64; SIZE] = [cfg.SPEED, GAIN]
    let speed: f32 = cfg.RATE + OFFSET
    if values[0] + values[1] != 0.25 { return 1 }
    if speed != -0.125 { return 2 }
    if (ROUNDED as f64) != 16777216.0 || PRECISE != 16777217.0 { return 3 }
    let GAIN: i32 = 0
    return GAIN
}
`);
run(kon,['check',main]);
const exe = file(process.platform==='win32' ? 'use.exe' : 'use');
for (const flags of [[],['--release'],['--max-perf']]) {
    run(kon,['build',main,'-o',exe,...flags]);
    run(exe,[]);
}
// A float that is written out takes the type a call beside it gives, as it takes that of a name (number_words_v2.kon).
fs.writeFileSync(file('shapes.kon'),'pub func wave(x: f32): f32 { return x * 0.5 }\n');
const beside = `import "shapes.kon" as shapes
func f(x: f32): f32 { return x * 2.0 }
func g(x: f64): f64 { return x * 2.0 }
func both(x: f32): f32 { return x }
func both(x: f64, y: f64): f64 { return x + y }
func main(): i32 {
    let z: f32 = 3.0
    let a = 0.5 + 0.25 * f(z)
    var b = 0.5 * (f(z) + 1.0) - 0.125
    b = b + a
    let c = 0.5 + g(1.5)
    let d = 2.0 - -(1.5 * shapes.wave(z))
    let less = 0.5 < f(z)
    let minus = -(0.5) * f(z)
    let whole: f32 = a + b + minus + d
    let wide: f64 = c
    // Of the two named both, the call picks one, and its type counts.
    let one: f32 = 0.5 + both(z)
    let two: f64 = 0.5 + both(1.0, 2.0)
    if one != 3.5 || two != 3.5 { return 2 }
    if whole != 8.625 || wide != 3.5 || !less { return 1 }
    return 0
}
`;
fs.writeFileSync(main,beside);
for (const flags of [[],['--kon-opt'],['--release']]) {
    run(kon,['build',main,'-o',exe,...flags]);
    run(exe,[]);
}
const negatives = [
    ['const N: f64 = 2.0\nfunc main(): i32 { let a: [i32; N] = [1, 2]\nreturn a[0] }','K2-TYPE-002','2:33'],
    ['func test<const N: f32>(): i32 { return 0 }','K2-SYN-003','1:23'],
    ['const N: f64 = 2.0\nconst SIZE: u64 = N','K2-TYPE-002','2:19'],
    ['import "settings.kon" as cfg\nfunc main(): i32 { let a = cfg.HIDDEN\nreturn 0 }','K2-TYPE-002','2:28'],
    ['const N: f64 = 2.0\nconst N: i32 = 1','K2-ALIAS-002','2:1'],
    ['const N: f32 = 2.0\nfunc main(): i32 { let a: f64 = N\nreturn 0 }','K2-TYPE-002','2:20'],
    ['const N: f32 = 1.0e80','K2-CONST-001','1:16']
];
for (const [src,code,location] of negatives) {
    fs.writeFileSync(main,src+(src.includes('func main')?'':'\nfunc main(): i32 { return 0 }')+'\n');
    const out = run(kon,['check',main],3);
    assert.ok(out.split(/\r?\n/).some(line=>line.startsWith(code+':') && line.endsWith('main.kon:'+location)),out);
}
fs.rmSync(work,{recursive:true});
console.log('Module f32/f64 constants and floats beside calls: O0, release, max-perf, --kon-opt and '+negatives.length+' pinned rejections passed');
