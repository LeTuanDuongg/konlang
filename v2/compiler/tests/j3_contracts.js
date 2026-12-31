'use strict';
// J3 contracts and sanitizers (docs/v3/roadmap/TRACK_J_FEATURE_FREEZE.md, J3 design note).
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const [kon,clang]=process.argv.slice(2).map(p=>path.resolve(p));
const root=path.resolve(__dirname,'../../..');
const fixtures='v2/compiler/tests/fixtures/j3/';
const work=fs.mkdtempSync(path.join(root,'target/j3-contracts-'));
const env={...process.env,KON_CC:clang};
function run(exe,args){
 const r=spawnSync(exe,args,{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:300000,maxBuffer:64<<20});
 assert.ifError(r.error);
 return r;
}
function built(name,flags,output){
 const exe=path.join(work,output||name+'.exe');
 const r=run(kon,['build',fixtures+name+'.kon','-o',exe,...flags]);
 assert.equal(r.status,0,name+'\n'+r.stdout+r.stderr);
 return exe;
}
for(const flags of [[],['--release']]){
 assert.equal(run(built('contracts',flags,'contracts'+flags.length+'.exe'),[]).status,0,'contracts '+flags);
}
// A violated contract traps; debug builds report it as a J2 assertion at the attribute's line.
for(const [name,line,callee,caller,told] of [['requires-fail',2,'divide',8,'requires `divisor != 0`: 0 != 0 is false'],['ensures-fail',2,'next',7,'ensures `result > 0`: 0 > 0 is false']]){
 const r=run(built(name,[]),[]);
 assert.notEqual(r.status,0,name);
 const file=name+'.kon'; // relative to the program's own folder (shown_paths_v2.kon)
 const text=r.stderr.replace(/\r\n/g,'\n');
 assert.ok(text.startsWith(`trap: assertion failed at ${file}:${line}\n  ${told}\n  ${callee} at ${file}:${line}\n  main at ${file}:${caller}\n`),name+':\n'+text);
 const release=run(built(name,['--release'],name+'-release.exe'),[]);
 assert.notEqual(release.status,0,name+' release keeps the check');
}
const rejected=[
 ['contract-impure','K2-CONST-001','6:11'],
 ['contract-type','K2-TYPE-002','2:11'],
 ['ensures-unit','K2-TYPE-002','2:1'],
 ['contract-target','K2-ATTR-001','2:1'],
];
for(const [name,code,at] of rejected){
 const r=run(kon,['check',fixtures+name+'.kon']);
 const text=r.stdout+r.stderr;
 assert.notEqual(r.status,0,name);
 assert.ok(text.includes(code)&&text.includes(name+'.kon:'+at),name+':\n'+text);
}
let sanitizers='';
if(process.platform==='win32'){
 // ASan finds the heap overflow in the linked C helper; without it the program runs on silently.
 const helper=fixtures+'sanitize-overflow.c';
 const out=path.join(work,'asan');
 fs.mkdirSync(out);
 const bad=path.join(out,'overflow.exe');
 let r=run(kon,['build',fixtures+'sanitize-overflow.kon','-o',bad,'--sanitize=address','--link',helper]);
 assert.equal(r.status,0,r.stdout+r.stderr);
 assert.ok(fs.existsSync(path.join(out,'libclang_rt.asan_dynamic-x86_64.dll')),'runtime DLL beside the output');
 r=run(bad,[]);
 assert.notEqual(r.status,0);
 assert.match(r.stderr,/ERROR: AddressSanitizer: heap-buffer-overflow/);
 const plain=path.join(work,'plain.exe');
 assert.equal(run(kon,['build',fixtures+'sanitize-overflow.kon','-o',plain,'--link',helper]).status,0);
 assert.equal(run(plain,[]).status,0);
 const clean=path.join(out,'clean.exe');
 assert.equal(run(kon,['build',fixtures+'contracts.kon','-o',clean,'--sanitize=address']).status,0);
 assert.equal(run(clean,[]).status,0);
 const ub=path.join(work,'ub.exe');
 assert.equal(run(kon,['build',fixtures+'contracts.kon','-o',ub,'--sanitize=undefined']).status,0);
 assert.equal(run(ub,[]).status,0);
 r=run(kon,['build',fixtures+'contracts.kon','-o',path.join(work,'t.exe'),'--sanitize=thread']);
 assert.equal(r.status,2);
 assert.ok((r.stdout+r.stderr).includes('K2-SANITIZE'));
 assert.equal(run(kon,['build',fixtures+'contracts.kon','-o',path.join(work,'x.exe'),'--sanitize=memory']).status,2);
 sanitizers='; ASan found the C overflow, UBSan trap mode ran, thread was refused';
}
fs.rmSync(work,{recursive:true,force:true});
console.log(`J3 contracts: requires/ensures at O0/O2, assertion traps with frames, ${rejected.length} rejections pinned${sanitizers}`);
