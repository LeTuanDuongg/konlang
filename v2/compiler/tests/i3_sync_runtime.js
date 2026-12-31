'use strict';
// Runtime foundation only: language guards, parallelFor and select remain I3 work.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const clang=path.resolve(process.argv[2]);
const compiler=process.argv[3]?path.resolve(process.argv[3]):null;
const emitter=process.argv[4]?path.resolve(process.argv[4]):null;
assert.equal(Boolean(compiler),Boolean(emitter),'supply both COMPILER and EMITTER for Kon FFI checks');
const root=path.resolve(__dirname,'../../..');
const work=fs.mkdtempSync(path.join(root,'target/i3-sync-runtime-'));
for(const name of ['libclang_rt.asan_dynamic-x86_64.dll','libc++.dll','libunwind.dll']){
 const source=path.join(path.dirname(clang),name);
 if(fs.existsSync(source))fs.copyFileSync(source,path.join(work,name));
}
const env={...process.env,KON_CC:clang,ASAN_OPTIONS:'detect_leaks=0:halt_on_error=1'};
function checked(exe,args){
 const result=spawnSync(exe,args,{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:8<<20});
 assert.ifError(result.error);
 assert.equal(result.status,0,result.stdout+'\n'+result.stderr);
 return result.stdout;
}
for(const optimization of ['-O0','-O2']){
 for(const sanitized of [false,true]){
  const name=optimization.slice(1)+(sanitized?'-asan':'');
  const binary=path.join(work,name+(process.platform==='win32'?'.exe':''));
  checked(clang,['-std=c11','-Wall','-Wextra','-Werror',optimization,
   ...(sanitized?['-g','-fsanitize=address','-fno-omit-frame-pointer']:[]),
   'v2/runtime/sync_test.c','v2/runtime/scoped_thread.c','v2/runtime/alloc.c',
   ...(process.platform==='win32'?[]:['-pthread']),'-o',binary]);
  const output=checked(binary,[]);
  assert.match(output,/60000 mutex\/RwLock\/atomic updates/);
  fs.writeFileSync(path.join(work,name+'.log'),output);
  console.log(name+': runtime stress, OOM, memory-order validation and zero retained handles passed');
 }
}
if(compiler){
 const fixture='v2/compiler/tests/fixtures/i3/runtime-ffi.kon';
 const links=['v2/runtime/sync.c','v2/compiler/tests/fixtures/i3/runtime-ffi.c'];
 for(const mode of ['O0','O2']){
  const binary=path.join(work,'kon-'+mode+(process.platform==='win32'?'.exe':''));
  checked(compiler,['build',fixture,'-o',binary,...(mode==='O2'?['--release']:[]),'--link',...links]);
  checked(binary,[]);
  const acct=checked(process.execPath,['benchmarks/v3/core/tools/acct_run.js',emitter,clang,
   ...(mode==='O0'?['--debug']:[]),fixture]);
  assert.match(acct,/exit 0 .*live_blocks=0 live_bytes=0/);
  fs.writeFileSync(path.join(work,'kon-'+mode+'-accounting.log'),acct);
  const asan=checked(process.execPath,['benchmarks/v3/core/tools/asan_run.js',emitter,clang,
   ...(mode==='O2'?['--release']:[]),fixture]);
  assert.match(asan,/ASan programs: 1 passed, 0 failed/);
  fs.writeFileSync(path.join(work,'kon-'+mode+'-asan.log'),asan);
  console.log('Kon '+mode+': FFI execution, defer cleanup, ASan and zero-live accounting passed');
 }
}
console.log('Evidence '+work);
