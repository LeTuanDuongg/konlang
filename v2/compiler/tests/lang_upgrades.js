'use strict';
// Repeated fixed-array literals `[value; N]`, multi-line raw text `"""` Kon functions as C callbacks and slice addresses.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const [kon,clang]=process.argv.slice(2).map(p=>path.resolve(p));
const root=path.resolve(__dirname,'../../..');
const fixtures='v2/compiler/tests/fixtures/lang/';
const work=fs.mkdtempSync(path.join(root,'target/lang-upgrades-'));
const env={...process.env,KON_CC:clang};
function run(exe,args){
 const r=spawnSync(exe,args,{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:300000,maxBuffer:64<<20});
 assert.ifError(r.error);
 return r;
}
function checked(exe,args){
 const r=run(exe,args);
 assert.equal(r.status,0,r.stdout+'\n'+r.stderr);
 return r.stdout.replace(/\r\n/g,'\n');
}
const shader='#version 330 core\nvoid main() {\n    gl_FragColor = vec4(1.0);\n}\n\n// "quoted" \\n {not interpolated}\n';
const cases=[['array-repeat','0 5 0 7 7 1 2 3 9\n',[]],['raw-text',shader+'[98]\n[a]\n',[]],
 ['callbacks','42 6\n',['--link',fixtures+'callbacks.c']],['callbacks-closure','42\n',['--link',fixtures+'callbacks.c']],
 ['slice-data','9 15\n',['--link',fixtures+'slice-data.c']]];
for(const flags of [[],['--release']]){
 for(const [name,expected,links] of cases){
  const output=path.join(work,name+'.exe');
  checked(kon,['build',fixtures+name+'.kon','-o',output,...links,...flags]);
  assert.equal(checked(output,[]),expected,name);
 }
}
for(const [name,code,at] of [
 ['array-repeat-owned','K2-TYPE-002','2:18'],
 ['array-repeat-count','K2-CONST-001','3:22'],
 ['array-repeat-large','K2-CONST-001','2:35'],
 ['raw-indent','K2-SYN-003','2:13'],
 ['raw-open','K2-SYN-003','2:13'],
 ['raw-close','K2-SYN-003','2:13'],
 ['raw-open-end','K2-SYN-003','2:13'],
 ['callbacks-owned','K2-FFI-001','1:30'],
 ['callbacks-bool','K2-FFI-001','1:30'],
 ['callbacks-local','K2-FFI-001','6:26'],
 ['callbacks-capture','K2-TYPE-002','5:57'],
 ['slice-data-safe','K2-UNSAFE-001','5:14'],
]){
 const r=run(kon,['check',fixtures+name+'.kon']);
 const text=r.stdout+r.stderr;
 assert.notEqual(r.status,0,name);
 assert.ok(text.includes(code)&&text.includes(name+'.kon:'+at),name+': '+text);
}
console.log('Language upgrades: 5 O0/O2 programs and 12 pinned negatives passed');
