'use strict';
// Execute the inventory's native contracts, beyond checker acceptance.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
assert.equal(process.argv.length,4,'usage: native.js COMPILER CLANG');
const compiler=path.resolve(process.argv[2]),clang=path.resolve(process.argv[3]);
const root=path.resolve(__dirname,'../..'),work=fs.mkdtempSync(path.join(root,'target/conformance-native-'));
const inventory=JSON.parse(fs.readFileSync(path.join(__dirname,'inventory.json')));
const cases=inventory.cases.filter(c=>c.phase==='native'||c.phase==='native-C');
const results=[];
function run(program,args) {
    const r=spawnSync(program,args,{cwd:root,env:{...process.env,KON_CC:clang},encoding:'utf8',timeout:60000,windowsHide:true});
    assert.ifError(r.error);return r;
}
for(const c of cases) {
    const result={id:c.id,phase:c.phase,modes:[]};
    try {
        const observed=[];
        for(const release of [false,true]) {
            const file=path.resolve(__dirname,c.file),binary=path.join(work,c.id+(release?'-O2':'-O0')+(process.platform==='win32'?'.exe':''));
            const built=c.phase==='native'
                ? run(compiler,['build',file,'-o',binary,...(release?['--release']:[])])
                : run(clang,[release?'-O2':'-O0',file,...(c.sources||[]).map(p=>path.resolve(__dirname,p)),'-o',binary]);
            assert.equal(built.status,0,`build exit ${built.status}: ${built.stdout}${built.stderr}`);
            const executed=run(binary,[]);
            const stdout=executed.stdout.replace(/\r\n/g,'\n');
            if(c.expected_trap) assert(executed.status!==0||executed.signal,'expected runtime trap');
            else assert.equal(executed.status,c.expected_exit,`execution: ${stdout}${executed.stderr}`);
            if(c.expected_stdout!==undefined) assert.equal(stdout,c.expected_stdout);
            observed.push({status:executed.status,signal:executed.signal,stdout});
            result.modes.push(release?'O2':'O0');
        }
        assert.deepEqual(observed[0],observed[1],'debug/release behavior differs');
        result.pass=true;
    } catch(error) { result.pass=false;result.error=error.message;console.error(`FAIL ${c.id}: ${error.message}`); }
    results.push(result);
}
fs.writeFileSync(path.join(work,'results.json'),JSON.stringify(results,null,2));
console.log(`Native conformance: ${results.filter(r=>r.pass).length}/${cases.length}; no skipped cases; ${work}`);
if(results.some(r=>!r.pass))process.exitCode=1;
