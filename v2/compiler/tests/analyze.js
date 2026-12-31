'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const compiler=path.resolve(process.argv[2]),root=path.resolve(__dirname,'../../..');
const work=fs.mkdtempSync(path.join(root,'target/analyze-')),binary=path.join(work,'analyze.exe');
function run(p,args){const r=spawnSync(p,args,{cwd:root,encoding:'utf8',timeout:120000,windowsHide:true});assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);return r.stdout;}
run(compiler,['build','v2/compiler/tests/analyze.kon','-o',binary,'--kon-opt','--link','v2/compiler/cli_host.c','v2/lib/sys.c','v2/runtime/path_bridge.c','v2/runtime/host_files.c','-lshell32']);
const dependency='pub type Count = i64\npub func identity<T>(value:T):T { return take value }\npub struct Record<T> {\n    value:T\n}\n';
const source='import "dep.kon" as dep\ntype Alias<T> = dep.Record<T>\nfunc main():i32 {\n    let value:dep.Count=3\n    let record:Alias<i64> = dep.Record<i64>{value:value}\n    if true {\n        let value:bool=true\n        if value { print(1) }\n    }\n    let answer=dep.identity<i64>(record.value)\n    return (answer-3) as i32\n}\n';
fs.writeFileSync(path.join(work,'main.kon'),source);fs.writeFileSync(path.join(work,'dep.kon'),dependency);
const values=run(binary,[path.join(work,'main.kon')]).trim().split(/\s+/).map(Number),occurrences=[];
assert.equal(values.length%6,0);
for(let i=0;i<values.length;i+=6)occurrences.push(values.slice(i,i+6));
function points(site,definition,foreign=false){
    const at=source.indexOf(site);assert(at>=0,site);
    const target=(foreign?dependency:source).indexOf(definition);assert(target>=0,definition);
    assert(occurrences.some(v=>v[0]===1&&v[1]===at&&v[3]===(foreign?2:1)&&v[4]===target),JSON.stringify({site,definition,at,target,occurrences}));
}
points('Count=3','Count =',true);
points('Alias<i64>','Alias<T>');
points('Record<T>','Record<T>',true);
points('T>\nfunc','T> =');
points('identity<i64>','identity<T>',true);
points('record.value','record:Alias');
points('value { print','value:bool');
points('value)\n','value:T\n}',true);
points('dep.identity','dep\ntype');
console.log('Frontend analyze: imported aliases, generic parameters/calls, fields and shadowed locals resolve to semantic declarations');
