'use strict';
// I6 frame and allocation profiler (docs/v3/roadmap/TRACK_I_ERGONOMICS.md, I6 design note).
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const [kon,clang]=process.argv.slice(2).map(p=>path.resolve(p));
const root=path.resolve(__dirname,'../../..');
const fixture='v2/compiler/tests/fixtures/i6/profiled.kon';
const parallelFixture='v2/compiler/tests/fixtures/i6/profiled-parallel.kon';
const work=fs.mkdtempSync(path.join(root,'target/i6-profile-'));
const env={...process.env,KON_CC:clang};
delete env.KON_PROFILE_OUT;
delete env.KON_PROFILE_MODE;
function run(exe,args,extra={}){
 const r=spawnSync(exe,args,{cwd:root,env:{...env,...extra},encoding:'utf8',windowsHide:true,timeout:300000,maxBuffer:64<<20});
 assert.ifError(r.error);
 return r;
}
function checked(exe,args,extra){
 const r=run(exe,args,extra);
 assert.equal(r.status,0,r.stdout+'\n'+r.stderr);
 return r.stdout;
}
for(const flags of [[],['--release']]){
 const trace=path.join(work,'trace'+flags.length+'.json');
 const exe=path.join(work,'profiled'+flags.length+'.exe');
 checked(kon,['build',fixture,'-o',exe,'--profile='+trace,...flags]);
 checked(exe,[]);
 const events=JSON.parse(fs.readFileSync(trace,'utf8')).traceEvents;
 const stacks=new Map();
 const calls={};
 for(const e of events){
  assert.ok(e.ph==='B'||e.ph==='E',e.ph);
  if(!stacks.has(e.tid)) stacks.set(e.tid,[]);
  const stack=stacks.get(e.tid);
  if(e.ph==='B'){
   if(e.name==='largeResult') assert.equal(stack.at(-1),'parentScope');
   calls[e.name]=(calls[e.name]||0)+1;
   stack.push(e.name);
  }else{
   assert.equal(stack.pop(),e.name,'mismatched exit on '+e.tid);
  }
 }
 for(const [tid,stack] of stacks) assert.equal(stack.length,0,'unmatched frames on '+tid);
 // fib(10) makes 177 calls; chain leaves through try propagation and errdefer.
 assert.equal(calls.largeResult,2,'one frame per large return');
 assert.equal(calls.parentScope,1);
 assert.equal(calls.fib,177);
 assert.equal(calls.chain,1);
 assert.equal(calls.fails,1);
 const built=events.find(e=>e.ph==='E'&&e.name==='build');
 assert.ok(built.args.allocs>0&&built.args.bytes>0,JSON.stringify(built.args));
 // KON_PROFILE_OUT overrides the compiled-in path.
 const moved=path.join(work,'moved'+flags.length+'.json');
 checked(exe,[],{KON_PROFILE_OUT:moved});
 assert.ok(fs.existsSync(moved));
 // KON_PROFILE_MODE=aggregate keeps one row per function for large programs.
 const agg=path.join(work,'agg'+flags.length+'.json');
 checked(exe,[],{KON_PROFILE_OUT:agg,KON_PROFILE_MODE:'aggregate'});
 const rows=JSON.parse(fs.readFileSync(agg,'utf8')).functions;
 const fib=rows.find(r=>r.name==='fib');
 for(const [name,count] of [['largeResult',2],['parentScope',1],['main',1]]){
  assert.equal(rows.find(r=>r.name===name)?.calls,count,name+' aggregate count');
 }
 assert.equal(fib.calls,177);
 assert.ok(fib.inclusive_ns>=fib.self_ns);
 assert.ok(rows.find(r=>r.name==='build').allocs>0);
 assert.match(checked(kon,['profile','summary',agg]),/^function calls inclusive_us self_us allocs bytes/);
 const summary=checked(kon,['profile','summary',trace]);
 assert.match(summary,/^function calls inclusive_us allocs bytes/);
 assert.match(summary,/\nfib 177 /);
 // Without --profile nothing of the profiler is linked or called.
 const plain=path.join(work,'plain'+flags.length+'.exe');
 checked(kon,['build',fixture,'-o',plain,...flags]);
 const bytes=fs.readFileSync(plain);
 assert.ok(!bytes.includes('kon_v2_prof_enter')&&!bytes.includes('kon.prof.fn'),'profiler code in a plain build');
 checked(plain,[]);

 // Compare the same work in trace mode and in the thread-local aggregate.
 const parallelExe=path.join(work,'parallel'+flags.length+'.exe');
 const parallelTrace=path.join(work,'parallel-trace'+flags.length+'.json');
 const parallelAggregate=path.join(work,'parallel-aggregate'+flags.length+'.json');
 checked(kon,['build',parallelFixture,'-o',parallelExe,'--profile='+parallelTrace,...flags]);
 checked(parallelExe,[]);
 const parallelEvents=JSON.parse(fs.readFileSync(parallelTrace,'utf8')).traceEvents;
 checked(parallelExe,[],{KON_PROFILE_OUT:parallelAggregate,KON_PROFILE_MODE:'aggregate'});
 const parallelRows=JSON.parse(fs.readFileSync(parallelAggregate,'utf8')).functions;
 for(const [name,total] of [['churn',300],['advance',257]]){
  const enters=parallelEvents.filter(e=>e.ph==='B'&&e.name===name);
  assert.equal(enters.length,total,`${name}: trace calls`);
  assert.ok(new Set(enters.map(e=>e.tid)).size>1,`${name}: expected calls on several workers`);
  const matched=parallelRows.filter(row=>row.name===name);
  assert.equal(matched.length,1,`${name}: merge all workers into one row`);
  assert.equal(matched[0].calls,total,`${name}: aggregate calls`);
  assert.ok(matched[0].inclusive_ns>=matched[0].self_ns,`${name}: aggregate timing`);
 }
}
assert.notEqual(run(kon,['profile','summary',path.join(work,'missing.json')]).status,0);
// kon profile merge: two play-session profiles from a --pgo-gen build feed a --pgo-use build.
const gen=path.join(work,'gen.exe');
checked(kon,['build',fixture,'-o',gen,'--release','--pgo-gen']);
const raws=[1,2].map(n=>path.join(work,`session${n}.profraw`));
for(const raw of raws) checked(gen,[],{LLVM_PROFILE_FILE:raw});
const merged=path.join(work,'merged.profdata');
checked(kon,['profile','merge',merged,...raws]);
assert.ok(fs.statSync(merged).size>0);
const tuned=path.join(work,'tuned.exe');
checked(kon,['build',fixture,'-o',tuned,'--release','--pgo-use='+merged]);
checked(tuned,[]);
assert.equal(run(kon,['profile','merge',merged]).status,2,'merge needs inputs');
fs.rmSync(work,{recursive:true,force:true});
console.log('I6 profile: matched frames through return/try/errdefer, scope allocations, KON_PROFILE_OUT, worker aggregation, summary, merge round trip, and no profiler in plain builds at O0/O2');
