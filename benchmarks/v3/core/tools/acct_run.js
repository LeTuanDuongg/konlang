const fs=require('fs'),path=require('path'),{spawnSync}=require('child_process');
const root=path.resolve(__dirname,'../../../..');const [emitter,clang]=process.argv.slice(2,4).map(p=>path.resolve(p));
const work=path.join(process.env.KON_MEMORY_WORK||path.join(root,'target'),'acct');fs.mkdirSync(work,{recursive:true});
// A `// link:` module-definition file (.def) becomes an import library made by the llvm-dlltool beside clang,
// as `kon build --link` does.
function linkArgument(argument){
  if(/^-l[\w-]+$/.test(argument))return argument;
  const file=path.join(root,argument);
  if(!file.endsWith('.def'))return file;
  const library=path.join(work,path.basename(file,'.def')+'.import.a');
  const tool=path.join(path.dirname(clang),'llvm-dlltool'+path.extname(clang));
  const made=spawnSync(tool,['-m','i386:x86-64','-d',file,'-l',library],{encoding:'utf8'});
  if(made.status!==0)throw new Error('llvm-dlltool '+file+': '+(made.stderr||''));
  return library;
}

const rows=[];
const cases=process.argv.slice(4);
const debug=cases[0]==='--debug';
if(debug)cases.shift();
for(const rel of cases){
  const name=path.basename(rel,'.kon');const usesStd=rel.startsWith('v2/lib/')||/import "std\//.test(fs.readFileSync(path.join(root,rel),'utf8'));const sysLinked=/^\/\/ link: v2\/lib\/sys\.c\s*$/m.test(fs.readFileSync(path.join(root,rel),'utf8'));const extra=usesStd&&!sysLinked?[path.join(root,'v2/lib/sys.c')]:[];
  const source=path.join(root,rel),adapter=path.join(work,name+'.abi.c');
  const links=Array.from(fs.readFileSync(source,'utf8').matchAll(/^\/\/ link: (.+)$/gm),([,link])=>{
    const argument=link.trim();
    return linkArgument(argument);
  });
  fs.rmSync(adapter,{force:true});
  const e=spawnSync(emitter,[],{cwd:root,env:{...process.env,KON_OWN_FILE:source,KON_OWN_ADAPTER:adapter},encoding:'utf8',maxBuffer:256<<20});
  if(e.status!==0){console.log('FAIL emit',name);continue}
  if(fs.existsSync(adapter))links.push(adapter);
  const ll=path.join(work,name+'.ll'),exe=path.join(work,name+'.exe');fs.writeFileSync(ll,e.stdout);
  const hostLib=process.platform==='win32'?'-lshell32':'-lm';
  const b=spawnSync(clang,[debug?'-O0':'-O2','-Wno-override-module',ll,...links,...['io.c','text.c','memory.c'].map(f=>path.join(root,'v2/runtime',f)),path.join(__dirname,'acct.c'),...extra,path.join(root,'v2/runtime/host_files.c'),hostLib,'-o',exe],{cwd:root,encoding:'utf8'});
  if(b.status!==0){console.log('FAIL link',name,(b.stderr||'').slice(0,200));continue}
  // Differential traces can exceed Node's default 1 MiB stdout limit.
  const r=spawnSync(exe,[],{cwd:root,encoding:'utf8',timeout:120000,maxBuffer:16<<20});
  if(r.error) throw r.error;
  const m=/ACCT allocs=(\d+) frees=(\d+) live_blocks=(\d+) live_bytes=(\d+) peak_bytes=(\d+) heap_calls=(\d+)/.exec(r.stderr||'');
  console.log(name.padEnd(28),'exit',r.status,m?`allocs=${m[1]} frees=${m[2]} live_blocks=${m[3]} live_bytes=${m[4]} peak=${(m[5]/1048576).toFixed(1)}MiB heap_calls=${m[6]}`:'(no allocator activity)');
}
