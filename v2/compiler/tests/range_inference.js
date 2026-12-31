'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
assert.equal(process.argv.length,3,'usage: range_inference.js COMPILER');
const compiler=path.resolve(process.argv[2]),root=path.resolve(__dirname,'../../..');
const work=fs.mkdtempSync(path.join(root,'target/range-inference-'));
function run(program,args,expected){
    const r=spawnSync(program,args,{cwd:root,encoding:'utf8',timeout:60000,windowsHide:true});
    assert.ifError(r.error);assert.equal(r.status,expected,r.stdout+r.stderr);return r.stdout+r.stderr;
}
const binary=path.join(work,'range'+(process.platform==='win32'?'.exe':''));
for(const source of [
    'v2/compiler/tests/range_inference.kon',
    'v2/compiler/tests/fixtures/range-inference/loop-index-arguments.kon',
    'v2/compiler/tests/fixtures/range-inference/same-name.kon',
]){
    for(const flags of [[],['--release']]){
        run(compiler,['build',source,'-o',binary,...flags],0);
        run(binary,[],0);
    }
}
for(const [name,body,code] of [
    ['mismatch','let n:u64=4\nfor i in (0 as i32)..(n-1) {}','K2-TYPE-002'],
    ['overflow','let n:u8=4\nfor i in 0..(n+256) {}','K2-CONST-001'],
    ['noninteger-index','let xs: List<i32> = list[1]\nlet i:bool=true\nprint(xs[i])','K2-TYPE-002'],
]){
    const file=path.join(work,name+'.kon');fs.writeFileSync(file,`func main():i32 {\n${body}\nreturn 0\n}\n`);
    assert.match(run(compiler,['check',file],3),new RegExp(code+': .*'+name+'\\.kon:\\d+:\\d+'));
}
const negative=path.join(work,'negative-index.kon');
// A zero-extended -1 would read the last element instead of trapping.
fs.writeFileSync(negative,`func main():i32 {
    let xs = List<i32>.filled(256, 1 as i32)
    let i: i8 = -1
    print(xs[i])
    return 0
}\n`);
for(const flags of [[],['--release']]){
    run(compiler,['build',negative,'-o',binary,...flags],0);
    const result=spawnSync(binary,[],{cwd:root,encoding:'utf8',timeout:60000,windowsHide:true});
    assert.ifError(result.error);
    assert.notEqual(result.status,0,'negative index must trap');
    assert.equal(result.stdout,'','negative index must trap before printing');
}
console.log('Ranges and indexed Copy arguments run at O0/O2; negative indices trap and invalid types or bounds reject');
