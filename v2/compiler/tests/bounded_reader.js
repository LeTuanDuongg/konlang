'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const compiler=path.resolve(process.argv[2]),root=path.resolve(__dirname,'../../..');
const work=fs.mkdtempSync(path.join(root,'target/bounded-reader-'));
const binary=path.join(work,'reader.exe');
function run(program,args,expected=0){const r=spawnSync(program,args,{cwd:root,encoding:'utf8',timeout:120000,windowsHide:true});assert.ifError(r.error);assert.equal(r.status,expected,r.stdout+r.stderr);return r.stdout.replace(/\r\n/g,'\n');}
run(compiler,['build','v2/compiler/tests/bounded_reader.kon','-o',binary,'--release','--link','v2/compiler/cli_host.c','v2/lib/sys.c','v2/runtime/path_bridge.c','v2/runtime/host_files.c','-lshell32']);
for(const n of [0,2,3,4]){
    const file=path.join(work,`bytes-${n}`);fs.writeFileSync(file,Buffer.alloc(n,42));
    assert.equal(run(binary,[file]),n>3?'limit\nfalse\nlimit\n':`ok\n${n}\ntrue\n${n?'limit':'empty'}\n`);
}
assert.equal(run(binary,[path.join(work,'missing')]),'io\nfalse\nio\n');
const imported=path.join(work,'large.kon'),main=path.join(work,'main.kon');
fs.writeFileSync(imported,'//'+ 'x'.repeat(8388607));
fs.writeFileSync(main,'import "large.kon" as large\nfunc main() {}\n');
const rejected=run(compiler,['check',main],3);
assert.match(rejected,/K2-CONST-001:/);
assert(rejected.includes('large.kon:1:1'),rejected);
console.log('Bounded reader: exact cap, overflow, zero cap, IO/limit distinction, legacy compatibility and imported source limit passed');
