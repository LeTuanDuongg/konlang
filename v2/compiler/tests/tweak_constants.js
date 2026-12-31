'use strict';
// H3: tweaks have no runtime footprint outside hot builds.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
assert.equal(process.argv.length, 4, 'usage: tweak_constants.js KON CLANG');
const [kon, cc] = process.argv.slice(2).map(p => path.resolve(p));
const work = fs.mkdtempSync(path.join(root, 'target/tweak-constants-'));
const file = name => path.join(work, name);
function run(program, args, expected = 0) {
    const result = spawnSync(program,args,{cwd:root,env:{...process.env,KON_CC:cc},
        encoding:'utf8',windowsHide:true,timeout:120000});
    assert.ifError(result.error);
    const output = result.stdout + result.stderr;
    assert.equal(result.status,expected,args.join(' ')+'\n'+output);
    return output;
}

const main = file('main.kon');
const sample = `@tweak(-2.0, 3.5)
const RATE: f32 = -1.5
@tweak(-0.0, 0.0)
pub const ZERO: f64 = 0.0
@tweak(-128, 127)
const DELTA: i8 = -128
@tweak(0, 18446744073709551615)
const TOP: u64 = 18446744073709551615
@tweak(false, true)
const ENABLED: bool = true
func main(): i32 {
    if RATE != -1.5 || ZERO != 0.0 || !ENABLED { return 1 }
    if DELTA != -128 || TOP != 18446744073709551615 { return 2 }
    return 0
}
`;
const exe = file(process.platform==='win32' ? 'game.exe' : 'game');
for (const flags of [[],['--release'],['--max-perf']]) {
    function build(source) {
        fs.writeFileSync(main,source);
        run(kon,['build',main,'-o',exe,...flags]);
        run(exe,[]);
        return fs.readFileSync(exe);
    }
    // Debug traps embed source lines. Preserve positions only in debug mode.
    const plain = build(sample.replace(/^@tweak.*\n/gm,line=>flags.length ? '' : ' '.repeat(line.length-1)+'\n'));
    const annotated = build(sample);
    assert.ok(plain.equals(annotated), 'binary differs '+flags.join(' '));
}
const invalid = [
    '@tweak(1, 3)\nfunc f() {}',
    '@tweak(0, 1)\nstruct Bad { x: i32 }',
    '@tweak(1)\nconst A: i32 = 1',
    '@tweak(1, 2)\n@tweak(1, 2)\nconst A: i32 = 1',
    '@tweak(0, 2)\nconst A: i32 = -1',
    '@tweak(-3, -2)\nconst A: i32 = -1',
    '@tweak(0, 256)\nconst A: u8 = 1',
    '@tweak(1, 2)\nconst A: bool = true',
    '@tweak(true, false)\nconst A: bool = false',
    '@tweak(-1.0, -2.0)\nconst A: f64 = -1.5',
    '@tweak(0.0, 1.0)\nconst A: f32 = 1.25',
    '@tweak(0, 1+2)\nconst A: i64 = 2'
];
for (const src of invalid) {
    fs.writeFileSync(main,src+'\nfunc main(): i32 { return 0 }\n');
    const out = run(kon,['check',main],3);
    assert.ok(out.split(/\r?\n/).some(line=>line.startsWith('K2-TYPE-002:') && line.endsWith('main.kon:1:1')),src+'\n'+out);
}
// Only @decreases stands before a statement: any other attribute is refused at its `@`.
for (const attribute of ['@tweak(0, 1)', '@wrong', '@ghost(3)']) {
    fs.writeFileSync(main, `func main(): i32 {\n${attribute}\nlet x: i32 = 0\nreturn x\n}\n`);
    assert.match(run(kon,['check',main],3), /K2-SYN-003: .*main.kon:2:1/);
}
fs.rmSync(work,{recursive:true});
console.log('Tweak constants: identical O0/release/max-perf binaries and '+(invalid.length+3)+' pinned rejections passed');
