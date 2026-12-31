'use strict';
// J2 symbolicated traps (docs/v3/roadmap/TRACK_J_FEATURE_FREEZE.md, J2 implementation note).
// Usage: node v2/compiler/tests/j2_traps.js COMPILER CLANG
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const [kon,clang]=process.argv.slice(2).map(p=>path.resolve(p));
const root=path.resolve(__dirname,'../../..');
const fixtures='v2/compiler/tests/fixtures/j2/';
const work=fs.mkdtempSync(path.join(root,'target/j2-traps-'));
const env={...process.env,KON_CC:clang};
const exe=process.platform==='win32'?'.exe':'';
function run(program,args){
 const r=spawnSync(program,args,{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:300000,maxBuffer:64<<20});
 assert.ifError(r.error);
 return r;
}
function build(name,flags,tag){
 const output=path.join(work,name+'-'+tag+exe);
 const r=run(kon,['build',fixtures+name+'.kon','-o',output,...flags]);
 assert.equal(r.status,0,name+' '+flags.join(' ')+':\n'+r.stdout+r.stderr);
 return output;
}
// [fixture, trap kind, site line, [[function, line], ...] innermost first, expected stdout, the words and the values the stop
// tells (spec 26.129); --kon-opt carries no words, and may leave out a value it no longer has: what it then says stands last]
const traps=[
 ['bounds','index out of bounds',2,[['pick',2],['outer',6],['main',15]],'before\n',['values[at]','index 6, length 3; ask first: `if at < values.length`']],
 ['divide','division by zero',2,[['ratio',2],['main',8]],'',['total / parts','12 / 0; ask first: `if parts != 0`']],
 ['overflow','integer overflow',2,[['ratio',2],['main',8]],'',['total / parts','-9223372036854775808 / -1 does not fit i64']],
 ['unwrap','unwrap failed',9,[['main',9]],'',['found.unwrap()','it is none; ask first: `if some(value) = found`']],
 ['allocation','allocation failure',2,[['grow',2],['main',9]],''],
 ['text-slice','text slice splits a UTF-8 scalar',2,[['measure',2],['main',10]],'K2-UTF8: slice boundary splits a scalar\n',['text.sliceBytes(0, end)','from 0 to 2, byteLength 4']],
 ['method','index out of bounds',3,[['Bag.at',3],['main',10]],'',['self.items[index]','index 3, length 1; ask first: `if index < self.items.length`']],
];
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const modes=[['o0',[]],['o2',['--release','--debug-traps']],...(process.platform==='win32'?[['fast-dev',['--fast-dev']],['kon-opt',['--kon-opt']]]:[])];
for(const [tag,flags] of modes){
 for(const [name,kind,line,usual,stdout,tells] of traps){
  // Konpiler builds: a failed allocation is the trap of a list's own helper, which has no place.
  const placed=name!=='allocation'||flags.every(f=>f!=='--fast-dev'&&f!=='--kon-opt');
  const r=run(build(name,flags,tag),[]);
  const label=name+' '+tag;
  assert.ok(r.status!==0||r.signal,label+': expected a nonzero exit');
  assert.equal(r.stdout.replace(/\r\n/g,'\n'),stdout,label+' stdout');
  const lines=r.stderr.replace(/\r\n/g,'\n').split('\n').filter(Boolean);
  if(tells){
   const said=lines.splice(1,1)[0];
   if(tag!=='kon-opt') assert.equal(said,'  `'+tells[0]+'`: '+tells[1],label);
   else assert.ok(tells.slice(1).some(t=>said==='  '+t.split('; ask first')[0]),label+': '+said);
  }
  // Relative to the program's own folder (shown_paths_v2.kon).
  const at=(n)=>new RegExp(' at '+escape(name)+'\\.kon:'+n+'$');
  // --kon-opt: a function made part of its caller has no frame, except the one the trap is of.
  const frames=tag!=='kon-opt'?usual:usual.filter(([func],i)=>placed&&i===0||i===usual.length-1||lines.some(l=>l.startsWith('  '+func+' at ')));
  assert.equal(lines.length,1+frames.length,label+' stderr:\n'+r.stderr);
  if(placed){
   assert.ok(lines[0].startsWith('trap: '+kind+' at '),label+': '+lines[0]);
   assert.match(lines[0],at(line),label);
  }else assert.equal(lines[0],'trap: '+kind,label);
  frames.forEach(([func,n],i)=>{
   assert.ok(lines[i+1].startsWith('  '+func+' at '),label+' frame '+i+': '+lines[i+1]);
   assert.match(lines[i+1],at(n),label+' frame '+i);
  });
 }
 const passed=run(build('frames-pass',flags,tag),[]);
 assert.equal(passed.status,0,'frames-pass '+tag+':\n'+passed.stdout+passed.stderr);
 assert.equal(passed.stderr,'','frames-pass '+tag+' stderr');
}
// Eight threads that stop at the same moment: one report stands whole at the start, and no other is mixed into it.
if(process.platform==='win32') for(const [tag,flags] of modes){
 const program=build('together',flags,tag);
 for(let i=0;i<20;i++){
  const r=run(program,[]);
  assert.ok(r.status!==0||r.signal,'together '+tag+': expected a nonzero exit');
  assert.match(r.stderr.replace(/\r\n/g,'\n'),/^trap: index out of bounds at together\.kon:7\n  (`values\[index\]`: )?(index \d+, )?length 3(; ask first: `if index < values\.length`)?\n(  pick at together\.kon:7\n)?  turn at together\.kon:13\n/,'together '+tag+' run '+i);
  assert.equal(r.stderr.match(/trap: /g).length,1,'together '+tag+' run '+i+': a second report\n'+r.stderr);
 }
}
// Without --debug-traps, release and max-perf builds keep the bare trap and carry no reporter.
const nm=path.join(path.dirname(clang),'llvm-nm'+exe);
function symbols(binary){
 const r=run(nm,[binary]);
 assert.equal(r.status,0,r.stderr);
 return r.stdout.split(/\r?\n/).filter(s=>s.includes('kon.j2'));
}
const reporter=build('bounds',['--release','--debug-traps'],'probe');
assert.ok(symbols(reporter).length>0,'--debug-traps build lacks kon.j2 symbols');
assert.ok(fs.readFileSync(reporter).includes('index out of bounds'),'--debug-traps build lacks the kind text');
for(const flags of [['--release'],['--max-perf']]){
 const binary=build('bounds',flags,flags[0].slice(2));
 assert.deepEqual(symbols(binary),[],flags[0]+' build has kon.j2 symbols');
 const bytes=fs.readFileSync(binary);
 for(const word of ['kon.j2','index out of bounds']) assert.ok(!bytes.includes(word),flags[0]+' build contains '+word);
 // The one report every build has (spec 26.99): a full stack, without a name here.
 const reports=bytes.toString('latin1').match(/trap: [^\0\r\n]*/g);
 assert.deepEqual(reports,['trap: stack overflow'],flags[0]+' build has another report');
 const r=run(binary,[]);
 assert.ok(r.status!==0||r.signal,flags[0]+': expected a nonzero exit');
 assert.equal(r.stderr,'',flags[0]+' stderr');
 const passed=run(build('frames-pass',flags,flags[0].slice(2)),[]);
 assert.equal(passed.status,0,'frames-pass '+flags[0]);
}
const twice=run(kon,['build',fixtures+'bounds.kon','-o',path.join(work,'twice'+exe),'--debug-traps','--debug-traps']);
assert.equal(twice.status,2,'a repeated --debug-traps is rejected');
fs.rmSync(work,{recursive:true,force:true});
console.log(`J2 traps: ${traps.length} trap fixtures (six kinds) pinned with frames at O0, --release --debug-traps, --fast-dev and --kon-opt; eight threads that stop together give one whole report; release and max-perf builds have no reporter symbols`);
