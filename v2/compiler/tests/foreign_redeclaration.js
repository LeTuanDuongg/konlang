'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const compiler=path.resolve(process.argv[2]),root=path.resolve(__dirname,'../../..');
const work=fs.mkdtempSync(path.join(root,'target/foreign-redeclaration-'));
const main=path.join(work,'main.kon'),other=path.join(work,'other.kon'),c=path.join(work,'foreign.c');
fs.writeFileSync(c,'#include <stdint.h>\nint32_t shared_number(int32_t value){return value+1;}\n');
fs.writeFileSync(main,'import "other.kon" as other\nextern "C" func shared_number(value:i32):i32\nfunc main():i32 {\n unsafe { if shared_number(1)!=2 { return 1 } }\n return other.number()-3\n}\n');
fs.writeFileSync(other,'extern "C" func shared_number(value:i32):i32\npub func number():i32 { unsafe { return shared_number(2) } }\n');
function run(args,expected) {
    const r=spawnSync(compiler,args,{cwd:root,encoding:'utf8',timeout:60000,windowsHide:true});
    assert.ifError(r.error);assert.equal(r.status,expected,r.stdout+r.stderr);return r.stdout+r.stderr;
}
for(const flags of [[],['--release']]) {
    const binary=path.join(work,'main'+(process.platform==='win32'?'.exe':''));
    run(['build',main,'-o',binary,...flags,'--link',c],0);
    const r=spawnSync(binary,[],{encoding:'utf8',timeout:10000,windowsHide:true});
    assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);
}
fs.writeFileSync(other,'extern "C" func shared_number(value:i64):i32\npub func number():i32 { unsafe { return shared_number(2) } }\n');
assert.match(run(['check',main],3),/K2-FFI-001:.*other\.kon:1:/);
console.log('FFI declarations: shared symbol emitted once at O0/O2; incompatible imported signatures reject before emission');
