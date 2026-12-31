'use strict';
// I11 compile-time field introspection (docs/v3/language/I11_FIELD_INTROSPECTION.md).
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const [kon,emitter,clang]=process.argv.slice(2).map(p=>path.resolve(p));
const root=path.resolve(__dirname,'../../..');
const fixtures='v2/compiler/tests/fixtures/i11/';
const work=fs.mkdtempSync(path.join(root,'target/i11-introspection-'));
const env={...process.env,KON_CC:clang};
function run(exe,args){
 const r=spawnSync(exe,args,{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:300000,maxBuffer:64<<20});
 assert.ifError(r.error);
 return r;
}
function checked(exe,args){
 const r=run(exe,args);
 assert.equal(r.status,0,r.stdout+'\n'+r.stderr);
 return r.stdout;
}
const cases=['fields','privacy','no-tables'];
for(const flags of [[],['--release']]){
 for(const name of cases){
  const output=path.join(work,name+'.exe');
  checked(kon,['build',fixtures+name+'.kon','-o',output,...flags]);
  checked(output,[]);
  // No reflection data: field names the program never uses are absent from the binary.
  if(name==='no-tables') assert.ok(!fs.readFileSync(output).includes('zqxwvut'),'field names leaked into '+output);
 }
}
const rejected=[
 ['escape','K2-FIELDS-001','9:20'],
 ['generic','K2-FIELDS-002','4:27'],
 ['wrong-kind','K2-FIELDS-002','8:27'],
];
for(const [name,code,at] of rejected){
 const r=run(kon,['check',fixtures+name+'.kon']);
 const text=r.stdout+r.stderr;
 assert.notEqual(r.status,0,name);
 assert.ok(text.includes(code)&&text.includes(name+'.kon:'+at),name+':\n'+text);
}
const files=cases.map(n=>fixtures+n+'.kon');
const asan=checked(process.execPath,['benchmarks/v3/core/tools/asan_run.js',emitter,clang,...files]);
assert.match(asan,/ASan programs: 3 passed, 0 failed/);
const acct=checked(process.execPath,['benchmarks/v3/core/tools/acct_run.js',emitter,clang,'--debug',...files]);
for(const row of acct.trim().split(/\r?\n/)){
 assert.match(row,/exit 0/);
 assert.ok(row.includes('(no allocator activity)')||row.includes('live_blocks=0 live_bytes=0'),row);
}
fs.rmSync(work,{recursive:true,force:true});
console.log(`I11 introspection: unrolled fieldsOf/variantsOf matched derive(Binary) bytes at O0/O2, privacy and no run-time names, ASan and balanced accounting; ${rejected.length} rejections pinned`);
