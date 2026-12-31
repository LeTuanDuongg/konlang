'use strict';
// The typed atomic slice of I3; lock guards, CAS and select remain open.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const [kon,emitter,clang]=process.argv.slice(2).map(p=>path.resolve(p));
const root=path.resolve(__dirname,'../../..');
const fixtures='v2/compiler/tests/fixtures/i3/';
const work=fs.mkdtempSync(path.join(root,'target/i3-atomics-'));
fs.cpSync(path.join(path.dirname(kon),'std'),path.join(work,'std'),{recursive:true});
const env={...process.env,KON_CC:clang};
function run(exe,args){
 const r=spawnSync(exe,args,{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:300000,maxBuffer:64<<20});
 assert.ifError(r.error); return r;
}
function checked(exe,args){
 const r=run(exe,args); assert.equal(r.status,0,r.stdout+'\n'+r.stderr); return r.stdout;
}
const positives=['atomics','atomic-shared','atomic-sleep'];
for(const flags of [[],['--release']]){
 for(const name of positives){
  const binary=path.join(work,name+'.exe');
  checked(kon,['build',fixtures+name+'.kon','-o',binary,...flags,'--link','v2/runtime/scoped_thread.c']);
  checked(binary,[]);
 }
 const binary=path.join(work,'invalid-order.exe');
 checked(kon,['build',fixtures+'atomic-dynamic-order-trap.kon','-o',binary,...flags]);
 const trapped=run(binary,[]);
 assert.notEqual(trapped.status,0,'Release load must trap before printing');
 assert.equal(trapped.stdout,'');
}
for(const [name,code,at] of [
 ['atomic-reject-copy','K2-OWN-002','3:16'],
 ['atomic-reject-fields','K2-TYPE-002','3:12'],
 ['atomic-reject-bool-add','K2-FRONTEND-001','3:5'],
 ['atomic-reject-pure','K2-EFFECT-001','1:48'],
 ['atomic-reject-deterministic','K2-EFFECT-001','1:48'],
 ['atomic-reject-thread-alias','K2-OWN-002','5:14'],
 ['atomic-reject-borrowed-copy','K2-OWN-002','2:26'],
 ['atomic-reject-packed','K2-ATTR-001','1:1'],
 ['atomic-reject-signed-sleep','K2-FRONTEND-001','4:5'],
 ['atomic-reject-sleep-pure','K2-EFFECT-001','4:43'],
 ['atomic-reject-sleep-render','K2-EFFECT-001','4:43'],
 ['atomic-reject-wake-audio','K2-EFFECT-001','4:43'],
 ['atomic-reject-container-alias','K2-OWN-002','2:16'],
 ['atomic-reject-map-alias','K2-OWN-002','2:16'],
]){
 const r=run(kon,['check',fixtures+name+'.kon']); const text=r.stdout+r.stderr;
 assert.notEqual(r.status,0,name);
 assert.ok(text.includes(code)&&text.includes(name+'.kon:'+at),name+'\n'+text);
 assert.ok(!text.includes('K2-COMPILER-UNSUPPORTED'),text);
 if((name.includes('pure')||name.includes('deterministic'))&&!name.includes('sleep')){
  assert.match(text,/shared atomic operation/); assert.match(text,/calls helper/);
 }
}
for(const mode of ['O0','O2']){
 const files=positives.map(n=>fixtures+n+'.kon');
 const acct=checked(process.execPath,['benchmarks/v3/core/tools/acct_run.js',emitter,clang,...(mode==='O0'?['--debug']:[]),...files]);
 const rows=acct.trim().split(/\r?\n/); assert.equal(rows.length,3,acct);
 assert.ok(rows[0].includes('(no allocator activity)'),acct);
 for(const row of rows)assert.ok(row.includes('(no allocator activity)')||/exit 0 .*live_blocks=0 live_bytes=0/.test(row),row);
 fs.writeFileSync(path.join(work,mode+'-accounting.log'),acct);
 const asan=checked(process.execPath,['benchmarks/v3/core/tools/asan_run.js',emitter,clang,...(mode==='O2'?['--release']:[]),...files]);
 assert.match(asan,/ASan programs: 3 passed, 0 failed/);
 fs.writeFileSync(path.join(work,mode+'-asan.log'),asan);
}
const verifier=path.join(work,'verifier.exe');
checked(kon,['build',fixtures+'atomic-verifier.kon','-o',verifier,'--release','--link',
 'v2/compiler/cli_host.c','v2/lib/sys.c','v2/runtime/path_bridge.c','v2/runtime/host_files.c','-lshell32']);
assert.match(checked(verifier,[fixtures+'atomics.kon']),/18 forged atomic representations\/signatures and one well-typed opaque projection rejected/);
console.log('I3 atomics: typed load/store/exchange/fetchAdd O0/O2, 20000 scoped updates, sleeping threads, zero heap scalar operations, 14 pinned negatives, dynamic-order traps, ASan/accounting and 19 forged backend rejections passed');
console.log('Evidence '+work);
